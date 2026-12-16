#!/usr/bin/env bash
# Run after teacher-long-press.patch. SwiftUI gestures are checked structurally;
# actual extracted actions and schedule model run with test buttons, no live РУЗ.
set -euo pipefail
unset PYTHONOPTIMIZE
app="${1:?pass the patched SAFU application directory}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
view="$app/Sources/ScheduleView.swift"
swiftc -frontend -parse "$view"

python3 - "$view" "$tmp" <<'PY'
from pathlib import Path
import re, sys
view, tmp = map(Path, sys.argv[1:])
s = view.read_text()
def section(start, end):
    return s[s.index(start):s.index(end, s.index(start) + len(start))]
def source_method(name, after):
    return section('    private func ' + name + '(', '    private ' + after)

assert 'ScreenHeader(caption: weekCaption, title: "Пары")' in s
assert 'dayContent(subgroupRows)' in s and 'subgroupScheduleBlock(block)' in s
cards = section('private func subgroupScheduleBlock', 'private func subgroupCover')
assert 'subgroupCover(block, expanded: expanded)' in cards and 'subgroupCover(block, expanded: false)' in cards
assert 'else if block.isSubgroup' in cards and 'scheduleCard(slot)' in cards and 'subgroupAlternativeCard(row)' in cards

for start, end in (('private func scheduleCard(', 'private func showTeacherChange('),
                   ('private func subgroupAlternativeCard(', 'private var isPastUnknown:')):
    body = section(start, end)
    assert 'shareLessonButton(slot)' in body.split('.contextMenu {', 1)[1]
    assert 'Сменить преподавателя' not in body
assert 'ShareLink(item: ScheduleShare.lessonText(slot))' in s
assert 'subgroupMenu(allRows)' in s and '.sheet(item: $share)' in s

cover = section('private func subgroupCover', 'private func subgroupDeckEdge')
menu = re.search(r'[.]contextMenu \{\n(.*?)\n        \}', cover, re.S).group(1)
assert menu.count('Button(') == 1 and menu.count('Label(') == 1
assert 'Сменить преподавателя' in menu and 'person.crop.circle.badge.checkmark' in menu
assert 'Открыть' not in menu and 'Поделиться' not in menu and 'Сбросить' not in menu
assert 'changeTeacher: changeTeacher' in cover and 'teacherPicker: picker' in cover
assert 'openSubgroupDetails: openDetails' in cover and 'guard block.hasSubgroupDeck else { detail = slot' in cover
assert 'if expanded { expandedSubgroups.remove(block.id) }' in cover
assert 'showTeacher' not in cover.replace('showTeacherChange','')
picker = section('struct SubgroupTeacherPicker:', 'private struct SubgroupTeacherChangeSheet:')
assert 'Text("Выбрать преподавателя")' in picker and 'frame(minHeight: 44)' in picker
assert 'Сменить' not in picker and 'schedule.subgroups.pickTeacher' in picker
sheet = section('private struct SubgroupTeacherChangeSheet:', 'struct SlotRow:')
assert 'NavigationStack' in sheet and 'List {' in sheet
assert 'SubgroupTeacherChoices(block: block, selected: selected, choose: { choose($0) })' in sheet
assert 'Button("Отмена") { dismiss() }' in sheet
assert 'choose(nil)' in sheet
row = section('struct SlotRow:', 'private var locationLabel')
assert 'if let teacherPicker { teacherPicker }' in row and 'if let openSubgroup, let teacherPicker' not in row
assert '.accessibilityAction(named: Text("Сменить преподавателя"), changeTeacher)' in row
assert 'Button(action: openSubgroupDetails)' in row and 'deckButton(expanded: stackExpanded, action: openSubgroup)' in row
assert '.frame(minWidth: 44, minHeight: 44, alignment: .topTrailing)' in row
print('PASS: Пары → real card entry points, one native long-press action, first selection, VoiceOver, details, deck, and share')

