package app.click2read.android

import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.ServiceConnection
import android.os.Build
import android.os.Environment
import android.os.IBinder
import android.provider.MediaStore
import android.webkit.DownloadListener
import android.webkit.URLUtil
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Helpers compartidos entre MainActivity y ViewerActivity para evitar duplicar
 * configuracion segura de WebView, descargas locales y JSON de estado del motor.
 */
object EngineActivityHelper {

    fun pauseMedia(webView: WebView) {
        webView.evaluateJavascript("document.querySelectorAll('audio,video').forEach(media => media.pause());", null)
    }

    fun attachWebView(activity: AppCompatActivity, webView: WebView) {
        WindowCompat.setDecorFitsSystemWindows(activity.window, false)
        val container = FrameLayout(activity)
        container.addView(webView, FrameLayout.LayoutParams(-1, -1))
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }
        activity.setContentView(container)
        ViewCompat.requestApplyInsets(container)
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun configureSafeWebView(settings: WebSettings) {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.mediaPlaybackRequiresUserGesture = false
        settings.setSupportZoom(true)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
    }

    fun buildEngineJson(ep: Click2ReadEngineService.EngineEndpoint?, defaultRoot: String = ""): JSONObject {
        val obj = JSONObject()
        if (ep != null) {
            obj.put("baseURL", ep.baseUrl)
            obj.put("token", ep.token)
            obj.put("tokenHeader", "X-Click2Read-Token")
            obj.put("port", ep.port)
        }
        obj.put("platform", "android")
        if (defaultRoot.isNotEmpty()) {
            obj.put("defaultRoot", defaultRoot)
        }
        return obj
    }

    fun createEngineServiceConnection(
        runOnUi: (() -> Unit) -> Unit,
        onBound: (Click2ReadEngineService) -> Unit,
        onUnbound: () -> Unit,
        isUiLoaded: () -> Boolean,
        isPageReady: () -> Boolean,
        getLoadedPort: () -> Int,
        onLoadUI: (Click2ReadEngineService.EngineEndpoint?) -> Unit,
        onPushConfig: (Click2ReadEngineService.EngineEndpoint) -> Unit,
        waitTimeoutMs: Long = 3000L
    ): ServiceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            val svc = (service as Click2ReadEngineService.LocalBinder).service()
            onBound(svc)
            svc.setEndpointListener { ep ->
                runOnUi {
                    if (isUiLoaded() && getLoadedPort() == 0) {
                        onLoadUI(ep)
                    } else if (isPageReady()) {
                        onPushConfig(ep)
                    }
                }
            }
            Thread {
                val ep = svc.waitForEndpoint(waitTimeoutMs)
                runOnUi {
                    if (!isUiLoaded() || (ep != null && getLoadedPort() == 0)) {
                        onLoadUI(ep)
                    } else if (ep != null && isPageReady()) {
                        onPushConfig(ep)
                    }
                }
            }.start()
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            onUnbound()
        }
    }

    fun createLocalDownloadListener(
        context: Context,
        webView: WebView,
        tokenProvider: () -> String?
    ): DownloadListener {
        return DownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            if (url.isNullOrBlank()) return@DownloadListener
            val guessed = URLUtil.guessFileName(url, contentDisposition, mimetype)
            val safeName = guessed.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "archivo" }
            Toast.makeText(context, "Descargando $safeName...", Toast.LENGTH_SHORT).show()
            Thread {
                var ok = false
                try {
                    val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 10000
                        readTimeout = 30000
                        setRequestProperty("User-Agent", userAgent ?: "Click2ReadAndroid")
                        val tok = tokenProvider()
                        if (!tok.isNullOrBlank() && (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost"))) {
                            setRequestProperty("X-Click2Read-Token", tok)
                        }
                    }
                    conn.inputStream.use { input ->
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            val values = ContentValues().apply {
                                put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                                put(MediaStore.Downloads.MIME_TYPE, mimetype ?: "application/octet-stream")
                                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Click2Read")
                            }
                            val resolver = context.contentResolver
                            val targetUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                            if (targetUri != null) {
                                resolver.openOutputStream(targetUri)?.use { out ->
                                    input.copyTo(out)
                                    ok = true
                                }
                            }
                        } else {
                            val dlDir = File(context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir, "Click2Read")
                            dlDir.mkdirs()
                            File(dlDir, safeName).outputStream().use { out ->
                                input.copyTo(out)
                                ok = true
                            }
                        }
                    }
                    conn.disconnect()
                } catch (_: Exception) {
                    ok = false
                }
                webView.post {
                    val msg = if (ok) "Guardado en Descargas/Click2Read/$safeName" else "No se pudo descargar $safeName"
                    Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
                }
            }.start()
        }
    }
}
