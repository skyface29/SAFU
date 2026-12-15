#!/usr/bin/env bash
# Run with the assembled SAFU root. Standalone: no credentials, network or iOS simulator.
set -euo pipefail
app="$1"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
view="$app/Sources/ScheduleView.swift"
swiftc -frontend -parse "$view"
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

# Use the actual selection, around(), step() and browsed() lookup.
# Replace only the UI effects and the clock. The older layout also compiles,
# so the same test can reproduce the 20.26 same-time navigation failure.
python3 - "$view" "$tmp/main.swift" <<'PY'
from pathlib import Path
import re,sys
view = Path(sys.argv[1]).read_text().split("struct NowCard: View {",1)[1]
picked = re.search(r'@State private (var picked: \w+\?)', view)[1]
logic = view[view.index('    private func around('):view.index('    private var swipe:')]
logic = logic.replace('private func hasRoomConflict(', 'func hasRoomConflict(').replace('private func step(', 'mutating func step(').replace('around(Date())', 'around(now)')
lookup = view.split('private func browsed(now: Date) -> some View {',1)[1].split('let past =',1)[0]
for token in ('step(w < 0 ? 1 : -1)', 'Button { step(-1) }', 'Button { step(1) }',
              '.simultaneousGesture(swipe)', 'stripFrame.insetBy(dx: -4, dy: -8).contains(v.startLocation)',
              'if picked == nil', 'live(now: now)', 'browsed(now: now)', 'let r = ScheduleEngine.nowAndNext(at: now, data: data)'):
    if token.startswith('let r = ScheduleEngine') and 'let r = homeLive(at: now)' in view: continue
    if token not in view: raise RuntimeError("Not wired to NowCard: " + token)
compat = ''
if 'ScheduleQuery.slots' in logic:
    tools = Path(sys.argv[1]).with_name('Tools.swift').read_text()
    query = tools.split('enum ScheduleQuery {',1)[1].split('\n    }',1)[0]
    compat = 'enum ScheduleQuery {' + query.replace('Date()', 'fixtureDay') + '\n    }\n}\n'
liveExpr = 'homeLive(at: now)' if 'func homeLive(' in logic else 'ScheduleEngine.nowAndNext(at: now, data: data)'
Path(sys.argv[2]).write_text('''import Foundation
enum Haptics { static func tap() {} }
enum Animation { case spring(response: Double, dampingFraction: Double) }
func withAnimation(_ animation: Animation, _ action: () -> Void) { action() }
let fixtureDay = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 16, hour: 12))!
''' + compat + '''
struct Card {
    var data: ScheduleData
    var now: Date
    ''' + picked + '\n' + logic + '''
    func shown() -> LessonSlot? {
        if picked == nil {
            let live = ''' + liveExpr + '''
            return live.current ?? live.next
        }
        ''' + lookup + '''
           return s
        }
        return nil
    }
}
''')
PY
cat >> "$tmp/main.swift" <<'SWIFT'
var checks = 0
var failures = 0
func check(_ value: Bool, _ label: String) {
    checks += 1
    if !value { failures += 1; print("FAILED: \(label)") }
}
func event(_ name: String, _ offset: Int, room: String = "401", subject: String = "Математика", duration: Int = 90) -> RuzEvent {
    let date = fixtureDay.addingTimeInterval(TimeInterval(offset * 60))
    return RuzEvent(start: date, end: date.addingTimeInterval(TimeInterval(duration * 60)),
                    subject: subject, kind: "Практика", teacher: name, room: room, address: "корпус", note: "")
}
func card(_ events: [RuzEvent], offset: Int = -1) -> Card {
    var d = ScheduleData()
    d.source = 1
    d.teacherPrefs = [:]
    d.ruzEvents = events
    return Card(data: d, now: fixtureDay.addingTimeInterval(TimeInterval(offset * 60)))
}
let a = event("А", 0), b = event("Б", 0), c = event("В", 120), previous = event("Р", -180)
var page = card([previous, a, b, c])
check(page.shown()?.lesson.teacher == "А", "first upcoming")
page.step(1)
check(page.shown()?.lesson.teacher == "Б", "same time, same room, different teacher")
page.step(1)
check(page.shown()?.lesson.teacher == "В", "advance past simultaneous lessons")
page.step(1)
check(page.shown()?.lesson.teacher == "В", "upper boundary")
page.step(-1)
check(page.shown()?.lesson.teacher == "Б", "reverse order")
page.step(-1)
check(page.picked == nil && page.shown()?.lesson.teacher == "А", "return to live card")
page.step(-1)
page.step(-1)
check(page.shown()?.lesson.teacher == "Р", "lower boundary")

var current = card([a,b,c], offset: 1)
check(current.shown()?.lesson.teacher == "Б", "live card when two lessons overlap")
current.step(-1)
check(current.shown()?.lesson.teacher == "А", "back from actual current, not first non-ended")
current.step(1)
check(current.picked == nil && current.shown()?.lesson.teacher == "Б", "forward to current")
current.step(1)
check(current.shown()?.lesson.teacher == "В", "advance from active overlap")

