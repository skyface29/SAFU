package ru.student.safuhub

import org.junit.Assert.*
import org.junit.Test
import ru.student.safuhub.feature.iceberg.IcebergPolicy

class IcebergPolicyTest {
    private val site = "https://arktika-app.ru"
    @Test fun allowsOnlyTheFormatterAndItsStaticDependencies() {
        assertTrue(IcebergPolicy.allow("$site/antiplagiat/#sto", "GET", true))
        assertTrue(IcebergPolicy.allow("$site/antiplagiat/index.html#sto", "GET", true))
        assertTrue(IcebergPolicy.allow("$site/antiplagiat/format.js?v=d059fd70", "GET", false))
        assertTrue(IcebergPolicy.allow("$site/antiplagiat/vendor/pdfjs-6.5.438/pdf.worker.min.mjs", "GET", false))
        assertTrue(IcebergPolicy.allow("$site/antiplagiat/vendor/tesseract-7.0.0/lang/rus.traineddata.gz", "GET", false))
        assertFalse(IcebergPolicy.allow("$site/antiplagiat/format.js", "POST", false))
        assertFalse(IcebergPolicy.allow("$site/antiplagiat/format.js?q=document", "GET", false))
        assertFalse(IcebergPolicy.allow("$site/antiplagiat/check-count.js?v=f406f5c5", "GET", false))
        assertFalse(IcebergPolicy.allow("$site/pulse.js", "GET", false))
        assertFalse(IcebergPolicy.allow("https://functions.yandexcloud.net/d4e43red8p3b1m9jftnf", "GET", false))
    }
    @Test fun rejectsCredentialsRedirectEntrypointsAndWeirdPaths() {
        listOf(
            "http://arktika-app.ru/antiplagiat/#sto", "https://arktika-app.ru:444/antiplagiat/#sto",
            "https://arktika-app.ru.evil.invalid/antiplagiat/#sto", "https://u@arktika-app.ru/antiplagiat/#sto",
            "$site/antiplagiat/#payment", "$site/antiplagiat/?probe=1", "$site/otmetki/",
            "$site/antiplagiat/%2e%2e/format.js", "file:///android_asset/format.js"
        ).forEach { assertFalse(it, IcebergPolicy.document(it)) }
    }
    @Test fun keepsLocalExportNameSafeAndValidatesInputMagic() {
        assertEquals("Работа (СТО САФУ).docx", IcebergPolicy.outputName("..."))
        assertEquals("a-b-c.docx", IcebergPolicy.outputName("a/b\\c.docx"))
        assertTrue(IcebergPolicy.hasMagic(byteArrayOf(80, 75, 3, 4), false))
        assertTrue(IcebergPolicy.hasMagic("%PDF-".toByteArray(), true))
        assertFalse(IcebergPolicy.hasMagic("hello".toByteArray(), false))
        assertFalse(IcebergPolicy.hasMagic(byteArrayOf(80, 75), false))
    }
}
