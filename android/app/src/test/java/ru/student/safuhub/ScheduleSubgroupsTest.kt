package ru.student.safuhub

import org.junit.Assert.*
import org.junit.Test
import ru.student.safuhub.data.RuzEvent
import ru.student.safuhub.data.ScheduleData
import ru.student.safuhub.data.ScheduleEngine
import ru.student.safuhub.data.ScheduleSubgroups
import ru.student.safuhub.data.SubgroupState
import java.time.Instant

class ScheduleSubgroupsTest {
    private val first = Instant.parse("2026-12-10T07:10:00Z")
    private val second = first.plusSeconds(6600)
    private val monday = Instant.parse("2026-12-14T07:10:00Z")
    private val subject = "Физика"
    private val mine = "Петрова А. Б."
    private val other = "Петрова А. В."
    private fun event(time: Instant, teacher: String, room: String, kind: String = "Практика", name: String = subject) =
        RuzEvent(time, time.plusSeconds(5700), subject = name, kind = kind, room = room, teacher = teacher)

    private val fixtures = ScheduleData(source = 1, ruzGroupNumber = "151621",
        teacherPrefs = mapOf(subject to other),
        ruzEvents = listOf(event(first, other, "201"), event(first, mine, "202"),
            event(second, "Сидоров", "300", kind = "Лекция"),
            event(monday, other, "201")))

    @Test fun noChoiceShowsCollapsedFullDeckButLiveSkipsIt() {
        val rows = ScheduleEngine.subgroupRows(first, fixtures)
        assertEquals(SubgroupState.UNSELECTED, rows.first().state)
        assertEquals(listOf(mine, other), rows.first().choices)
        val block = ScheduleSubgroups.blocks(rows, onlyMine = true).first()
        assertTrue(block.stack)
        assertEquals(listOf(other, mine), block.cards.map { it.slot.lesson.teacher })
        assertEquals(listOf("Сидоров"), ScheduleEngine.activitySlots(first, fixtures).map { it.lesson.teacher })
    }

    @Test fun exactChoicePinsMineAndKeepsOtherCardsInShowAll() {
        val chosen = fixtures.withSubgroupChoice(subject, "петрова аб")
        val rows = ScheduleEngine.subgroupRows(first, chosen)
        val block = ScheduleSubgroups.blocks(rows, onlyMine = false).first()
        assertEquals(mine, block.primary.slot.lesson.teacher)
        assertEquals(listOf(other), block.cards.map { it.slot.lesson.teacher })
        assertFalse(ScheduleSubgroups.blocks(rows, onlyMine = true).first().stack)
        val next = ScheduleEngine.nowAndNext(first.minusSeconds(30), chosen, personalOnly = true).second!!
        assertEquals(mine, next.lesson.teacher)
        assertEquals(2, next.displayPair)
        assertTrue(ScheduleEngine.activitySlots(monday, chosen).isEmpty())
    }

    @Test fun groupChangeDoesNotInheritChoiceAndAmbiguousRoomIsNeverAdvertised() {
        val chosen = fixtures.withSubgroupChoice(subject, mine)
        assertNull(chosen.copy(ruzGroupNumber = "151622").subgroupChoice(subject))
        assertEquals(mine, chosen.copy(ruzGroupNumber = "151622").copy(ruzGroupNumber = "151621").subgroupChoice(subject))
        val rivalRoom = chosen.copy(ruzEvents = chosen.ruzEvents + event(first, mine, "789"))
        assertEquals(listOf("Сидоров"), ScheduleEngine.activitySlots(first, rivalRoom).map { it.lesson.teacher })
        assertNull(chosen.withSubgroupChoice(subject, null).subgroupChoice(subject))
    }
}
