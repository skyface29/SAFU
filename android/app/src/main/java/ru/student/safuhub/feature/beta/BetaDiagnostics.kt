package ru.student.safuhub.feature.beta

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import ru.student.safuhub.App

// The recorder has no string payload API: URLs, messages, stack traces and user data
// cannot accidentally become part of a diagnostic event.
internal enum class BetaEvent(val label: String) {
    START("Тест начат"), STOP("Тест завершён"), BUG("Тестер отметил сбой"),
    UI_DELAY("Задержка интерфейса"), SCHEDULE_DELAY("Долго обновлялось расписание"),
    SCHEDULE_ERROR("Ошибка обновления расписания"), WEB_ERROR("Не открылась страница"),
    CRASH("Приложение аварийно завершилось")
}

internal data class BetaState(val active: Boolean = false, val lines: List<String> = emptyList())

internal object BetaDiagnostics {
    private const val LIMIT = 80
    private const val KEY = "last_report"
    private val current = MutableStateFlow(BetaState())
    val state = current.asStateFlow()
    @Volatile private var generation = 0L
    private var started = 0L
    private var storage: SharedPreferences? = null

    @Synchronized fun install(context: Context) {
        if (storage != null) return
        val prefs = context.getSharedPreferences("beta_diagnostics", Context.MODE_PRIVATE)
        storage = prefs
        current.value = BetaState(lines = prefs.getString(KEY, null).orEmpty().take(8192)
            .lineSequence().filter { it.isNotBlank() }.take(LIMIT).toList())
        val previous = Thread.getDefaultUncaughtExceptionHandler() ?: return
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                record(BetaEvent.CRASH, session = activeSession(), synchronous = true)
            } catch (_: Throwable) {
                // Diagnostics must not interrupt Android's normal crash handler.
            } finally {
                previous.uncaughtException(thread, error)
            }
        }
    }

    @Synchronized fun start() {
        if (current.value.active) return
        generation++
        started = SystemClock.elapsedRealtime()
        current.value = BetaState(active = true)
        record(BetaEvent.START)
    }

    @Synchronized fun stop() {
        if (!current.value.active) return
        record(BetaEvent.STOP)
        current.value = current.value.copy(active = false)
    }

    @Synchronized fun clear() {
        if (current.value.active) return
        current.value = BetaState()
        storage?.edit()?.remove(KEY)?.apply()
    }

    @Synchronized fun activeSession(): Long? = generation.takeIf { current.value.active }

    @Synchronized fun record(
        event: BetaEvent,
        durationMs: Long? = null,
        session: Long? = activeSession(),
        synchronous: Boolean = false
    ) {
        val old = current.value
        if (!old.active || session != generation) return
        val elapsed = (SystemClock.elapsedRealtime() - started).coerceAtLeast(0) / 1000
        val duration = durationMs?.let { " · ${it.coerceIn(0, 3_600_000)} мс" }.orEmpty()
        val line = "+${elapsed} с · ${event.label}$duration"
        if (event != BetaEvent.BUG && old.lines.lastOrNull() == line) return
        val lines = (old.lines + line).takeLast(LIMIT)
        val editor = storage?.edit()?.putString(KEY, lines.joinToString("\n"))
        if (synchronous) editor?.commit() else editor?.apply()
        current.value = old.copy(lines = lines)
    }

    fun report(lines: List<String>): String =
        "Арктика ${App.version} · Android API ${Build.VERSION.SDK_INT}\n\n" + lines.joinToString("\n")
}
