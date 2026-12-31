package app.fider.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.IBinder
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
import org.json.JSONObject
import java.io.File

/**
 * Actividad principal del Explorador Fider Móvil sobre el motor Go empaquetado:
 * - Usa el mismo FileAdapter HTTP de PC contra 127.0.0.1:<puerto> con token privado.
 * - Comparte LoopbackWebViewClient con ViewerActivity (assets offline, vendor JS/WASM y Range).
 * - Actualiza en vivo puerto/token en la WebView si Android reinicia libfider.so.
 * - "Abrir con Fider" y "Compartir hacia Fider" viven en ViewerActivity (Opción B).
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var loopbackClient: LoopbackWebViewClient
    private lateinit var fullscreenChromeClient: FullscreenWebChromeClient
    private var engineService: FiderEngineService? = null
    private var bound = false
    private var uiLoaded = false
    private var loadedEndpointPort = 0
    private var pageReady = false
    private var hadAllFilesAccess = false
    private var pendingStandaloneScript: String? = null
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var backEvalInFlight = false
    private var lastBackHandledMs = 0L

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

    private val openFileLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri == null) return@registerForActivityResult
            startActivity(Intent(this, ViewerActivity::class.java).apply {
                action = Intent.ACTION_VIEW
                data = uri
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            })
        }

    private val legacyStorageLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            refreshStorageAccess()
            if (!granted) {
                Toast.makeText(this, localized("Podés seguir abriendo archivos individuales.", "You can still open individual files."), Toast.LENGTH_SHORT).show()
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
        hadAllFilesAccess = StoragePermissionHelper.hasAllFilesAccess(this)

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
                webView.evaluateJavascript("window.__FIDER_ON_BACK__ ? String(window.__FIDER_ON_BACK__()) : 'exit';") { result ->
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
            addJavascriptInterface(NativeBridge(), "FiderNative")
            webViewClient = loopbackClient
            webChromeClient = fullscreenChromeClient
            setDownloadListener { url, _, contentDisposition, mimeType, _ ->
                saveWebViewDownload(url, contentDisposition, mimeType)
            }
        }
        EngineActivityHelper.attachWebView(this, webView)
    }

    private fun saveWebViewDownload(rawUrl: String?, contentDisposition: String?, mimeType: String?) {
        if (rawUrl.isNullOrBlank()) return
        val fileName = URLUtil.guessFileName(rawUrl, contentDisposition, mimeType)
            .replace(Regex("[^A-Za-z0-9._ -]"), "_")
            .ifBlank { "archivo-fider" }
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
                        setRequestProperty("X-Fider-Token", ep.token)
                    }
                }
                if (conn.responseCode in 200..299) {
                    val safeMime = mimeType?.takeIf { it.isNotBlank() } ?: "application/octet-stream"
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                            put(MediaStore.Downloads.MIME_TYPE, safeMime)
                            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Fider")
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
                            "Fider"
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
                val msg = if (ok) "Guardado en Descargas/Fider/$fileName" else "No se pudo descargar $fileName"
                Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
            }
        }.start()
    }

    private fun startAndBindEngineService() {
        val svcIntent = Intent(this, FiderEngineService::class.java)
        // Solo bindService al abrir en primer plano: cero notificación persistente sin permiso.
        bindService(svcIntent, connection, Context.BIND_AUTO_CREATE)
    }

    private fun handleRootExitRequest() {
        when (FiderPrefs.getExitBehavior(this)) {
            FiderPrefs.EXIT_CLOSE -> performExitClose()
            FiderPrefs.EXIT_BACKGROUND -> performExitBackground()
            else -> {
                if (pageReady) {
                    webView.evaluateJavascript(
                        "window.__FIDER_SHOW_EXIT_PROMPT__ ? (window.__FIDER_SHOW_EXIT_PROMPT__(), 'ok') : 'native';",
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
            text = localized("Estás saliendo de la app. ¿Deseás mantenerla abierta en segundo plano?", "Keep Fider running in the background?")
        }
        val cbRemember = CheckBox(this).apply {
            text = localized("Conservar decisión y no volver a preguntar", "Remember my choice")
        }
        container.addView(msg)
        container.addView(cbRemember)

        AlertDialog.Builder(this)
            .setTitle(localized("Salir de Fider", "Exit Fider"))
            .setView(container)
            .setPositiveButton(localized("Sí, mantener", "Yes, keep running")) { _, _ ->
                if (cbRemember.isChecked) {
                    FiderPrefs.setExitBehavior(this, FiderPrefs.EXIT_BACKGROUND)
                }
                performExitBackground()
            }
            .setNegativeButton(localized("No, cerrar", "No, close")) { _, _ ->
                if (cbRemember.isChecked) {
                    FiderPrefs.setExitBehavior(this, FiderPrefs.EXIT_CLOSE)
                }
                performExitClose()
            }
            .setNeutralButton(localized("Cancelar", "Cancel"), null)
            .show()
    }

    private fun performExitBackground() {
        moveTaskToBack(true)
    }

    private fun performExitClose() {
        engineService?.setEndpointListener(null)
        engineService?.stopEngineAndSelf()
        if (bound) {
            try { unbindService(connection) } catch (_: Exception) {}
            bound = false
        }
        engineService = null
        finishAndRemoveTask()
    }

    override fun onStop() {
        if (pageReady) EngineActivityHelper.pauseMedia(webView)
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        refreshStorageAccess()

        val svc = engineService
        if (svc != null && pageReady) {
            Thread {
                val ep = svc.ensureHealthyEndpoint(6000L)
                runOnUiThread {
                    if (ep != null) {
                        pushEngineConfigToWebView(ep)
                    }
                }
            }.start()
        }
    }

    private fun refreshStorageAccess() {
        engineService?.refreshMediaIndex()
        val hasAccess = StoragePermissionHelper.hasAllFilesAccess(this)
        if (hasAccess == hadAllFilesAccess) return
        hadAllFilesAccess = hasAccess
        if (pageReady) {
            val root = JSONObject.quote(StoragePermissionHelper.explorerRoot(this))
            webView.evaluateJavascript("window.__FIDER_SET_ROOT__ && window.__FIDER_SET_ROOT__($root);", null)
        }
    }

    override fun onDestroy() {
        engineService?.setEndpointListener(null)
        if (bound) {
            unbindService(connection)
            bound = false
        }
        super.onDestroy()
    }

    private fun buildEngineConfigJson(ep: FiderEngineService.EngineEndpoint?): JSONObject {
        return JSONObject().apply {
            put("baseURL", ep?.baseUrl ?: "")
            put("token", ep?.token ?: "")
            put("tokenHeader", "X-Fider-Token")
            put("platform", "android")
            put("defaultRoot", StoragePermissionHelper.explorerRoot(this@MainActivity))
        }
    }

    private fun pushEngineConfigToWebView(ep: FiderEngineService.EngineEndpoint) {
        LoopbackWebViewClient.seedMediaCookie(ep)
        val cfgObj = buildEngineConfigJson(ep)
        webView.evaluateJavascript("window.__FIDER_UPDATE_ENGINE__ && window.__FIDER_UPDATE_ENGINE__($cfgObj);", null)
    }

    private fun loadExplorerUI(ep: FiderEngineService.EngineEndpoint?) {
        LoopbackWebViewClient.seedMediaCookie(ep)
        val rawHtml = assets.open("index.html").bufferedReader().use { it.readText() }
        val cfgObj = buildEngineConfigJson(ep)
        val injected = rawHtml.replace(
            "<head>",
            "<head><script>window.__FIDER_ENGINE__=${cfgObj};window.__FIDER_VENDOR_BASE__='/shared/vendor/';</script>"
        )
        val base = ep?.baseUrl?.plus("/") ?: "http://127.0.0.1/"
        loadedEndpointPort = ep?.port ?: 0
        uiLoaded = true
        webView.loadDataWithBaseURL(base, injected, "text/html", "utf-8", null)
    }

    private fun localized(es: String, en: String) = if (FiderPrefs.getLanguage(this) == "en") en else es

    private inner class NativeBridge {
        @JavascriptInterface
        fun getLanguage(): String = FiderPrefs.getLanguage(this@MainActivity)

        @JavascriptInterface
        fun setLanguage(language: String) = FiderPrefs.setLanguage(this@MainActivity, language)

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
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                    legacyStorageLauncher.launch(Manifest.permission.READ_EXTERNAL_STORAGE)
                } else {
                    try {
                        startActivity(StoragePermissionHelper.buildAllFilesSettingsIntent(this@MainActivity))
                    } catch (_: android.content.ActivityNotFoundException) {
                        Toast.makeText(this@MainActivity, localized("No se pudo abrir la configuración de acceso.", "Could not open permission settings."), Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }

        @JavascriptInterface
        fun pickFile() {
            runOnUiThread {
                try {
                    openFileLauncher.launch(arrayOf("*/*"))
                } catch (_: android.content.ActivityNotFoundException) {
                    Toast.makeText(this@MainActivity, localized("El selector de archivos no está disponible.", "File picker unavailable."), Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun getAppPrefs(): String {
            return FiderPrefs.toJson(this@MainActivity).toString()
        }

        @JavascriptInterface
        fun setExitBehavior(mode: String) {
            FiderPrefs.setExitBehavior(this@MainActivity, mode)
        }

        @JavascriptInterface
        fun performExit(action: String, remember: Boolean) {
            runOnUiThread {
                if (remember) {
                    val mode = if (action == "background") FiderPrefs.EXIT_BACKGROUND else FiderPrefs.EXIT_CLOSE
                    FiderPrefs.setExitBehavior(this@MainActivity, mode)
                }
                if (action == "background") {
                    performExitBackground()
                } else {
                    performExitClose()
                }
            }
        }

    }
}
