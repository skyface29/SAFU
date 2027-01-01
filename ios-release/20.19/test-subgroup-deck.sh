#!/usr/bin/env bash
set -euo pipefail
app="${1:?SAFU source directory}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
{ echo 'import Foundation'; sed -n '/^struct RuzEvent:/,/^}$/p' "$app/Shared/Ruz.swift"; } > "$tmp/Fixtures.swift"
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
cat > "$tmp/main.swift" <<'SWIFT'
import Foundation
let iso = ISO8601DateFormatter()
let day = iso.date(from: "2026-12-10T09:00:00Z")!
let later = day.addingTimeInterval(7 * 86400)
let subject = "Иностранный язык"
let mine = "Примерова А. В."
let other = "Тестова Б. Г."
let another = "Информационные процессы и системы"
func e(_ name: String, _ teacher: String, _ room: String, _ at: Date, _ kind: String = "Практика") -> RuzEvent {
    RuzEvent(start: at, end: at.addingTimeInterval(5700), subject: name, kind: kind, teacher: teacher, room: room, address: "корпус", note: "")
}
var s = ScheduleData()
s.source = 1
s.ruzGroupNumber = "151621"
s.semesterStart = day.addingTimeInterval(-30 * 86400)
s.ruzEvents = [e(subject, other, "422", day),
               e(subject, "Третья В. Г.", "423", day),
               e(subject, mine, "421", day),
               e("Математика", "Общая", "1", day, "Лекция"),
               e(subject, other, "422", later)]
func rows(_ d: Date) -> [SubgroupRow] { ScheduleEngine.subgroupRows(on: d, data: s) }
func blocks(_ d: Date, _ mode: SubgroupDisplayMode) -> [SubgroupScheduleBlock] {
    Subgroups.scheduleBlocks(rows(d), mode: mode)
}
func subgroup(_ d: Date, _ mode: SubgroupDisplayMode) -> SubgroupScheduleBlock {
    blocks(d, mode).first(where: { $0.isSubgroup })!
}
precondition(Subgroups.selectionLabel(for: "примерова а.в.", among: [other, mine]) == mine)
precondition(Subgroups.selectionLabel(for: "примерова а.г.", among: [other, mine]) == nil)
let unresolved = subgroup(day, .onlyMine)
precondition(unresolved.primary.state == .unselected && unresolved.allRows.count == 3)
precondition(unresolved.hasSubgroupDeck && unresolved.deckRows.count == 3)
s.setSubgroupChoice("примерова а.в.", for: subject)
let shown = subgroup(day, .showAll)
precondition(shown.primary.slot.lesson.room == "421" && shown.primary.state == .mine)
precondition(Set(shown.alternatives.map { $0.slot.lesson.room }) == ["422", "423"])
precondition(shown.id == unresolved.id)
precondition(shown.hasSubgroupDeck && shown.deckRows.count == 2 && !shown.deckRows.contains { $0.state == .mine })
let filtered = subgroup(day, .onlyMine)
precondition(filtered.primary.slot.lesson.room == "421" && filtered.alternatives.isEmpty)
precondition(!filtered.hasSubgroupDeck && filtered.deckRows.isEmpty)
let all = blocks(day, .showAll)
precondition(all.count == 2 && Set(all.map(\.id)).count == 2 && Set(all.map(\.scrollID)).count == 2)
precondition(all.filter { $0.scrollID == "slot-\(Int(day.timeIntervalSince1970))" }.count == 1)
precondition(blocks(later, .onlyMine).isEmpty)
precondition(subgroup(later, .showAll).primary.state == .other)
precondition(Set(ScheduleEngine.activitySlots(on: day, data: s).map { $0.lesson.room }) == ["1", "421"])
s.setSubgroupChoice(other, for: subject)
precondition(subgroup(day, .showAll).primary.slot.lesson.room == "422")
precondition(subgroup(day, .showAll).id == shown.id)
precondition(Set(ScheduleEngine.activitySlots(on: day, data: s).map { $0.lesson.room }) == ["1", "422"])
s.ruzEvents += [e(another, mine, "31", day.addingTimeInterval(9000)), e(another, other, "32", day.addingTimeInterval(9000))]
let sets = blocks(day, .showAll)
precondition(sets.filter { $0.hasSubgroupDeck }.count == 2)
precondition(sets.first { $0.primary.slot.lesson.subject == another }?.deckRows.count == 2)
precondition(sets.first { $0.primary.slot.lesson.subject == "Математика" }?.hasSubgroupDeck == false)
precondition(Set(ScheduleEngine.activitySlots(on: day, data: s).map { $0.lesson.room }) == ["1", "422"])
print("PASS: selected/unselected stack covers, per-subject independence, only-mine, shared lectures, and Live Activity")

SWIFT
# Compile actual model, policy and cached engine. Stubs cover only network-facing types/formatting.
swiftc "$app/Shared/Schedule.swift" "$app/Shared/Subgroups.swift" "$tmp/Fixtures.swift" "$tmp/main.swift" -o "$tmp/test-subgroup-stack"
TZ=Europe/Moscow "$tmp/test-subgroup-stack"
grep -F 'Subgroups.scheduleBlocks(allRows, mode: schedule.data.subgroupMode)' "$app/Sources/ScheduleView.swift"
grep -F '.accessibilityIdentifier("schedule.subgroups.deck")' "$app/Sources/ScheduleView.swift"
grep -F 'if expanded {' "$app/Sources/ScheduleView.swift"
if grep -F 'Text("Это моя")' "$app/Sources/ScheduleView.swift"; then exit 1; fi
grep -F 'subgroupLayer(inset: 20, drop: 9)' "$app/Sources/ScheduleView.swift"
grep -F 'mapIsInteractive: false, stackExpanded: expanded' "$app/Sources/ScheduleView.swift"
if grep -Eq 'subgroupDisclosure|subgroupSelector|Text\("Другие подгруппы"\)' "$app/Sources/ScheduleView.swift"; then exit 1; fi
