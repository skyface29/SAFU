package ru.student.safuhub

import androidx.compose.runtime.*
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import ru.student.safuhub.feature.attendance.*
import ru.student.safuhub.screens.attendance.SwipeJournalDialog
import ru.student.safuhub.ui.theme.SafuTheme
import java.io.File

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h800dp-xhdpi")
class SharedAttendanceScreenTest {
    @get:Rule val compose = createComposeRule()

    @Test fun swipeWritesDraftOnlyAndUndoReturnsTheCard() {
        var draft by mutableStateOf<Map<String, JournalMark>>(emptyMap())
        var shown by mutableStateOf(true)
        val students = listOf(JournalPerson("a", "Участник А", "synthetic"), JournalPerson("b", "Участник Б", "synthetic"))
        compose.setContent {
            SafuTheme { if (shown) SwipeJournalDialog(students, draft, { draft = it }, { shown = false }) }
        }
        fun shot(name: String) {
            val output = File("build/shots")
            output.mkdirs()
            compose.onAllNodes(isDialog()).onFirst().captureRoboImage(File(output, "$name.png").path)
        }
        compose.onNodeWithText("Участник А").assertIsDisplayed()
        shot("attendance-shared-rollcall-before")
        compose.onNodeWithTag("attendance.swipe.card").performTouchInput {
            swipe(Offset(width * .12f, height * .5f), Offset(width * .9f, height * .5f), 320)
        }
        compose.onNodeWithText("Участник Б").assertIsDisplayed()
        compose.runOnIdle { check(draft == mapOf("a" to JournalMark.PRESENT)) }
        shot("attendance-shared-rollcall-draft")
        compose.onNodeWithText("Отменить отметку").performClick()
        compose.onNodeWithText("Участник А").assertIsDisplayed()
        compose.runOnIdle { check(draft.isEmpty()) }
        compose.onNodeWithText("↓ Опоздал").performClick()
        compose.onNodeWithText("↑ Уваж.").performClick()
        compose.onNodeWithText("Готово. Вернись к списку и сохрани отметки на сайт.").assertIsDisplayed()
        shot("attendance-shared-rollcall-finished")
        compose.onNodeWithText("К списку").performClick()
        compose.runOnIdle { check(!shown && draft == mapOf("a" to JournalMark.LATE, "b" to JournalMark.EXCUSED)) }
    }
}
