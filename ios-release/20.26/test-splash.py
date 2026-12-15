"""Run after all release layers: python3 ios-release/20.26/test-splash.py SAFU."""
from math import degrees, pi
from pathlib import Path
import re
import subprocess
import sys

app = Path(sys.argv[1]) / "Sources/SAFUApp.swift"
source = app.read_text()
boot = source.split("enum MemoryGuard", 1)[0]
assert source.count("SplashView(message: bootMessage") == 1
assert "private enum SplashMotion {" in source, "20.25 still uses a SwiftUI-only spring"
motion = source[source.index("private enum SplashMotion {"):source.index("private struct SplashSnowflake:")]
view = source[source.index("private struct SplashSnowflake:"):source.index("final class NotificationDelegate:")]

# One cold-start overlay, no secondary launch screen or wait for an animation callback.
assert "Открываю Арктику" not in boot
assert ".allowsHitTesting(!showSplash)" in boot and ".accessibilityHidden(showSplash)" in boot
exit_task = boot.split(".task(id: boot.stores != nil && splashVisibleAt != nil) {", 1)[1]
assert "guard boot.stores != nil, showSplash, let splashVisibleAt else" in exit_task
assert "if !reduceMotion {" in exit_task
assert "SplashMotion.duration - max(0, Date().timeIntervalSince(splashVisibleAt))" in exit_task
assert "withAnimation(reduceMotion ? nil : .easeOut(duration: 0.16)) { showSplash = false }" in exit_task
assert 'Button("Повторить", action: retry)' in view
assert "UIApplication.protectedDataDidBecomeAvailableNotification" in boot

# Core Animation owns the turn after the initial commit, not a series of view updates.
assert view.count("SplashSnowflake(reduceMotion: reduceMotion)") == 1
assert "if reduceMotion { mark.finish() }" in view
assert "reduceMotion || pop" in view
assert "guard !played, !UIAccessibility.isReduceMotionEnabled" in view
assert "guard window != nil else" in view
assert view.count("layer.add(SplashMotion.entrance(), forKey: motionKey)") == 1
assert view.count("layer.removeAnimation(forKey: motionKey)") == 2
assert not any(k in motion + view for k in ("repeatForever", "repeatCount", ".rotationEffect(",
                                           "Task.sleep", "TimelineView(", "CADisplayLink"))
assert "turn.fromValue = -2 * Double.pi / 3" in motion and "turn.toValue = 0.0" in motion
assert "pop.values = [0.4, 1.05, 1.0]" in motion and "pop.keyTimes = [0, 0.68, 1]" in motion

# Sample the actual Bezier settings, not assumed frame delivery. A six-fold
# snowflake can appear to spin backwards if a steady frame steps >= 30 degrees.
duration = float(re.search(r"duration: CFTimeInterval = ([\d.]+)", motion)[1])
assert duration == 0.45 and motion.count(".duration = duration") == 3
x1, y1, x2, y2 = map(float, re.search(r"controlPoints: ([\d., ]+)\)", motion)[1].split(","))

def cubic(t, a, b):
    return 3 * t * (1 - t) ** 2 * a + 3 * t ** 2 * (1 - t) * b + t ** 3

def angle(elapsed):
    lo, hi = 0.0, 1.0
    for _ in range(32):
        t = (lo + hi) / 2
        if cubic(t, x1, x2) < elapsed / duration:
            lo = t
        else:
            hi = t
    return degrees(-2 * pi / 3) * (1 - cubic(t, y1, y2))

for hz in (30, 60, 120):
    values = [angle(i / hz) for i in range(round(hz * duration) + 1)]
    assert abs(values[0] + 120) < 1e-5 and abs(values[-1]) < 1e-5
    assert all(0 < b - a < 30 for a, b in zip(values, values[1:]))

print("Splash: launch path, exit, retry, Reduce Motion and 30/60/120 Hz curve checks passed")

if sys.platform == "darwin":
    subprocess.run(["xcrun", "swiftc", "-frontend", "-parse", str(app)], check=True)
    subprocess.run(["xcrun", "swift", "-"], input="import Foundation\nimport QuartzCore\n" + motion + """
let group = SplashMotion.entrance()
precondition(group.duration == 0.45 && group.repeatCount == 0 && group.isRemovedOnCompletion)
let turn = group.animations![0] as! CABasicAnimation
let pop = group.animations![1] as! CAKeyframeAnimation
precondition(turn.keyPath == "transform.rotation.z" && pop.keyPath == "transform.scale")
precondition(turn.duration == group.duration && pop.duration == group.duration)
precondition((turn.toValue as? NSNumber)?.doubleValue == 0)
precondition((pop.values?.last as? NSNumber)?.doubleValue == 1)
print("Native QuartzCore motion and final pose passed")
""", check=True, text=True)
else:
    print("Native QuartzCore check skipped: requires macOS")
