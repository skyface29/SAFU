package ru.student.safuhub

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import ru.student.safuhub.feature.beta.BetaDiagnostics
import ru.student.safuhub.feature.beta.BetaDiagnosticsScreen
import ru.student.safuhub.ui.theme.SafuTheme

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h800dp-xhdpi")
class BetaDiagnosticsScreenTest {
    @get:Rule val compose = createComposeRule()

    @After fun reset() {
        BetaDiagnostics.stop()
        BetaDiagnostics.clear()
    }

    @Test fun startMarkStopAndReview() {
        compose.setContent { SafuTheme { BetaDiagnosticsScreen() } }
        compose.onNodeWithText("Начать тест").performClick()
        compose.onNodeWithText("Отметить сбой").performClick()
        compose.onNodeWithText("Тестер отметил сбой", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Поделиться отчётом").assertDoesNotExist()
        compose.onNodeWithText("Завершить тест").performClick()
        compose.onNodeWithText("Поделиться отчётом").assertIsDisplayed()
        compose.onNodeWithText("Удалить отчёт").performClick()
        compose.onNodeWithText("Тестер отметил сбой", substring = true).assertDoesNotExist()
    }
}
