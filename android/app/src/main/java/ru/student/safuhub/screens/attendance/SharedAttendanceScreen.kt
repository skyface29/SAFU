package ru.student.safuhub.screens.attendance

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.LifecycleEventObserver
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import ru.student.safuhub.feature.attendance.*
import ru.student.safuhub.feature.web.CustomTabs
import ru.student.safuhub.ui.design.Haptics
import ru.student.safuhub.ui.kit.FormColumn
import ru.student.safuhub.ui.kit.FormSection
import ru.student.safuhub.ui.kit.LocalPushed
import ru.student.safuhub.ui.kit.Pressable
import ru.student.safuhub.ui.kit.Screen
import ru.student.safuhub.ui.kit.Share
import ru.student.safuhub.ui.theme.Brand
import ru.student.safuhub.ui.theme.Ios
import ru.student.safuhub.ui.theme.LocalDark
import java.time.Instant

@Composable
internal fun SharedAttendanceScreen(
    preferred: Instant?, subject: String?, onLocal: () -> Unit,
    repository: JournalRepository = remember { JournalRepository() },
) {
    val ctx = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val dark = LocalDark.current
    val secondary = Ios.secondaryLabel
    val warning = Ios.red
    var linkedCode by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var role by remember { mutableStateOf("Староста") }
    var snapshot by remember { mutableStateOf<JournalSnapshot?>(null) }
    var chosen by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf<Map<String, JournalMark>>(emptyMap()) }
    var base by remember { mutableStateOf<Map<String, JournalMark>>(emptyMap()) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var conflict by remember { mutableStateOf(false) }
    var deck by remember { mutableStateOf(false) }
    var loaded by remember { mutableStateOf(false) }
    val unsaved = draft != base

    fun choose(value: JournalLesson?) {
        chosen = value?.key
        draft = value?.let { snapshot?.draft(it) }.orEmpty()
        base = draft
        conflict = false
    }

    fun load(raw: String = linkedCode, replace: Boolean = false) {
        if (busy || deck || raw.isEmpty()) return
        val previous = snapshot
        val pending = draft != base && !replace
        busy = true
        error = null
        scope.launch {
            try {
                val next = repository.load(raw, preferred)
                val same = next.items.firstOrNull { it.key == chosen }
                val exact = preferred?.atZone(java.time.ZoneId.of("Europe/Moscow"))?.toLocalDate()?.toString()
                snapshot = next
                linkedCode = raw
                code = ""
                if (previous == null) withContext(Dispatchers.IO) { JournalLink.store(ctx, raw, role) }
                if (pending) {
                    val old = previous?.items?.firstOrNull { it.key == chosen }
                    conflict = conflict || same == null || old?.saved != same.saved || previous?.meta != next.meta
                    if (conflict) error = "Сайт обновился. Черновик сохранён на экране; сравни отметки перед повтором."
                } else {
                    choose(same ?: next.items.firstOrNull { it.day == exact && it.subject == subject }
                        ?: next.items.firstOrNull())
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = (e as? JournalError)?.message ?: "Не удалось обновить общий журнал. Попробуй ещё раз."
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(Unit) {
        if (!loaded) {
            loaded = true
            withContext(Dispatchers.IO) { JournalLink.load(ctx) }?.let {
                linkedCode = it.first
                role = it.second
                load(it.first)
            }
        }
    }

    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME && snapshot != null) load()
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }

    fun openFullJournal() = CustomTabs.open(ctx, JournalRepository.SITE, dark)

    Screen("Отметки", large = !LocalPushed.current) {
        FormColumn {
            val group = snapshot
            FormSection("Общий журнал", footer = "Это тот же журнал, что на сайте. Отметки отправляются только кнопкой сохранения.") {
                button("Полный журнал и настройки группы", "list.bullet.rectangle", enabled = !busy && !deck) { openFullJournal() }
                button("Локальные отметки", "iphone", enabled = !busy && !deck, onClick = {
                    if (draft == base) onLocal()
                    else ru.student.safuhub.ui.kit.Dialogs.confirm("Уйти без сохранения?", "Черновик не отправлен на сайт.", "Выйти", action = onLocal)
                })
                if (busy) text("Синхронизация…", secondary)
                error?.let { text(it, warning) }
            }
            if (group == null) {
                FormSection("Подключение", footer = "Код из раздела «Группа» в полном журнале. Он не передаётся браузеру автоматически.") {
                    if (linkedCode.isNotEmpty()) {
                        button("Повторить загрузку", "arrow.clockwise", enabled = !busy) { load() }
                        button("Отвязать код", destructive = true, enabled = !busy) {
                            linkedCode = ""; error = null; scope.launch(Dispatchers.IO) { JournalLink.clear(ctx) }
                        }
                    } else {
                        raw {
                            OutlinedTextField(code, { code = it.take(160) }, singleLine = true,
                                label = { Text("Код группы") }, enabled = !busy,
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp))
                        }
                        picker("Роль", roles.map { it to it }, role, { role = it })
                        button("Подключить группу", "link", enabled = !busy && JournalCrypto.normalize(code).length == 15) {
                            load(JournalCrypto.normalize(code))
                        }
                    }
                }
            } else {
                val lesson = group.items.firstOrNull { it.key == chosen }
                FormSection(group.name, footer = "Показываются последние занятия и выбранная пара из расписания.") {
                    button("Обновить с сайта", "arrow.clockwise", enabled = !busy && !deck) { load() }
                    if (conflict) button("Принять версию сайта", "arrow.counterclockwise", destructive = true, enabled = !busy) {
                        ru.student.safuhub.ui.kit.Dialogs.confirm("Заменить черновик?", "Несохранённые изменения будут сброшены.", "Обновить") { load(replace = true) }
                    }
                    if (group.items.isEmpty()) text("Нет пар в общем журнале. Пару можно создать в полном журнале.", secondary)
                    else raw {
                        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(8.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            group.items.take(240).forEach { item ->
                                val on = item.key == chosen
                                Pressable({
                                    if (!busy && !deck) {
                                        if (!unsaved && !conflict) choose(item)
                                        else ru.student.safuhub.ui.kit.Dialogs.confirm("Перейти к другой паре?", "Черновик этой пары будет сброшен.", "Перейти") {
                                            choose(item)
                                        }
                                    }
                                }) {
                                    Column(Modifier.width(146.dp).clip(RoundedCornerShape(14.dp))
                                        .background(if (on) Brand.color.copy(alpha = .18f) else Ios.label.copy(alpha = .06f)).padding(8.dp)) {
                                        Text("${item.day.drop(5)} · ${item.t}", style = MaterialTheme.typography.labelMedium, color = Ios.secondaryLabel)
                                        Text(item.subject.ifBlank { "Пара" }, color = Ios.label, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    }
                                }
                            }
                        }
                    }
                }
                if (lesson != null) {
                    val people = group.roster
                    val editable = !busy && !conflict
                    val count = draft.values.count { it == JournalMark.PRESENT || it == JournalMark.LATE }
                    FormSection(lesson.subject.ifBlank { "Пара" }, footer = lesson.saved?.get("by")?.field()?.takeIf { it.isNotBlank() }?.let { "Отметил: $it" }) {
                        text("$count / ${people.size} на паре", secondary)
                        button("Перекличка свайпами", "hand.draw", enabled = editable && people.any { it.id !in draft && group.subgroup(lesson)?.contains(it.id) != false }) { deck = true }
                        button("Остальные были", "checkmark", enabled = editable) {
                            val sub = group.subgroup(lesson)
                            draft = draft + people.filter { it.id !in draft && (sub == null || it.id in sub) }.associate { it.id to JournalMark.PRESENT }
                        }
                        button("Поделиться черновиком", "square.and.arrow.up", enabled = !busy && draft.isNotEmpty()) {
                            val report = buildString {
                                appendLine("${lesson.subject} · ${lesson.day} ${lesson.t}")
                                JournalMark.entries.forEach { m ->
                                    val names = people.filter { draft[it.id] == m }.joinToString(", ") { it.name }
                                    if (names.isNotEmpty()) appendLine("${m.title}: $names")
                                }
                            }
                            Share.text(ctx, report.trim())
                        }
                        button("Сохранить на сайт", "icloud.and.arrow.up", enabled = editable &&
                            (unsaved || lesson.saved == null && draft.isNotEmpty())) {
                            val submittedDraft = draft
                            busy = true; error = null
                            scope.launch {
                                try {
                                    snapshot = repository.save(group, lesson, submittedDraft, role)
                                    base = submittedDraft
                                    draft = submittedDraft
                                    Haptics.success()
                                } catch (e: CancellationException) {
                                    throw e
                                } catch (e: JournalConflict) {
                                    error = e.message; conflict = true
                                } catch (e: JournalUnconfirmed) {
                                    error = e.message; conflict = true
                                } catch (e: Exception) {
                                    error = (e as? JournalError)?.message ?: "Не удалось сохранить отметки. Черновик не потерян."
                                } finally { busy = false }
                            }
                        }
                    }
                    FormSection("Список группы") {
                        people.forEach { person ->
                            raw {
                                JournalPersonRow(person.name, draft[person.id], editable) { m ->
                                    draft = if (draft[person.id] == m) draft - person.id else draft + (person.id to m)
                                }
                            }
                        }
                    }
                    if (deck) {
                        val sub = group.subgroup(lesson)
                        SwipeJournalDialog(people.filter { sub == null || it.id in sub }, draft,
                            onChange = { draft = it }, onDismiss = { deck = false })
                    }
                }
                FormSection {
                    button("Отключить общий журнал", "link", destructive = true, enabled = !busy && !deck) {
                        ru.student.safuhub.ui.kit.Dialogs.confirm("Отключить общий журнал?", "Записи на сайте не изменятся.", "Отключить") {
                            snapshot = null; linkedCode = ""; chosen = null; draft = emptyMap(); base = emptyMap()
                            conflict = false; error = null
                            scope.launch(Dispatchers.IO) { JournalLink.clear(ctx) }
                        }
                    }
                }
            }
        }
    }
}

private val roles = listOf("Староста", "Зам старосты", "Куратор")

@Composable
private fun JournalPersonRow(name: String, status: JournalMark?, editable: Boolean, onMark: (JournalMark) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 7.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(name, color = Ios.label, fontWeight = FontWeight.Medium)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            JournalMark.entries.forEach { mark ->
                FilterChip(selected = status == mark, enabled = editable, onClick = { onMark(mark) },
                    label = {
                        Text(mark.symbol, modifier = Modifier.testTag("attendance.mark.${mark.wire}"))
                    },
                    modifier = Modifier.widthIn(min = 44.dp).semantics { contentDescription = mark.title },
                )
            }
        }
    }
}

