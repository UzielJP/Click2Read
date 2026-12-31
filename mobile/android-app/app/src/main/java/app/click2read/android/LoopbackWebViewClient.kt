package app.click2read.android

import android.content.Intent
import android.content.res.AssetManager
import android.net.Uri
import android.os.Build
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.BufferedInputStream
import java.io.FilterInputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * WebViewClient compartido por MainActivity y ViewerActivity:
 * - Sirve assets web locales (mobile/www y librerías vendor JS/WASM) sin red.
 * - Si la petición de medios apunta al puerto vivo y trae cookie click2read_media_tok o
 *   X-Click2Read-Token, deja pasar directo al stack HTTP nativo de Chromium para acelerar
 *   streaming y seeks de video (cero copia por JNI).
 * - En cambio de puerto o sin cookie, reenvía autenticado con buffer de 64 KB y Range case-insensitive.
 */
class LoopbackWebViewClient(
    private val assets: AssetManager,
    private val engineProvider: () -> Click2ReadEngineService?,
    private val onReady: (() -> Unit)? = null,
    private val onRendererCrash: (() -> Unit)? = null
) : WebViewClient() {

    companion object {
        fun deriveScopedToken(masterToken: String, purpose: String): String {
            return try {
                val mac = Mac.getInstance("HmacSHA256")
                mac.init(SecretKeySpec(masterToken.toByteArray(Charsets.UTF_8), "HmacSHA256"))
                mac.doFinal(purpose.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
            } catch (_: Exception) {
                ""
            }
        }

        fun seedMediaCookie(ep: Click2ReadEngineService.EngineEndpoint?) {
            if (ep == null || ep.baseUrl.isBlank() || ep.token.isBlank()) return
            try {
                val scoped = deriveScopedToken(ep.token, "click2read-media-v1")
                if (scoped.isEmpty()) return
                val cm = CookieManager.getInstance()
                cm.setAcceptCookie(true)
                val cookieVal = "click2read_media_tok=$scoped; Path=/explorer/; HttpOnly; SameSite=Strict"
                cm.setCookie("${ep.baseUrl}/explorer/", cookieVal)
                cm.flush()
            } catch (_: Exception) {
            }
        }

        fun clearMediaCookies() {
            try {
                val cm = CookieManager.getInstance()
                cm.removeAllCookies(null)
                cm.flush()
            } catch (_: Exception) {
            }
        }

        fun isExactLoopbackOrigin(origin: String?, ep: Click2ReadEngineService.EngineEndpoint): Boolean {
            if (origin.isNullOrBlank()) return true
            val clean = origin.trim().trimEnd('/').lowercase()
            return clean == "http://127.0.0.1:${ep.port}" || clean == "http://localhost:${ep.port}"
        }
    }

    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val uri = request?.url ?: return false
        val scheme = uri.scheme?.lowercase() ?: ""
        if (scheme != "http" && scheme != "https") return true
        val host = uri.host?.lowercase() ?: ""
        val ep = engineProvider()?.getEndpoint()
        if ((host == "127.0.0.1" || host == "localhost") && ep != null && uri.port == ep.port) {
            return false
        }
        // Nunca cargar orígenes externos en la WebView con puente nativo Click2ReadNative (C-1).
        try {
            val ctx = view?.context ?: return true
            ctx.startActivity(Intent(Intent.ACTION_VIEW, uri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            })
        } catch (_: Exception) {
        }
        return true
    }

    private fun headerIgnoreCase(headers: Map<String, String>?, name: String): String? {
        if (headers == null) return null
        headers[name]?.let { return it }
        for ((k, v) in headers) {
            if (k.equals(name, ignoreCase = true)) return v
        }
        return null
    }

    private fun cookieHeaderFor(uri: Uri, headers: Map<String, String>?): String {
        val fromReq = headerIgnoreCase(headers, "Cookie") ?: ""
        val fromMgr = try {
            CookieManager.getInstance().getCookie(uri.toString()) ?: ""
        } catch (_: Exception) {
            ""
        }
        return when {
            fromReq.isEmpty() -> fromMgr
            fromMgr.isEmpty() -> fromReq
            else -> "$fromReq; $fromMgr"
        }
    }

    private class ClosingHttpStream(
        input: InputStream,
        private val conn: HttpURLConnection
    ) : FilterInputStream(input) {
        override fun close() {
            try {
                super.close()
            } finally {
                try { conn.disconnect() } catch (_: Exception) {}
            }
        }
    }

    override fun onPageFinished(view: WebView?, url: String?) {
        super.onPageFinished(view, url)
        onReady?.invoke()
    }

    override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest?
    ): WebResourceResponse? = intercept(request)

    fun intercept(request: WebResourceRequest?): WebResourceResponse? {
        val req = request ?: return null
        val uri = req.url ?: return null
        if (uri.host != "127.0.0.1" && uri.host != "localhost") return null
        val path = uri.path ?: return null

        if (path == "/favicon.ico") {
            return WebResourceResponse(
                "image/x-icon",
                null,
                204,
                "No Content",
                mapOf("Access-Control-Allow-Origin" to "*"),
                null
            )
        }

        // Servir assets estáticos empaquetados (mobile/www y librerías offline en /shared/vendor/).
        val isBundledAsset = (
            path == "/index.html" ||
            path == "/mobile-app.js" ||
            path == "/mobile.css" ||
            path == "/icon-256.png" ||
            path == "/aero-laguna.jpg" ||
            path == "/viewer.html" ||
            path.startsWith("/shared/")
        ) && !path.contains("..") && !path.contains('\\') && !path.contains('\u0000')
        if (isBundledAsset) {
            val assetRel = path.trimStart('/')
            return try {
                val lower = assetRel.lowercase()
                val mime = when {
                    lower.endsWith(".css") -> "text/css"
                    lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
                    lower.endsWith(".wasm") -> "application/wasm"
                    lower.endsWith(".json") -> "application/json"
                    lower.endsWith(".html") -> "text/html"
                    lower.endsWith(".png") -> "image/png"
                    lower.endsWith(".jpg") -> "image/jpeg"
                    lower.endsWith(".woff2") -> "font/woff2"
                    lower.endsWith(".svg") -> "image/svg+xml"
                    lower.endsWith(".ico") -> "image/x-icon"
                    else -> "application/octet-stream"
                }
                val enc = when {
                    mime == "application/wasm" || mime == "application/octet-stream" || mime == "font/woff2" -> null
                    mime.startsWith("image/") && mime != "image/svg+xml" -> null
                    else -> "utf-8"
                }
                val headers = mutableMapOf(
                    "Access-Control-Allow-Origin" to "*",
                    "Cross-Origin-Resource-Policy" to "cross-origin",
                    "Cache-Control" to "no-cache"
                )
                WebResourceResponse(mime, enc, 200, "OK", headers, assets.open(assetRel))
            } catch (_: Exception) {
                null
            }
        }

        val isProxiedLoopbackPath = path.startsWith("/packs/serve/") ||
            path == "/explorer/file" ||
            path == "/explorer/ebook/cbz/page" ||
            path == "/explorer/ebook/epub/resource" ||
            path == "/qr"

        if (req.method == "OPTIONS" && isProxiedLoopbackPath) {
            val ep = engineProvider()?.getEndpoint()
            val reqOrigin = headerIgnoreCase(req.requestHeaders, "Origin")
            if (ep != null && !isExactLoopbackOrigin(reqOrigin, ep)) {
                return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), null)
            }
            val allowOrigin = reqOrigin?.takeIf { it.isNotBlank() } ?: (ep?.baseUrl ?: "http://127.0.0.1")
            val respHeaders = mapOf(
                "Access-Control-Allow-Origin" to allowOrigin,
                "Vary" to "Origin",
                "Access-Control-Allow-Methods" to "GET, HEAD, POST, OPTIONS",
                "Access-Control-Allow-Headers" to "X-Click2Read-Token, Authorization, Content-Type, Range",
                "Access-Control-Expose-Headers" to "Content-Length, Content-Range, Accept-Ranges, Content-Type"
            )
            return WebResourceResponse("text/plain", "utf-8", 204, "No Content", respHeaders, null)
        }

        // Packs opcionales de fábrica (/packs/serve/...):
        // Si la petición ya apunta al puerto vivo y trae ?t=, cookie click2read_pack_tok o X-Click2Read-Token,
        // dejar pasar al stack HTTP nativo de Chromium para preservar Brotli (Content-Encoding: br)
        // y COOP/COEP reales. Si falta token o cambió de puerto, reenviar autenticado al puerto vivo.
        if ((req.method == "GET" || req.method == "HEAD") && path.startsWith("/packs/serve/")) {
            val svc = engineProvider() ?: return null
            val ep = svc.getEndpoint() ?: svc.ensureHealthyEndpoint(4000L) ?: return null
            val hdrs = req.requestHeaders
            val cookieHdr = cookieHeaderFor(uri, hdrs)
            val hasDirectAuth = !uri.getQueryParameter("t").isNullOrEmpty() ||
                cookieHdr.contains("click2read_pack_tok=") ||
                !headerIgnoreCase(hdrs, "X-Click2Read-Token").isNullOrEmpty()
            if (hasDirectAuth && uri.port == ep.port) {
                return null
            }
            val query = uri.encodedQuery
            val liveUrl = ep.baseUrl + path + (if (!query.isNullOrEmpty()) "?$query" else "")
            return proxyLoopbackGet(liveUrl, ep.token, hdrs)
                ?: run {
                    val fresh = svc.ensureHealthyEndpoint(4000L) ?: return@run null
                    val retryUrl = fresh.baseUrl + path + (if (!query.isNullOrEmpty()) "?$query" else "")
                    proxyLoopbackGet(retryUrl, fresh.token, hdrs)
                }
        }

        // Lecturas GET/HEAD multimedia, miniaturas, páginas CBZ/CBR, recursos EPUB y QR:
        // si ya apuntan al puerto vivo con click2read_media_tok o X-Click2Read-Token, dejar pasar directo
        // al stack HTTP nativo de Chromium para streaming instantáneo de video y Range paralelo.
        if ((req.method == "GET" || req.method == "HEAD") && (
                path == "/explorer/file" ||
                path == "/explorer/ebook/cbz/page" ||
                path == "/explorer/ebook/epub/resource" ||
                path == "/qr"
            )) {
            val svc = engineProvider() ?: return null
            val ep = svc.getEndpoint() ?: svc.ensureHealthyEndpoint(4000L) ?: return null
            val hdrs = req.requestHeaders
            val cookieHdr = cookieHeaderFor(uri, hdrs)
            val hasMediaAuth = cookieHdr.contains("click2read_media_tok=") ||
                !headerIgnoreCase(hdrs, "X-Click2Read-Token").isNullOrEmpty()
            if (req.method == "GET" && path == "/explorer/file" && uri.port == ep.port &&
                uri.getQueryParameter("thumb") == "1" && cookieHdr.contains("click2read_media_tok=") &&
                isExactLoopbackOrigin(headerIgnoreCase(hdrs, "Origin"), ep) &&
                headerIgnoreCase(hdrs, "Range") == null) {
                val original = Uri.parse(ep.baseUrl).buildUpon().path(path)
                    .appendQueryParameter("root", uri.getQueryParameter("root") ?: "")
                    .appendQueryParameter("path", uri.getQueryParameter("path") ?: "")
                    .build()
                PhotoThumbnails.load(original.toString(), cookieHdr)?.let { return it }
            }
            if (path != "/qr" && hasMediaAuth && uri.port == ep.port) {
                return null
            }
            val query = uri.encodedQuery
            val liveUrl = ep.baseUrl + path + (if (!query.isNullOrEmpty()) "?$query" else "")
            return proxyLoopbackGet(liveUrl, ep.token, hdrs)
                ?: run {
                    val fresh = svc.ensureHealthyEndpoint(4000L) ?: return@run null
                    val retryUrl = fresh.baseUrl + path + (if (!query.isNullOrEmpty()) "?$query" else "")
                    proxyLoopbackGet(retryUrl, fresh.token, hdrs)
                }
        }
        return null
    }

    private fun proxyLoopbackGet(
        liveUrl: String,
        token: String,
        reqHeaders: Map<String, String>?
    ): WebResourceResponse? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(liveUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("X-Click2Read-Token", token)
                headerIgnoreCase(reqHeaders, "Range")?.let { setRequestProperty("Range", it) }
                headerIgnoreCase(reqHeaders, "Accept")?.let { setRequestProperty("Accept", it) }
                connectTimeout = 8000
                readTimeout = 30000
                useCaches = false
            }
            val code = conn.responseCode
            val reason = conn.responseMessage?.takeIf { it.isNotBlank() } ?: "OK"
            val ct = conn.contentType ?: "application/octet-stream"
            val mime = ct.substringBefore(';').trim()
            val enc = when {
                ct.contains("charset=") -> ct.substringAfter("charset=").substringBefore(';').trim()
                mime.startsWith("text/") || mime == "image/svg+xml" || mime == "application/json" || mime == "application/javascript" -> "utf-8"
                else -> null
            }
            val rawStream = if (code >= 400) conn.errorStream else conn.inputStream
            val wrapped = if (rawStream != null) {
                ClosingHttpStream(BufferedInputStream(rawStream, 64 * 1024), conn)
            } else {
                conn.disconnect()
                null
            }
            val reqOrigin = headerIgnoreCase(reqHeaders, "Origin")
            val ep = engineProvider()?.getEndpoint()
            if (ep != null && !isExactLoopbackOrigin(reqOrigin, ep)) {
                return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), null)
            }
            val respHeaders = mutableMapOf(
                "Access-Control-Expose-Headers" to "Content-Length, Content-Range, Accept-Ranges, Content-Type",
                "Cross-Origin-Resource-Policy" to (conn.getHeaderField("Cross-Origin-Resource-Policy") ?: "cross-origin")
            )
            if (!reqOrigin.isNullOrBlank()) {
                respHeaders["Access-Control-Allow-Origin"] = reqOrigin
                respHeaders["Vary"] = "Origin"
            }
            listOf(
                "Accept-Ranges", "Content-Range", "Content-Length", "Cache-Control", "ETag",
                "Content-Security-Policy", "Content-Encoding", "Vary",
                "X-Content-Type-Options", "Referrer-Policy",
                "Cross-Origin-Opener-Policy", "Cross-Origin-Embedder-Policy"
            )
                .forEach { h -> conn.getHeaderField(h)?.let { respHeaders[h] = it } }
            WebResourceResponse(mime, enc, code, reason, respHeaders, wrapped)
        } catch (_: Exception) {
            try { conn?.disconnect() } catch (_: Exception) {}
            null
        }
    }

    override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try { view?.destroy() } catch (_: Exception) {}
            onRendererCrash?.invoke()
            return true
        }
        return false
    }
}
