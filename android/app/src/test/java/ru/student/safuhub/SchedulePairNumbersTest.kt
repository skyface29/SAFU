package ru.student.safuhub

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import ru.student.safuhub.core.Defaults
import ru.student.safuhub.data.Bells
import ru.student.safuhub.data.Lesson
import ru.student.safuhub.data.RuzEvent
import ru.student.safuhub.data.ScheduleData
import ru.student.safuhub.data.ScheduleEngine
import ru.student.safuhub.screens.schedule.SlotRow
import ru.student.safuhub.ui.theme.SafuTheme
import java.time.Instant

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h800dp-xhdpi")
class SchedulePairNumbersTest {
    @get:Rule val compose = createComposeRule()

    private val second = Instant.parse("2026-12-09T07:10:00Z") // 10:10 МСК
    private val fourth = Instant.parse("2026-12-09T11:30:00Z") // 14:30 МСК
    private val custom = Instant.parse("2026-12-09T10:00:00Z") // 13:00 МСК, вне звонков

    private fun event(time: Instant) = RuzEvent(time, time.plusSeconds(5_700),
        subject = "Математика", kind = "Лекция")

    @Test fun skippedAndNonstandardRuzSlotsDoNotChangeBellLabels() {
        val data = ScheduleData(source = 1, ruzInstitution = 3,
            ruzEvents = listOf(event(second), event(custom), event(fourth)))
        val slots = ScheduleEngine.slots(second, data)
        assertEquals(listOf("2-я пара", null, "4-я пара"), slots.map { it.pairCaption })
        assertNull(Bells.confirmedPair(custom))
    }

    @Test fun collegeWithoutVerifiedBellScheduleDoesNotInventNumber() {
        val data = ScheduleData(source = 1, ruzInstitution = 3, ruzEvents = listOf(event(second)))
        assertEquals(2, ScheduleEngine.slots(second, data).single().displayPair)
        assertNull(ScheduleEngine.slots(second, data.copy(ruzInstitution = 1036)).single().displayPair)
        assertEquals(2, ScheduleEngine.slots(second, data).single().displayPair)
    }

    @Test fun manualScheduleKeepsTheExplicitNumber() {
        val data = ScheduleData(lessons = listOf(Lesson(subject = "Физика",
            weekday = ScheduleEngine.weekday(second), pair = 3)))
        assertEquals("3-я пара", ScheduleEngine.slots(second, data).single().pairCaption)
    }

    @Test fun compactScheduleRowShowsSecondWhenItIsFirstVisible() {
        val data = ScheduleData(source = 1, ruzEvents = listOf(event(second)))
        val slot = ScheduleEngine.slots(second, data).single()
        Defaults.set("schedule.compact", true)
        try {
            compose.setContent { SafuTheme { SlotRow(slot, onMap = {}) } }
            compose.onNodeWithText("2-я пара").assertIsDisplayed()
            compose.onNodeWithText("1-я пара").assertDoesNotExist()
        } finally {
            Defaults.remove("schedule.compact")
        }
    }
}
