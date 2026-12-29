package app.fischglas.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Binder
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Servicio en primer plano que supervisa el motor Go empaquetado (libfischglas.so)
 * estrictamente en 127.0.0.1:
 * - Drena stdout/stderr del proceso Go en un hilo aparte (evita deadlock de pipe 64 KB).
 * - Configura GOMEMLIMIT=64MiB, GOGC=50, TMPDIR y HOME en almacenamiento privado de la app.
 * - Verifica /health con token antes de confiar en daemon.json y borra daemon.json obsoleto.
 * - Notifica a MainActivity en vivo cada vez que el motor cambia de puerto/token tras un reinicio.
 * - Compatible con Android 12–15 (START_NOT_STICKY, startForeground seguro y onTimeout API 35).
 */
class FischglasEngineService : Service() {

    companion object {
        const val CHANNEL_ID = "fischglas_engine_channel"
        const val NOTIFICATION_ID = 4101
        const val ACTION_ENABLE_BACKGROUND = "app.fischglas.android.ACTION_ENABLE_BACKGROUND"
        const val ACTION_DISABLE_BACKGROUND = "app.fischglas.android.ACTION_DISABLE_BACKGROUND"
        const val ACTION_STOP_AND_CLOSE = "app.fischglas.android.ACTION_STOP_AND_CLOSE"
        const val EXTRA_REASON = "reason"
    }

    data class EngineEndpoint(val port: Int, val token: String) {
        val baseUrl: String get() = "http://127.0.0.1:$port"
    }

    inner class LocalBinder : Binder() {
        fun service(): FischglasEngineService = this@FischglasEngineService
    }

    private val binder = LocalBinder()
    private val running = AtomicBoolean(false)
    private val bgAssetsSyncing = AtomicBoolean(false)
    private val restartLock = Object()
    @Volatile private var engineProcess: Process? = null
    @Volatile private var startingEngine: Boolean = false
    @Volatile private var foregroundActive: Boolean = false
    @Volatile private var currentEndpoint: EngineEndpoint? = null
    @Volatile private var lastRestartAtMs: Long = 0L
    @Volatile private var endpointListener: ((EngineEndpoint) -> Unit)? = null
    private var supervisorThread: Thread? = null
    private var watchdogThread: Thread? = null

    override fun onBind(intent: Intent?): IBinder = binder

    fun isForegroundActive(): Boolean = foregroundActive

    fun setEndpointListener(listener: ((EngineEndpoint) -> Unit)?) {
        endpointListener = listener
        currentEndpoint?.let { ep ->
            if (listener != null) listener(ep)
        }
    }

