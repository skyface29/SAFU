#!/usr/bin/env bash
# Apply 20.26/teacher-picker.patch first. No accounts, network, or live schedules.
set -euo pipefail
app="${1:-SAFU}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
view="$app/Sources/ScheduleView.swift"
swiftc -frontend -parse "$view"

# Keep layout checks separate from the real Swift model and save-handler tests.
python3 - "$view" <<'PY'
from pathlib import Path
import sys
s = Path(sys.argv[1]).read_text()
def section(start, end):
    return s[s.index(start):s.index(end, s.index(start) + len(start))]

assert 'ScreenHeader(caption: weekCaption, title: "Пары")' in s
assert 'dayContent(subgroupRows)' in s and 'subgroupScheduleBlock(block)' in s
cards = section('private func subgroupScheduleBlock', 'private func subgroupCover')
assert 'subgroupCover(block, expanded: expanded)' in cards
assert 'else if block.isSubgroup' in cards and 'subgroupCover(block, expanded: false)' in cards
assert 'scheduleCard(slot)' in cards and 'subgroupAlternativeCard(row)' in cards
cover = section('private func subgroupCover', 'private func subgroupDeckEdge')
assert 'SubgroupTeacherPicker(block: block' in cover and 'teacherPicker: picker' in cover
assert 'saveSubgroup($0, subject: subject)' in cover and 'guard block.hasSubgroupDeck else { detail = slot' in cover
assert 'mapIsInteractive: !block.hasSubgroupDeck' in cover
assert 'subgroupMenu(allRows)' in s
menu = section('struct SubgroupTeacherPicker:', 'struct SlotRow:')
assert 'choose(teacher)' in menu and 'choose(nil)' in menu and 'showTeacher' not in menu
assert 'schedule.subgroups.pickTeacher' in menu and 'schedule.subgroups.change' in menu
assert 'frame(minHeight: 44)' in menu and 'person.crop.circle.badge.checkmark' in menu
row = section('struct SlotRow:', 'private var locationLabel')
assert 'Button(action: openSubgroup) { info.contentShape(Rectangle()) }' in row
assert '\n                teacherPicker\n            } else {' in row
assert 'showTeacher || isSubgroupAlternative' in row
print('PASS: Пары → teacher menu wiring; deck button is a sibling, including direct access in Только моя')
PY

{
    echo 'import Foundation'
    sed -n '/^struct RuzEvent:/,/^}$/p' "$app/Shared/Ruz.swift"
} > "$tmp/Fixtures.swift"
cat >> "$tmp/Fixtures.swift" <<'SWIFT'
enum AddressFormat {
    static func isRemote(_ text: String) -> Bool { false }
    static func isRemoteNote(_ text: String) -> Bool { false }
    static func decode(room: String, address: String, buildings: [Building]) -> (room: String, address: String) {
        (room, address)
    }
}
enum EventText { static func cleanSubject(_ raw: String) -> (subject: String, extra: String) { (raw, "") } }
enum Mirror { static func mirrorOnly(_ id: Int) -> Bool { false } }
SWIFT

# Exercise the exact handler invoked by the card, substituting only the UI
# transaction, haptics, and persistence container (no widget side effects).
cat > "$tmp/main.swift" <<'SWIFT'
import Foundation
enum Haptics { static func tap() {} }
func withAnimation(_ animation: Int?, _ update: () -> Void) { update() }
final class Store { var data = ScheduleData() }
let schedule = Store()
var expandedSubgroups: Set<String> = []
let subgroupDeckAnimation: Int? = nil
SWIFT
sed -n '/^    private func saveSubgroup(/,/^    }$/p' "$view" >> "$tmp/main.swift"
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
func card() -> SubgroupScheduleBlock { blocks(day).first(where: { $0.isSubgroup })! }
func rooms() -> [String] { ScheduleEngine.activitySlots(on: day, data: schedule.data).map { $0.lesson.room } }
schedule.data.source = 1
schedule.data.ruzGroupNumber = "123456"
schedule.data.semesterStart = day.addingTimeInterval(-30 * 86400)
schedule.data.ruzEvents = [event(first, "101", day), event(second, "102", day),
                           event("Лектор", "301", day.addingTimeInterval(-7200), "Лекция"),
                           event(first, "101", later)]
precondition(blocks(day).first(where: { !$0.isSubgroup })!.pickerTeachers.isEmpty)
let original = card()
precondition(original.hasSubgroupDeck && Set(original.pickerTeachers) == [first, second])
precondition(original.pickerLabel(for: first) == "\(first) · ауд. 101")
precondition(rooms() == ["301"])
expandedSubgroups.insert(original.id)
saveSubgroup(first, subject: subject)
precondition(expandedSubgroups.isEmpty && card().primary.slot.lesson.room == "101" && rooms() == ["301","101"])
schedule.data.subgroupMode = .onlyMine
let filtered = card()
precondition(!filtered.hasSubgroupDeck && filtered.allRows.count == 1)
precondition(Set(filtered.pickerTeachers) == [first, second])
precondition(filtered.pickerLabel(for: second) == second)
saveSubgroup(filtered.pickerTeachers.first(where: { $0 == second })!, subject: subject)
precondition(card().primary.slot.lesson.room == "102" && rooms() == ["301","102"])
precondition(blocks(later).isEmpty)
precondition(Set(ScheduleEngine.subgroupRows(on: later, data: schedule.data).first!.choices) == [first, second])
schedule.data = try JSONDecoder().decode(ScheduleData.self, from: JSONEncoder().encode(schedule.data))
precondition(schedule.data.subgroupMode == .onlyMine && schedule.data.subgroupChoice(for: subject) == second)
schedule.data.ruzGroupNumber = "123457"
precondition(schedule.data.subgroupChoice(for: subject) == nil)
schedule.data.ruzGroupNumber = "123456"
saveSubgroup(nil, subject: subject)
precondition(card().hasSubgroupDeck && rooms() == ["301"])
schedule.data.ruzEvents.append(event(first, "103", day))
precondition(card().pickerLabel(for: first) == first)
print("PASS: real save handler, equal surnames, re-selection in Только моя, reset, scope, persistence, ambiguous rooms and Live Activity")
SWIFT
swiftc "$app/Shared/Schedule.swift" "$app/Shared/Subgroups.swift" "$tmp/Fixtures.swift" "$tmp/main.swift" -o "$tmp/teacher"
TZ=Europe/Moscow "$tmp/teacher"
