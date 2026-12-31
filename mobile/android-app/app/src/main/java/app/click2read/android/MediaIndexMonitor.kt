package app.click2read.android

import android.content.Context
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.provider.MediaStore
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** A private revision marker shared with the bundled engine. No background service
 * or extra permissions. Never treat MediaStore as a complete list of files. */
internal class MediaIndexMonitor(private val context: Context) {
    val directory = File(context.noBackupFilesDir, "explorer-index")
    private val thread = HandlerThread("media-revision", android.os.Process.THREAD_PRIORITY_BACKGROUND).apply { start() }
    private val handler = Handler(thread.looper)
    private val resolver = context.contentResolver
    private val marker = AtomicFile(File(directory, "revision.json"))
    private var registered = false
    private var legacyRevision: String? = null
    private val refresh = Runnable { publish() }
    private val observer = object : ContentObserver(handler) {
        override fun onChange(selfChange: Boolean) {
            legacyRevision = UUID.randomUUID().toString()
            handler.removeCallbacks(refresh)
            handler.postDelayed(refresh, 450)
        }
    }

    fun update() {
        handler.post {
            if (!registered) {
                registered = runCatching {
                    resolver.registerContentObserver(Uri.parse("content://" + MediaStore.AUTHORITY), true, observer)
                }.isSuccess
            }
            publish()
        }
    }

    private fun publish() {
        val root = StoragePermissionHelper.explorerRoot(context)
        if (root.isEmpty()) {
            marker.delete()
            File(directory, "names-v1.idx").delete()
            File(directory, "names-v1.idx.tmp").delete()
            return
        }
        val version = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
                val db = MediaStore.getVersion(context, volume)
                val generation = MediaStore.getGeneration(context, volume)
                "$db/$generation"
            } else {
                // Before API 30, combine the provider version with a change
                // observer and a cursor fingerprint. Never load all rows into Kotlin.
                val uri = MediaStore.Files.getContentUri("external")
                val projection = arrayOf("_id", "date_modified")
                val stamp = resolver.query(uri, projection, null, null, "date_modified DESC, _id DESC")?.use {
                    if (it.moveToFirst()) listOf(it.count, it.getLong(0), it.getLong(1)).joinToString("/") else "empty"
                } ?: error("MediaStore unavailable")
                listOf(MediaStore.getVersion(context), stamp, legacyRevision.orEmpty()).joinToString("/")
            }
        }.getOrElse { legacyRevision ?: UUID.randomUUID().toString().also { legacyRevision = it } }
        runCatching {
            directory.mkdirs()
            val data = JSONObject().put("Root", File(root).canonicalPath).put("Version", version)
            val stream = marker.startWrite()
            try {
                stream.write(data.toString().toByteArray(Charsets.UTF_8))
                marker.finishWrite(stream)
            } catch (e: Exception) {
                marker.failWrite(stream)
                throw e
            }
        }.onFailure { marker.delete() }
    }

    fun close() {
        handler.removeCallbacksAndMessages(null)
        handler.post {
            if (registered) runCatching { resolver.unregisterContentObserver(observer) }
            thread.quitSafely()
        }
    }
}
