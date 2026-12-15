#!/usr/bin/env bash
# After share-lesson.patch. No login, network, or event delivery.
set -euo pipefail
unset PYTHONOPTIMIZE
app="$1"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
swiftc -frontend -parse "$app/Sources/ScheduleView.swift" "$app/Sources/ScheduleShare.swift"
python3 - "$app" "$tmp" <<'PY'
from pathlib import Path
import sys
app, tmp = map(Path, sys.argv[1:])
def src(name):
    return (app / (name + ".swift")).read_text()
def between(s, start, end):
    return s[s.index(start):s.index(end, s.index(start) + len(start))]
def decl(s, start):
    return between(s, start, '\n}') + '\n}'
view, share = src("Sources/ScheduleView"), src("Sources/ScheduleShare")
# Test wiring separately from the executable Swift cases.
regular = between(view, 'private func scheduleCard(', 'private func saveSubgroup(')
mine = between(view, 'private func subgroupCover(', 'private func subgroupDeckEdge(')
alternative = between(view, 'private func subgroupAlternativeCard(', 'private var isPastUnknown:')
for body in (regular, mine, alternative):
    assert 'shareLessonButton(slot)' in body.split('.contextMenu {', 1)[1]
assert 'if isMine {' in mine.split('.contextMenu {', 1)[1].split('shareLessonButton(slot)')[0]
assert 'ShareLink(item: ScheduleShare.lessonText(slot))' in decl(view, 'struct LessonDetailSheet:')
assert '.sheet(item: $share) { ShareSheet(items: $0.items) }' in view
assert share.count('restNote(ScheduleShare.emptyMessage(days))') == 2
assert '.note' not in share and 'Text(note)' not in share
assert 'Text("Фильтр по подгруппам")' in share and 'ScheduleShare.teacher(s.lesson.teacher)' in share
button = between(view, 'private func shareLessonButton(', 'private func menu(')
assert 'accessibilityIdentifier("schedule.shareLesson")' in button
handler = between(button, 'Button {', '} label: {')[len('Button {'):]
assert 'ShareItem(items: [ScheduleShare.lessonText(slot)])' in handler
print('PASS: context menus, selected cover, share sheet, detail toolbar, image privacy checks')
# Compile actual model, parser, export, and context-menu action. Only haptics
# and SwiftUI Color are stand-ins. No synthetic copy of the sharing logic.
kind = src("Shared/KindStyle")
fixtures = [
    'import Foundation',
    'struct Color { init(red: Double, green: Double, blue: Double) {} }',
    'enum Haptics { static func tap() {} }',
    between(src("Shared/Ruz"), 'struct RuzEvent:', 'enum RuzClient {'),
    'enum Mirror {\n' + next(x for x in src("Shared/Mirror").splitlines() if 'static func mirrorOnly(' in x) + '\n}',
    decl(kind, "struct KindStyle {"), decl(kind, "enum AddressFormat {"),
    between(src("Sources/Design"), 'enum Fmt {', 'private static let relativeFormatter') + '\n}',
    between(src("Shared/LiveViews"), 'enum LiveFormat {', 'static let weekday:') + '\n}',
    next(x for x in src("Sources/Commute").splitlines() if x.startswith("func hmString(")),
    'enum HWText {\n' + between(src("Sources/HomeworkViews"), 'static func plural(', 'static func tasks(') + '\n}',
    decl(view, "extension String {"),
    decl(src("Sources/LessonPhotos"), 'struct ShareItem: Identifiable'),
    between(share, 'enum ScheduleSpan:', '// MARK: картинкой') + '\n}',
    'func payload(_ slot: LessonSlot) -> String {\nvar share: ShareItem?\n' + handler +
    '\nprecondition(share?.items.count == 1)\nreturn share!.items[0] as! String\n}'
]
(tmp/'Fixtures.swift').write_text('\n'.join(fixtures))
PY
cat > "$tmp/main.swift" <<'SWIFT'
import Foundation
let day = ISO8601DateFormatter().date(from: "2026-12-10T09:00:00Z")!
let later = day.addingTimeInterval(86400)
let subject = "Иностранный язык"
let first = "Астахова А. В.", second = "Примерова Д. П."
let secret = "PRIVATE-NOTE https://example.invalid"
func event(_ name: String, _ room: String, _ time: Date = day, _ note: String = secret) -> RuzEvent {
    RuzEvent(start: time, end: time.addingTimeInterval(5700), subject: subject,
             kind: "Практика", teacher: name, room: room, address: "А-НСД17", note: note)
}
var data = ScheduleData()
data.source = 1
data.ruzGroupNumber = "994411"
data.semesterStart = day.addingTimeInterval(-30 * 86400)
data.ruzEvents = [event(first, "101"), event(second, "102"), event(first, "101", later)]
func snapshot(_ date: Date = day) -> ShareDay { ScheduleShare.days(.day(date), data: data)[0] }
func message(_ span: ScheduleSpan) -> String { ScheduleShare.text(span, data: data) }
let all = snapshot()
precondition(all.slots.count == 2 && all.periodCount == 1)
precondition(ScheduleShare.summary(.day(day), days: [all]).hasPrefix("1 пара ·"))
let mine = all.slots.first { $0.lesson.teacher == second }!
let one = payload(mine)
precondition(one == """
Четверг, 10 декабря 2026
3-я пара · 12:00–13:35
Иностранный язык (практика)
ауд. 102, наб. Северной Двины, д. 17 (главный корпус)
Примерова Д. П.
""", one)
precondition(one == ScheduleShare.lessonText(mine))
precondition(!one.contains(data.ruzGroupNumber) && !one.contains(secret))
data.setSubgroupChoice(second, for: subject)
data.subgroupMode = .onlyMine
for span in [ScheduleSpan.day(day), .week(day)] {
    let exported = message(span)
    precondition(exported.contains(second) && !exported.contains(first))
    precondition(exported.contains("фильтр по подгруппам") && exported.contains("3-я пара · 12:00"))
    precondition(!exported.contains(secret) && !exported.contains("1. 12:00"))
}
precondition(snapshot().slots.count == 1 && snapshot().filtered)
precondition(snapshot(later).slots.isEmpty && snapshot(later).filtered)
precondition(message(.day(later)).contains("Нет пар по фильтру"))
let absent = day.addingTimeInterval(-21 * 86400)
for span in [ScheduleSpan.day(absent), .week(absent)] {
    let exported = message(span)
    precondition(exported.contains("Нет данных о парах") && !exported.contains("🎉") && !exported.contains("Пар нет"))
    precondition(ScheduleShare.summary(span, days: ScheduleShare.days(span, data: data)) == "Нет данных о парах")
    var empty = ScheduleData()
    empty.ruzGroupNumber = "994411"
    precondition(ScheduleShare.text(span, data: empty).contains("Пар нет"))
}
data.subgroupMode = .showAll
precondition(snapshot().slots.first?.lesson.teacher == second)
precondition(!snapshot().filtered && message(.day(day)).contains(first))
data.subgroupMode = .onlyMine
data.setSubgroupChoice(nil, for: subject)
precondition(snapshot().slots.count == 2 && !snapshot().filtered)
data.ruzInstitution = 1001
precondition(!payload(snapshot().slots[0]).contains("-я пара"))
data.ruzInstitution = 3
data.ruzEvents = [event("", "202", day.addingTimeInterval(60), "Дистанционно " + secret)]
let remote = payload(snapshot().slots[0])
precondition(remote.contains("дистант") && remote.contains("12:01–13:36"))
precondition(!remote.contains("-я пара") && !remote.contains("202,") && !remote.contains("Двины") && !remote.contains(secret))
print("PASS: exact lesson action, day/week export, teacher filtering, hidden and unresolved groups, remote, mirror, non-bell time")
// All official periods, manual and RUZ, multiple teacher/room combinations.
var tested = 0
for pair in 1...Bells.times.count {
    let time = Bells.interval(pair: pair, on: day)!.0
    for teacher in ["", first, "Николаев Николай Николаевич", first + ", " + second] {
        for room in ["", "34", "спортзал", "Zoom"] {
            for source in [0, 1] {
                data.source = source
                data.lastSync = time.addingTimeInterval(Double(tested))
                data.lessons = [Lesson(subject: subject, kind: "Практика", weekday: 4, pair: pair, room: room, teacher: teacher)]
                data.ruzEvents = [event(teacher, room, time)]
                let slot = snapshot().slots[0]
                let text = payload(slot)
                precondition(text.contains("\(pair)-я пара · \(Bells.label(pair))"))
                precondition(!text.contains("\n\n") && !text.hasSuffix("\n") && !text.contains("PRIVATE-NOTE"))
                if room == "Zoom" { precondition(text.contains("дистант") && !text.contains("Zoom")) }
                if teacher.hasPrefix("Николаев") { precondition(text.contains("Николаев Н. Н.")) }
                if room == "34" { precondition(text.contains("ауд. 34")) }
                if room == "спортзал" { precondition(text.contains("спортзал") && !text.contains("ауд. спортзал")) }
                tested += 1
            }
        }
    }
}
print("PASS: \(tested) distinct manual/RUZ lesson payloads across all official periods")
let cal = Calendar.current
let monday = ISO8601DateFormatter().date(from: "2026-12-28T09:00:00Z")!
var matrix = 0
let teachers = ["Астахова А. В.", "Астахова Д. П.", "Примерова В. И."]
for weekday in 0..<6 {
    let studyDay = cal.date(byAdding: .day, value: weekday, to: monday)!
    for bell in 1...7 {
        let start = Bells.interval(pair: bell, on: studyDay)!.0
        for n in 2...3 {
            for sameRoom in [false, true] {
                for reverse in [false, true] {
                    var sheet = ScheduleData()
                    sheet.source = 1
                    sheet.semesterStart = monday.addingTimeInterval(-45*86400)
                    sheet.ruzGroupNumber = "994411"
                    sheet.lastSync = start.addingTimeInterval(Double(matrix))
                    var list = (0..<n).map { offset in event(teachers[offset], sameRoom ? "115" : String(115+offset), start) }
                    if reverse { list.reverse() }
                    sheet.ruzEvents = list
                    for selection in [nil, Optional(teachers[0]), Optional(teachers[n-1])] {
                        sheet.setSubgroupChoice(selection, for: subject)
                        for mode in [SubgroupDisplayMode.onlyMine, .showAll] {
                            sheet.subgroupMode = mode
                            let labels = Set(teachers.prefix(n))
                            let reduced = mode == .onlyMine && selection != nil
                            let expected: Set<String> = reduced ? [selection!] : labels
                            let d = ScheduleShare.days(.day(studyDay), data: sheet)[0]
                            precondition(d.periodCount == 1 && d.filtered == reduced)
                            precondition(Set(d.slots.map { $0.lesson.teacher }) == expected && d.slots.count == expected.count)
                            if let selection { precondition(d.slots.first?.lesson.teacher == selection) }
                            let w = ScheduleShare.days(.week(studyDay), data: sheet)
                            precondition(w.count == (weekday == 5 ? 6 : 5))
                            let weekSlots = w.flatMap(\.slots)
                            precondition(weekSlots == d.slots, "Day and week must export the same lessons")
                            precondition(ScheduleShare.summary(.week(studyDay), days:w) == "1 пара · 1 учебный день")
                            let daily = ScheduleShare.text(.day(studyDay), data: sheet)
                            let weekly = ScheduleShare.text(.week(studyDay), data: sheet)
                            for line in [daily,weekly] {
                                precondition(!line.contains("PRIVATE-NOTE") && !line.contains("example.invalid"))
                                precondition(line.contains("фильтр по подгруппам") == reduced)
                                for teacher in teachers {
                                    precondition(line.contains(teacher) == expected.contains(teacher))
                                }
                                precondition(line.contains("\(bell)-я пара · \(Bells.label(bell))"))
                            }
                            for slot in d.slots {
                                let item = payload(slot)
                                precondition(!item.contains("994411") && !item.contains("PRIVATE-NOTE"))
                                for teacher in teachers { precondition(item.contains(teacher) == (slot.lesson.teacher == teacher)) }
                            }
                            precondition(sheet.subgroupChoice(for:subject) == selection)
                            matrix += 1
                        }
                    }
                }
            }
        }
    }
}
print("PASS: \(matrix) subgroup/time/calendar cases, including year boundary, room collisions, similar surnames, feed reordering and both modes.")
SWIFT
swiftc "$app/Shared/Schedule.swift" "$app/Shared/Subgroups.swift" "$tmp/Fixtures.swift" "$tmp/main.swift" -o "$tmp/share"
TZ=Europe/Moscow "$tmp/share"
