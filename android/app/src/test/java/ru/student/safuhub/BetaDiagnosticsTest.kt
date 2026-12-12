package ru.student.safuhub

import android.app.Application
import android.content.Context
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import ru.student.safuhub.feature.beta.BetaDiagnostics
import ru.student.safuhub.feature.beta.BetaEvent

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class BetaDiagnosticsTest {
    @Test fun optInBoundsResetAndLocalPersistence() {
        val app = RuntimeEnvironment.getApplication()
        val recorder = BetaDiagnostics
        val prefs = app.getSharedPreferences("beta_diagnostics", Context.MODE_PRIVATE)
        recorder.install(app)
        recorder.clear()

        recorder.record(BetaEvent.WEB_ERROR)
        assertTrue(recorder.state.value.lines.isEmpty())
        assertNull(recorder.activeSession())

        recorder.start()
        val oldSession = recorder.activeSession()
        assertNotNull(oldSession)
        recorder.record(BetaEvent.UI_DELAY, 278)
        assertTrue(recorder.state.value.lines.last().endsWith("278 мс"))
        repeat(90) { recorder.record(BetaEvent.BUG) }
        assertEquals(80, recorder.state.value.lines.size)
        recorder.stop()
        val saved = recorder.state.value.lines
        assertTrue(saved.last().contains("Тест завершён"))
        recorder.record(BetaEvent.CRASH, session = oldSession)
        assertEquals(saved, recorder.state.value.lines)
        assertEquals(saved.joinToString("\n"), prefs.getString("last_report", null))

        recorder.start()
        assertNotEquals(oldSession, recorder.activeSession())
        recorder.record(BetaEvent.SCHEDULE_ERROR, session = oldSession)
        assertEquals(1, recorder.state.value.lines.size)
        recorder.stop()
        recorder.clear()
        assertTrue(recorder.state.value.lines.isEmpty())
        assertNull(prefs.getString("last_report", null))
    }
}
