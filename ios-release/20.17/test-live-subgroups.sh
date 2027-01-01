#!/usr/bin/env bash
set -euo pipefail
checkout="${1:-SAFU}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 - "$checkout" "$tmp/main.swift" <<'PY'
import sys
from pathlib import Path
src = Path(sys.argv[1])
extra = (src / "Sources/Extras.swift").read_text()
state = (src / "Shared/PairActivity.swift").read_text().replace("import ActivityKit\n", "")
selection = extra[extra.index("private enum LivePairSelection {"):extra.index("\nenum LiveActivityManager {")]
wire = """
protocol ActivityAttributes: Codable {
    associatedtype ContentState: Codable & Hashable
}
struct LessonSlot {
    let name: String
    let start: Date
    let end: Date
}
"""
checks = r"""
var cal = Calendar(identifier: .gregorian)
cal.timeZone = TimeZone(secondsFromGMT: 0)!
let today = Date(timeIntervalSince1970: 1_798_156_800)
let day0 = cal.startOfDay(for: today)
func time(_ hour: Int, _ minute: Int = 0, day: Int = 0) -> Date {
    cal.date(byAdding: .minute, value: day * 1_440 + hour * 60 + minute, to: day0)!
}
func lesson(_ name: String, _ h: Int, _ m: Int = 0, day: Int = 0) -> LessonSlot {
    let start = time(h, m, day: day)
    return LessonSlot(name: name, start: start, end: start.addingTimeInterval(95 * 60))
}
func select(_ hour: Int, _ minute: Int = 0, _ feed: [LessonSlot], always: Bool = true)
  -> (main: LessonSlot, isNow: Bool, next: LessonSlot?)? {
    LivePairSelection.select(at: time(hour, minute), always: always, calendar: cal) { day in
        feed.filter { cal.isDate(day, inSameDayAs: $0.start) }
    }
}
let shared = lesson("Общая лекция", 8, 20)
let ownA = lesson("Выбрана первая подгруппа", 10, 10)
let ownB = lesson("Выбрана вторая подгруппа", 10, 10)
let after = lesson("Общая практика", 14, 30)
let tomorrow = lesson("Следующий день", 10, 10, day: 1)
let unresolved = select(10, 30, [shared, after])
precondition(unresolved?.main.name == after.name && unresolved?.isNow == false)
precondition(select(10, 30, [shared]) == nil)
precondition(select(8, 30, [after, ownA, shared])?.next?.name == ownA.name)
precondition(select(8, 30, [shared, ownB, after])?.next?.name == ownB.name)
precondition(select(10, 30, [shared, ownB, after])?.main.name == ownB.name)
precondition(select(13, 30, [after], always: false)?.main.name == after.name)
precondition(select(13, 0, [after], always: false) == nil)
precondition(select(14, 45, [after, tomorrow])?.next == nil)
precondition(select(18, 30, [after, tomorrow])?.main.name == tomorrow.name)
precondition(select(8, 30, [shared, after])?.next?.name == after.name)
let content = PairActivityAttributes.ContentState(
    subject: shared.name, kind: "Лекция", room: "101", address: "Старый адрес",
    teacher: "Преподаватель 1", start: shared.start, end: shared.end, isNow: true, pair: 1,
    nextSubject: after.name, nextRoom: "307", nextStart: after.start,
    nextAddress: "Новый адрес", nextTeacher: "Преподаватель 2", nextKind: "Практика", nextEnd: after.end, nextPair: 4)
let bytes = try JSONEncoder().encode(content)
let decoded = try JSONDecoder().decode(PairActivityAttributes.ContentState.self, from: bytes)
let transition = decoded.effective(at: time(15))
precondition(transition.room == "307" && transition.address == "Новый адрес")
precondition(transition.teacher == "Преподаватель 2" && transition.kind == "Практика")
precondition(transition.pair == 4 && transition.end == after.end && transition.isNow)
precondition(transition.nextStart == nil && transition.nextRoom.isEmpty)
var legacy = try JSONSerialization.jsonObject(with: bytes) as! [String: Any]
["nextAddress", "nextTeacher", "nextKind", "nextEnd", "nextPair"].forEach { legacy.removeValue(forKey: $0) }
let legacyBytes = try JSONSerialization.data(withJSONObject: legacy)
let previous = try JSONDecoder().decode(PairActivityAttributes.ContentState.self, from: legacyBytes)
let old = previous.effective(at: time(15))
precondition(old.room == "307" && old.address.isEmpty && old.teacher.isEmpty && old.pair == 0)
print("Live Activity: 15 selection / payload regressions passed")
"""
Path(sys.argv[2]).write_text(state + "\n" + wire + "\n" + selection + "\n" + checks)
assert "ScheduleEngine.activitySlots(on: $0, data: data)" in extra
assert "while let data = pending" in extra
assert "guard pending == nil else { return }" in extra
assert "matching.content.state != state" in extra
print("Live Activity: strict source wiring and single writer checked")
PY
if [[ "${2:-}" != --source-only ]]; then
    swift "$tmp/main.swift"
fi
