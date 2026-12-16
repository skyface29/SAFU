package ru.student.safuhub.feature.iceberg

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.io.IOException
import kotlin.coroutines.resume

/** Paginates a local copy of the already formatted DOCX and hands it to Android Print. */
internal class IcebergPdfPrint private constructor(context: Context) {
    private var dead = false
    private var launched = false
    @Suppress("SetJavaScriptEnabled", "DEPRECATION")
    private val renderer = WebView(context).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = false
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.allowFileAccessFromFileURLs = false
        settings.allowUniversalAccessFromFileURLs = false
        settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.javaScriptCanOpenWindowsAutomatically = false
        settings.setSupportMultipleWindows(false)
        android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
                IcebergStatic.get(context.applicationContext, request, printRenderer = true)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                true

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                close()
                return true
            }
        }
    }

    private suspend fun eval(script: String): String? = suspendCancellableCoroutine { continuation ->
        if (dead || renderer.url != IcebergPolicy.PRINT_PAGE) {
            continuation.resume(null)
        } else {
            renderer.evaluateJavascript(script) { result ->
                if (continuation.isActive) continuation.resume(result)
            }
        }
    }

    private suspend fun prepare(name: String, size: Int, chunk: suspend (Int, Int) -> String) =
        withTimeout(120_000L) {
            renderer.loadUrl(IcebergPolicy.PRINT_PAGE)
            withTimeout(25_000L) {
                while (eval(IcebergPdfScript.BEGIN) != "true") {
                    if (dead) throw IOException("Android остановил печать. Попробуй снова.")
                    delay(100)
                }
            }
            for (start in 0 until size step IcebergPolicy.CHUNK) {
                val length = minOf(IcebergPolicy.CHUNK, size - start)
                val encoded = chunk(start, length)
                if (encoded.length != ((length + 2) / 3) * 4 ||
                    eval(IcebergPdfScript.append(encoded, length)) != "true") {
                    throw IOException("Не удалось прочитать вёрстку для PDF.")
                }
            }
            if (eval(IcebergPdfScript.render(name, size)) != "true") {
                throw IOException("Не удалось подготовить страницы PDF.")
            }
            while (true) {
                when (eval(IcebergPdfScript.STATUS)) {
                    "1" -> break
                    "-1" -> throw IOException("Не удалось разбить документ на страницы PDF.")
                    else -> if (dead) throw IOException("Android остановил печать. Попробуй снова.")
                }
                delay(120)
            }
        }

    private fun startPrint(activity: Activity, name: String) {
        if (activity.isFinishing || activity.isDestroyed) throw IOException("Окно приложения закрылось.")
        val manager = activity.getSystemService(PrintManager::class.java)
            ?: throw IOException("Системная печать недоступна на этом устройстве.")
        val adapter = renderer.createPrintDocumentAdapter(name)
        val lifetimeAdapter = object : PrintDocumentAdapter() {
            override fun onStart() = adapter.onStart()

            override fun onLayout(
                oldAttributes: PrintAttributes, newAttributes: PrintAttributes,
                cancellationSignal: CancellationSignal, callback: LayoutResultCallback, extras: Bundle?
            ) = adapter.onLayout(oldAttributes, newAttributes, cancellationSignal, callback, extras)

            override fun onWrite(
                pages: Array<out PageRange>, destination: ParcelFileDescriptor,
                cancellationSignal: CancellationSignal, callback: WriteResultCallback
            ) = adapter.onWrite(pages, destination, cancellationSignal, callback)

            override fun onFinish() {
                try { adapter.onFinish() } finally { close() }
            }
        }
        val attributes = PrintAttributes.Builder()
            .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
            .build()
        manager.print(name, lifetimeAdapter, attributes)
        launched = true
    }

    private fun close() {
        if (dead) return
        dead = true
        renderer.stopLoading()
        renderer.destroy()
    }

    companion object {
        suspend fun open(context: Context, name: String, size: Int, chunk: suspend (Int, Int) -> String) {
            val activity = generateSequence(context) { (it as? ContextWrapper)?.baseContext }
                .filterIsInstance<Activity>().firstOrNull()
                ?: throw IOException("Не удалось открыть системное окно печати.")
            val job = IcebergPdfPrint(activity)
            try {
                job.prepare(name, size, chunk)
                job.startPrint(activity, name.removeSuffix(".docx"))
            } finally {
                if (!job.launched) job.close()
            }
        }
    }
}

/** Executed only in the isolated print renderer. Content never goes to a network request. */
internal object IcebergPdfScript {
    const val BEGIN = """
        (() => {
          if (typeof window.StoPrint?.render !== 'function') return false;
          window.__icebergPrint = {parts:[], size:0, status:0};
          return true;
        })()
    """

    fun append(encoded: String, length: Int): String = """
        (() => {
          const s = window.__icebergPrint;
          if (!s || s.status || s.parts.length >= 128) return false;
          const part = Uint8Array.from(atob(${JSONObject.quote(encoded)}), c => c.charCodeAt(0));
          if (part.byteLength !== $length || s.size + part.byteLength > ${IcebergPolicy.OUTPUT_LIMIT}) return false;
          s.size += part.byteLength;
          s.parts.push(part);
          return true;
        })()
    """

    fun render(name: String, total: Int): String = """
        (() => {
          const s = window.__icebergPrint;
          if (!s || s.size !== $total) return false;
          const blob = new Blob(s.parts, {type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
          s.parts = [];
          // Android's PrintManager opens the actual system controls. No in-page print buttons.
          const style = document.createElement('style');
          style.textContent = '@media print { #tools { display:none !important } }';
          document.head.append(style);
          Promise.resolve().then(() => StoPrint.render(blob, ${JSONObject.quote(name)})).then(
            () => { s.status = document.querySelector('#pages .pagedjs_page') ? 1 : -1; },
            () => { s.status = -1; }
          );
          return true;
        })()
    """

    const val STATUS = "window.__icebergPrint?.status ?? -1"
}
