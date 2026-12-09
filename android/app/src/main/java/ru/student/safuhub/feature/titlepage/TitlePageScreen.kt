package ru.student.safuhub.feature.titlepage

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import ru.student.safuhub.core.Defaults
import ru.student.safuhub.data.FileService
import ru.student.safuhub.data.HigherSchool
import ru.student.safuhub.data.ScheduleQuery
import ru.student.safuhub.data.ScheduleStore
import ru.student.safuhub.ui.kit.FormScreen
import ru.student.safuhub.ui.kit.FormSection
import ru.student.safuhub.ui.kit.Share
import ru.student.safuhub.ui.theme.Ios

@Composable
fun TitlePageScreen() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val errorColor = Ios.red
    var draft by remember { mutableStateOf(TitleDraft(student = Defaults.string("user.name").orEmpty(), group = Defaults.string("group").orEmpty())) }
    var preview by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf<File?>(null) }
    var issue by remember { mutableStateOf<String?>(null) }
    fun change(next: TitleDraft) { draft = next; saved = null; issue = null }
    fun export(pdf: Boolean) {
        if (busy) return
        val current = draft
        busy = true
        issue = null
        scope.launch {
            try {
                val file = withContext(Dispatchers.IO) { writeTitlePage(current, pdf) }
                if (draft == current) saved = file
            } catch (e: CancellationException) {
                throw e
            } catch (e: IllegalArgumentException) {
                if (draft == current) issue = e.message ?: "Сократи длинные поля."
            } catch (_: Exception) {
                if (draft == current) issue = "Не удалось сохранить файл."
            } finally {
                busy = false
            }
        }
    }

    BackHandler(enabled = preview) { preview = false }
    if (preview) {
        val layout = remember(draft) { runCatching { TitlePageLayout(draft) } }
        FormScreen("Предпросмотр A4") {
            if (layout.isSuccess) TitlePageSheet(layout.getOrThrow())
            else FormSection { text(layout.exceptionOrNull()?.message ?: "Не удалось открыть предпросмотр.", color = errorColor) }
            FormSection { button("Назад к настройкам", "pencil") { preview = false } }
        }
        return
    }

    val problem = draft.problem
    FormScreen("Титульный лист") {
        FormSection(footer = "Обрабатывается на телефоне. Перед сдачей сверь шаблон с методичкой преподавателя.") {
            link("Предпросмотр A4", "doc.text.magnifyingglass", subtitle = draft.kind.label) { preview = true }
        }

        FormSection("Работа") {
            picker("Вид", TitleKind.entries.map { it to it.label }, draft.kind, { change(draft.copy(kind = it)) })
            if (draft.kind.numbered) field("Номер работы", draft.number, { change(draft.copy(number = it.take(20))) }, KeyboardType.Number)
            field("Высшая школа / институт / колледж", draft.school, { change(draft.copy(school = it.take(260))) }, multiline = true)
            val schools = HigherSchool.all.map { it.full }.distinct()
            picker("Подразделение САФУ", schools.map { it to it }, draft.school, { change(draft.copy(school = it)) })
            if (draft.kind == TitleKind.PRACTICE) {
                field("Вид практики", draft.practiceKind, { change(draft.copy(practiceKind = it.take(200))) })
                field("Тип практики", draft.practiceType, { change(draft.copy(practiceType = it.take(200))) })
                field("Место прохождения практики", draft.practicePlace, { change(draft.copy(practicePlace = it.take(220))) }, multiline = true)
                field("Начало практики", draft.practiceFrom, { change(draft.copy(practiceFrom = it.take(60))) })
                field("Окончание практики", draft.practiceTo, { change(draft.copy(practiceTo = it.take(60))) })
            } else {
                field("Дисциплина", draft.discipline, { change(draft.copy(discipline = it.take(230))) })
                val subjects = ScheduleQuery.subjects(ScheduleStore.data)
                if (subjects.isNotEmpty()) {
                    picker("Из расписания", subjects.map { it to it }, draft.discipline, { change(draft.copy(discipline = it)) })
                }
                field("Тема", draft.topic, { change(draft.copy(topic = it.take(230))) }, multiline = true)
            }
        }
        FormSection("Обучающийся") {
            field("ФИО обучающегося", draft.student, { change(draft.copy(student = it.take(185))) })
            picker("Подпись", listOf(false to "Выполнил", true to "Выполнила"), draft.feminine, { change(draft.copy(feminine = it)) })
            field("Направление / специальность", draft.direction, { change(draft.copy(direction = it.take(185))) }, multiline = true)
            field("Курс", draft.course, { change(draft.copy(course = it.take(10))) }, KeyboardType.Number)
            field("Группа", draft.group, { change(draft.copy(group = it.take(60))) })
        }
        FormSection("Руководитель") {
            field("ФИО руководителя", draft.supervisor, { change(draft.copy(supervisor = it.take(185))) })
            field("Должность", draft.position, { change(draft.copy(position = it.take(185))) }, multiline = true)
        }
        FormSection("Город и год") {
            field("Город", draft.city, { change(draft.copy(city = it.take(65))) })
            field("Год", draft.year, { change(draft.copy(year = it.take(4))) }, KeyboardType.Number)
        }
        FormSection("Экспорт", footer = "Сохраняется во вкладке «Файлы» → «Отчёты».") {
            button("Сохранить Word", "doc.badge.plus", enabled = !busy && problem == null) { export(false) }
            button("Сохранить PDF", "doc.richtext", enabled = !busy && problem == null) { export(true) }
            if (busy) text("Сохраняю…")
            (issue ?: problem)?.let { text(it, color = errorColor) }
            saved?.let { file ->
                text("Готово: ${file.name}")
                button("Открыть файл", "eye") { Share.open(ctx, file) }
                button("Поделиться", "square.and.arrow.up") { Share.files(ctx, listOf(file)) }
            }
        }
    }
}

@Composable
internal fun TitlePageSheet(layout: TitlePageLayout) {
    Canvas(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 8.dp)
        .aspectRatio(TitlePageLayout.WIDTH.toFloat() / TitlePageLayout.HEIGHT)
        .clip(RoundedCornerShape(4.dp)).background(Color.White).testTag("title-page-a4")
        .semantics { contentDescription = "Предпросмотр титульного листа формата A4" }) {
        drawIntoCanvas { composeCanvas ->
            val native = composeCanvas.nativeCanvas
            val checkpoint = native.save()
            native.scale(size.width / TitlePageLayout.WIDTH, size.height / TitlePageLayout.HEIGHT)
            layout.draw(native)
            native.restoreToCount(checkpoint)
        }
    }
}

private fun writeTitlePage(draft: TitleDraft, pdf: Boolean): File {
    val layout = TitlePageLayout(draft)
    val dir = File(FileService.root, "Отчёты").apply { mkdirs() }
    val target = FileService.uniqueFile(dir, draft.filename + if (pdf) ".pdf" else ".docx")
    val tmp = File.createTempFile(".title-", ".part", dir)
    try {
        tmp.outputStream().use { if (pdf) layout.pdf(it) else TitlePageDocx.write(draft, it) }
        check(tmp.renameTo(target))
        return target
    } finally {
        tmp.delete()
    }
}
