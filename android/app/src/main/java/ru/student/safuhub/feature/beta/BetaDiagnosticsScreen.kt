package ru.student.safuhub.feature.beta

import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import ru.student.safuhub.ui.kit.FormScreen
import ru.student.safuhub.ui.kit.FormSection

@Composable
internal fun BetaDiagnosticsScreen() {
    val context = LocalContext.current
    val state by BetaDiagnostics.state.collectAsState()
    FormScreen(title = "Бета-тест") {
        FormSection("Диагностика", footer = "Логи остаются на телефоне. Пароли, ссылки и содержимое страниц не записываются. Новый тест заменяет старый отчёт.") {
            if (state.active) {
                info("Тест", "Идёт")
                button("Отметить сбой") { BetaDiagnostics.record(BetaEvent.BUG) }
                button("Завершить тест") { BetaDiagnostics.stop() }
            } else {
                button("Начать тест") { BetaDiagnostics.start() }
                if (state.lines.isNotEmpty()) {
                    button("Поделиться отчётом") {
                        val intent = Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_TEXT, BetaDiagnostics.report(state.lines))
                        }
                        context.startActivity(Intent.createChooser(intent, "Поделиться отчётом"))
                    }
                    button("Удалить отчёт", destructive = true) { BetaDiagnostics.clear() }
                }
            }
        }
        if (state.lines.isNotEmpty()) {
            FormSection("Журнал · ${state.lines.size}") {
                state.lines.asReversed().forEach { text(it) }
            }
        }
    }
}
