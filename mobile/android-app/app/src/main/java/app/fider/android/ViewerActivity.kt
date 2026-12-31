package app.fider.android

import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.IBinder
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Opción B — Activity visor dedicada en pantalla completa para "Abrir con Fider"
 * y "Compartir hacia Fider" (ACTION_VIEW / ACTION_SEND / ACTION_SEND_MULTIPLE).
 *
 * - Corre separada de MainActivity (no carga ni muestra el explorador ni pide
 *   MANAGE_EXTERNAL_STORAGE).
 * - Usa el motor Go local (FiderEngineService en 127.0.0.1) por detrás.
 * - Entrega al visor los archivos de la solicitud vigente.
 * - Al tocar Atrás hace finish() y vuelve directo a la app de origen (WhatsApp/Descargas).
 */
class ViewerActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var loopbackClient: LoopbackWebViewClient
    private lateinit var fullscreenChromeClient: FullscreenWebChromeClient
    private var engineService: FiderEngineService? = null
    private var bound = false
    private var uiLoaded = false
    private var loadedEndpointPort = 0
    private var pageReady = false
    private var backEvalInFlight = false
    private var stagedFiles: List<StandaloneIntentHandler.StagedStandalone> = emptyList()
    private var stagingDone = false
    private var stagingGeneration = 0
    private var skippedFiles = 0
    private var isSendIntent = false
    private var pendingPayloadAfterLoad: JSONObject? = null
    private val ownedTempDirs = mutableListOf<File>()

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
        onLoadUI = { ep -> loadViewerUI(ep) },
        onPushConfig = { ep -> pushEngineConfigToWebView(ep) }
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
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
                    finishAndRemoveTask()
                    return
                }
                backEvalInFlight = true
                webView.evaluateJavascript("window.__FIDER_VIEWER_BACK__ ? String(window.__FIDER_VIEWER_BACK__()) : 'false';") { result ->
                    backEvalInFlight = false
                    val clean = result?.trim()?.removeSurrounding("\"") ?: "false"
                    if (clean != "true") {
                        finishAndRemoveTask()
                    }
                }
            }
        })

        // Preparar los archivos recibidos en segundo plano y arrancar/enlazar el motor en paralelo.
        stageIntentAsync(intent, initial = true)
        startAndBindEngineService()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        stageIntentAsync(intent, initial = false)
    }

    override fun onStop() {
        if (pageReady) EngineActivityHelper.pauseMedia(webView)
        super.onStop()
    }

    override fun onDestroy() {
        engineService?.setEndpointListener(null)
        if (bound) {
            unbindService(connection)
            bound = false
        }
        val dirsCopy = synchronized(ownedTempDirs) { ownedTempDirs.toList() }
        Thread {
            dirsCopy.forEach { dir ->
                try { dir.deleteRecursively() } catch (_: Exception) {}
            }
        }.start()
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createAndAttachWebView() {
        pageReady = false
        loopbackClient = LoopbackWebViewClient(
            assets = assets,
            engineProvider = { engineService },
            onReady = {
                pageReady = true
                pendingPayloadAfterLoad?.let { payload ->
                    pendingPayloadAfterLoad = null
                    dispatchFilesToWebView(payload)
                }
            },
            onRendererCrash = {
                uiLoaded = false
                loadedEndpointPort = 0
                pageReady = false
                createAndAttachWebView()
                Thread {
                    val ep = engineService?.ensureHealthyEndpoint(6000L)
                    runOnUiThread { loadViewerUI(ep) }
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
        fullscreenChromeClient = FullscreenWebChromeClient(this)
        webView = WebView(this).apply {
            EngineActivityHelper.configureSafeWebView(settings)
            addJavascriptInterface(ViewerNativeBridge(), "FiderViewerNative")
            addJavascriptInterface(ViewerNativeBridge(), "FiderNative")
            webViewClient = loopbackClient
            webChromeClient = fullscreenChromeClient
        }
        EngineActivityHelper.attachWebView(this, webView)
    }

    private fun startAndBindEngineService() {
        val svcIntent = Intent(this, FiderEngineService::class.java)
        // Solo bindService: evita dejar la notificación del loop 127.0.0.1 prendida sin permiso.
        bindService(svcIntent, connection, Context.BIND_AUTO_CREATE)
    }

    private fun stageIntentAsync(incoming: Intent, initial: Boolean) {
        val generation = ++stagingGeneration
        pendingPayloadAfterLoad = null
        val uris = StandaloneIntentHandler.extractUris(incoming)
        val sendFlag = StandaloneIntentHandler.isSendAction(incoming)
        Thread {
            val staged = StandaloneIntentHandler.stageMultipleUrisReadOnly(this, incoming, uris)
            runOnUiThread {
                if (generation != stagingGeneration || isFinishing || isDestroyed) {
                    Thread { staged.forEach { it.isolatedDir.deleteRecursively() } }.start()
                    return@runOnUiThread
                }
                ownedTempDirs.addAll(staged.map { it.isolatedDir })
                stagedFiles = staged
                stagingDone = true
                isSendIntent = sendFlag
                skippedFiles = uris.size - staged.size
                val payload = buildStandalonePayload(staged, sendFlag, true)
                if (pageReady) {
                    dispatchFilesToWebView(payload)
                } else if (!initial || uiLoaded) {
                    pendingPayloadAfterLoad = payload
                }
            }
        }.start()
    }

    private fun buildStandalonePayload(
        list: List<StandaloneIntentHandler.StagedStandalone>,
        sendFlag: Boolean,
        ready: Boolean
    ): JSONObject {
        val arr = JSONArray()
        for (item in list) {
            arr.put(JSONObject().apply {
                put("cacheDir", item.isolatedDir.absolutePath)
                put("fileName", item.fileName)
                put("sizeBytes", item.sizeBytes)
            })
        }
        return JSONObject().apply {
            put("files", arr)
            put("isSend", sendFlag)
            put("ready", ready)
            put("skipped", skippedFiles)
        }
    }

    private fun buildEngineConfigJson(ep: FiderEngineService.EngineEndpoint?): JSONObject {
        return JSONObject().apply {
            put("baseURL", ep?.baseUrl ?: "")
            put("token", ep?.token ?: "")
            put("tokenHeader", "X-Fider-Token")
            put("platform", "android")
        }
    }

    private fun pushEngineConfigToWebView(ep: FiderEngineService.EngineEndpoint) {
        LoopbackWebViewClient.seedMediaCookie(ep)
        val cfgObj = buildEngineConfigJson(ep)
        webView.evaluateJavascript("window.__FIDER_UPDATE_ENGINE__ && window.__FIDER_UPDATE_ENGINE__($cfgObj);", null)
    }

    private fun dispatchFilesToWebView(payload: JSONObject) {
        webView.evaluateJavascript("window.__FIDER_OPEN_VIEWER_FILES__ && window.__FIDER_OPEN_VIEWER_FILES__($payload);", null)
    }

    private fun loadViewerUI(ep: FiderEngineService.EngineEndpoint?) {
        LoopbackWebViewClient.seedMediaCookie(ep)
        val rawHtml = assets.open("viewer.html").bufferedReader().use { it.readText() }
        val cfgObj = buildEngineConfigJson(ep)
        val standaloneObj = buildStandalonePayload(stagedFiles, isSendIntent, stagingDone)
        val injected = rawHtml.replace(
            "<head>",
            "<head><script>window.__FIDER_ENGINE__=${cfgObj};window.__FIDER_STANDALONE__=${standaloneObj};window.__FIDER_VENDOR_BASE__='/shared/vendor/';</script>"
        )
        val base = ep?.baseUrl?.plus("/") ?: "http://127.0.0.1/"
        loadedEndpointPort = ep?.port ?: 0
        uiLoaded = true
        webView.loadDataWithBaseURL(base, injected, "text/html", "utf-8", null)
    }

    private inner class ViewerNativeBridge {
        @JavascriptInterface
        fun getLanguage(): String = FiderPrefs.getLanguage(this@ViewerActivity)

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
        fun closeViewer() {
            runOnUiThread { finishAndRemoveTask() }
        }

        @JavascriptInterface
        fun openMainExplorer() {
            runOnUiThread {
                val i = Intent(this@ViewerActivity, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(i)
            }
        }

        @JavascriptInterface
        fun saveCurrentToDownloads(cacheDir: String, fileName: String): String {
            return StandaloneIntentHandler.copyStagedToDownloads(this@ViewerActivity, cacheDir, fileName) ?: ""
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
                    this@ViewerActivity,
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

    }
}
