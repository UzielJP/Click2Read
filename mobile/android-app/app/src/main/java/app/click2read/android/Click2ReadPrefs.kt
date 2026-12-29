package app.click2read.android

import android.content.Context
import org.json.JSONObject

/**
 * Preferencias locales privadas de Click2Read en Android:
 * - exitBehavior: "ask" (preguntar siempre), "background" (mantener en segundo plano),
 *   o "close" (cerrar completamente).
 * - bgLoopAuthorized: consentimiento explícito del usuario para mostrar la notificación
 *   del motor local 127.0.0.1 cuando la app pasa a segundo plano o reproduce audio.
 */
object Click2ReadPrefs {
    private const val PREFS_NAME = "click2read_prefs"
    private const val KEY_EXIT_BEHAVIOR = "exit_behavior"
    private const val KEY_BG_LOOP_AUTH = "bg_loop_authorized"

    const val EXIT_ASK = "ask"
    const val EXIT_BACKGROUND = "background"
    const val EXIT_CLOSE = "close"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getExitBehavior(context: Context): String {
        val raw = prefs(context).getString(KEY_EXIT_BEHAVIOR, EXIT_ASK) ?: EXIT_ASK
        return when (raw) {
            EXIT_BACKGROUND, EXIT_CLOSE, EXIT_ASK -> raw
            else -> EXIT_ASK
        }
    }

    fun setExitBehavior(context: Context, mode: String) {
        val clean = when (mode) {
            EXIT_BACKGROUND, EXIT_CLOSE -> mode
            else -> EXIT_ASK
        }
        prefs(context).edit().putString(KEY_EXIT_BEHAVIOR, clean).apply()
    }

    fun isBgLoopAuthorized(context: Context): Boolean {
        return prefs(context).getBoolean(KEY_BG_LOOP_AUTH, false)
    }

    fun setBgLoopAuthorized(context: Context, authorized: Boolean) {
        prefs(context).edit().putBoolean(KEY_BG_LOOP_AUTH, authorized).apply()
    }

    fun toJson(context: Context, bgActive: Boolean): JSONObject {
        return JSONObject().apply {
            put("exitBehavior", getExitBehavior(context))
            put("bgLoopAuthorized", isBgLoopAuthorized(context))
            put("bgActive", bgActive)
        }
    }
}
