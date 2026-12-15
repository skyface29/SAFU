// Compiled by test-schedule-stress.py with the shipping logic, not the app UI.
// All fixtures are local; session, network and persistent storage are not used.
import Dispatch

private func require(_ value: @autoclosure () -> Bool, _ why: @autoclosure () -> String) {
    if !value() { fatalError("Offline stress: " + why()) }
}

private func navigationTests() {
    let view = ScheduleView()
    let home = HomeSwipe()
    var days = 0, weeks = 0, homeDecisions = 0
    // Include exact edges: small drags, diagonals and vertical scroll must not page.
    let widths = [-140,-90,-75,-71,-70,-61,-60,-51,-50,-30,0,30,50,51,60,61,70,71,75,90,140]
    let heights = [-100,-60,-50,-40,0,40,50,60,100]
    for w in widths {
        for h in heights {
            let t = CGSize(width: CGFloat(w), height: CGFloat(h))
            for week in [-52,-1,0,1,52] {
                for day in 1...6 {
                    view.day = day
                    view.weekOffset = week
                    let taps = Haptics.count
                    view.drag(Touch(translation: t))
                    let change = abs(w) > 60 && abs(w) * 2 > abs(h) * 3 ? (w < 0 ? 1 : -1) : 0
                    let expected = 6 * week + day + change
                    require((1...6).contains(view.day) && view.weekOffset * 6 + view.day == expected,
                            "day swipe week=\(week) day=\(day) w=\(w) h=\(h)")
                    require(change == 0 || view.forward == (change > 0), "day swipe direction")
                    require(Haptics.count - taps == abs(change), "spurious or duplicate day haptic")
                    days += 1
                }
            }
            // In the file strip and its padded boundary the inner scroller wins.
            let starts: [(CGPoint, Bool)] = [
                (CGPoint(x: 100, y: 140), true), (CGPoint(x: 21, y: 113), true),
                (CGPoint(x: 10, y: 140), false), (CGPoint(x: 120, y: 161), false),
            ]
            for (p, inside) in starts {
                home.steps.removeAll(keepingCapacity: true)
                home.drag(Touch(translation: t, startLocation: p))
                let move = !inside && abs(w) > 50 && abs(w) * 5 > abs(h) * 7
                let expected: [Int] = move ? [w < 0 ? 1 : -1] : []
                require(home.steps == expected, "home swipe w=\(w) h=\(h) strip=\(inside)")
                homeDecisions += 1
            }
        }
    }
    for today in 1...6 {
        ScheduleView.todayIndex = today
        for direction in [-1,1] {
            for week in [-52,-1,0,1,52] {
                for day in 1...6 {
                    view.day = day
                    view.weekOffset = week
                    let taps = Haptics.count
                    view.page(direction)
                    require(view.weekOffset == week + direction && view.forward == (direction > 0),
                            "week direction")
                    require(view.day == (week + direction == 0 ? today : 1), "today or Monday")
                    require(Haptics.count == taps + 1, "week haptic")
                    weeks += 1
                }
            }
        }
    }
    print("PASS: day swipe vectors \(days), week transitions \(weeks), home gesture decisions \(homeDecisions)")
}

private func attendanceTests() {
    var cases = 0
    let directions: [(Int, Int, Mark)] = [(1,0,.present),(-1,0,.absent),(0,1,.late),(0,-1,.excused)]
    for (dx,dy,mark) in directions {
        for length in [0,23,24,37,38,39,104,105,106,210] {
            for predicted in [-220,0,204,205,206] {
                let t = CGSize(width: CGFloat(dx * length), height: CGFloat(dy * length))
                let end = CGSize(width: CGFloat(dx * predicted), height: CGFloat(dy * predicted))
                let expect = length >= 105 || (length >= 38 && predicted >= 205)
                require(RollCallSwipe.decision(t, predicted: end) == (expect ? mark : nil),
                        "attendance \(mark) length=\(length) predicted=\(predicted)")
                require(RollCallSwipe.direction(t) == (length >= 24 ? mark : nil), "arming")
                require((0...1).contains(RollCallSwipe.progress(t)), "unbounded drag progress")
                cases += 1
            }
        }
    }
    for x in [-215,-205,205,215] {
        for y in [-215,-205,205,215] {
            let v = CGSize(width: CGFloat(x), height: CGFloat(y))
            require(RollCallSwipe.decision(v, predicted: v) == nil, "ambiguous diagonal \(x),\(y)")
            cases += 1
        }
    }
    print("PASS: attendance directional, threshold and diagonal cases \(cases)")
}

