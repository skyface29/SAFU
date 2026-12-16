#!/usr/bin/env python3
"""Verify the cold-start completion patch from the same Swift code as the app."""
from pathlib import Path
import math
import re
import shutil
import subprocess
import sys
import tempfile

if not __debug__:
    raise SystemExit("Run without Python optimization so that assertions execute")

app = Path(sys.argv[1])
view = app / "Sources/SAFUApp.swift"
src = view.read_text()

def section(start, end):
    return src[src.index(start):src.index(end, src.index(start) + len(start))]

flow = section("private struct SplashPlayback {", "@main")
boot = section("@main", "enum MemoryGuard")
motion = section("private enum SplashMotion {", "private struct SplashSnowflake:")
mark = section("private struct SplashSnowflake:", "private struct SplashView:")
splash = section("private struct SplashView:", "final class NotificationDelegate:")

# Follow WindowGroup -> actual overlay -> both real completion producers -> dismissal.
assert boot.count("SplashView(") == 1 and boot.count("showSplash = true") == 1 and boot.count("showSplash = false") == 1
assert "if showSplash {" in boot
assert ".allowsHitTesting(!showSplash)" in boot and ".accessibilityHidden(showSplash)" in boot
assert "splashVisibleAt" not in boot and "Date().timeIntervalSince" not in boot
assert "splashPlayback.waitingForMotion(visible: showSplash, reduceMotion: reduceMotion)" in boot
assert "splashPlayback.canDismiss(visible: showSplash, storesReady: boot.stores != nil, reduceMotion: reduceMotion)" in boot
assert "snowflakeFinished: { splashPlayback.snowflakeFinished = true }" in boot
assert "textFinished: { splashPlayback.textFinished = true }" in boot
assert "SplashSnowflake(reduceMotion: reduceMotion, onFinished: snowflakeFinished)" in splash
assert "withAnimation(.spring(response: 0.5, dampingFraction: 0.62), completionCriteria: .removed)" in splash
assert re.search(r"\} completion: \{\s*textFinished\(\)", splash)
assert ".onAppear {\n            guard !pop else { return }" in splash and "if reduceMotion {\n                pop = true" in splash
assert "var onFinished: (@MainActor () -> Void)?" in mark
assert mark.count("mark.onFinished = onFinished") == 2  # initial construction and on update
assert "guard !played, !UIAccessibility.isReduceMotionEnabled" in mark and "guard window != nil else" in mark
assert mark.index("entrance.delegate = self") < mark.index("layer.add(entrance, forKey: motionKey)")
assert "nonisolated func animationDidStop(_ animation: CAAnimation, finished: Bool)" in mark
assert "guard finished else { return }" in mark and "Task { @MainActor [weak self] in self?.onFinished?() }" in mark
assert "if reduceMotion { mark.finish() }" in mark and 'Button("Повторить", action: retry)' in splash
assert "retry: bootPhase == .active ? { startBoot() } : nil" in boot

# Cold readiness work is independent of motion; the only scene-phase task
# remains the pre-existing startup and protected-data recovery.
start = section(".task(id: bootPhase)", ".onReceive(")
assert "guard boot.stores == nil else { return }" in start
assert "45_000_000" in start and "startBoot()" in start and "splashPlayback" not in start
assert "UIApplication.protectedDataDidBecomeAvailableNotification" in boot

watch = section(".task(id: waitingForSplashMotion)", ".task(id: canDismissSplash)")
exit_task = section(".task(id: canDismissSplash)", "// Фоновое обновление")
assert "Task.sleep(for: SplashPlayback.watchdog)" in watch and "catch { return }" in watch
assert "guard !Task.isCancelled, waitingForSplashMotion else { return }" in watch
assert "splashPlayback.timedOut = true" in watch
assert "guard canDismissSplash, !Task.isCancelled else { return }" in exit_task
assert "Task.sleep" not in exit_task and "bootPhase" not in watch + exit_task
assert "withAnimation(reduceMotion ? nil : .easeOut(duration: 0.16)) { showSplash = false }" in exit_task
assert ".onChange(of: reduceMotion, initial: true)" in boot and "guard reduceMotion else { return }" in boot
assert "UILaunchScreen: {}" in (app / "project.yml").read_text()

# The effect itself is unchanged: no extra draw loop, repeat, or delayed pose.
assert not any(k in motion + mark + splash for k in ("repeatForever", "repeatCount", ".rotationEffect(",
                                                    "Task.sleep", "TimelineView(", "CADisplayLink"))
assert "turn.fromValue = -2 * Double.pi / 3" in motion and "turn.toValue = 0.0" in motion
assert motion.count(".duration = duration") == 3 and "pop.values = [0.4, 1.05, 1.0]" in motion
duration = float(re.search(r"duration: CFTimeInterval = ([\d.]+)", motion)[1])
assert duration == 0.45
x1, y1, x2, y2 = map(float, re.search(r"controlPoints: ([\d., ]+)\)", motion)[1].split(","))

def cubic(t, a, b):
    return 3 * t * (1 - t)**2 * a + 3 * t**2 * (1 - t) * b + t**3

def angle(elapsed):
    lo, hi = 0., 1.
    for _ in range(32):
        t = (lo + hi) / 2
        if cubic(t, x1, x2) < elapsed / duration:
            lo = t
        else:
            hi = t
    return math.degrees(-2 * math.pi / 3) * (1 - cubic(t, y1, y2))

for hz in (30, 60, 120):
    samples = [angle(min(i / hz, duration)) for i in range(math.ceil(hz * duration) + 1)]
    assert abs(samples[0] + 120) < 1e-5 and abs(samples[-1]) < 1e-5
    assert all(0 < b - a < 30 for a, b in zip(samples, samples[1:]))

