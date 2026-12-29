package app.click2read.android

import android.app.Activity
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * WebChromeClient con soporte real de pantalla completa para video HTML5 en WebView
 * y selector de archivos para controles de subida web.
 */
class FullscreenWebChromeClient(
    private val activity: Activity,
    private val onRequestFileChooser: ((ValueCallback<Array<Uri>>, Intent) -> Boolean)? = null
) : WebChromeClient() {

    private var customView: View? = null
    private var customViewCallback: CustomViewCallback? = null
    private var container: FrameLayout? = null
    private var savedOrientation: Int = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED

    override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
        if (view == null) {
            callback?.onCustomViewHidden()
            return
        }
        if (customView != null) {
            callback?.onCustomViewHidden()
            return
        }
        customView = view
        customViewCallback = callback
        savedOrientation = activity.requestedOrientation

        val decor = activity.window.decorView as? ViewGroup ?: return
        val frame = FrameLayout(activity).apply {
            setBackgroundColor(Color.BLACK)
            addView(
                view,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
        }
        container = frame
        decor.addView(
            frame,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        val controller = WindowInsetsControllerCompat(activity.window, frame)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())

        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR
    }

    override fun onHideCustomView() {
        val frame = container ?: return
        val decor = activity.window.decorView as? ViewGroup
        decor?.removeView(frame)
        container = null

        val cb = customViewCallback
        customViewCallback = null
        customView = null

        val controller = decor?.let { WindowInsetsControllerCompat(activity.window, it) }
        controller?.show(WindowInsetsCompat.Type.systemBars())
        activity.requestedOrientation = savedOrientation

        try {
            cb?.onCustomViewHidden()
        } catch (_: Exception) {
        }
    }

    override fun onShowFileChooser(
        webView: WebView?,
        filePathCallback: ValueCallback<Array<Uri>>?,
        fileChooserParams: FileChooserParams?
    ): Boolean {
        if (filePathCallback == null) return false
        val cb = onRequestFileChooser ?: return false
        val intent = try {
            fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
            }
        } catch (_: Exception) {
            Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
            }
        }
        return cb(filePathCallback, intent)
    }

    fun exitCustomView(): Boolean {
        if (customView == null) return false
        onHideCustomView()
        return true
    }
}
