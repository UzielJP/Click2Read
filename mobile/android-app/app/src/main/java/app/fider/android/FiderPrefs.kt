package app.fider.android

import android.content.Context
import org.json.JSONObject

/**
 * Preferencias locales privadas de Fider en Android:
 * - exitBehavior: "ask" (preguntar siempre), "background" (mantener en segundo plano),
 *   o "close" (cerrar completamente).
 */
object FiderPrefs {
    private const val PREFS_NAME = "click2read_prefs"
    private const val KEY_EXIT_BEHAVIOR = "exit_behavior"

    const val EXIT_ASK = "ask"
    const val EXIT_BACKGROUND = "background"
    const val EXIT_CLOSE = "close"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getLanguage(context: Context): String =
        prefs(context).getString("language", null)
            ?: if (java.util.Locale.getDefault().language == "en") "en" else "es"

    fun setLanguage(context: Context, language: String) {
        if (language == "en" || language == "es") {
            prefs(context).edit().putString("language", language).apply()
        }
    }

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

    fun toJson(context: Context): JSONObject {
        return JSONObject().apply {
            put("exitBehavior", getExitBehavior(context))
        }
    }
}
