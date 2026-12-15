#!/usr/bin/env bash
# Run against the assembled iPhone tree. No network, accounts, shared storage or notifications.
set -euo pipefail
app="${1:-SAFU}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
swiftc -frontend -parse "$app/Sources/ScheduleStore.swift" "$app/Sources/ScheduleView.swift" "$app/Sources/Registration.swift"
python3 - "$app" "$tmp" <<'PY'
from pathlib import Path
import sys
app, tmp = map(Path, sys.argv[1:])
view = (app / 'Sources/ScheduleView.swift').read_text()
chip = view.split('private var syncChip: some View {', 1)[1].split('// MARK:', 1)[0]
empty = view.split('private func subgroupDayContent(', 1)[1].split('private func scheduleCard(', 1)[0]
assert 'if schedule.data.usesRuz { syncChip }' in view
assert 'await schedule.sync(force: true)' in chip and '.disabled(schedule.syncing)' in chip
assert 'schedule.savedScheduleCaption' in chip and 'Label("Повторить"' in chip
assert 'minHeight: 44' in chip and '"schedule.refresh"' in chip
assert 'if !schedule.syncing, let notice = schedule.refreshNotice' in chip
assert empty.index('if busy {') < empty.index('isPastUnknown') < empty.index('let notice = schedule.refreshNotice') < empty.index('title: "Пар нет"')
assert 'text: notice.hint' in empty and 'subgroupMenu(allRows)' in empty
assert '.refreshable { await schedule.sync(force: true) }' in view
assert '.simultaneousGesture(' in view and 'shift(days: value.translation.width < 0 ? 1 : -1)' in view
assert 'schedule.reloadFromDisk(restoringBackup: true)' in (app / 'Sources/Registration.swift').read_text()
print("Offline: retry, accessibility, empty-state priority, subgroups, pull-to-refresh, swipe and backup wiring passed")