private func bellTests(_ start: Date) {
    let bells = [500,610,720,870,975,1080,1185]
    let labels = ["К первой паре", "Ко второй паре", "К третьей паре", "К четвёртой паре",
                  "К пятой паре", "К шестой паре", "К седьмой паре"]
    for minute in 0..<1440 {
        let instant = start.addingTimeInterval(Double(minute * 60))
        let actual = Bells.confirmedPair(for: instant)
        let expected = bells.firstIndex(of: minute)
        require(actual == expected.map { $0 + 1 }, "wrong bell at minute=\(minute)")
        let time = String(format: "%d:%02d", minute / 60, minute % 60)
        let caption = FirstPairCaption.label(pair: actual, time: time)
        require(caption == (expected.map { labels[$0] } ?? "Начало в \(time)"), "wrong caption at \(time)")
    }
    print("PASS: 1440 Moscow start minutes, all seven confirmed bells and fallback captions")
}

private func scheduleTests(_ start: Date) throws {
    let subject = "Иностранный язык"
    let candidates = ["Образцова А. В.", "Образцова М. В."]
    let days = 180
    var data = ScheduleData()
    data.source = 1
    data.semesterStart = start
    data.ruzGroupNumber = "123456"
    data.teacherPrefs = [:]
    for n in 0..<days {
        let date = start.addingTimeInterval(Double(n * 86400))
        // In addition to ordinary gaps, use a six-day week with Sunday empty.
        guard n % 7 != 6 else { continue }
        func add(_ minute: Int, _ name: String, _ teacher: String, _ room: String, _ kind: String) {
            let time = date.addingTimeInterval(Double(minute * 60))
            data.ruzEvents.append(RuzEvent(start: time, end: time.addingTimeInterval(95 * 60),
                subject: name, kind: kind, teacher: teacher, room: room, address: "А-НСД17", note: ""))
        }
        add(610, "Логика", "Лектор", "301", "Лекция")
        for i in [n % 2, 1 - n % 2] {
            add(720, subject, candidates[i], String(410 + i), "Практика")
        }
        add(975, "Математика", "Лектор", "502", "Лекция")
    }
    let before = try JSONEncoder().encode(data)
    var samples = [UInt64]()
    var paths = 0
    for selection in [nil, candidates[0], candidates[1]] as [String?] {
        data.setSubgroupChoice(selection, for: subject)
        let restored = try JSONDecoder().decode(ScheduleData.self, from: JSONEncoder().encode(data))
        require(restored.subgroupChoice(for: subject) == selection, "selection lost after decoding")
        for mode in SubgroupDisplayMode.allCases {
            data.subgroupMode = mode
            for n in 0..<days {
                let day = start.addingTimeInterval(Double(n * 86400))
                let then = DispatchTime.now().uptimeNanoseconds
                let rows = ScheduleEngine.subgroupRows(on: day, data: data)
                let blocks = Subgroups.scheduleBlocks(rows, mode: mode)
                let personal = ScheduleEngine.activitySlots(on: day, data: data)
                samples.append(DispatchTime.now().uptimeNanoseconds - then)
                paths += 1
                if n % 7 == 6 {
                    require(rows.isEmpty && blocks.isEmpty && personal.isEmpty, "unexpected Sunday")
                    continue
                }
                require(rows.count == 4 && blocks.count == 3, "missing or doubled cards day=\(n)")
                require(Set(blocks.map { $0.id }).count == blocks.count, "duplicate stable id")
                require(Set(blocks.map { $0.scrollID }).count == blocks.count, "duplicate scroll anchor")
                require(blocks.map { $0.primary.slot.displayPair } == [2,3,5], "gaps wrongly numbered")
                require(Set(blocks[1].pickerTeachers) == Set(candidates), "lost teacher menu")
                if let selected = selection {
                    require(blocks[1].primary.slot.lesson.teacher == selected, "wrong highlighted subgroup")
                    require(blocks[1].alternatives.count == (mode == .onlyMine ? 0 : 1), "mode leak")
                    require(personal.count == 3 && personal[1].lesson.teacher == selected,
                            "other subgroup exposed to activity")
                } else {
                    require(blocks[1].allRows.count == 2 && personal.map { $0.lesson.room } == ["301","502"],
                            "guessed a personal subgroup without a choice")
                }
                let boundaries = ScheduleEngine.boundaries(after: day, data: data)
                require(boundaries == Array(Set(boundaries)).sorted() && boundaries.allSatisfy { $0 > day },
                        "invalid activity boundary times")
            }
        }
    }
    data.ruzGroupNumber = "123457"
    require(data.subgroupChoice(for: subject) == nil, "group-specific choice leaked")
    let fresh = try JSONDecoder().decode(ScheduleData.self, from: before)
    require(fresh.subgroupChoice(for: subject) == nil, "mutated previous save")
    let sorted = samples.sorted()
    let p50 = sorted[(sorted.count - 1) / 2], p95 = sorted[(sorted.count - 1) * 95 / 100]
    print("PASS: \(paths) day/mode/choice cases over \(data.ruzEvents.count) fixture events")
    print("CPU only (not UI frames): subgroup rows + blocks + personal slots, p50 \(p50 / 1000) μs, p95 \(p95 / 1000) μs")
}

