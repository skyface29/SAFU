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
func e(_ name: String, _ teacher: String, _ room: String, _ at: Date, _ kind: String = "Практика") -> RuzEvent {
    RuzEvent(start: at, end: at.addingTimeInterval(5700), subject: name, kind: kind, teacher: teacher, room: room, address: "корпус", note: "")
}
var s = ScheduleData()
s.source = 1
s.ruzGroupNumber = "151600"
s.semesterStart = day.addingTimeInterval(-30 * 86400)
s.ruzEvents = [e(subject, mine, "421", day), e(subject, other, "422", day),
               e("Математика", "Общая", "1", day.addingTimeInterval(-6600)),
               e(subject, other, "422", later), e(subject, "Лектор", "2", later.addingTimeInterval(-6600), "Лекция")]
s.teacherPrefs = [subject: other] // A legacy default must not count as an explicit choice.
func rows(_ d: Date) -> [SubgroupRow] { ScheduleEngine.subgroupRows(on: d, data: s) }
func personal(_ d: Date) -> [LessonSlot] { ScheduleEngine.activitySlots(on: d, data: s) }
precondition(rows(day).filter { $0.state == .unselected }.count == 2)
precondition(personal(day).map { $0.lesson.room } == ["1"])
s.setSubgroupChoice("примерова а.в.", for: "  ИНОСТРАННЫЙ  ЯЗЫК ")
precondition(rows(day).filter { $0.state == .mine }.map { $0.slot.lesson.room } == ["421"])
precondition(rows(day).filter { $0.state == .other }.map { $0.slot.lesson.room } == ["422"])
precondition(personal(day).map { $0.lesson.room } == ["1", "421"])
precondition(personal(later).map { $0.lesson.room } == ["2"])
s.subgroupMode = .onlyMine
precondition(personal(day).map { $0.lesson.room } == ["1", "421"])
let decoded = try JSONDecoder().decode(ScheduleData.self, from: JSONEncoder().encode(s))
precondition(decoded.subgroupMode == .onlyMine && decoded.subgroupChoice(for: subject) == "примерова а.в.")
let old = try JSONDecoder().decode(ScheduleData.self, from: Data("{}".utf8))
precondition(old.subgroupMode == .showAll && old.subgroupChoice(for: subject) == nil)
s.ruzGroupNumber = "151601"
precondition(s.subgroupChoice(for: subject) == nil && personal(day).map { $0.lesson.room } == ["1"])
s.ruzGroupNumber = "151600"
precondition(s.subgroupChoice(for: subject) != nil)
s.setSubgroupChoice(other, for: subject)
precondition(personal(day).map { $0.lesson.room } == ["1", "422"])
precondition(personal(later).map { $0.lesson.room } == ["2", "422"])
s.setSubgroupChoice("Неизвестный", for: subject)
precondition(personal(day).map { $0.lesson.room } == ["1"])
s.setSubgroupChoice(nil, for: subject)
precondition(s.subgroupChoice(for: subject) == nil)
s.ruzEvents += [e(subject, mine, "423", day)]
s.setSubgroupChoice(mine, for: subject)
precondition(personal(day).map { $0.lesson.room } == ["1"])
print("PASS: subgroup persistence, ambiguity, mode independence, group scope, shared lectures, clearing")
SWIFT
# Compile actual model, policy and cached engine. Stubs cover only network-facing types/formatting.
swiftc "$app/Shared/Schedule.swift" "$app/Shared/Subgroups.swift" "$tmp/Fixtures.swift" "$tmp/main.swift" -o "$tmp/test-subgroups"
TZ=Europe/Moscow "$tmp/test-subgroups"