print("PASS: actual cold-start overlay, native completion callbacks, protected data/retry, Reduce Motion, 30/60/120 Hz curve", flush=True)
swiftc = shutil.which("swiftc")
assert swiftc is not None, "Install Swift first"
subprocess.run([swiftc, "-frontend", "-parse", str(view)], check=True)
harness = r'''
enum Event: Int {
    case waitingForProtectedData, sceneInactive, sceneActive, ready, markComplete, textComplete, timeout, reduce, restoreMotion
}
let timeout = Int(SplashPlayback.watchdog.components.seconds * 1000 +
                  SplashPlayback.watchdog.components.attoseconds / 1_000_000_000_000_000)
precondition(timeout == 1350)

func displayedUntil(events: [(Int, Event)], initialReduce: Bool, canceledWatchdog: Bool = false) -> Int? {
    var playback = SplashPlayback()
    var visible = true, ready = false, reduceMotion = initialReduce
    var dismissedAt: Int?
    if reduceMotion { // App.onChange(initial: true)
        playback.snowflakeFinished = true
        playback.textFinished = true
    }
    for (time, event) in events.sorted(by: { ($0.0, $0.1.rawValue) < ($1.0, $1.1.rawValue) }) {
        switch event {
        case .waitingForProtectedData, .sceneInactive, .sceneActive: break
        case .ready: ready = true
        case .markComplete: playback.snowflakeFinished = true
        case .textComplete: playback.textFinished = true
        case .timeout:
            if !canceledWatchdog, playback.waitingForMotion(visible: visible, reduceMotion: reduceMotion) {
                playback.timedOut = true
            }
        case .reduce:
            reduceMotion = true
            playback.snowflakeFinished = true
            playback.textFinished = true
        case .restoreMotion: reduceMotion = false
        }
        if playback.canDismiss(visible: visible, storesReady: ready, reduceMotion: reduceMotion) {
            precondition(dismissedAt == nil && ready)
            dismissedAt = time
            visible = false
        }
        if !visible {
            precondition(!playback.canDismiss(visible: visible, storesReady: true, reduceMotion: reduceMotion))
            precondition(!playback.waitingForMotion(visible: visible, reduceMotion: reduceMotion))
        }
    }
    return dismissedAt
}

let timings: [Int?] = [nil, 0, 40, 449, 450, 700, 1100, timeout, 2150]
var count = 0
for launch in timings {
    for mark in timings {
        for text in timings {
            for toggle in [nil, 10, 420, 1050, 1900] as [Int?] {
                for initialReduce in [false, true] {
                    var events: [(Int, Event)] = [(1, .waitingForProtectedData), (100, .sceneInactive),
                                                 (520, .sceneActive), (timeout, .timeout), (3000, .sceneInactive), (4800, .sceneActive)]
                    if let launch { events.append((launch, .ready)) }
                    if let mark { events.append((mark, .markComplete)) }
                    if let text { events.append((text, .textComplete)) }
                    if let toggle {
                        events.append((toggle, .reduce))
                        events.append((toggle + 120, .restoreMotion))
                    }
                    let completeAt = min(timeout, max(mark ?? .max, text ?? .max), toggle ?? .max)
                    let expected = launch.map { max($0, initialReduce ? 0 : completeAt) }
                    precondition(displayedUntil(events:events, initialReduce:initialReduce) == expected)
                    count += 1
                }
            }
        }
    }
}

// Interrupted CA animations produce no completion. A cancelled watchdog
// from a removed view may not synthesize one. A real retry still gates on data.
precondition(displayedUntil(events:[(20,.ready),(800,.textComplete),(timeout,.timeout)],
                            initialReduce:false, canceledWatchdog:true) == nil)
precondition(displayedUntil(events:[(320,.markComplete),(540,.textComplete),(timeout,.timeout)],
                            initialReduce:false) == nil)
precondition(displayedUntil(events:[(320,.markComplete),(540,.textComplete),(timeout,.timeout),(2300,.ready)],
                            initialReduce:false) == 2300)
precondition(displayedUntil(events:[(10,.ready),(500,.markComplete),(900,.textComplete),(timeout,.timeout)],
                            initialReduce:false) == 900)
print("PASS: \(count) timings through production readiness gate; cancellation, protected data, no warm replay")
'''

with tempfile.TemporaryDirectory() as d:
    main = Path(d) / "main.swift"
    main.write_text(flow.replace("private struct", "struct", 1) + harness)
    executable = Path(d) / "splash"
    linker = ["-use-ld=lld"] if sys.platform == "linux" and shutil.which("ld.gold") is None else []
    subprocess.run([swiftc, *linker, str(main), "-o", str(executable)], check=True)
    subprocess.run([str(executable)], check=True)

if sys.platform == "darwin":
    # Native CoreAnimation constructor validation, not a simulator frame test.
    subprocess.run(["xcrun", "swift", "-"], input="import Foundation\nimport QuartzCore\n" + motion + """
let group = SplashMotion.entrance()
precondition(group.duration == 0.45 && group.repeatCount == 0 && group.isRemovedOnCompletion)
let turn = group.animations![0] as! CABasicAnimation
let pop = group.animations![1] as! CAKeyframeAnimation
precondition(turn.keyPath == "transform.rotation.z" && pop.keyPath == "transform.scale")
precondition(turn.duration == group.duration && pop.duration == group.duration)
print("PASS: native Core Animation group")
""", check=True, text=True)
else:
    print("Native Core Animation runtime and on-screen frames not verified on Linux")