private func buildingTests(_ monday: Date) {
    // The building editor mutates data.buildings without changing lastSync, the
    // lesson list or the RUZ buffer. Warm all three cache paths before each edit.
    let code = "А-НСД17"
    let fallback = "наб. Северной Двины, д. 17"
    var states = 0
    for useRuz in [false, true] {
        var data = ScheduleData()
        data.semesterStart = monday
        data.buildings = [Building(name: code, address: "Старый адрес")]
        if useRuz {
            data.source = 1
            data.ruzGroupNumber = "123456"
            let time = monday.addingTimeInterval(610 * 60)
            data.lastSync = time
            data.ruzEvents = [RuzEvent(start: time, end: time.addingTimeInterval(95 * 60),
                subject: "Логика", kind: "Лекция", teacher: "Лектор", room: "17",
                address: code, note: "")]
        } else {
            data.lessons = [Lesson(subject: "Логика", weekday: 1, pair: 2, room: "17", building: code)]
        }
        func checkAddress(_ expected: String) {
            let pages = [
                ScheduleEngine.slots(on: monday, data: data),
                ScheduleCache.shared.range(from: monday, days: 1, data: data),
                ScheduleEngine.activitySlots(on: monday, data: data)
            ]
            for slots in pages {
                require(slots.count == 1 && slots[0].address == expected && slots[0].lesson.room == "17",
                        "stale building; RUZ=\(useRuz), expected=\(expected), got=\(slots.first?.address ?? "nil")")
            }
            states += 1
        }
        checkAddress("Старый адрес")
        data.buildings[0].address = "Исправленный адрес"
        checkAddress("Исправленный адрес")
        data.buildings[0].name = "Новый код"
        checkAddress(useRuz ? fallback : code)
        data.buildings.append(Building(name: code, address: "Другой корпус"))
        checkAddress("Другой корпус")
        data.buildings.removeLast()
        checkAddress(useRuz ? fallback : code)
    }
    print("PASS: \(states) manual/RUZ building states through day, range and personal-slot caches")
}

let start = ISO8601DateFormatter().date(from: "2026-12-06T21:00:00Z")! // Monday, Moscow midnight
require(Calendar.current.component(.hour, from: start) == 0 && ScheduleEngine.weekday(of: start) == 1,
        "Expected Moscow fixture calendar")
navigationTests()
attendanceTests()
bellTests(start)
try scheduleTests(start)
buildingTests(start)

