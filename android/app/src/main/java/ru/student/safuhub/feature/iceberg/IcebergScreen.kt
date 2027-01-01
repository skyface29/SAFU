package ru.student.safuhub.feature.iceberg

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import ru.student.safuhub.ui.kit.FormScreen
import ru.student.safuhub.ui.kit.FormSection
import ru.student.safuhub.ui.kit.Share
import java.io.File

private data class IcebergUi(
    val loaded: Boolean = false,
    val progress: String? = "Загружаю движок Айсберга…",
    val message: String? = null,
    val source: IcebergImport? = null,
    val result: IcebergResult? = null,
    val saved: File? = null
)

@Composable
fun IcebergScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf(IcebergUi()) }
    var pendingDocument by remember { mutableStateOf<Uri?>(null) }
    var chooserOpen by remember { mutableStateOf(false) }
    var generation by remember { mutableIntStateOf(0) }
    val engine = remember(generation, context) {
        val current = generation
        IcebergEngine(context) { ready, error ->
            if (current == generation && (!state.loaded || !ready)) {
                state = state.copy(loaded = ready, progress = null, message = error)
            }
        }
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        chooserOpen = false
        if (uri != null) {
            // Some document providers return while the web engine is still starting.
            // Retain the picked URI and import once ready instead of silently dropping it.
            pendingDocument = uri
            state = state.copy(source = null, result = null, saved = null)
        }
    }
    LaunchedEffect(engine) {
        delay(30_000)
        if (!state.loaded && state.progress != null) {
            state = state.copy(progress = null, message = "Не удалось подготовить Айсберг. Нажми «Повторить».")
        }
    }
    LaunchedEffect(engine, state.loaded, pendingDocument) {
        val uri = pendingDocument ?: return@LaunchedEffect
        if (!state.loaded) return@LaunchedEffect
        state = state.copy(progress = "Читаю документ…", message = null)
        try {
            state = state.copy(source = engine.pick(uri))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            state = state.copy(message = e.message?.take(250) ?: "Не удалось открыть документ.")
        } finally {
            pendingDocument = null
            state = state.copy(progress = null)
        }
    }
    fun advanced() {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(IcebergPolicy.HOME)))
        } catch (_: ActivityNotFoundException) {
            state = state.copy(message = "На устройстве нет браузера для расширенных настроек.")
        }
    }
    fun format() {
        val source = state.source ?: return
        if (!state.loaded || state.progress != null) return
        state = state.copy(progress = "Оформляю по СТО…", message = null, result = null, saved = null)
        scope.launch {
            try {
                state = state.copy(result = engine.format(source.type))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (e: Exception) {
                state = state.copy(message = e.message?.take(250) ?: "Оформление не получилось.")
            } finally { state = state.copy(progress = null) }
        }
    }
    fun save() {
        if (!state.loaded || state.progress != null || state.result == null) return
        state = state.copy(progress = "Сохраняю DOCX…", message = null)
        scope.launch {
            try {
                when (val result = engine.save()) {
                    is IcebergExport.Saved -> state = state.copy(saved = result.file)
                    IcebergExport.Site -> state = state.copy(message = "Для этого документа открой сайт Айсберга: там проверяется доступ к скачиванию.")
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (e: Exception) {
                state = state.copy(message = e.message?.take(250) ?: "Не удалось сохранить DOCX.")
            } finally { state = state.copy(progress = null) }
        }
    }
    fun printPdf() {
        if (!state.loaded || state.progress != null || state.result == null) return
        state = state.copy(progress = "Готовлю страницы PDF…", message = null)
        scope.launch {
            try {
                if (!engine.printPdf(context)) {
                    state = state.copy(message = "Для экспорта этого документа открой сайт Айсберга: там проверяется доступ к скачиванию.")
                }
            } catch (_: kotlinx.coroutines.TimeoutCancellationException) {
                state = state.copy(message = "Подготовка PDF заняла слишком много времени. Попробуй сохранить DOCX.")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (e: Exception) {
                state = state.copy(message = e.message?.take(250) ?: "Не удалось открыть печать PDF.")
            } finally { state = state.copy(progress = null) }
        }
    }
    DisposableEffect(engine) { onDispose { engine.close() } }
    Box(Modifier.testTag("iceberg.native")) {
        key(engine) {
            AndroidView(factory = { engine.view.also { engine.launch() } }, modifier = Modifier.size(1.dp).alpha(0f))
        }
        FormScreen("Айсберг") {
            FormSection("Оформление по СТО", footer = "Работа обрабатывается на телефоне. Поддерживаются DOCX и PDF до 24 МБ.") {
                button(if (state.source == null) "Выбрать документ" else "Выбрать другой документ", "doc.badge.plus",
                    enabled = !chooserOpen && !(state.loaded && (state.progress != null || pendingDocument != null))) {
                    try {
                        chooserOpen = true
                        // Generic providers sometimes label DOCX as octet-stream. The engine
                        // still validates extension/MIME, file signatures and the size cap.
                        filePicker.launch(arrayOf("*/*"))
                    } catch (_: ActivityNotFoundException) {
                        chooserOpen = false
                        state = state.copy(message = "На устройстве нет приложения для выбора файлов.")
                    }
                }
                if (!state.loaded && pendingDocument != null) {
                    text(if (state.progress != null) "Документ выбран. Жду готовности Айсберга…" else "Документ выбран. Повтори загрузку Айсберга.")
                }
                state.source?.let { source ->
                    label(source.name, "doc.text")
                    picker("Вид работы", source.types, source.type, { kind ->
                        if (state.progress == null && kind != source.type) {
                            state = state.copy(source = source.copy(type = kind), result = null, saved = null, message = null)
                        }
                    })
                    button("Оформить", "checkmark.seal", enabled = state.loaded && state.progress == null) { format() }
                }
                state.progress?.let { text(it) }
                state.message?.let { text(it) }
                if (!state.loaded && state.progress == null) button("Повторить", "arrow.clockwise") {
                    state = IcebergUi()
                    generation++
                }
            }
            state.result?.let { result ->
                FormSection("Работа оформлена", footer = "В окне печати можно выбрать «Сохранить как PDF».") {
                    if (result.preview.isNotBlank()) text(result.preview)
                    else text("Готовый документ можно сохранить в DOCX или PDF.")
                    button("Сохранить PDF / печать", "printer", enabled = state.loaded && state.progress == null) { printPdf() }
                    val saved = state.saved
                    if (saved == null) button("Сохранить DOCX", "arrow.down.doc", enabled = state.progress == null) { save() }
                    else {
                        text("Сохранён в «Файлы» → «Загрузки».")
                        button("Поделиться DOCX", "square.and.arrow.up") {
                            try { Share.files(context, listOf(saved), IcebergPolicy.DOCX) }
                            catch (_: Exception) { state = state.copy(message = "Не удалось открыть меню отправки.") }
                        }
                    }
                }
            }
            FormSection("Расширенный режим", footer = "Откроется сайт Айсберга. Для дополнительных настроек выбери файл на сайте повторно.") {
                button("Дополнительные настройки", "gearshape", enabled = state.progress == null) { advanced() }
            }
        }
    }
}