# Exercise the exact refresh, group selection, archive and merging code. Replace
# Apple UI/storage integrations only, without modifying the app source on disk.
store = (app / 'Sources/ScheduleStore.swift').read_text()
store = store[:store.index('// MARK: - Архив прошлых пар')]
store = store.replace('import WidgetKit', '').replace(': ObservableObject {', ' {').replace('@Published ', '')
store = store.replace('UserDefaults.standard', 'MockDefaults.standard')
start, end = store.index('    private static let relative:'), store.index('    @MainActor\n    func sync(')
store = store[:start] + store[end:]  # RelativeDateTimeFormatter isn't in Linux Foundation
(tmp/'Store.swift').write_text(store)
model = (app / 'Shared/Schedule.swift').read_text()
model = model[:model.index('enum SharedSchedule {')] + model[model.index('final class ScheduleCache {'):]
ruz = (app / 'Shared/Ruz.swift').read_text()
model += '\n' + ruz[ruz.index('struct RuzEvent:'):ruz.index('// MARK: - Помощники')]
(tmp/'Model.swift').write_text(model)
PY
cat > "$tmp/Fixtures.swift" <<'SWIFT'
import Foundation
enum AddressFormat {
    static func isRemote(_ text: String) -> Bool { false }
    static func isRemoteNote(_ text: String) -> Bool { false }
    static func decode(room: String, address: String, buildings: [Building]) -> (room: String, address: String) { (room, address) }
}
enum EventText { static func cleanSubject(_ raw: String) -> (subject: String, extra: String) { (raw, "") } }
enum Fmt {
    static func formatter(_ pattern: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ru_RU")
        f.dateFormat = pattern
        return f
    }
}
final class MockDefaults {
    static let standard = MockDefaults()
    var method: String?
    var backup: Data?
    func set(_ value: Any, forKey key: String) { if key == "ruz.lastMethod" { method = value as? String } }
    func string(forKey key: String) -> String? { method }
    func data(forKey key: String) -> Data? { key == SharedSchedule.key ? backup : nil }
    func integer(forKey key: String) -> Int { 0 }
    func bool(forKey key: String) -> Bool { true }
    func removeObject(forKey key: String) {}
}
enum SharedSchedule {
    static let key = "schedule.v1"
    static var disk = ScheduleData()
    static var backgroundSave: ScheduleData?
    static func load() -> ScheduleData { disk }
    static func save(_ d: ScheduleData) { if d.ruzGroupNumber == "bg" { backgroundSave = d } }
}
enum RuzArchive {
    static func load(for d: ScheduleData) -> [RuzEvent] { [] }
    static func save(_ d: ScheduleData) {}
    static func remove(for d: ScheduleData) {}
}
enum WidgetBridge { static func publish(_ d: ScheduleData) {} }
struct WidgetCenter { static let shared = WidgetCenter(); func reloadAllTimelines() {} }
enum PairNotifier { static func reschedule(data: ScheduleData) {} }
enum LiveActivityManager { static func update(data: ScheduleData) {} }
enum CommutePlanner { static func scheduleNotifications(data: ScheduleData) {} }
enum MorningBrief { static func schedule(data: ScheduleData) {} }
typealias WakePlanner = MorningBrief
typealias WeeklyDigest = MorningBrief
enum BusLiveManager { static func auto(data: ScheduleData) {} }
enum SubjectFolders { static func ensureAll(_ subjects: [String]) {} }
enum ScheduleQuery { static func subjects(_ data: ScheduleData) -> [String] { [] } }
struct ScheduleChange: Codable {}
enum ChangeDetector {
    static func upcoming(_ data: ScheduleData) -> [RuzEvent] { data.ruzEvents }
    static func diff(before: [RuzEvent], after: [RuzEvent]) -> [ScheduleChange] { [] }
    static func notify(_ changes: [ScheduleChange]) { fatalError("unexpected notification") }
}
@MainActor enum Feed {
    static var calls = 0
    static var output: RuzResult?
    static var failure = false
    static var paused = Set<String>()
    static var pending = [String: CheckedContinuation<RuzResult?, Error>]()
    static func get(_ key: String) async throws -> RuzResult? {
        calls += 1
        if paused.remove(key) != nil {
            return try await withCheckedThrowingContinuation { pending[key] = $0 }
        }
        if failure { throw URLError(.notConnectedToInternet) }
        return output
    }
    static func wait(_ key: String) async {
        for _ in 0..<10000 {
            if pending[key] != nil { return }
            await Task.yield()
        }
        fatalError("request never started: \(key)")
    }
    static func finish(_ key: String, _ result: RuzResult?) { pending.removeValue(forKey: key)!.resume(returning: result) }
}
enum Mirror {
    static func mirrorOnly(_ id: Int) -> Bool { id >= 1000 || id == 23 }
    @MainActor static func load(number: String, institution: Int, timeout: TimeInterval = 20) async throws -> RuzResult? {
        try await Feed.get(number)
    }
}
enum RuzClient {
    static var requestTimeout: TimeInterval = 25
    static var useICS = true
    static var id: String?
    static var response: RuzResult?
    @MainActor static func findGroupID(number: String, institution: Int) async throws -> String? {
        if Feed.paused.contains("lookup") { _ = try await Feed.get("lookup") }
        return id
    }
    @MainActor static func load(groupID: String) async throws -> RuzResult {
        if Feed.paused.contains("ruz") { return try await Feed.get("ruz")! }
        guard let r = response else { throw URLError(.timedOut) }
        return r
    }
    @MainActor static func loadWeek(groupID: String, monday: Date) async -> [RuzEvent] {
        (try? await Feed.get("archive"))?.events ?? []
    }
}
enum TeacherMode {
    static var isOn = false
    static var query = "А"
    @MainActor static func scan(institution: Int, query: String, force: Bool,
                                progress: @escaping @MainActor (Int, Int) -> Void) async throws -> (events: [RuzEvent], groups: [String]) {
        progress(1, 2)
        let r = try await Feed.get("teacher")
        progress(2, 2)
        return (r?.events ?? [], ["Группа"])
    }
}
SWIFT
cat > "$tmp/Checks.swift" <<'SWIFT'
import Foundation
@main struct OfflineChecks {
    @MainActor static func main() async {
        var checks = 0
        func check(_ result: Bool, _ why: String) {
            precondition(result, why)
            checks += 1
        }
        let store = ScheduleStore()
        let date = Calendar.current.startOfDay(for: Date()).addingTimeInterval(11 * 3600)
        let last = Date(timeIntervalSince1970: 1765791000)
        func result(_ name: String) -> RuzResult {
            let item = RuzEvent(start: date, end: date.addingTimeInterval(5400), subject: name, kind: "Лекция",
                                teacher: "", room: "101", address: "", note: "")
            return RuzResult(events: [item], method: "test", notice: nil)
        }
        let old = result("old"), fresh = result("fresh")
        let empty = RuzResult(events: [], method: "test", notice: "В РУЗ пока нет пар на эти недели.")
        store.connectRuz(number: "101", institution: 3, id: "11")
        store.data.lastSync = last
        store.data.ruzEvents = old.events
        store.data.syncInfo = "old status"
        Feed.failure = true
        await store.sync(force: true)
        check(store.refreshNotice == .failed && !store.syncing, "failed fetch is visible")
        check(store.data.lastSync == last && store.data.ruzEvents == old.events, "failure preserves snapshot")
        check(store.savedScheduleCaption.contains(Fmt.formatter("dd.MM.yyyy, HH:mm").string(from: last)), "date of last real data")
        check(store.data.syncInfo == "old status" && store.syncMessage != "old status", "failure doesn't replace saved metadata")
        check(ScheduleEngine.slots(on: date, data: store.data).map(\.lesson.subject) == ["old"], "cached rows are still available")
        Feed.failure = false
        Feed.output = empty
        await store.sync(force: true)
        check(store.refreshNotice == .empty && store.syncMessage == empty.notice, "vacation/empty reply is not connection failure")
        check(store.data.lastSync == last && store.data.ruzEvents == old.events, "empty reply doesn't redate or erase cache")
        let n = Feed.calls
        await store.sync()
        check(Feed.calls == n && store.refreshNotice == .empty, "automatic requests are throttled")
        Feed.output = fresh
        await store.sync(force: true)
        check(Feed.calls == n + 1 && store.refreshNotice == nil, "retry bypasses throttle and resets warning")
        check(store.data.lastSync! > last && store.data.ruzEvents == fresh.events, "fresh data visible")
        check(ScheduleEngine.slots(on: date.addingTimeInterval(86400), data: store.data).isEmpty && store.refreshNotice == nil, "regular free day remains free")
        let stamp = store.data.lastSync
        store.connectRuz(number: " 101 ", institution: 3, id: "11")
        check(store.data.lastSync == stamp && store.data.ruzEvents == fresh.events, "same group reconnect keeps timestamp")
        store.connectRuz(number: "102", institution: 3, id: "11")
        check(store.data.ruzEvents.isEmpty && store.data.lastSync == nil && store.data.syncInfo.isEmpty, "no old rows or timestamp under new group")
        check(store.data.ruzGroupID.isEmpty, "no fallback to previous group's id")
        Feed.failure = true
        await store.sync(force: true)
        check(store.refreshNotice == .failed && !store.savedScheduleCaption.contains("Данные от"), "failed initial sync never advertises a snapshot")
        Feed.failure = false
        Feed.output = nil
        await store.sync(force: true)
        check(store.refreshNotice == .missingGroup && store.data.ruzEvents.isEmpty, "separate unknown group state")
        RuzClient.id = "12"
        RuzClient.response = empty
        await store.sync(force: true)
        check(store.refreshNotice == .empty && store.data.ruzGroupID == "12" && store.data.lastSync == nil, "resolved group id kept on vacation")
        RuzClient.response = fresh
        await store.sync(force: true)
        check(store.data.ruzGroupID == "12" && store.refreshNotice == nil && store.data.ruzEvents == fresh.events, "direct RUZ fallback")
        RuzClient.response = nil
        await store.sync(force: true)
        check(store.refreshNotice == .failed && store.data.ruzEvents == fresh.events, "direct RUZ timeout preserves cache")
        store.connectRuz(number: "102", institution: 23, id: "13")
        check(store.data.ruzEvents.isEmpty && store.refreshNotice == nil, "school change clears stale state")
        Feed.failure = true
        await store.sync(force: true)
        check(store.refreshNotice == .failed && store.syncMessage!.contains("колледжа"), "college unavailable")
        Feed.failure = false
        Feed.output = empty
        await store.sync(force: true)
        check(store.refreshNotice == .empty && store.data.lastSync == nil && store.data.ruzEvents.isEmpty, "first empty response distinct")
        Feed.output = fresh
        await store.sync(force: true)
        store.connectRuz(number: "102", institution: 23, id: "14")
        check(store.data.ruzEvents.isEmpty && store.data.lastSync == nil, "different explicit id")
        store.useManual()
        let beforeManual = Feed.calls
        await store.sync(force: true)
        check(!store.data.usesRuz && store.refreshNotice == nil && beforeManual == Feed.calls, "manual mode makes no request")
        store.connectRuz(number: "old", institution: 3, id: "15")
        Feed.paused = ["old", "new"]
        let previous = Task { await store.sync(force: true) }
        await Feed.wait("old")
        let priorCount = Feed.calls
        await store.sync(force: true)
        check(Feed.calls == priorCount && store.syncing, "duplicate tap doesn't start second request")
        store.connectRuz(number: "new", institution: 3, id: "16")
        let replacement = Task { await store.sync(force: true) }
        await Feed.wait("new")
        Feed.finish("old", old)
        await previous.value
        check(store.data.ruzEvents.isEmpty && store.syncing, "late response can't dismiss or overwrite new request")
        Feed.finish("new", fresh)
        await replacement.value
        check(!store.syncing && store.data.ruzEvents == fresh.events, "only new response applies")
        Feed.paused = ["new"]
        let cancelled = Task { await store.sync(force: true) }
        await Feed.wait("new")
        cancelled.cancel()
        Feed.finish("new", old)
        await cancelled.value
        check(!store.syncing && store.refreshNotice == nil && store.data.ruzEvents == fresh.events, "cancel is not a connection failure")
        Feed.paused = ["archive"]
        let archive = Task { await store.loadArchiveWeek(date.addingTimeInterval(-21 * 86400)) }
        await Feed.wait("archive")
        store.connectRuz(number: "another", institution: 3)
        Feed.finish("archive", old)
        await archive.value
        check(!store.loadingWeek && store.data.ruzEvents.isEmpty, "old archive response ignored")
        Feed.output = nil
        Feed.paused = ["lookup"]
        let lookup = Task { await store.sync(force: true) }
        await Feed.wait("lookup")
        store.connectRuz(number: "third", institution: 3, id: "18")
        Feed.finish("lookup", nil)
        await lookup.value
        check(store.refreshNotice == nil && store.data.ruzGroupID == "18", "old group lookup ignored")
        Feed.paused = ["ruz"]
        let ruz = Task { await store.sync(force: true) }
        await Feed.wait("ruz")
        store.clearRuzCache()
        Feed.finish("ruz", old)
        await ruz.value
        check(!store.syncing && store.data.ruzEvents.isEmpty && store.data.lastSync == nil, "late response can't repopulate cleared cache")
        TeacherMode.isOn = true
        store.connectTeacher(institution: 3)
        Feed.output = old
        await store.sync(force: true)
        let teacherTime = store.data.lastSync
        check(store.data.ruzEvents == old.events && store.teacherProgress == nil, "teacher mode")
        Feed.failure = true
        await store.sync(force: true)
        check(store.refreshNotice == .failed && store.data.lastSync == teacherTime && store.teacherProgress == nil, "teacher failure")
        Feed.failure = false
        Feed.output = empty
        await store.sync(force: true)
        check(store.refreshNotice == .empty && store.data.lastSync == teacherTime, "teacher empty response")
        TeacherMode.query = "Б"
        store.connectTeacher(institution: 3)
        check(store.data.ruzEvents.isEmpty && store.refreshNotice == nil, "different teacher")
        Feed.paused = ["teacher"]
        let teacher = Task { await store.sync(force: true) }
        await Feed.wait("teacher")
        TeacherMode.isOn = false
        store.connectRuz(number: "last", institution: 5, id: "21")
        Feed.finish("teacher", old)
        await teacher.value
        check(store.teacherProgress == nil && store.data.ruzEvents.isEmpty, "stale teacher progress and events ignored")
        store.data.ruzEvents = old.events
        check(store.savedScheduleCaption == "Показаны сохранённые пары", "archive-only fallback doesn't invent a date")
        for (number, sameSchool, sameID) in [("last", true, true), ("other", true, false), ("last", false, false)] {
            var stored = store.data
            stored.ruzGroupNumber = number
            stored.ruzInstitution = sameSchool ? 5 : 6
            stored.ruzGroupID = sameID ? "21" : "22"
            stored.lastSync = Date().addingTimeInterval(3600)
            stored.ruzEvents = fresh.events
            SharedSchedule.disk = stored
            store.reloadFromDisk()
            try? await Task.sleep(nanoseconds: 50_000_000)
            check(store.data.ruzGroupNumber == "last" && store.data.ruzInstitution == 5 && store.data.ruzEvents == fresh.events,
                  "only matching disk refresh accepted")
        }
        SharedSchedule.disk.lastSync = last
        MockDefaults.standard.backup = try! JSONEncoder().encode(SharedSchedule.disk)
        store.reloadFromDisk(restoringBackup: true)
        try? await Task.sleep(nanoseconds: 50_000_000)
        check(store.data.ruzInstitution == 6 && store.data.lastSync == last, "explicit older backup may change source")
        var backup = SharedSchedule.disk
        backup.ruzInstitution = 8
        MockDefaults.standard.backup = try! JSONEncoder().encode(backup)
        store.reloadFromDisk(restoringBackup: true)
        try? await Task.sleep(nanoseconds: 50_000_000)
        check(store.data.ruzInstitution == 8, "backup may have equal timestamp")
        backup.source = 0
        backup.lastSync = nil
        MockDefaults.standard.backup = try! JSONEncoder().encode(backup)
        store.reloadFromDisk(restoringBackup: true)
        try? await Task.sleep(nanoseconds: 50_000_000)
        check(!store.data.usesRuz && store.data.lastSync == nil, "manual backup with no timestamp")
        for raw in [nil, Data("invalid".utf8)] {
            MockDefaults.standard.backup = raw
            store.reloadFromDisk(restoringBackup: true)
            try? await Task.sleep(nanoseconds: 50_000_000)
            check(!store.data.usesRuz && store.data.ruzInstitution == 8, "missing or corrupt backup cannot fall back to another source")
        }
        SharedSchedule.disk.ruzGroupNumber = "bg"
        SharedSchedule.disk.lastSync = last
        Feed.paused.insert("bg")
        let background = Task { await ScheduleStore.backgroundSync() }
        await Feed.wait("bg")
        SharedSchedule.disk.ruzGroupNumber = "new"
        Feed.finish("bg", fresh)
        await background.value
        check(SharedSchedule.backgroundSave == nil, "background response for switched group ignored")
        SharedSchedule.disk.ruzGroupNumber = "bg"
        Feed.output = fresh
        await ScheduleStore.backgroundSync()
        check(SharedSchedule.backgroundSave?.lastSync != last && SharedSchedule.backgroundSave?.ruzEvents == fresh.events, "normal background sync still saves")
        print("Offline: \(checks) real Swift checks passed")
    }
}
SWIFT
set --
if [[ "$(uname -s)" == Linux ]] && ! command -v ld.gold >/dev/null && command -v ld.lld >/dev/null; then
    set -- -use-ld=lld
fi
swiftc "$@" -swift-version 5 -parse-as-library "$tmp/Model.swift" "$app/Shared/Subgroups.swift" \
    "$tmp/Store.swift" "$tmp/Fixtures.swift" "$tmp/Checks.swift" -o "$tmp/offline"
TZ=Europe/Moscow "$tmp/offline"
