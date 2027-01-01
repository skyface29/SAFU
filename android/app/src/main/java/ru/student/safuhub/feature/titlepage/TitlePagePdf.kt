package ru.student.safuhub.feature.titlepage

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import java.io.OutputStream

/** One page layout shared by preview and PDF. Android uses its installed serif font. */
internal class TitlePageLayout(draft: TitleDraft) {
    private data class Line(val layout: StaticLayout, val x: Float, val y: Float)
    private val lines: List<Line>

    init {
        require(draft.problem == null) { draft.problem.orEmpty() }
        var y = 57f
        lines = buildList {
            draft.lines.forEach { line ->
                y += line.before
                val x = if (line.alignment == TitleAlignment.RIGHT_BLOCK) 312f else 85f
                val layout = layout(line, x)
                add(Line(layout, x, y))
                y += layout.height + line.after
            }
            require(y <= 758f) { "Текст не помещается на A4. Сократи длинные поля." }
            add(Line(layout(TitleLine(draft.footer), 85f), 85f, 768f))
        }
    }

    private fun layout(line: TitleLine, x: Float): StaticLayout {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.BLACK
            textSize = line.size.toFloat()
            typeface = Typeface.create("serif", if (line.bold) Typeface.BOLD else Typeface.NORMAL)
        }
        return StaticLayout.Builder.obtain(line.text, 0, line.text.length, paint, (WIDTH - x - 28).toInt())
            .setIncludePad(false)
            .setAlignment(if (line.alignment == TitleAlignment.CENTER) Layout.Alignment.ALIGN_CENTER else Layout.Alignment.ALIGN_NORMAL)
            .setLineSpacing(0f, 1.15f)
            .build()
    }

    fun draw(canvas: Canvas) {
        canvas.drawColor(Color.WHITE)
        lines.forEach {
            val checkpoint = canvas.save()
            canvas.translate(it.x, it.y)
            it.layout.draw(canvas)
            canvas.restoreToCount(checkpoint)
        }
    }

    fun pdf(output: OutputStream) {
        val pdf = PdfDocument()
        try {
            val page = pdf.startPage(PdfDocument.PageInfo.Builder(WIDTH, HEIGHT, 1).create())
            try { draw(page.canvas) } finally { pdf.finishPage(page) }
            pdf.writeTo(output)
        } finally {
            pdf.close()
        }
    }

    companion object {
        const val WIDTH = 595
        const val HEIGHT = 842
    }
}
