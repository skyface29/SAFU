package ru.student.safuhub

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import ru.student.safuhub.feature.weather.WeatherStatusRow
import ru.student.safuhub.ui.theme.SafuTheme

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class WeatherStatusTest {
    @get:Rule val compose = createComposeRule()

    @Test fun failedWeatherLoadStopsSpinnerAndCanBeRetried() {
        val loading = mutableStateOf(true)
        var retries = 0
        compose.mainClock.autoAdvance = false
        compose.setContent { SafuTheme { WeatherStatusRow(loading.value) { retries++ } } }
        compose.mainClock.advanceTimeBy(120)
        compose.onNodeWithText("Погода…").assertIsDisplayed()
        compose.runOnIdle { loading.value = false }
        compose.mainClock.advanceTimeBy(120)
        compose.onNodeWithText("Погода…").assertDoesNotExist()
        compose.onNodeWithText("Погода недоступна · повторить").performClick()
        compose.runOnIdle { assertEquals(1, retries) }
    }
}
