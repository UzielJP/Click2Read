package app.click2read.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import java.io.File
import java.io.FileInputStream
import java.util.UUID
import java.util.zip.ZipFile

/**
 * Recibe uno o varios archivos sueltos vía ACTION_VIEW / ACTION_SEND / ACTION_SEND_MULTIPLE (content://)
 * sin requerir MANAGE_EXTERNAL_STORAGE ni exponer el resto del disco (Paso 4B-E y Paso 7.4).
 *
 * Copia cada recurso a una subcarpeta aislada en caché de solo lectura (hasta 512 MiB)
 * y purga automáticamente carpetas temporales viejas (> 2 h).
 */
object StandaloneIntentHandler {

    private const val MAX_STANDALONE_BYTES: Long = 512L * 1024L * 1024L // 512 MiB
    private const val STALE_CACHE_MS: Long = 15L * 60L * 1000L
    private val GENERIC_EXTS = setOf("", "bin", "dat", "tmp", "oct", "stream", "dms")
    private val FALLBACK_MIME_EXT = mapOf(
        "text/markdown" to "md",
        "text/x-markdown" to "md",
        "application/x-markdown" to "md",
        "text/csv" to "csv",
        "application/csv" to "csv",
        "application/json" to "json",
        "application/x-ipynb+json" to "ipynb",
        "application/javascript" to "js",
        "application/x-javascript" to "js",
        "application/typescript" to "ts",
        "text/javascript" to "js",
        "text/typescript" to "ts",
        "application/x-yaml" to "yml",
        "application/yaml" to "yml",
        "text/yaml" to "yml",
        "application/toml" to "toml",
        "application/x-sh" to "sh",
        "text/x-sh" to "sh",
        "text/x-python" to "py",
        "application/x-python-code" to "py",
        "text/x-go" to "go",
        "text/x-rust" to "rs",
        "text/x-c" to "c",
        "text/x-c++" to "cpp",
        "text/x-java-source" to "java",
        "application/sql" to "sql",
        "application/x-httpd-php" to "php",
        "application/x-tex" to "tex",
        "application/epub+zip" to "epub",
        "application/vnd.comicbook+zip" to "cbz",
        "application/vnd.comicbook-rar" to "cbr",
        "application/vnd.comicbook+7z" to "cb7",
        "application/x-cbz" to "cbz",
        "application/x-cbr" to "cbr",
        "application/x-cb7" to "cb7",
        "application/x-mspublisher" to "pub",
        "application/vnd.ms-publisher" to "pub",
        "application/vnd.oasis.opendocument.text" to "odt",
        "application/vnd.oasis.opendocument.spreadsheet" to "ods",
        "application/vnd.oasis.opendocument.presentation" to "odp",
        "application/vnd.sqlite3" to "sqlite",
        "application/x-sqlite3" to "sqlite",
        "model/gltf-binary" to "glb",
        "model/gltf+json" to "gltf",
        "model/stl" to "stl",
        "application/gpx+xml" to "gpx",
        "image/heic" to "heic",
        "image/heif" to "heif",
        "image/webp" to "webp",
        "image/tiff" to "tif",
        "application/photoshop" to "psd",
        "application/x-photoshop" to "psd",
        "application/rtf" to "rtf"
    )

    data class StagedStandalone(
        val isolatedDir: File,
        val fileName: String,
        val sizeBytes: Long
    )

