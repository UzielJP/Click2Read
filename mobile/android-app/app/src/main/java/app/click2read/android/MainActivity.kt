package app.click2read.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.IBinder
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebView
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.File

/**
 * Actividad principal del Explorador Click2Read Móvil sobre el motor Go empaquetado:
 * - Usa el mismo FileAdapter HTTP de PC contra 127.0.0.1:<puerto> con token privado.
 * - Comparte LoopbackWebViewClient con ViewerActivity (assets offline, vendor JS/WASM y Range).
 * - Actualiza en vivo puerto/token en la WebView si Android reinicia libclick2read.so.
 * - "Abrir con Click2Read" y "Compartir hacia Click2Read" viven en ViewerActivity (Opción B).
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var loopbackClient: LoopbackWebViewClient
    private lateinit var fullscreenChromeClient: FullscreenWebChromeClient
    private lateinit var mediaController: Click2ReadMediaController
    private var engineService: Click2ReadEngineService? = null
    private var bound = false
    private var uiLoaded = false
    private var loadedEndpointPort = 0
    private var pageReady = false
    private var hadAllFilesAccess = false
    private var pendingStandaloneScript: String? = null
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var backEvalInFlight = false
    private var lastBackHandledMs = 0L
    @Volatile private var mediaPlaying = false

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val cb = fileChooserCallback
            fileChooserCallback = null
            if (cb == null) return@registerForActivityResult
            if (result.resultCode == RESULT_OK) {
                val data = result.data
                val uris = mutableListOf<Uri>()
                data?.data?.let { uris.add(it) }
                val clip = data?.clipData
                if (clip != null) {
                    for (i in 0 until clip.itemCount) {
                        clip.getItemAt(i)?.uri?.let { uris.add(it) }
                    }
                }
                cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
            } else {
                cb.onReceiveValue(null)
            }
        }

    private val requestNotifPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
            // Si el usuario autorizó segundo plano y concedió notificaciones, la próxima
            // salida o reproducción de audio en fondo ya podrá mostrar la notificación.
        }

    private val pickReducedFolderLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
            val fallback = (getExternalFilesDir(null) ?: filesDir).absolutePath
            var resolved = fallback
            if (uri != null) {
                try {
                    contentResolver.takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                } catch (_: SecurityException) {
                }
                resolveTreeUriToReadablePath(uri)?.let { resolved = it }
            }
            runOnUiThread {
                val q = JSONObject.quote(resolved)
                webView.evaluateJavascript("window.__CLICK2READ_SET_ROOT__ && window.__CLICK2READ_SET_ROOT__($q, true);", null)
            }
        }

    private fun resolveTreeUriToReadablePath(treeUri: Uri): String? {
        return try {
            val docId = DocumentsContract.getTreeDocumentId(treeUri) ?: return null
            val parts = docId.split(':', limit = 2)
            if (parts.size == 2 && parts[0].equals("primary", ignoreCase = true)) {
                val rel = parts[1].trimStart('/')
                val base = Environment.getExternalStorageDirectory()
                val target = if (rel.isEmpty()) base else File(base, rel)
                if (target.isDirectory && target.canRead()) target.absolutePath else null
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    private val connection = EngineActivityHelper.createEngineServiceConnection(
        runOnUi = { block -> runOnUiThread(block) },
        onBound = { svc ->
            engineService = svc
            bound = true
        },
        onUnbound = {
            bound = false
            engineService = null
        },
        isUiLoaded = { uiLoaded },
        isPageReady = { pageReady },
        getLoadedPort = { loadedEndpointPort },
        onLoadUI = { ep -> loadExplorerUI(ep) },
        onPushConfig = { ep -> pushEngineConfigToWebView(ep) }
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        mediaController = Click2ReadMediaController(this)
        hadAllFilesAccess = StoragePermissionHelper.hasAllFilesAccess()

        createAndAttachWebView()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (::fullscreenChromeClient.isInitialized && fullscreenChromeClient.exitCustomView()) {
                    return
                }
                if (backEvalInFlight) {
                    return
                }
                if (!pageReady) {
                    handleRootExitRequest()
                    return
                }
                backEvalInFlight = true
                webView.evaluateJavascript("window.__CLICK2READ_ON_BACK__ ? String(window.__CLICK2READ_ON_BACK__()) : 'exit';") { result ->
                    backEvalInFlight = false
                    val clean = result?.trim()?.removeSurrounding("\"") ?: "exit"
                    if (clean == "true") {
                        lastBackHandledMs = System.currentTimeMillis()
                    } else {
                        // Antirrebote: un doble toque rápido al volver a la raíz no debe sacar de la app.
                        if (System.currentTimeMillis() - lastBackHandledMs < 550L) {
                            return@evaluateJavascript
                        }
                        handleRootExitRequest()
                    }
                }
            }
        })

        startAndBindEngineService()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createAndAttachWebView() {
        pageReady = false
        loopbackClient = LoopbackWebViewClient(
            assets = assets,
            engineProvider = { engineService },
            onReady = {
                pageReady = true
                pendingStandaloneScript?.let { js ->
                    pendingStandaloneScript = null
                    webView.evaluateJavascript(js, null)
                }
            },
            onRendererCrash = {
                uiLoaded = false
                loadedEndpointPort = 0
                pageReady = false
                createAndAttachWebView()
                Thread {
                    val ep = engineService?.ensureHealthyEndpoint(6000L)
                    runOnUiThread { loadExplorerUI(ep) }
                }.start()
            }
        )
        try {
            android.webkit.ServiceWorkerController.getInstance().setServiceWorkerClient(
                object : android.webkit.ServiceWorkerClient() {
                    override fun shouldInterceptRequest(request: android.webkit.WebResourceRequest): android.webkit.WebResourceResponse? {
                        return loopbackClient.intercept(request)
                    }
                }
            )
        } catch (_: Exception) {
        }
        fullscreenChromeClient = FullscreenWebChromeClient(this) { callback, intent ->
            fileChooserCallback?.onReceiveValue(null)
            fileChooserCallback = callback
            try {
                fileChooserLauncher.launch(intent)
                true
            } catch (_: Exception) {
                fileChooserCallback = null
                false
            }
        }
        webView = WebView(this).apply {
            EngineActivityHelper.configureSafeWebView(settings)
            addJavascriptInterface(NativeBridge(), "Click2ReadNative")
            webViewClient = loopbackClient
            webChromeClient = fullscreenChromeClient
            setDownloadListener { url, _, contentDisposition, mimeType, _ ->
                saveWebViewDownload(url, contentDisposition, mimeType)
            }
        }
        setContentView(webView)
    }

    private fun saveWebViewDownload(rawUrl: String?, contentDisposition: String?, mimeType: String?) {
        if (rawUrl.isNullOrBlank()) return
        val fileName = URLUtil.guessFileName(rawUrl, contentDisposition, mimeType)
            .replace(Regex("[^A-Za-z0-9._ -]"), "_")
            .ifBlank { "archivo-click2read" }
        val parsed = try { Uri.parse(rawUrl) } catch (_: Exception) { null } ?: return
        val host = parsed.host?.lowercase() ?: ""
        val isLoopback = host == "127.0.0.1" || host == "localhost"
        if (!isLoopback) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, parsed).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                })
            } catch (_: Exception) {}
            return
        }
        Thread {
            val ep = engineService?.getEndpoint()
            var ok = false
            try {
                val conn = (java.net.URL(rawUrl).openConnection() as java.net.HttpURLConnection).apply {
                    connectTimeout = 10000
                    readTimeout = 30000
                    if (ep != null && ep.token.isNotBlank()) {
                        setRequestProperty("X-Click2Read-Token", ep.token)
                    }
                }
                if (conn.responseCode in 200..299) {
                    val safeMime = mimeType?.takeIf { it.isNotBlank() } ?: "application/octet-stream"
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                            put(MediaStore.Downloads.MIME_TYPE, safeMime)
                            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Click2Read")
                        }
                        val outUri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        if (outUri != null) {
                            contentResolver.openOutputStream(outUri)?.use { out ->
                                conn.inputStream.use { inp -> inp.copyTo(out) }
                            }
                            ok = true
                        }
                    } else {
                        val dir = java.io.File(
                            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                            "Click2Read"
                        )
                        dir.mkdirs()
                        java.io.File(dir, fileName).outputStream().use { out ->
                            conn.inputStream.use { inp -> inp.copyTo(out) }
                        }
                        ok = true
                    }
                }
                conn.disconnect()
            } catch (_: Exception) {
                ok = false
            }
            runOnUiThread {
                val msg = if (ok) "Guardado en Descargas/Click2Read/$fileName" else "No se pudo descargar $fileName"
                Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
            }
        }.start()
    }

    private fun startAndBindEngineService() {
        val svcIntent = Intent(this, Click2ReadEngineService::class.java)
        // Solo bindService al abrir en primer plano: cero notificación persistente sin permiso.
        bindService(svcIntent, connection, Context.BIND_AUTO_CREATE)
    }

    private fun ensureNotifPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                try {
                    requestNotifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun handleRootExitRequest() {
        when (Click2ReadPrefs.getExitBehavior(this)) {
            Click2ReadPrefs.EXIT_CLOSE -> performExitClose()
            Click2ReadPrefs.EXIT_BACKGROUND -> performExitBackground()
            else -> {
                if (pageReady) {
                    webView.evaluateJavascript(
                        "window.__CLICK2READ_SHOW_EXIT_PROMPT__ ? (window.__CLICK2READ_SHOW_EXIT_PROMPT__(), 'ok') : 'native';",
                        { res ->
                            if (res?.trim()?.removeSurrounding("\"") != "ok") {
                                showNativeExitDialog()
                            }
                        }
                    )
                } else {
                    showNativeExitDialog()
                }
            }
        }
    }

    private fun showNativeExitDialog() {
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(52, 24, 52, 8)
        }
        val msg = TextView(this).apply {
            text = "Estás saliendo de la app. ¿Deseás mantenerla abierta en segundo plano?"
        }
        val cbRemember = CheckBox(this).apply {
            text = "Conservar decisión y no volver a preguntar"
        }
        val cbBgAuth = CheckBox(this).apply {
            text = "Autorizar notificación del motor local (127.0.0.1) si queda en segundo plano"
            isChecked = Click2ReadPrefs.isBgLoopAuthorized(this@MainActivity)
        }
        container.addView(msg)
        container.addView(cbRemember)
        container.addView(cbBgAuth)

        AlertDialog.Builder(this)
            .setTitle("Salir de Click2Read")
            .setView(container)
            .setPositiveButton("Sí, mantener") { _, _ ->
                if (cbRemember.isChecked) {
                    Click2ReadPrefs.setExitBehavior(this, Click2ReadPrefs.EXIT_BACKGROUND)
                }
                if (cbBgAuth.isChecked) {
                    Click2ReadPrefs.setBgLoopAuthorized(this, true)
                }
                performExitBackground()
            }
            .setNegativeButton("No, cerrar") { _, _ ->
                if (cbRemember.isChecked) {
                    Click2ReadPrefs.setExitBehavior(this, Click2ReadPrefs.EXIT_CLOSE)
                }
                performExitClose()
            }
            .setNeutralButton("Cancelar", null)
            .show()
    }

    private fun performExitBackground() {
        if (Click2ReadPrefs.isBgLoopAuthorized(this)) {
            ensureNotifPermissionIfNeeded()
            val svcIntent = Intent(this, Click2ReadEngineService::class.java).apply {
                action = Click2ReadEngineService.ACTION_ENABLE_BACKGROUND
                putExtra(
                    Click2ReadEngineService.EXTRA_REASON,
                    "Motor local 127.0.0.1 activo en segundo plano (sin internet)"
                )
            }
            try {
                ContextCompat.startForegroundService(this, svcIntent)
            } catch (_: Exception) {
                try { startService(svcIntent) } catch (_: Exception) {}
            }
        }
        moveTaskToBack(true)
    }

    private fun performExitClose() {
        mediaController.release()
        engineService?.setEndpointListener(null)
        engineService?.stopEngineAndSelf()
        if (bound) {
            try { unbindService(connection) } catch (_: Exception) {}
            bound = false
        }
        engineService = null
        finishAndRemoveTask()
    }

    override fun onResume() {
        super.onResume()
        val nowHasAccess = StoragePermissionHelper.hasAllFilesAccess()
        val newlyGranted = nowHasAccess && !hadAllFilesAccess
        hadAllFilesAccess = nowHasAccess

        // Al volver a primer plano sin reproducción de audio activa, ocultar la notificación 127.0.0.1.
        if (!mediaPlaying && engineService?.isForegroundActive() == true) {
            engineService?.demoteForegroundAndHideNotification()
        }

        val svc = engineService
        if (svc != null && pageReady) {
            Thread {
                val ep = svc.ensureHealthyEndpoint(6000L)
                runOnUiThread {
                    if (ep != null) {
                        pushEngineConfigToWebView(ep)
                    }
                    if (newlyGranted) {
                        val root = JSONObject.quote(StoragePermissionHelper.defaultExplorerRoot(this))
                        webView.evaluateJavascript("window.__CLICK2READ_SET_ROOT__ && window.__CLICK2READ_SET_ROOT__($root, false);", null)
                    }
                }
            }.start()
        } else if (newlyGranted && pageReady) {
            val root = JSONObject.quote(StoragePermissionHelper.defaultExplorerRoot(this))
            webView.evaluateJavascript("window.__CLICK2READ_SET_ROOT__ && window.__CLICK2READ_SET_ROOT__($root, false);", null)
        }
    }

    override fun onDestroy() {
        mediaController.release()
        engineService?.setEndpointListener(null)
        if (bound) {
            unbindService(connection)
            bound = false
        }
        super.onDestroy()
    }

    private fun buildEngineConfigJson(ep: Click2ReadEngineService.EngineEndpoint?): JSONObject {
        val defaultRoot = StoragePermissionHelper.defaultExplorerRoot(this)
        return JSONObject().apply {
            put("baseURL", ep?.baseUrl ?: "")
            put("token", ep?.token ?: "")
            put("tokenHeader", "X-Click2Read-Token")
            put("platform", "android")
            put("defaultRoot", if (StoragePermissionHelper.hasAllFilesAccess()) defaultRoot else "")
        }
    }

    private fun pushEngineConfigToWebView(ep: Click2ReadEngineService.EngineEndpoint) {
        LoopbackWebViewClient.seedMediaCookie(ep)
        val cfgObj = buildEngineConfigJson(ep)
        webView.evaluateJavascript("window.__CLICK2READ_UPDATE_ENGINE__ && window.__CLICK2READ_UPDATE_ENGINE__($cfgObj);", null)
    }

    private fun loadExplorerUI(ep: Click2ReadEngineService.EngineEndpoint?) {
        LoopbackWebViewClient.seedMediaCookie(ep)
        val rawHtml = assets.open("index.html").bufferedReader().use { it.readText() }
        val cfgObj = buildEngineConfigJson(ep)
        val injected = rawHtml.replace(
            "<head>",
            "<head><script>window.__CLICK2READ_ENGINE__=${cfgObj};window.__CLICK2READ_VENDOR_BASE__='/shared/vendor/';</script>"
        )
        val base = ep?.baseUrl?.plus("/") ?: "http://127.0.0.1/"
        loadedEndpointPort = ep?.port ?: 0
        uiLoaded = true
        webView.loadDataWithBaseURL(base, injected, "text/html", "utf-8", null)
    }

    private inner class NativeBridge {
        @JavascriptInterface
        fun openExternalUrl(url: String) {
            val clean = url.trim()
            if (!clean.startsWith("http://", ignoreCase = true) && !clean.startsWith("https://", ignoreCase = true)) {
                return
            }
            runOnUiThread {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(clean)).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    })
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun openExternalFile(rootDir: String, relPath: String): Boolean {
            return try {
                val blocked = setOf(".apk", ".sh", ".bat", ".cmd", ".exe", ".ps1", ".js")
                if (relPath.isBlank() || relPath.contains("..") || relPath.contains('\u0000')) return false
                val base = java.io.File(rootDir).canonicalFile
                val target = java.io.File(base, relPath).canonicalFile
                if (!target.path.startsWith(base.path + java.io.File.separator) || !target.isFile) return false
                val dot = target.name.lastIndexOf('.')
                val ext = if (dot >= 0) target.name.substring(dot).lowercase() else ""
                if (ext in blocked) return false
                val uri = androidx.core.content.FileProvider.getUriForFile(
                    this@MainActivity,
                    "${packageName}.fileprovider",
                    target
                )
                val mime = android.webkit.MimeTypeMap.getSingleton()
                    .getMimeTypeFromExtension(ext.removePrefix(".")) ?: "*/*"
                runOnUiThread {
                    try {
                        val intent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(uri, mime)
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(Intent.createChooser(intent, "Abrir con…").apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        })
                    } catch (_: Exception) {
                    }
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun getEngineConfig(): String {
            return buildEngineConfigJson(engineService?.getEndpoint()).toString()
        }

        @JavascriptInterface
        fun ensureEngine(): String {
            val ep = engineService?.ensureHealthyEndpoint(8000L)
            return buildEngineConfigJson(ep).toString()
        }

        @JavascriptInterface
        fun requestAllFilesAccess() {
            runOnUiThread {
                startActivity(StoragePermissionHelper.buildAllFilesSettingsIntent(this@MainActivity))
            }
        }

        @JavascriptInterface
        fun pickReducedFolder() {
            runOnUiThread {
                pickReducedFolderLauncher.launch(null)
            }
        }

        @JavascriptInterface
        fun getAppPrefs(): String {
            return Click2ReadPrefs.toJson(
                this@MainActivity,
                engineService?.isForegroundActive() == true
            ).toString()
        }

        @JavascriptInterface
        fun setExitBehavior(mode: String) {
            Click2ReadPrefs.setExitBehavior(this@MainActivity, mode)
        }

        @JavascriptInterface
        fun setBgLoopAuthorized(enabled: Boolean) {
            Click2ReadPrefs.setBgLoopAuthorized(this@MainActivity, enabled)
            runOnUiThread {
                if (enabled) {
                    ensureNotifPermissionIfNeeded()
                } else {
                    engineService?.demoteForegroundAndHideNotification()
                }
            }
        }

        @JavascriptInterface
        fun performExit(action: String, remember: Boolean, authorizeBg: Boolean) {
            runOnUiThread {
                if (remember) {
                    val mode = if (action == "background") Click2ReadPrefs.EXIT_BACKGROUND else Click2ReadPrefs.EXIT_CLOSE
                    Click2ReadPrefs.setExitBehavior(this@MainActivity, mode)
                }
                if (action == "background") {
                    if (authorizeBg) {
                        Click2ReadPrefs.setBgLoopAuthorized(this@MainActivity, true)
                    }
                    performExitBackground()
                } else {
                    performExitClose()
                }
            }
        }

        @JavascriptInterface
        fun updateMediaState(title: String, artist: String, playing: Boolean) {
            mediaPlaying = playing
            runOnUiThread {
                mediaController.updateNowPlaying(title, artist, playing)
                val svc = engineService ?: return@runOnUiThread
                if (playing && Click2ReadPrefs.isBgLoopAuthorized(this@MainActivity)) {
                    ensureNotifPermissionIfNeeded()
                    val svcIntent = Intent(this@MainActivity, Click2ReadEngineService::class.java).apply {
                        action = Click2ReadEngineService.ACTION_ENABLE_BACKGROUND
                        putExtra(Click2ReadEngineService.EXTRA_REASON, "Reproduciendo audio local (127.0.0.1)")
                    }
                    try {
                        ContextCompat.startForegroundService(this@MainActivity, svcIntent)
                    } catch (_: Exception) {
                    }
                } else if (!playing && svc.isForegroundActive()) {
                    svc.demoteForegroundAndHideNotification()
                }
            }
        }
    }
}