    override fun onCreate() {
        super.onCreate()
        StandaloneIntentHandler.pruneOldCache(this)
        createNotificationChannel()
        // Mientras la app está abierta y enlazada (bindService), NO promocionamos a foreground
        // ni mostramos notificación del loop 127.0.0.1. Solo se muestra si el usuario autorizó
        // expresamente mantener el motor en segundo plano o reproducción de audio.
        startSupervisor()
        startWatchdog()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_AND_CLOSE -> {
                stopEngineAndSelf()
                return START_NOT_STICKY
            }
            ACTION_DISABLE_BACKGROUND -> {
                demoteForegroundAndHideNotification()
                return START_NOT_STICKY
            }
            ACTION_ENABLE_BACKGROUND -> {
                if (SuisoPrefs.isBgLoopAuthorized(this)) {
                    val reason = intent.getStringExtra(EXTRA_REASON)
                        ?: "Motor local 127.0.0.1 activo en segundo plano (sin internet)"
                    promoteForegroundSafely(reason)
                    startSupervisor()
                } else {
                    demoteForegroundAndHideNotification()
                }
                return START_NOT_STICKY
            }
            else -> {
                startSupervisor()
                return START_NOT_STICKY
            }
        }
    }

    // Android 15 (API 35): evita RemoteServiceException si vence la cuota de dataSync.
    override fun onTimeout(startId: Int, fgsType: Int) {
        demoteForegroundAndHideNotification()
    }

    fun enableBackgroundForeground(reason: String) {
        if (!SuisoPrefs.isBgLoopAuthorized(this)) {
            demoteForegroundAndHideNotification()
            return
        }
        promoteForegroundSafely(reason)
    }

    fun demoteForegroundAndHideNotification() {
        foregroundActive = false
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
        }
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm?.cancel(NOTIFICATION_ID)
        } catch (_: Exception) {
        }
    }

    fun stopEngineAndSelf() {
        running.set(false)
        endpointListener = null
        LoopbackWebViewClient.clearMediaCookies()
        demoteForegroundAndHideNotification()
        try {
            engineProcess?.destroy()
        } catch (_: Exception) {
        }
        engineProcess = null
        currentEndpoint = null
        supervisorThread?.interrupt()
        supervisorThread = null
        watchdogThread?.interrupt()
        watchdogThread = null
        stopSelf()
    }

    private fun promoteForegroundSafely(text: String) {
        try {
            val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            } else {
                0
            }
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                buildNotification(text),
                fgsType
            )
            foregroundActive = true
        } catch (_: Exception) {
            foregroundActive = false
        }
    }

    fun getEndpoint(): EngineEndpoint? = currentEndpoint

    fun waitForEndpoint(timeoutMs: Long = 12000L): EngineEndpoint? {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            currentEndpoint?.let { ep ->
                if (probeHealth(ep)) return ep
            }
            readDaemonJson()?.let { ep ->
                if (probeHealth(ep)) {
                    publishEndpoint(ep)
                    return ep
                }
            }
            try {
                Thread.sleep(100L)
            } catch (_: InterruptedException) {
                break
            }
        }
        return currentEndpoint
    }

    /**
     * Comprueba salud del motor en 127.0.0.1; si murió o quedó congelado, fuerza
     * un reinicio limpio y espera el nuevo puerto/token.
     */
    fun ensureHealthyEndpoint(timeoutMs: Long = 8000L): EngineEndpoint? {
        currentEndpoint?.let { ep ->
            if (probeHealth(ep)) return ep
        }
        triggerRestart()
        return waitForEndpoint(timeoutMs)
    }

    fun triggerRestart() {
        synchronized(restartLock) {
            val now = System.currentTimeMillis()
            // Evitar que múltiples hilos concurrentes maten un proceso que está arrancando.
            if (startingEngine || (now - lastRestartAtMs < 3000L && engineProcess?.isAlive == true)) {
                return
            }
            lastRestartAtMs = now
            currentEndpoint = null
            try {
                engineProcess?.destroy()
            } catch (_: Exception) {
            }
            restartLock.notifyAll()
        }
        startSupervisor()
    }

    private fun publishEndpoint(ep: EngineEndpoint) {
        val prev = currentEndpoint
        currentEndpoint = ep
        if (prev == null || prev.port != ep.port || prev.token != ep.token) {
            endpointListener?.invoke(ep)
        }
    }

    private fun stateDir(): File {
        val dir = File(filesDir, "fischglas-state")
        if (!dir.exists()) {
            dir.mkdirs()
            dir.setReadable(true, true)
            dir.setWritable(true, true)
            dir.setExecutable(true, true)
        }
        return dir
    }

    private fun bundledPacksDir(): File = File(filesDir, "bundled-packs")

    private fun templateVendorDir(): File = File(filesDir, "template-vendor")

    private fun computeBundledPacksStamp(): String {
        return try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            val vCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                info.versionCode.toLong()
            }
            "${vCode}:${info.versionName ?: ""}:${info.lastUpdateTime}"
        } catch (_: Exception) {
            "v1"
        }
    }

    /**
     * Sincroniza de forma ultra-rápida solo los 5 archivos críticos de Web Workers/WASM
     * antes de arrancar libfischglas.so (~3 MB, sin escanear el ZIP con assets.list por archivo).
     * Los demás archivos de vendor y packs se sincronizan en segundo plano tras publicar el endpoint.
     */
    private fun syncCriticalWorkerVendorFast(): Pair<File, File> {
        val packsDir = bundledPacksDir().apply { mkdirs() }
        val vendorDir = templateVendorDir().apply { mkdirs() }
        val stamp = computeBundledPacksStamp()
        val stampFile = File(vendorDir, ".vendor-stamp")
        if (stampFile.isFile) {
            try {
                if (stampFile.readText().trim() == stamp) {
                    return Pair(packsDir, vendorDir)
                }
            } catch (_: Exception) {}
        }
        val criticalFiles = listOf(
            "pdf.worker.min.js",
            "worker-bundle.js",
            "libarchive.wasm",
            "libarchive.js",
            "sql-wasm.wasm"
        )
        val buf = ByteArray(64 * 1024)
        for (name in criticalFiles) {
            val dest = File(vendorDir, name)
            val tmp = File(vendorDir, "$name.tmp")
            try {
                assets.open("shared/vendor/$name").use { input ->
                    FileOutputStream(tmp).use { output ->
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            output.write(buf, 0, read)
                        }
                    }
                }
                if (!tmp.renameTo(dest)) {
                    dest.delete()
                    if (!tmp.renameTo(dest)) tmp.delete()
                }
            } catch (_: Exception) {
                try { tmp.delete() } catch (_: Exception) {}
            }
        }
        return Pair(packsDir, vendorDir)
    }

    /**
     * Sincroniza en segundo plano (prioridad baja, después de publicar /health)
     * el resto de template-vendor y assets/packs hacia filesDir/bundled-packs por subcarpeta.
     */
    private fun startBackgroundAssetSyncAsync() {
        if (!bgAssetsSyncing.compareAndSet(false, true)) return
        Thread({
            try {
                syncRemainingTemplateVendorFromApk()
                syncBundledPacksFromApkPerPack()
            } finally {
                bgAssetsSyncing.set(false)
            }
        }, "FischglasBgAssetSync").apply {
            priority = Thread.NORM_PRIORITY - 1
            isDaemon = true
            start()
        }
    }

    private fun syncRemainingTemplateVendorFromApk() {
        val targetDir = templateVendorDir().apply { mkdirs() }
        val stamp = computeBundledPacksStamp()
        val stampFile = File(targetDir, ".vendor-stamp")
        try {
            if (stampFile.isFile && stampFile.readText().trim() == stamp) return
            val topEntries = assets.list("shared/vendor") ?: return
            if (topEntries.isEmpty()) return
            val buf = ByteArray(64 * 1024)
            for (name in topEntries) {
                if (name.isEmpty() || name == "." || name == ".." || name.contains('/') || name.contains('\\') || name.contains('\u0000')) {
                    continue
                }
                val dest = File(targetDir, name)
                val tmp = File(targetDir, "$name.tmp")
                val childAsset = "shared/vendor/$name"
                try {
                    assets.open(childAsset).use { input ->
                        FileOutputStream(tmp).use { output ->
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                output.write(buf, 0, read)
                            }
                        }
                    }
                    if (!tmp.renameTo(dest)) {
                        dest.delete()
                        if (!tmp.renameTo(dest)) tmp.delete()
                    }
                } catch (_: IOException) {
                    try { tmp.delete() } catch (_: Exception) {}
                    // Si es subcarpeta, copiar recursivamente evitando assets.list por archivo.
                    val sub = try { assets.list(childAsset) } catch (_: Exception) { null }
                    if (sub != null && sub.isNotEmpty()) {
                        dest.mkdirs()
                        copyAssetTree(childAsset, dest)
                    }
                }
            }
            stampFile.writeText(stamp)
        } catch (_: Exception) {
            // Degradación limpia si no se pudo completar la copia en segundo plano.
        }
    }

    private fun syncBundledPacksFromApkPerPack() {
        val targetDir = bundledPacksDir().apply { mkdirs() }
        val stamp = computeBundledPacksStamp()
        val stampFile = File(targetDir, ".packs-stamp")
        try {
            if (stampFile.isFile && stampFile.readText().trim() == stamp) return
            val topEntries = assets.list("packs") ?: return
            if (topEntries.isEmpty()) return
            val stagingRoot = File(filesDir, "bundled-packs.staging")
            for (entry in topEntries) {
                if (!running.get()) return
                if (entry.isEmpty() || entry == "." || entry == ".." || entry.contains('/') || entry.contains('\\') || entry.contains('\u0000')) {
                    continue
                }
                val childAsset = "packs/$entry"
                val destItem = File(targetDir, entry)
                val stagingItem = File(stagingRoot, entry)
                if (stagingItem.exists()) stagingItem.deleteRecursively()

                var copiedAsFile = false
                try {
                    val buf = ByteArray(64 * 1024)
                    assets.open(childAsset).use { input ->
                        stagingRoot.mkdirs()
                        FileOutputStream(stagingItem).use { output ->
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                output.write(buf, 0, read)
                            }
                        }
                    }
                    copiedAsFile = true
                } catch (_: IOException) {
                    try { stagingItem.delete() } catch (_: Exception) {}
                }

                if (!copiedAsFile) {
                    stagingItem.mkdirs()
                    copyAssetTree(childAsset, stagingItem)
                }

                val backupItem = File(filesDir, "bundled-packs.old-$entry")
                if (backupItem.exists()) backupItem.deleteRecursively()
                var hadOld = false
                if (destItem.exists()) {
                    hadOld = destItem.renameTo(backupItem)
                    if (!hadOld) destItem.deleteRecursively()
                }
                if (!stagingItem.renameTo(destItem)) {
                    if (hadOld) backupItem.renameTo(destItem)
                    stagingItem.deleteRecursively()
                } else if (backupItem.exists()) {
                    backupItem.deleteRecursively()
                }
            }
            if (stagingRoot.exists()) stagingRoot.deleteRecursively()
            stampFile.writeText(stamp)
        } catch (_: Exception) {
            // Si falla la extracción de fondo, el motor Go sigue operando limpio.
        }
    }

    private fun copyAssetTree(assetPath: String, destDir: File) {
        val children = assets.list(assetPath) ?: return
        val buf = ByteArray(64 * 1024)
        for (name in children) {
            if (name.isEmpty() || name == "." || name == ".." || name.contains('/') || name.contains('\\') || name.contains('\u0000')) {
                continue
            }
            val childAsset = "$assetPath/$name"
            val childDest = File(destDir, name)
            try {
                // Intentar abrir primero como archivo evita llamar assets.list() sobre cada hoja.
                assets.open(childAsset).use { input ->
                    childDest.parentFile?.mkdirs()
                    FileOutputStream(childDest).use { output ->
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            output.write(buf, 0, read)
                        }
                    }
                }
            } catch (_: IOException) {
                val sub = try { assets.list(childAsset) } catch (_: Exception) { null }
                if (sub != null && sub.isNotEmpty()) {
                    childDest.mkdirs()
                    copyAssetTree(childAsset, childDest)
                }
            }
        }
    }

    private fun daemonJsonFile(): File = File(stateDir(), "daemon.json")

    private fun readDaemonJson(): EngineEndpoint? {
        val f = daemonJsonFile()
        if (!f.exists()) return null
        return try {
            val obj = JSONObject(f.readText())
            val port = obj.optInt("port", 0)
            val token = obj.optString("token", "")
            if (port in 1..65535 && token.isNotEmpty()) EngineEndpoint(port, token) else null
        } catch (_: Exception) {
            null
        }
    }

    private fun probeHealth(ep: EngineEndpoint): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("${ep.baseUrl}/health").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("X-Suiso-Token", ep.token)
                setRequestProperty("X-Fischglas-Token", ep.token)
                connectTimeout = 1500
                readTimeout = 2000
                useCaches = false
            }
            conn.responseCode == 200
        } catch (_: Exception) {
            false
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }

    private fun startSupervisor() {
        if (!running.compareAndSet(false, true)) return
        supervisorThread = Thread({
            var backoffMs = 350L
            while (running.get()) {
                val primaryBin = File(applicationInfo.nativeLibraryDir, "libclick2read.so")
        val bin = if (primaryBin.exists()) primaryBin else File(applicationInfo.nativeLibraryDir, "libfischglas.so")
                if (!bin.exists()) {
                    try { Thread.sleep(2000L) } catch (_: InterruptedException) { break }
                    continue
                }
                startingEngine = true
                val sDir = stateDir()
                val tmpDir = File(cacheDir, "go-tmp").apply { mkdirs() }
                val (bundledDir, vendorDir) = syncCriticalWorkerVendorFast()

                // Si quedó un daemon.json de un proceso muerto por OOM/SIGKILL, borrarlo
                // antes de relanzar para jamás entregar un puerto muerto al WebView.
                val existing = readDaemonJson()
                if (existing != null && !probeHealth(existing)) {
                    try { daemonJsonFile().delete() } catch (_: Exception) {}
                }

                var drainThread: Thread? = null
                try {
                    val pb = ProcessBuilder(bin.absolutePath, "daemon")
                        .directory(sDir)
                        .redirectErrorStream(true)
                    val env = pb.environment()
                    env["CLICK2READ_DIR"] = sDir.absolutePath
        env["SUISO_DIR"] = sDir.absolutePath
                    env["FISCHGLAS_DIR"] = sDir.absolutePath
                    env["CLICK2SITE_DIR"] = sDir.absolutePath
                    env["SUISO_BUNDLED_PACKS_DIR"] = bundledDir.absolutePath
                    env["SUISO_TEMPLATE_VENDOR_DIR"] = vendorDir.absolutePath
                    env["TMPDIR"] = tmpDir.absolutePath
                    env["HOME"] = filesDir.absolutePath
                    env["XDG_CONFIG_HOME"] = filesDir.absolutePath
                    // Holgura de GC suficiente para OLE2/PUB, EPUB, CBZ y OOXML grandes sin thrashing.
                    env["GOMEMLIMIT"] = "192MiB"
                    env["GOGC"] = "75"

                    val proc = pb.start()
                    engineProcess = proc
                    backoffMs = 350L

                    // Drenar stdout/stderr en todo momento para evitar bloqueo del pipe (64 KB).
                    drainThread = Thread({
                        try {
                            BufferedReader(InputStreamReader(proc.inputStream)).use { br ->
                                while (br.readLine() != null) {
                                    // Descartar sin imprimir en Logcat (nunca filtrar rutas ni tokens).
                                }
                            }
                        } catch (_: Exception) {
                        }
                    }, "FischglasEngineDrain").apply {
                        isDaemon = true
                        start()
                    }

                    // Esperar publicación de daemon.json vivo verificando /health con token.
                    val readyDeadline = System.currentTimeMillis() + 10_000L
                    while (running.get() && proc.isAlive && System.currentTimeMillis() < readyDeadline) {
                        val ep = readDaemonJson()
                        if (ep != null && probeHealth(ep)) {
                            startingEngine = false
                            publishEndpoint(ep)
                            startBackgroundAssetSyncAsync()
                            break
                        }
                        Thread.sleep(60L)
                    }
                    startingEngine = false
                    proc.waitFor()
                } catch (_: InterruptedException) {
                    break
                } catch (_: Exception) {
                    // Reintento controlado con backoff acotado si el SO mató el proceso.
                } finally {
                    startingEngine = false
                    currentEndpoint = null
                    engineProcess = null
                    drainThread?.interrupt()
                }
                if (!running.get()) break
                synchronized(restartLock) {
                    try {
                        restartLock.wait(backoffMs)
                    } catch (_: InterruptedException) {
                        return@Thread
                    }
                }
                backoffMs = (backoffMs * 2L).coerceAtMost(8_000L)
            }
        }, "FischglasEngineSupervisor").apply {
            isDaemon = true
            start()
        }
    }

    private fun startWatchdog() {
        if (watchdogThread != null) return
        watchdogThread = Thread({
            while (running.get()) {
                try {
                    Thread.sleep(15_000L)
                } catch (_: InterruptedException) {
                    break
                }
                if (!running.get()) break
                val ep = currentEndpoint
                val proc = engineProcess
                if (ep != null && proc != null && proc.isAlive && !probeHealth(ep)) {
                    // El proceso quedó congelado o el socket murió: reiniciar limpio.
                    triggerRestart()
                }
            }
        }, "FischglasEngineWatchdog").apply {
            isDaemon = true
            start()
        }
    }

    override fun onDestroy() {
        running.set(false)
        endpointListener = null
        LoopbackWebViewClient.clearMediaCookies()
        try { engineProcess?.destroy() } catch (_: Exception) {}
        engineProcess = null
        supervisorThread?.interrupt()
        supervisorThread = null
        watchdogThread?.interrupt()
        watchdogThread = null
        currentEndpoint = null
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Motor local Click2Read",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Mantiene activo el explorador local y la reproducción en segundo plano."
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(text: String): Notification {
        val flagImmutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_IMMUTABLE
        } else {
            0
        }
        val openIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val openPending = PendingIntent.getActivity(
            this,
            101,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or flagImmutable
        )
        val stopIntent = Intent(this, FischglasEngineService::class.java).apply {
            action = ACTION_STOP_AND_CLOSE
        }
        val stopPending = PendingIntent.getService(
            this,
            102,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or flagImmutable
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentTitle("Click2Read · Motor local (127.0.0.1)")
            .setContentText(text)
            .setContentIntent(openPending)
            .addAction(0, "Cerrar motor", stopPending)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }
}
