package ru.student.safuhub.feature.iceberg

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import okhttp3.Cache
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.TimeUnit

/** Read-only static engine transport. No cookies, redirects, analytics or document writes. */
internal object IcebergStatic {
    @Volatile private var client: OkHttpClient? = null
    private fun client(context: Context): OkHttpClient = client ?: synchronized(this) {
        client ?: OkHttpClient.Builder()
            .followRedirects(false).followSslRedirects(false)
            .callTimeout(25, TimeUnit.SECONDS)
            .cache(Cache(File(context.cacheDir, "iceberg-static-v1"), 64L * 1024 * 1024))
            .build().also { client = it }
    }
    private const val CSP = "default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; " +
        "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; " +
        "worker-src 'self' blob:; connect-src https://arktika-app.ru/antiplagiat/; " +
        "frame-src https://arktika-app.ru/antiplagiat/ blob: about:; " +
        "form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'"

    fun get(context: Context, request: WebResourceRequest, printRenderer: Boolean = false): WebResourceResponse {
        val raw = request.url.toString()
        val allowed = if (printRenderer) IcebergPolicy.allowPrint(raw, request.method, request.isForMainFrame)
            else IcebergPolicy.allow(raw, request.method, request.isForMainFrame)
        if (!allowed) return error(403, "Blocked")
        return try {
            val response = client(context).newCall(Request.Builder().url(raw.substringBefore('#')).build()).execute()
            val body = response.body
            if (!response.isSuccessful || body == null || body.contentLength() > 45L * 1024 * 1024) {
                response.close()
                error(503, "Unavailable")
            } else {
                val ct = body.contentType()
                val path = request.url.path.orEmpty()
                val mime = when {
                    path.endsWith(".mjs") || path.endsWith(".js") -> "text/javascript"
                    path.endsWith(".wasm") -> "application/wasm"
                    request.isForMainFrame || path.endsWith(".html") -> "text/html"
                    else -> ct?.let { "${it.type}/${it.subtype}" } ?: "application/octet-stream"
                }
                val encoding = if (mime.startsWith("text/")) ct?.charset(Charsets.UTF_8)?.name() ?: "UTF-8" else null
                val headers = mutableMapOf("X-Content-Type-Options" to "nosniff")
                if (request.isForMainFrame) {
                    headers["Content-Security-Policy"] = if (printRenderer) {
                        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; " +
                            "img-src data: blob:; font-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
                    } else CSP
                    headers["Referrer-Policy"] = "no-referrer"
                }
                // WebView owns and closes the stream; closing it also closes the OkHttp body.
                WebResourceResponse(mime, encoding, 200, "OK", headers, body.byteStream())
            }
        } catch (_: Exception) {
            error(503, "Unavailable")
        }
    }
    private fun error(status: Int, reason: String) =
        WebResourceResponse("text/plain", "UTF-8", status, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))
}
