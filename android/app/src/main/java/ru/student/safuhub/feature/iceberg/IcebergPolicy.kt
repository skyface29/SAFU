package ru.student.safuhub.feature.iceberg

import java.net.URI

internal object IcebergPolicy {
    const val HOME = "https://arktika-app.ru/antiplagiat/#sto"
    const val PRINT_PAGE = "https://arktika-app.ru/antiplagiat/sto-print.html"
    const val DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    const val PDF = "application/pdf"
    const val INPUT_LIMIT = 24 * 1024 * 1024
    const val OUTPUT_LIMIT = 48 * 1024 * 1024
    const val CHUNK = 384 * 1024
    private const val ROOT = "/antiplagiat/"
    private val asset = Regex("[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,80}\\.(?:js|mjs|css|png|svg|ico|woff2|wasm|json|gz|bcmap|ttf)")
    private val vendor = Regex("vendor/(?:pdfjs-[0-9.]+|tesseract-[0-9.]+)/(?:[a-zA-Z0-9_-]+/){0,3}[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,120}\\.(?:js|mjs|wasm|gz|data|bcmap|ttf|pfb)")
    private val cacheKey = Regex("v=[0-9a-f]{1,16}")
    private fun origin(raw: String): URI? = runCatching { URI(raw) }.getOrNull()?.takeIf {
        it.scheme == "https" && it.host == "arktika-app.ru" && (it.port == -1 || it.port == 443) &&
            it.rawUserInfo == null
    }
    fun document(raw: String): Boolean {
        val uri = origin(raw) ?: return false
        return (uri.rawPath == ROOT || uri.rawPath == ROOT + "index.html") &&
            uri.rawQuery == null && uri.rawFragment in setOf(null, "sto")
    }
    fun allow(raw: String, method: String, mainFrame: Boolean): Boolean {
        if (method != "GET") return false
        if (mainFrame) return document(raw)
        val uri = origin(raw) ?: return false
        if (uri.rawFragment != null || uri.rawQuery?.let { !cacheKey.matches(it) } == true) return false
        if (!uri.rawPath.startsWith(ROOT)) return false
        val path = uri.rawPath.removePrefix(ROOT)
        if (path == "check-count.js" || path == "pulse.js") return false
        return path == "sto-print.html" || asset.matches(path) || vendor.matches(path)
    }
    private val printLibraries = setOf("vendor/jszip.min.js", "vendor/docx-preview.min.js", "vendor/paged.min.js")
    fun allowPrint(raw: String, method: String, mainFrame: Boolean): Boolean {
        if (method != "GET") return false
        if (mainFrame) return raw == PRINT_PAGE
        val uri = origin(raw) ?: return false
        if (uri.rawFragment != null || !uri.rawPath.startsWith(ROOT)) return false
        val path = uri.rawPath.removePrefix(ROOT)
        return (path == "sto-print.js" && (uri.rawQuery == null || cacheKey.matches(uri.rawQuery))) ||
            (path in printLibraries && uri.rawQuery == null)
    }
    fun outputName(value: String): String {
        val stem = value.substringBeforeLast('.', value).map {
            if (it.isISOControl() || it in "/\\:<>|?*\"") '-' else it
        }.joinToString("").trim().trim('.').take(100).trimEnd()
        return (stem.ifBlank { "Работа (СТО САФУ)" }) + ".docx"
    }
    fun hasMagic(bytes: ByteArray, pdf: Boolean): Boolean {
        val expected = if (pdf) byteArrayOf(37, 80, 68, 70, 45) else byteArrayOf(80, 75, 3, 4)
        return bytes.size >= expected.size && expected.indices.all { bytes[it] == expected[it] }
    }
}
