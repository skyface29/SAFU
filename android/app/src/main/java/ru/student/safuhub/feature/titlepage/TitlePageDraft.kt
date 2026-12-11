package ru.student.safuhub.feature.titlepage

import java.time.Year

internal enum class TitleKind(val label: String, val numbered: Boolean = false) {
    LAB("Лабораторная работа", true), PRACTICAL("Практическая работа", true),
    COURSE_WORK("Курсовая работа"), REFERAT("Реферат"), PRACTICE("Отчёт по практике"),
    ESSAY("Эссе"), TEST("Контрольная работа"), CALCULATION("Расчётно-графическая работа"),
    COURSE_PROJECT("Курсовой проект"), TALK("Доклад")
}

internal enum class TitleAlignment { CENTER, LEFT, RIGHT_BLOCK }

internal data class TitleLine(
    val text: String, val size: Int = 14, val bold: Boolean = false,
    val alignment: TitleAlignment = TitleAlignment.CENTER, val before: Int = 0, val after: Int = 0
)

internal data class TitleDraft(
    val kind: TitleKind = TitleKind.LAB, val number: String = "1", val school: String = "",
    val discipline: String = "", val topic: String = "", val student: String = "",
    val group: String = "", val direction: String = "", val course: String = "",
    val supervisor: String = "", val position: String = "", val feminine: Boolean = false,
    val city: String = "Архангельск", val year: String = "", val practiceKind: String = "",
    val practiceType: String = "", val practicePlace: String = "", val practiceFrom: String = "",
    val practiceTo: String = ""
) {
    val heading: String
        get() {
            if (kind == TitleKind.PRACTICE) return "ОТЧЁТ"
            val n = clean(number).trimStart('№', ' ')
            return kind.label.uppercase() + if (kind.numbered && n.isNotEmpty()) " № $n" else ""
        }

    val footer: String get() = clean(city).ifEmpty { "Архангельск" } + " " + clean(year).ifEmpty { Year.now().toString() }

    val filename: String
        get() {
            val value = if (kind == TitleKind.PRACTICE) practicePlace else discipline
            val safe = clean(value).filterNot { it.isISOControl() || it in "/\\:?*\"<>|" }.take(54).trim(' ', '.')
            return "Титульный лист" + if (safe.isEmpty()) "" else " - $safe"
        }

    val problem: String?
        get() {
            val y = clean(year)
            if (y.isNotEmpty() && (y.length != 4 || (y.toIntOrNull() ?: 0) !in 1900..2200)) {
                return "Укажи четырёхзначный год или оставь поле пустым."
            }
            if (clean(city).length > 65 || lines.any { it.text.length > if (it.alignment == TitleAlignment.RIGHT_BLOCK) 185 else 260 }) {
                return "Сократи длинные поля, чтобы титульный лист поместился на A4."
            }
            return null
        }

    val lines: List<TitleLine>
        get() = buildList {
            fun center(s: String, size: Int = 14, bold: Boolean = false, before: Int = 0, after: Int = 0) =
                add(TitleLine(s, size, bold, before = before, after = after))
            fun left(s: String, after: Int = 0) = add(TitleLine(s, alignment = TitleAlignment.LEFT, after = after))
            fun right(s: String, before: Int = 0, after: Int = 0) =
                add(TitleLine(s, alignment = TitleAlignment.RIGHT_BLOCK, before = before, after = after))
            center("МИНИСТЕРСТВО НАУКИ И ВЫСШЕГО ОБРАЗОВАНИЯ РОССИЙСКОЙ ФЕДЕРАЦИИ", 12)
            center("федеральное государственное автономное образовательное учреждение высшего образования", 12)
            center("«Северный (Арктический) федеральный университет имени М.В. Ломоносова»", 14, true, after = 12)
            center(filled(school))
            center("(наименование высшей школы / филиала / института / колледжа)", 10)
            center(heading, 16, true, before = 48, after = 8)
            if (kind == TitleKind.PRACTICE) {
                center("о прохождении практики", bold = true, after = 12)
                left("Вид практики: " + filled(practiceKind))
                left("Тип практики: " + filled(practiceType))
                left("Место прохождения практики: " + filled(practicePlace))
                left("Срок прохождения: с " + filled(practiceFrom) + " по " + filled(practiceTo), after = 20)
            } else {
                center("По дисциплине " + quoted(discipline), after = 5)
                center("На тему " + quoted(topic), bold = clean(topic).isNotEmpty(), after = 24)
            }
            right(if (feminine) "Выполнила обучающаяся:" else "Выполнил обучающийся:")
            right(filled(student))
            if (clean(direction).isNotEmpty()) right(clean(direction))
            if (clean(course).isNotEmpty()) right("Курс: " + clean(course))
            right("Группа: " + filled(group), after = 8)
            right(if (kind == TitleKind.PRACTICE) "Руководитель практики от университета:" else "Руководитель:")
            right(filled(supervisor))
            if (clean(position).isNotEmpty()) right(clean(position))
            right(when (kind) {
                TitleKind.COURSE_WORK, TitleKind.COURSE_PROJECT -> "Отметка о защите: __________"
                TitleKind.PRACTICE -> "Отметка о защите отчёта: __________"
                else -> "Отметка о зачёте: __________"
            }, before = 12)
            right("Дата: __________")
            right("Подпись руководителя: __________")
        }

    private fun clean(value: String) = value.trim().replace(Regex("[\\s\\p{Z}]+"), " ")
    private fun filled(value: String) = clean(value).ifEmpty { "_______________________" }
    private fun quoted(value: String): String {
        val text = clean(value).trim('"', '«', '»')
        return if (text.isEmpty()) "____________________________" else "«$text»"
    }
}
