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
import ru.student.safuhub.feature.fx.Celebration
import ru.student.safuhub.feature.fx.CelebrationCenter
import ru.student.safuhub.feature.fx.CelebrationOverlay
import ru.student.safuhub.ui.theme.SafuTheme

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h800dp-xhdpi")
class CelebrationCardTest {
    @get:Rule val compose = createComposeRule()

    @After fun reset() {
        CelebrationCenter.current.value = null
    }

    @Test fun dismissingCardDoesNotKillFireworks() {
        val effect = Celebration("Неделя закрыта!", "Свободен до понедельника",
            Celebration.Style.Fireworks(true), meta = "до пн")
        compose.mainClock.autoAdvance = false
        CelebrationCenter.current.value = effect
        compose.setContent { SafuTheme { CelebrationOverlay() } }
        compose.mainClock.advanceTimeBy(700)
        compose.onNodeWithText("до пн", useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithText("Неделя закрыта!").performClick()
        compose.mainClock.advanceTimeBy(700)
        compose.onNodeWithText("Неделя закрыта!", useUnmergedTree = true).assertDoesNotExist()
        org.junit.Assert.assertEquals(effect.id, CelebrationCenter.current.value?.id)
    }
}
