package ru.student.safuhub.feature.iceberg

import android.content.Context
import android.net.Uri
import android.os.Build
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import ru.student.safuhub.data.FileService
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlin.coroutines.resume

internal data class IcebergImport(val name: String, val type: String, val types: List<Pair<String, String>>)
internal data class IcebergResult(val preview: String)
internal sealed interface IcebergExport {
    data class Saved(val file: File) : IcebergExport
    data object Site : IcebergExport
}

/** One short-lived, script-only browser. It never installs a native JavaScript interface. */
internal class IcebergEngine(context: Context, private val changed: (Boolean, String?) -> Unit) {
    private val app = context.applicationContext
    private var dead = false
    private var attached = false
    private var loadingGeneration = 0
    @Suppress("SetJavaScriptEnabled", "DEPRECATION")
    val view = WebView(context).apply {
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        isFocusable = false
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.allowFileAccessFromFileURLs = false
        settings.allowUniversalAccessFromFileURLs = false
        settings.javaScriptCanOpenWindowsAutomatically = false
        settings.setSupportMultipleWindows(false)
        settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.safeBrowsingEnabled = true
        if (Build.VERSION.SDK_INT >= 26) android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
                IcebergStatic.get(app, request)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                !request.isForMainFrame || !IcebergPolicy.document(request.url.toString())
            override fun onPageFinished(view: WebView, url: String) {
                if (dead || !IcebergPolicy.document(url)) return
                val generation = loadingGeneration
                view.evaluateJavascript("(function(){try{${IcebergScript.READY}}catch(_){return false}})()") { raw ->
                    if (!dead && generation == loadingGeneration) {
                        changed(raw == "true", if (raw == "true") null else "Движок Айсберга не загрузился.")
                    }
                }
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!dead && request.isForMainFrame) changed(false, "Не удалось загрузить Айсберг. Проверь интернет.")
            }
            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
                if (!dead && request.isForMainFrame) changed(false, "Айсберг временно недоступен.")
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                close()
                changed(false, "Android остановил движок. Нажми «Повторить».")
                return true
            }
        }
    }
    fun launch() {
        if (!dead && !attached) {
            attached = true
            loadingGeneration++
            view.loadUrl(IcebergPolicy.HOME)
        }
    }
    fun close() {
        if (dead) return
        dead = true
        view.stopLoading()
        (view.parent as? ViewGroup)?.removeView(view)
        view.destroy()
    }
    private suspend fun eval(script: String): Any? = suspendCancellableCoroutine { c ->
        if (dead || !IcebergPolicy.document(view.url.orEmpty())) {
            c.resume(null)
        } else {
            view.evaluateJavascript(script) { raw ->
                if (c.isActive) c.resume(raw?.let { runCatching { JSONTokener(it).nextValue() }.getOrNull() })
            }
        }
    }
    private suspend fun run(body: String, args: JSONObject = JSONObject(), time: Long = 25_000L): Any? {
        val key = JSONObject.quote("__arktikaIcebergResult_" + UUID.randomUUID().toString().replace("-", ""))
        val q = "window[$key]"
        val start = """
            (() => {
              if (location.origin !== 'https://arktika-app.ru' ||
                    (location.pathname !== '/antiplagiat/' && location.pathname !== '/antiplagiat/index.html') ||
                    location.search || (location.hash && location.hash !== '#sto')) return false;
              const args = $args;
              $q = null;
              (async () => {$body})().then(value => $q = {ok:true,value},
                  () => $q = {ok:false});
              return true;
            })()
        """.trimIndent()
        try {
            return withTimeout(time) {
                if (eval(start) != true) throw IOException("Движок Айсберга недоступен")
                var response: JSONObject? = null
                while (response == null) {
                    if (dead) throw IOException("Движок закрыт")
                    response = eval("JSON.stringify($q)")?.let {
                        (it as? String)?.takeIf { s -> s.startsWith("{") }?.let(::JSONObject)
                    }
                    if (response == null) delay(70)
                }
                if (!response.optBoolean("ok")) throw IOException("Не получилось обработать документ")
                response.opt("value")
            }
        } finally {
            if (!dead) view.evaluateJavascript("delete $q;", null)
        }
    }
    suspend fun pick(uri: Uri): IcebergImport {
        val name = withContext(Dispatchers.IO) { FileService.displayName(app, uri).take(140) }
        val mime = withContext(Dispatchers.IO) { app.contentResolver.getType(uri) }
        val isPdf = name.endsWith(".pdf", true) || mime == IcebergPolicy.PDF
        if (!isPdf && !name.endsWith(".docx", true) && mime != IcebergPolicy.DOCX)
            throw IOException("Выбери документ DOCX или PDF.")
        val input = withContext(Dispatchers.IO) { app.contentResolver.openInputStream(uri) }
            ?: throw IOException("Не удалось прочитать файл.")
        var total = 0
        try {
            run(IcebergScript.BEGIN)
            val buffer = ByteArray(IcebergPolicy.CHUNK)
            while (true) {
                val n = withContext(Dispatchers.IO) {
                    var offset = 0
                    while (offset < buffer.size) {
                        val count = input.read(buffer, offset, buffer.size - offset)
                        if (count < 0) break
                        if (count == 0) throw IOException("Не удалось прочитать файл.")
                        offset += count
                    }
                    offset
                }
                if (n == 0) break
                if (total == 0 && !IcebergPolicy.hasMagic(buffer.copyOf(minOf(n, 5)), isPdf))
                    throw IOException("Файл не похож на DOCX или PDF.")
                total += n
                if (total > IcebergPolicy.INPUT_LIMIT) throw IOException("Размер файла больше 24 МБ.")
                val chunk = withContext(Dispatchers.Default) { Base64.encodeToString(buffer, 0, n, Base64.NO_WRAP) }
                run(IcebergScript.APPEND, JSONObject().put("chunk", chunk))
            }
            if (total == 0) throw IOException("Документ пустой.")
            val suffix = if (isPdf) ".pdf" else ".docx"
            val safeName = if (name.endsWith(suffix, true)) name else name + suffix
            val response = run(IcebergScript.PICK, JSONObject().put("name", safeName)
                .put("mime", if (isPdf) IcebergPolicy.PDF else IcebergPolicy.DOCX), 300_000L) as? JSONObject
                ?: throw IOException("Не удалось распознать документ.")
            if (!response.optBoolean("ready"))
                throw IOException(response.optString("error").take(250).ifBlank { "Не удалось распознать документ." })
            val types = response.optJSONArray("options").toTypes()
            val type = response.optString("selected")
            if (types.none { it.first == type }) throw IOException("Не удалось определить вид работы.")
            return IcebergImport(safeName, type, types)
        } finally {
            withContext(NonCancellable + Dispatchers.IO) { runCatching { input.close() } }
            if (!dead) view.evaluateJavascript("delete window.__arktikaIcebergChunks;", null)
        }
    }
    suspend fun format(kind: String): IcebergResult {
        val response = run(IcebergScript.FORMAT, JSONObject().put("kind", kind), 300_000L) as? JSONObject
            ?: throw IOException("Оформление не получилось.")
        if (!response.optBoolean("ok"))
            throw IOException(response.optString("error").take(250).ifBlank { "Оформление не получилось." })
        return IcebergResult(response.optString("text").take(8000))
    }
    /** Returns false when the website must authorize document export. */
    suspend fun printPdf(context: Context): Boolean {
        val meta = run(IcebergScript.META) as? JSONObject ?: throw IOException("Не удалось получить документ.")
        if (meta.optBoolean("locked")) return false
        val size = meta.optInt("size")
        if (size !in 1..IcebergPolicy.OUTPUT_LIMIT) throw IOException("Размер готового файла не поддерживается.")
        val name = IcebergPolicy.outputName(meta.optString("name"))
        IcebergPdfPrint.open(context, name, size) { start, length ->
            run(IcebergScript.EXPORT, JSONObject().put("start", start).put("length", length)) as? String
                ?: throw IOException("Не удалось прочитать готовый файл.")
        }
        return true
    }

    suspend fun save(): IcebergExport {
        val meta = run(IcebergScript.META) as? JSONObject ?: throw IOException("Не удалось получить документ.")
        if (meta.optBoolean("locked")) return IcebergExport.Site
        val size = meta.optInt("size")
        if (size !in 1..IcebergPolicy.OUTPUT_LIMIT) throw IOException("Размер готового файла не поддерживается.")
        val name = IcebergPolicy.outputName(meta.optString("name"))
        val dir = withContext(Dispatchers.IO) { File(FileService.root, "Загрузки").apply { mkdirs() } }
        val temp = withContext(Dispatchers.IO) { File.createTempFile(".iceberg-", ".part", dir) }
        try {
            for (start in 0 until size step IcebergPolicy.CHUNK) {
                val length = minOf(IcebergPolicy.CHUNK, size - start)
                val encoded = run(IcebergScript.EXPORT, JSONObject().put("start", start).put("length", length)) as? String
                    ?: throw IOException("Не удалось прочитать готовый файл.")
                withContext(Dispatchers.IO) {
                    val bytes = Base64.decode(encoded, Base64.DEFAULT)
                    if (bytes.size != length || start == 0 && !IcebergPolicy.hasMagic(bytes, false))
                        throw IOException("Проверка готового файла не прошла.")
                    temp.appendBytes(bytes)
                }
            }
            return withContext(Dispatchers.IO) {
                check(temp.length() == size.toLong())
                val out = FileService.uniqueFile(dir, name)
                if (!temp.renameTo(out)) throw IOException("Не удалось сохранить документ.")
                IcebergExport.Saved(out)
            }
        } finally {
            withContext(NonCancellable + Dispatchers.IO) { temp.delete() }
        }
    }
}
private fun JSONArray?.toTypes(): List<Pair<String, String>> = this?.let { json ->
    (0 until minOf(30, json.length())).mapNotNull { i ->
        val data = json.optJSONObject(i) ?: return@mapNotNull null
        val id = data.optString("id").take(40)
        val title = data.optString("title").take(90)
        if (id.isNotBlank() && title.isNotBlank()) id to title else null
    }
}.orEmpty()
