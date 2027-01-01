package ru.student.safuhub.feature.titlepage

import java.io.OutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

internal object TitlePageDocx {
    private const val w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    private const val r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    private const val rel = "http://schemas.openxmlformats.org/package/2006/relationships"

    private fun escape(s: String): String = buildString {
        s.codePoints().forEachOrdered { c ->
            when (c) {
                '&'.code -> append("&amp;")
                '<'.code -> append("&lt;")
                '>'.code -> append("&gt;")
                '"'.code -> append("&quot;")
                9, 10, 13, in 0x20..0xD7FF, in 0xE000..0xFFFD, in 0x10000..0x10FFFF -> appendCodePoint(c)
            }
        }
    }
    private fun p(l: TitleLine): String {
        val align = if (l.alignment == TitleAlignment.CENTER) "center" else "left"
        val indent = if (l.alignment == TitleAlignment.RIGHT_BLOCK) """<w:ind w:left="4536"/>""" else ""
        val bold = if (l.bold) "<w:b/><w:bCs/>" else ""
        return """<w:p><w:pPr><w:spacing w:before="${l.before * 20}" w:after="${l.after * 20}" w:line="276" w:lineRule="auto"/>$indent<w:jc w:val="$align"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>$bold<w:sz w:val="${l.size * 2}"/><w:szCs w:val="${l.size * 2}"/></w:rPr><w:t xml:space="preserve">${escape(l.text)}</w:t></w:r></w:p>"""
    }
    fun write(draft: TitleDraft, output: OutputStream) {
        require(draft.problem == null)
        val document = """<w:document xmlns:w="$w" xmlns:r="$r"><w:body>${draft.lines.joinToString("") { p(it) }}<w:sectPr><w:footerReference w:type="first" r:id="rId1"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="567" w:bottom="1134" w:left="1701" w:header="709" w:footer="1000" w:gutter="0"/><w:titlePg/></w:sectPr></w:body></w:document>"""
        val types = """<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>"""
        val members = mapOf(
            "[Content_Types].xml" to types,
            "_rels/.rels" to """<Relationships xmlns="$rel"><Relationship Id="rId1" Type="$r/officeDocument" Target="word/document.xml"/></Relationships>""",
            "word/document.xml" to document,
            "word/_rels/document.xml.rels" to """<Relationships xmlns="$rel"><Relationship Id="rId1" Type="$r/footer" Target="footer1.xml"/></Relationships>""",
            "word/footer1.xml" to """<w:ftr xmlns:w="$w">${p(TitleLine(draft.footer))}</w:ftr>"""
        )
        ZipOutputStream(output).use { zip ->
            members.forEach { (name, xml) ->
                zip.putNextEntry(ZipEntry(name))
                zip.write("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""".toByteArray())
                zip.write(xml.toByteArray())
                zip.closeEntry()
            }
        }
    }
}