private data class JournalStep(val person: JournalPerson, val previous: JournalMark?)

@Composable
internal fun SwipeJournalDialog(
    people: List<JournalPerson>, draft: Map<String, JournalMark>,
    onChange: (Map<String, JournalMark>) -> Unit, onDismiss: () -> Unit,
) {
    val queue = remember { people.filter { it.id !in draft } }
    var history by remember { mutableStateOf(emptyList<JournalStep>()) }
    var workingDraft by remember { mutableStateOf(draft) }
    val change by rememberUpdatedState(onChange)
    val person = queue.getOrNull(history.size)
    var dx by remember(person) { mutableFloatStateOf(0f) }
    var dy by remember(person) { mutableFloatStateOf(0f) }
    val rotate by animateFloatAsState((dx / 25).coerceIn(-13f, 13f), label = "card rotation")

    fun mark(mark: JournalMark) {
        val student = queue.getOrNull(history.size) ?: return
        history = history + JournalStep(student, workingDraft[student.id])
        workingDraft = workingDraft + (student.id to mark)
        change(workingDraft)
        Haptics.tap()
    }

    AlertDialog(onDismissRequest = onDismiss, title = { Text("Перекличка") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("${history.size} из ${queue.size} · изменения пока в черновике", color = Ios.secondaryLabel)
                if (person != null) {
                    Surface(color = Brand.color.copy(alpha = .11f), shape = RoundedCornerShape(20.dp),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 116.dp)
                            .testTag("attendance.swipe.card")
                            .graphicsLayer { translationX = dx * .4f; translationY = dy * .3f; rotationZ = rotate }
                            .pointerInput(person.id) {
                                val velocity = VelocityTracker()
                                detectDragGestures(
                                    onDragStart = { velocity.resetTracking(); dx = 0f; dy = 0f },
                                    onDragCancel = { dx = 0f; dy = 0f },
                                    onDragEnd = {
                                        val speed = velocity.calculateVelocity()
                                        JournalSwipe.decide(dx / density, dy / density,
                                            (dx + speed.x * .18f) / density, (dy + speed.y * .18f) / density)?.let(::mark)
                                        dx = 0f; dy = 0f
                                    },
                                ) { change, delta ->
                                    change.consume()
                                    velocity.addPosition(change.uptimeMillis, change.position)
                                    dx += delta.x; dy += delta.y
                                }
                            }) {
                        Box(Modifier.fillMaxWidth().heightIn(min = 116.dp).padding(16.dp), contentAlignment = Alignment.Center) {
                            Text(person.name, style = MaterialTheme.typography.titleLarge)
                        }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        TextButton(onClick = { mark(JournalMark.ABSENT) }) { Text("← Не был") }
                        TextButton(onClick = { mark(JournalMark.PRESENT) }) { Text("Был →") }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        TextButton(onClick = { mark(JournalMark.EXCUSED) }) { Text("↑ Уваж.") }
                        TextButton(onClick = { mark(JournalMark.LATE) }) { Text("↓ Опоздал") }
                    }
                } else Text("Готово. Вернись к списку и сохрани отметки на сайт.")
            }
        },
        dismissButton = {
            TextButton(enabled = history.isNotEmpty(), onClick = {
                val step = history.lastOrNull() ?: return@TextButton
                history = history.dropLast(1)
                workingDraft = if (step.previous == null) workingDraft - step.person.id else workingDraft + (step.person.id to step.previous)
                change(workingDraft)
            }) { Text("Отменить отметку") }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("К списку") } })
}