    fun extractUris(intent: Intent?): List<Uri> {
        if (intent == null) return emptyList()
        return when (intent.action) {
            Intent.ACTION_VIEW -> listOfNotNull(intent.data)
            Intent.ACTION_SEND -> {
                @Suppress("DEPRECATION")
                listOfNotNull(intent.getParcelableExtra(Intent.EXTRA_STREAM))
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                @Suppress("DEPRECATION")
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) ?: emptyList()
            }
            else -> emptyList()
        }
    }

    fun isSendAction(intent: Intent?): Boolean {
        val a = intent?.action ?: return false
        return a == Intent.ACTION_SEND || a == Intent.ACTION_SEND_MULTIPLE
    }

    fun pruneOldCache(context: Context) {
        val base = File(context.cacheDir, "standalone")
        if (!base.isDirectory) return
        val cutoff = System.currentTimeMillis() - STALE_CACHE_MS
        base.listFiles()?.forEach { child ->
            if (child.lastModified() < cutoff) {
                try { child.deleteRecursively() } catch (_: Exception) {}
            }
        }
    }

    fun stageMultipleUrisReadOnly(context: Context, intent: Intent, uris: List<Uri>): List<StagedStandalone> {
        pruneOldCache(context)
        val out = mutableListOf<StagedStandalone>()
        for (u in uris.take(20)) {
            stageSingleUriReadOnly(context, intent, u)?.let { out.add(it) }
        }
        return out
    }

    fun stageSingleUriReadOnly(context: Context, intent: Intent, uri: Uri): StagedStandalone? {
        // Bloquear file:// que apunten al directorio privado de la app o /proc/ (H-4).
        if ("file".equals(uri.scheme, ignoreCase = true)) {
            val rawPath = uri.path ?: return null
            val canon = try { File(rawPath).canonicalPath } catch (_: Exception) { return null }
            val appDataCanon = try { File(context.applicationInfo.dataDir).canonicalPath } catch (_: Exception) { "" }
            val lower = canon.lowercase()
            if ((appDataCanon.isNotEmpty() && canon.startsWith(appDataCanon)) ||
                lower.startsWith("/data/data/") ||
                lower.startsWith("/data/user/") ||
                lower.startsWith("/proc/")
            ) {
                return null
            }
        }
        val flags = intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION
        if (flags != 0 && "content" == uri.scheme) {
            try {
                context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: SecurityException) {
            }
        }

        val safeName = sanitizeFileName(resolveDisplayName(context, intent, uri))
        val isolatedDir = File(File(context.cacheDir, "standalone"), UUID.randomUUID().toString()).apply {
            mkdirs()
        }
        val destFile = File(isolatedDir, safeName)

        var total = 0L
        try {
            context.contentResolver.openInputStream(uri)?.use { input ->
                destFile.outputStream().use { out ->
                    val buf = ByteArray(32 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        total += n
                        if (total > MAX_STANDALONE_BYTES) {
                            destFile.delete()
                            isolatedDir.deleteRecursively()
                            return null
                        }
                        out.write(buf, 0, n)
                    }
                }
            } ?: return null
        } catch (_: Exception) {
            try { isolatedDir.deleteRecursively() } catch (_: Exception) {}
            return null
        }

        var finalFile = destFile
        var finalName = safeName
        val curExt = if (safeName.contains('.')) safeName.substringAfterLast('.').lowercase() else ""
        if (!safeName.contains('.') || curExt in GENERIC_EXTS) {
            val detectedExt = sniffExtension(destFile)
            if (!detectedExt.isNullOrEmpty()) {
                val stem = if (safeName.contains('.') && curExt in GENERIC_EXTS) {
                    safeName.substringBeforeLast('.').ifBlank { "archivo-recibido" }
                } else {
                    safeName
                }
                val candName = sanitizeFileName(stem + detectedExt)
                val renamed = File(isolatedDir, candName)
                if (destFile.renameTo(renamed)) {
                    finalFile = renamed
                    finalName = candName
                }
            }
        }

        finalFile.setReadOnly()
        return StagedStandalone(isolatedDir, finalName, total)
    }

    private fun sniffExtension(file: File): String? {
        val head = ByteArray(64)
        val n = try {
            FileInputStream(file).use { it.read(head) }
        } catch (_: Exception) {
            return null
        }
        if (n < 4) return null

        fun startsWith(vararg bytes: Int): Boolean {
            if (n < bytes.size) return false
            for (i in bytes.indices) {
                if ((head[i].toInt() and 0xFF) != bytes[i]) return false
            }
            return true
        }

        val ascii5 = if (n >= 5) String(head, 0, 5, Charsets.ISO_8859_1) else ""
        val ascii4 = String(head, 0, 4, Charsets.ISO_8859_1)
        when {
            ascii5 == "%PDF-" -> return ".pdf"
            startsWith(0x52, 0x61, 0x72, 0x21, 0x1A, 0x07) -> return ".cbr"
            startsWith(0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C) -> return ".7z"
            n >= 16 && String(head, 0, 16, Charsets.ISO_8859_1) == "SQLite format 3\u0000" -> return ".sqlite"
            ascii4 == "glTF" -> return ".glb"
            ascii4 == "8BPS" -> return ".psd"
            startsWith(0x49, 0x49, 0x2A, 0x00) || startsWith(0x4D, 0x4D, 0x00, 0x2A) -> return ".tif"
            ascii5 == "{\\rtf" -> return ".rtf"
            startsWith(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A) -> return ".png"
            startsWith(0xFF, 0xD8, 0xFF) -> return ".jpg"
            n >= 6 && (String(head, 0, 6, Charsets.ISO_8859_1) == "GIF87a" || String(head, 0, 6, Charsets.ISO_8859_1) == "GIF89a") -> return ".gif"
            n >= 12 && ascii4 == "RIFF" && String(head, 8, 4, Charsets.ISO_8859_1) == "WEBP" -> return ".webp"
            n >= 3 && String(head, 0, 3, Charsets.ISO_8859_1) == "ID3" -> return ".mp3"
            ascii4 == "OggS" -> return ".ogg"
            ascii4 == "fLaC" -> return ".flac"
        }
        if (n >= 12 && String(head, 4, 4, Charsets.ISO_8859_1) == "ftyp") {
            val brand = String(head, 8, 4, Charsets.ISO_8859_1).lowercase()
            if (brand == "heic" || brand == "heix" || brand == "mif1" || brand == "hevc") {
                return ".heic"
            }
        }
        // Contenedor ZIP (EPUB, OOXML, ODF, APK, CBZ o ZIP genérico).
        if (startsWith(0x50, 0x4B, 0x03, 0x04)) {
            return sniffZipExtension(file)
        }
        // Contenedor binario OLE2 (Publisher .pub, PowerPoint .ppt, Excel .xls, Word .doc).
        if (startsWith(0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1)) {
            return sniffOle2Extension(file)
        }
        return sniffTextExtension(file)
    }

    private fun sniffTextExtension(file: File): String? {
        if (file.length() <= 0L || file.length() > 8L * 1024L * 1024L) return null
        val maxRead = minOf(file.length(), 4096L).toInt()
        val buf = ByteArray(maxRead)
        val n = try {
            FileInputStream(file).use { it.read(buf) }
        } catch (_: Exception) {
            return null
        }
        if (n <= 0) return null
        var ctrl = 0
        for (i in 0 until n) {
            val b = buf[i].toInt() and 0xFF
            if (b == 0) return null
            if (b < 32 && b != 9 && b != 10 && b != 13 && b != 12) ctrl++
        }
        if (ctrl * 10 >= n) return null
        val text = try {
            String(buf, 0, n, Charsets.UTF_8)
        } catch (_: Exception) {
            return null
        }
        val trimmed = text.trimStart()
        val lower = trimmed.lowercase()
        when {
            lower.startsWith("<svg") -> return ".svg"
            lower.startsWith("<!doctype html") || lower.startsWith("<html") -> return ".html"
            lower.startsWith("<?xml") -> return ".xml"
            (trimmed.startsWith("{") || trimmed.startsWith("[")) && trimmed.contains(":") -> return ".json"
        }
        if (trimmed.startsWith("---") || Regex("(?m)^#{1,6}\\s+\\S").containsMatchIn(text) || Regex("\\[[^\\]]+\\]\\([^)]+\\)").containsMatchIn(text)) {
            return ".md"
        }
        val lines = text.lines().filter { it.isNotBlank() }.take(5)
        if (lines.size >= 2 && lines[0].count { it == ',' } >= 2 && lines[1].count { it == ',' } == lines[0].count { it == ',' }) {
            return ".csv"
        }
        return ".txt"
    }

    private fun sniffZipExtension(file: File): String {
        val imgExts = setOf(".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif")
        return try {
            ZipFile(file).use { zf ->
                var hasManifest = false
                var hasDex = false
                var hasImages = false
                var hasWebOrOtherXml = false
                var scanned = 0
                val entries = zf.entries()
                while (entries.hasMoreElements() && scanned < 300) {
                    val en = entries.nextElement()
                    scanned++
                    val nm = en.name.replace('\\', '/')
                    val lower = nm.lowercase()
                    if (lower == "meta-inf/container.xml") return ".epub"
                    if (lower == "mimetype") {
                        val mt = try {
                            zf.getInputStream(en).use { ins ->
                                val b = ByteArray(256)
                                val r = ins.read(b)
                                if (r > 0) String(b, 0, r, Charsets.UTF_8).trim().lowercase() else ""
                            }
                        } catch (_: Exception) { "" }
                        when {
                            mt.contains("application/epub+zip") -> return ".epub"
                            mt.contains("opendocument.text") -> return ".odt"
                            mt.contains("opendocument.presentation") -> return ".odp"
                            mt.contains("opendocument.spreadsheet") -> return ".ods"
                        }
                    }
                    if (lower == "word/document.xml") return ".docx"
                    if (lower == "xl/workbook.xml") return ".xlsx"
                    if (lower == "ppt/presentation.xml") return ".pptx"
                    if (lower == "androidmanifest.xml") hasManifest = true
                    if (lower == "classes.dex") hasDex = true
                    if (hasManifest && hasDex) return ".apk"

                    if (!en.isDirectory && !lower.startsWith("__macosx/")) {
                        val base = lower.substringAfterLast('/')
                        if (!base.startsWith("._")) {
                            val dot = base.lastIndexOf('.')
                            val ext = if (dot >= 0) base.substring(dot) else ""
                            if (ext in imgExts) hasImages = true
                            else if (ext == ".html" || ext == ".htm" || ext == ".js" || (ext == ".xml" && base != "comicinfo.xml")) {
                                hasWebOrOtherXml = true
                            }
                        }
                    }
                }
                if (hasImages && !hasWebOrOtherXml) ".cbz" else ".zip"
            }
        } catch (_: Exception) {
            ".zip"
        }
    }

    private fun sniffOle2Extension(file: File): String {
        return try {
            val maxRead = minOf(file.length(), 512L * 1024L).toInt()
            val buf = ByteArray(maxRead)
            val got = FileInputStream(file).use { input ->
                var off = 0
                while (off < maxRead) {
                    val r = input.read(buf, off, maxRead - off)
                    if (r <= 0) break
                    off += r
                }
                off
            }
            if (got < 16) return ".doc"
            val s0 = String(buf, 0, got - (got % 2), Charsets.UTF_16LE)
            val s1 = if (got >= 3) String(buf, 1, (got - 1) - ((got - 1) % 2), Charsets.UTF_16LE) else ""
            when {
                s0.contains("Quill") || s1.contains("Quill") || s0.contains("Publisher") || s1.contains("Publisher") -> ".pub"
                s0.contains("PowerPoint Document") || s1.contains("PowerPoint Document") || s0.contains("Current User") || s1.contains("Current User") -> ".ppt"
                s0.contains("Workbook") || s1.contains("Workbook") || s0.contains("\u0000Book\u0000") || s1.contains("\u0000Book\u0000") -> ".xls"
                s0.contains("WordDocument") || s1.contains("WordDocument") -> ".doc"
                else -> ".doc"
            }
        } catch (_: Exception) {
            ".doc"
        }
    }

    fun copyStagedToDownloads(context: Context, cacheDirPath: String, fileName: String): String? {
        val standaloneBase = try {
            File(context.cacheDir, "standalone").canonicalFile
        } catch (_: Exception) {
            return null
        }
        val dirFile = try {
            File(cacheDirPath).canonicalFile
        } catch (_: Exception) {
            return null
        }
        // Impedir que JS pase una ruta arbitraria fuera de cacheDir/standalone (H-4).
        if (dirFile.parentFile != standaloneBase) {
            return null
        }
        val src = File(dirFile, sanitizeFileName(fileName))
        if (!src.isFile) return null
        val targetBase = if (StoragePermissionHelper.hasAllFilesAccess()) {
            File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Click2Read")
        } else {
            File(context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir, "Click2Read")
        }
        targetBase.mkdirs()
        var dst = File(targetBase, src.name)
        var n = 1
        while (dst.exists() && n < 100) {
            val dot = src.name.lastIndexOf('.')
            val cand = if (dot > 0) "${src.name.substring(0, dot)}-$n${src.name.substring(dot)}" else "${src.name}-$n"
            dst = File(targetBase, cand)
            n++
        }
        return try {
            src.copyTo(dst, overwrite = false)
            dst.absolutePath
        } catch (_: Exception) {
            null
        }
    }

    private fun resolveDisplayName(context: Context, intent: Intent, uri: Uri): String {
        var name: String? = null
        try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) {
                        val v = c.getString(idx)
                        if (!v.isNullOrBlank()) name = v
                    }
                }
            }
        } catch (_: Exception) {}
        if (name.isNullOrBlank()) {
            name = uri.lastPathSegment?.substringAfterLast('/') ?: "archivo-recibido"
        }
        val clean = name!!
        if (!clean.contains('.')) {
            val mime = (context.contentResolver.getType(uri) ?: intent.type)?.substringBefore(';')?.trim()?.lowercase()
            val ext = if (!mime.isNullOrBlank()) {
                FALLBACK_MIME_EXT[mime] ?: MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
            } else null
            if (!ext.isNullOrBlank()) {
                return "$clean.$ext"
            }
        }
        return clean
    }

    private fun sanitizeFileName(raw: String): String {
        val base = raw.substringAfterLast('/').substringAfterLast('\\').trim()
        val cleaned = base.replace(Regex("[\\x00-\\x1F:*?\"<>|]"), "_")
        if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") return "archivo"
        return cleaned
    }
}