# Reuse real expressions from the UI entry points so behavior tests can't
# silently diverge from the Swift closure the app calls.
picker_decl = cover[cover.index('        let picker ='):cover.index('\n        let openDetails:')]
change_decl = next(l for l in cover.splitlines() if 'let changeTeacher:' in l)
sheet_body = section('        .sheet(item: $changingTeacher)', '    // MARK: отправить ребятам')
sheet_action = re.search(r'            SubgroupTeacherChangeSheet\(.*?\n            \}', sheet_body, re.S).group(0).strip()
code = '\n'.join([
    source_method('showTeacherChange', 'func saveTeacherChange'),
    source_method('saveTeacherChange', 'func saveSubgroup'),
    source_method('saveSubgroup', 'var subgroupDeckAnimation'),
    'func firstPicker(_ block: SubgroupScheduleBlock) -> SubgroupTeacherPicker? {\n'
    '    let subject = block.primary.slot.lesson.subject\n'
    '    let selected = schedule.data.subgroupChoice(for: subject)\n'
    + picker_decl + '\n    return picker\n}',
    '@ActionBuilder func nativeContext(_ block: SubgroupScheduleBlock) -> ActionButton? {\n'
    '    let selected = schedule.data.subgroupChoice(for: block.primary.slot.lesson.subject)\n'
    + change_decl + '\n' + menu + '\n}',
    'func teacherSheet(_ block: SubgroupScheduleBlock) -> SubgroupTeacherChangeSheet {\n'
    '    let subject = block.primary.slot.lesson.subject\n'
    '    return ' + sheet_action + '\n}'
])
(tmp/'actions.swift').write_text(code)
PY

{
    echo 'import Foundation'
    sed -n '/^struct RuzEvent:/,/^}$/p' "$app/Shared/Ruz.swift"
} > "$tmp/Fixtures.swift"
cat >> "$tmp/Fixtures.swift" <<'SWIFT'
enum AddressFormat {
    static func isRemote(_ text: String) -> Bool { false }
    static func isRemoteNote(_ text: String) -> Bool { false }
    static func decode(room: String, address: String, buildings: [Building]) -> (room: String, address: String) { (room, address) }
}
enum EventText { static func cleanSubject(_ raw: String) -> (subject: String, extra: String) { (raw, "") } }
enum Mirror { static func mirrorOnly(_ id: Int) -> Bool { false } }
SWIFT

cat > "$tmp/main.swift" <<'SWIFT'
import Foundation
enum Haptics { static func tap() {} }
func withAnimation(_ animation: Int?, _ update: () -> Void) { update() }
struct SubgroupTeacherPicker {
    let block: SubgroupScheduleBlock
    let choose: (String) -> Void
}
struct SubgroupTeacherChangeSheet {
    let block: SubgroupScheduleBlock
    let selected: String?
    let choose: (String?) -> Void
}
struct Label {
    let title: String
    init(_ title: String, systemImage: String) { self.title = title }
}
struct ActionButton {
    let action: () -> Void
    let title: String
    var identifier = ""
    init(action: @escaping () -> Void, label: () -> Label) {
        self.action = action
        self.title = label().title
    }
    func accessibilityIdentifier(_ id: String) -> Self {
        var copy = self
        copy.identifier = id
        return copy
    }
}
typealias Button = ActionButton
@resultBuilder enum ActionBuilder {
    static func buildBlock(_ button: ActionButton?) -> ActionButton? { button }
    static func buildOptional(_ button: ActionButton??) -> ActionButton? { button ?? nil }
}
final class Store { var data = ScheduleData() }
let schedule = Store()
var expandedSubgroups: Set<String> = []
var changingTeacher: SubgroupScheduleBlock?
let subgroupDeckAnimation: Int? = nil
SWIFT
cat "$tmp/actions.swift" >> "$tmp/main.swift"
echo >> "$tmp/main.swift"
cat >> "$tmp/main.swift" <<'SWIFT'
let day = ISO8601DateFormatter().date(from: "2026-12-10T09:00:00Z")!
let later = day.addingTimeInterval(7 * 86400)
let subject = "Иностранный язык"
let first = "Примерова А. В.", second = "Примерова Д. П."
func event(_ teacher: String, _ room: String, _ time: Date, _ kind: String = "Практика") -> RuzEvent {
    RuzEvent(start: time, end: time.addingTimeInterval(5700), subject: subject, kind: kind,
             teacher: teacher, room: room, address: "корпус", note: "")
}
func blocks(_ date: Date) -> [SubgroupScheduleBlock] {
    Subgroups.scheduleBlocks(ScheduleEngine.subgroupRows(on: date, data: schedule.data), mode: schedule.data.subgroupMode)
}
func card(_ date: Date = day) -> SubgroupScheduleBlock { blocks(date).first(where: { $0.isSubgroup })! }
func rooms() -> [String] { ScheduleEngine.activitySlots(on: day, data: schedule.data).map { $0.lesson.room } }
schedule.data.source = 1
schedule.data.ruzGroupNumber = "123456"
schedule.data.semesterStart = day.addingTimeInterval(-30 * 86400)
schedule.data.ruzEvents = [event(first, "101", day), event(second, "102", day),
                           event("Лектор", "301", day.addingTimeInterval(-7200), "Лекция"),
                           event(first, "101", later)]

