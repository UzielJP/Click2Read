package app.click2read.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.webkit.WebResourceResponse
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Semaphore

/** Read only through the authenticated explorer. The engine remains the fallback. */
internal object PhotoThumbnails {
    private val slots = Semaphore(2)
    private const val EDGE = 160
    private const val HEADER = 2 * 1024 * 1024

    fun load(url: String, cookie: String): WebResourceResponse? {
        if (!slots.tryAcquire()) return null
        var conn: HttpURLConnection? = null
        try {
            val source = URL(url).openConnection() as HttpURLConnection
            conn = source
            source.instanceFollowRedirects = false
            source.useCaches = false
            source.connectTimeout = 2000
            source.readTimeout = 6000
            source.setRequestProperty("Cookie", cookie)
            if (source.responseCode != 200 || source.contentLengthLong !in 1L..(24L shl 20)) return null
            if (source.contentType !in setOf("image/jpeg", "image/png", "image/webp", "image/heic", "image/avif")) return null
            val bytes = BufferedInputStream(source.inputStream, 65536).use { input ->
                input.mark(HEADER)
                val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeStream(input, null, opts)
                val edge = maxOf(opts.outWidth, opts.outHeight)
                if (opts.outWidth <= 0 || opts.outHeight <= 0 || opts.outWidth.toLong() * opts.outHeight > 64000000L) return null
                input.reset()
                val rotation = if (source.contentType == "image/jpeg") {
                    val degrees = runCatching { ExifInterface(input).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) }.getOrDefault(1)
                    input.reset()
                    when (degrees) {
                        3 -> 180f
                        6 -> 90f
                        8 -> 270f
                        else -> 0f
                    }
                } else 0f
                opts.inJustDecodeBounds = false
                opts.inSampleSize = Integer.highestOneBit(maxOf(1, edge / EDGE))
                val sample = BitmapFactory.decodeStream(input, null, opts) ?: return null
                try {
                    val scale = minOf(1f, EDGE.toFloat() / maxOf(sample.width, sample.height))
                    val matrix = Matrix().apply { setScale(scale, scale); postRotate(rotation) }
                    val thumb = Bitmap.createBitmap(sample, 0, 0, sample.width, sample.height, matrix, true)
                    try {
                        val out = ByteArrayOutputStream(8192)
                        if (!thumb.compress(Bitmap.CompressFormat.JPEG, 80, out)) return null
                        out.toByteArray()
                    } finally {
                        if (thumb !== sample) thumb.recycle()
                    }
                } finally {
                    sample.recycle()
                }
            }
            return WebResourceResponse("image/jpeg", null, 200, "OK", mapOf(
                "Cache-Control" to "private, max-age=300",
                "X-Content-Type-Options" to "nosniff",
                "Content-Length" to bytes.size.toString()
            ), bytes.inputStream())
        } catch (_: Exception) {
            return null
        } finally {
            conn?.disconnect()
            slots.release()
        }
    }
}