var duplicate = card([a,a,b,c])
duplicate.step(1)
check(duplicate.shown()?.lesson.teacher == "Б", "ignore a duplicate RUZ event")
duplicate.step(1)
check(duplicate.shown()?.lesson.teacher == "В", "duplicate cannot trap navigation")
var alternate = card([a,event("А",0,room:"402"),event("А",0,subject:"История"),c])
alternate.step(1)
check(alternate.shown()?.lesson.room == "402", "different room")
alternate.step(1)
check(alternate.shown()?.lesson.subject == "История", "different subject")
alternate.step(1)
check(alternate.shown()?.lesson.teacher == "В", "leave a group of three")

var refresh = card([a,b,c])
refresh.step(1)
let oldLesson = refresh.shown()?.lesson
refresh.data.ruzEvents = [b,a,c]
refresh.data.lastSync = fixtureDay
check(refresh.shown()?.lesson.teacher == "Б" && refresh.shown()?.lesson.id != oldLesson?.id, "selection survives reordering and fresh UUID")
refresh.data.ruzEvents = [a,c]
refresh.data.lastSync = fixtureDay.addingTimeInterval(1)
check(refresh.shown() == nil, "removed lesson is not silently replaced by another at the same time")
refresh.step(1)
check(refresh.shown()?.lesson.teacher == "В", "removed selection can be navigated away from")

var past = card([previous])
check(past.shown() == nil, "no future lesson")
past.step(-1)
check(past.shown()?.lesson.teacher == "Р", "can review last lesson")
past.step(1)
check(past.shown()?.lesson.teacher == "Р", "no phantom next lesson")
var empty = card([])
empty.step(-1)
empty.step(1)
check(empty.shown() == nil && empty.picked == nil, "empty schedule")
var future = card([event("Д",7*1440),event("Е",8*1440)])
check(future.shown()?.lesson.teacher == "Д", "inclusive next week")
future.step(1)
check(future.shown()?.lesson.teacher == "Д", "next week boundary")
SWIFT
if grep -q 'func homeLive(' "$view"; then
cat >> "$tmp/main.swift" <<'SWIFT'
let language = "Иностранный язык"
let first = event("Астахова Е. А.",0,room:"102",subject:language)
let second = event("Примерова К. Б.",0,room:"303",subject:language)
var common = event("Лектор",120,room:"404",subject:language)
common.kind = "Лекция"
for mode in SubgroupDisplayMode.allCases {
    var selected = card([first,second,common])
    selected.data.teacherPrefs = ScheduleData.defaultTeacherPrefs
    selected.data.ruzGroupNumber = "123456"
    selected.data.subgroupMode = mode
    check(selected.shown()?.lesson.room == "102", "no selection: retain legacy teacher")
    selected.data.setSubgroupChoice(second.teacher, for: language)
    check(selected.shown()?.lesson.room == "303", "explicit teacher overrides default")
    selected.now = fixtureDay.addingTimeInterval(60)
    check(selected.shown()?.lesson.room == "303", "active lesson")
    selected.step(1)
    check(selected.shown()?.lesson.room == "404", "common lecture remains available")
    selected.step(-1)
    check(selected.shown()?.lesson.room == "303", "back from shared lecture")
    selected.data.setSubgroupChoice("Устаревший выбор", for: language)
    check(selected.shown()?.lesson.room == "404", "stale preference never substitutes a different teacher")
    selected.data.setSubgroupChoice(second.teacher, for: language)
    selected.data.ruzGroupNumber = "654321"
    check(selected.shown()?.lesson.room == "102", "different group retains default")
    selected.data.ruzGroupNumber = "123456"
    selected.data.ruzEvents.append(event(second.teacher, 0, room:"304", subject:language))
    if let ambiguous = selected.shown() {
        check(selected.hasRoomConflict(ambiguous), "two different rooms: do not guess")
    } else { check(false, "ambiguous room keeps the lesson") }
    selected.data.setSubgroupChoice(nil, for: language)
    check(selected.shown()?.lesson.room == "102", "clear selection")
    var single = card([first])
    single.data.subgroupMode = mode
    single.data.setSubgroupChoice(second.teacher, for: language)
    check(single.shown() == nil, "no matching class")
}
SWIFT
fi
cat >> "$tmp/main.swift" <<'SWIFT'
print("NowCard: \(checks-failures)/\(checks) Swift checks passed")
if failures > 0 { exit(1) }
SWIFT
swiftc -swift-version 5 -module-cache-path "$tmp/module-cache" "$app/Shared/Schedule.swift" "$app/Shared/Subgroups.swift" "$tmp/Fixtures.swift" "$tmp/main.swift" -o "$tmp/now-card"
TZ=Europe/Moscow "$tmp/now-card"