for mode in [SubgroupDisplayMode.onlyMine, .showAll] {
    schedule.data.subgroupMode = mode
    let initial = card()
    precondition(initial.hasSubgroupDeck && Set(initial.pickerTeachers) == [first, second])
    precondition(nativeContext(initial) == nil)
    expandedSubgroups.insert(initial.id)
    firstPicker(initial)!.choose(first)
    precondition(expandedSubgroups.isEmpty && card().primary.slot.lesson.room == "101" && rooms() == ["301","101"])
    let chosen = card()
    precondition(chosen.hasSubgroupDeck == (mode == .showAll))
    precondition(firstPicker(chosen) == nil)
    let change = nativeContext(chosen)!
    precondition(change.title == "Сменить преподавателя" && change.identifier == "schedule.subgroups.change")
    expandedSubgroups.insert(chosen.id)
    change.action()
    precondition(schedule.data.subgroupChoice(for: subject) == first && expandedSubgroups == [chosen.id])
    let picker = teacherSheet(changingTeacher!)
    precondition(picker.selected == first && picker.block.id == chosen.id)
    precondition(Set(picker.block.pickerTeachers) == [first, second])
    picker.choose(second)
    precondition(changingTeacher == nil && expandedSubgroups.isEmpty)
    precondition(schedule.data.subgroupChoice(for: subject) == second)
    precondition(card().primary.slot.lesson.room == "102" && rooms() == ["301","102"])
    if mode == .onlyMine {
        precondition(blocks(later).isEmpty)
        precondition(Set(ScheduleEngine.subgroupRows(on: later, data: schedule.data).first!.choices) == [first, second])
    } else {
        let alt = card(later)
        precondition(alt.primary.state == .other && nativeContext(alt) != nil)
    }
    schedule.data = try JSONDecoder().decode(ScheduleData.self, from: JSONEncoder().encode(schedule.data))
    precondition(schedule.data.subgroupMode == mode && schedule.data.subgroupChoice(for: subject) == second)
    schedule.data.ruzGroupNumber = "123457"
    precondition(schedule.data.subgroupChoice(for: subject) == nil)
    schedule.data.ruzGroupNumber = "123456"
    nativeContext(card())!.action()
    teacherSheet(changingTeacher!).choose(nil)
    precondition(changingTeacher == nil && schedule.data.subgroupChoice(for: subject) == nil)
    precondition(firstPicker(card()) != nil && nativeContext(card()) == nil && rooms() == ["301"])
}
print("PASS: real first-choice, long-press and sheet save handlers in both modes; reset, hidden days, scope, persistence and Live Activity")
SWIFT
linker=()
if [[ "$(uname -s)" == Linux ]] && ! command -v ld.gold >/dev/null; then linker=(-use-ld=lld); fi
swiftc "${linker[@]}" "$app/Shared/Schedule.swift" "$app/Shared/Subgroups.swift" "$tmp/Fixtures.swift" "$tmp/main.swift" -o "$tmp/teacher"
TZ=Europe/Moscow "$tmp/teacher"

