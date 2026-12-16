package ru.student.safuhub

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import ru.student.safuhub.core.Defaults
import ru.student.safuhub.data.Lesson
import ru.student.safuhub.data.ScheduleData
import ru.student.safuhub.data.ScheduleStore
import ru.student.safuhub.data.SharedSchedule
import ru.student.safuhub.screens.schedule.ScheduleScreen
import ru.student.safuhub.screens.schedule.firstArrivalOrdinal
import ru.student.safuhub.ui.kit.LocalSheets
import ru.student.safuhub.ui.kit.SheetHost
import ru.student.safuhub.ui.theme.SafuTheme

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w393dp-h852dp-xxhdpi")
class ScheduleArrivalBadgeTest {
    @get:Rule val compose = createComposeRule()

    @Test fun badgeFollowsSelectedDayAndDisappearsOnEmptyDay() {
        Defaults.init(ApplicationProvider.getApplicationContext())
        val initial = SharedSchedule.load()
        SharedSchedule.save(ScheduleData(lessons = listOf(
            Lesson(subject = "Учебный пример 1", weekday = 1, pair = 2),
            Lesson(subject = "Учебный пример 2", weekday = 3, pair = 3),
        )))
        ScheduleStore.forceReload()
        try {
            compose.mainClock.autoAdvance = false
            compose.setContent {
                SafuTheme {
                    val host = remember { SheetHost() }
                    CompositionLocalProvider(LocalSheets provides host) { ScheduleScreen() }
                }
            }
            compose.mainClock.advanceTimeBy(1000)
            select("Пн")
            compose.onNodeWithText("Ко второй паре").assertIsDisplayed()
            compose.onRoot().captureRoboImage("build/shots/arrival_monday.png")
            select("Ср")
            compose.onNodeWithText("К третьей паре").assertIsDisplayed()
            compose.onNodeWithText("Ко второй паре").assertDoesNotExist()
            compose.onRoot().captureRoboImage("build/shots/arrival_wednesday.png")
            select("Чт")
            compose.onNodeWithText("Пар нет").assertIsDisplayed()
            compose.onNodeWithText("К третьей паре").assertDoesNotExist()
            compose.onRoot().captureRoboImage("build/shots/arrival_empty.png")
        } finally {
            SharedSchedule.save(initial)
            ScheduleStore.forceReload()
        }
    }

    @Test fun missingOrInvalidNumberDoesNotInventOrdinal() {
        assertEquals("Ко второй паре", firstArrivalOrdinal(2))
        assertEquals("К третьей паре", firstArrivalOrdinal(3))
        assertNull(firstArrivalOrdinal(null))
        assertNull(firstArrivalOrdinal(99))
    }

    private fun select(day: String) {
        compose.onNodeWithText(day).performClick()
        compose.mainClock.advanceTimeBy(1200)
        compose.waitForIdle()
    }
}
