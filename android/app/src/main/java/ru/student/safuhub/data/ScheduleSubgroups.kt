package ru.student.safuhub.data

import java.time.Instant
import ru.student.safuhub.core.RU

internal enum class SubgroupState { ORDINARY, UNSELECTED, MINE, OTHER }

internal data class SubgroupRow(val slot: LessonSlot, val state: SubgroupState, val choices: List<String>)

internal data class SubgroupBlock(val primary: SubgroupRow, val cards: List<SubgroupRow>, val stack: Boolean)

internal object ScheduleSubgroups {
    private data class Key(val subject: String, val start: Instant)

    internal fun key(value: String) = value.lowercase(RU).replace('ё', 'е').filter(Char::isLetterOrDigit)
    private fun lecture(kind: String) = key(kind).startsWith("лекц")
    private fun group(slot: LessonSlot) = Key(key(slot.lesson.subject), slot.start)
    private fun place(slot: LessonSlot) = key(slot.lesson.room) to key(slot.address)
    private fun identity(slot: LessonSlot) = listOf(slot.start, slot.end, slot.lesson.subject,
        slot.lesson.kind, key(slot.lesson.teacher), place(slot), slot.note)

    fun roster(events: List<RuzEvent>): Map<String, Map<String, String>> {
        val simultaneous = mutableMapOf<Key, MutableMap<String, String>>()
        for (event in events) {
            if (lecture(event.kind)) continue
            val subject = key(ScheduleCache.clean(event.subject).first)
            val teacher = key(event.teacher)
            if (subject.isEmpty() || teacher.isEmpty()) continue
            simultaneous.getOrPut(Key(subject, event.start)) { linkedMapOf() }
                .putIfAbsent(teacher, event.teacher)
        }
        val roster = mutableMapOf<String, MutableMap<String, String>>()
        for ((id, teachers) in simultaneous) {
            if (teachers.size <= 1) continue
            val known = roster.getOrPut(id.subject) { linkedMapOf() }
            teachers.forEach { (key, name) -> known.putIfAbsent(key, name) }
        }
        return roster
    }

    fun rows(slots: List<LessonSlot>, roster: Map<String, Map<String, String>>,
             choice: (String) -> String?): List<SubgroupRow> {
        val groups = slots.filterNot { lecture(it.lesson.kind) }.groupBy(::group)
        return slots.map { slot ->
            val id = group(slot)
            val local = groups[id].orEmpty()
            val locations = local.map { key(it.lesson.teacher) to place(it) }.toSet()
            val known = roster[id.subject].orEmpty()
            val selected = choice(slot.lesson.subject)?.let(::key)?.takeIf(String::isNotEmpty)
            if (id.subject.isEmpty() || lecture(slot.lesson.kind) ||
                (locations.size <= 1 && known.isEmpty() && selected == null)) {
                SubgroupRow(slot, SubgroupState.ORDINARY, emptyList())
            } else {
                val names = local.mapNotNull { item ->
                    val teacher = key(item.lesson.teacher)
                    if (teacher.isEmpty()) null else teacher to item.lesson.teacher
                }.toMap()
                val options = if (names.size > 1) names else known + names
                val teacher = key(slot.lesson.teacher)
                val state = when {
                    selected == null -> SubgroupState.UNSELECTED
                    teacher == selected -> SubgroupState.MINE
                    else -> SubgroupState.OTHER
                }
                SubgroupRow(slot, state, options.values.sorted())
            }
        }
    }

    fun blocks(rows: List<SubgroupRow>, onlyMine: Boolean): List<SubgroupBlock> {
        val alternatives = rows.filter { it.state != SubgroupState.ORDINARY }.groupBy { group(it.slot) }
        val emitted = mutableSetOf<Key>()
        return rows.mapNotNull { row ->
            if (row.state == SubgroupState.ORDINARY) return@mapNotNull SubgroupBlock(row, emptyList(), false)
            val id = group(row.slot)
            if (!emitted.add(id)) return@mapNotNull null
            val candidates = alternatives[id].orEmpty().distinctBy { identity(it.slot) }
            val own = candidates.filter { it.state == SubgroupState.MINE }
            if (onlyMine && own.isEmpty() && row.state == SubgroupState.OTHER) return@mapNotNull null
            val primary = own.firstOrNull() ?: candidates.firstOrNull() ?: return@mapNotNull null
            val visible = if (onlyMine && own.isNotEmpty()) own else candidates
            val cards = if (primary.state == SubgroupState.MINE) visible.filterNot { it === primary } else visible
            SubgroupBlock(primary, cards, cards.isNotEmpty())
        }
    }

    fun personal(rows: List<SubgroupRow>): List<LessonSlot> {
        val own = rows.filter { it.state == SubgroupState.MINE }.groupBy { group(it.slot) }
        val emitted = mutableSetOf<Key>()
        return rows.mapNotNull { row ->
            when (row.state) {
                SubgroupState.ORDINARY -> row.slot
                SubgroupState.MINE -> {
                    val id = group(row.slot)
                    // Two rooms for the chosen teacher: do not advertise a guessed room.
                    val locations = own[id].orEmpty().map { place(it.slot) }.toSet()
                    if (locations.size == 1 && emitted.add(id)) row.slot else null
                }
                else -> null
            }
        }
    }
}
