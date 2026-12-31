package app.click2read.android

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.core.content.ContextCompat

/**
 * Gestiona el permiso de almacenamiento del explorador (Paso 7.3):
 * - Comprueba si MANAGE_EXTERNAL_STORAGE está concedido (Android 11+).
 * - Nunca pide el permiso sin pasar antes por la pantalla explicativa de la UI.
 * - Abrir archivos con el selector de Android es independiente de este permiso.
 */
object StoragePermissionHelper {

    fun hasAllFilesAccess(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE) ==
                PackageManager.PERMISSION_GRANTED
        }
    }

    fun explorerRoot(context: Context): String =
        if (hasAllFilesAccess(context)) Environment.getExternalStorageDirectory().absolutePath else ""

    fun buildAllFilesSettingsIntent(context: Context): Intent =
        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}"))
}
