#!/usr/bin/env python3
"""Offline Swift QA for a PREPARED SAFU tree. No simulator, network or app writes.

Run: python3 ios-release/20.27/test-schedule-stress.py "$out/SAFU"
This deliberately exercises policy/state transitions, NOT touch delivery or FPS.
"""
import argparse
import os
from pathlib import Path
import re
import subprocess
import tempfile


def find_one(source, pattern):
    hits = list(re.finditer(pattern, source, flags=re.MULTILINE | re.DOTALL))
    if len(hits) != 1:
        raise SystemExit(f"Expected one production section matching {pattern!r}; found {len(hits)}")
    return hits[0].group(1)


def generate(app):
    view = (app / "Sources/ScheduleView.swift").read_text()
    roll = (app / "Sources/AttendancePlus.swift").read_text()
    mark = (app / "Sources/Attendance.swift").read_text()
    ruz = (app / "Shared/Ruz.swift").read_text()
    address = (app / "Shared/KindStyle.swift").read_text()
    mirror = (app / "Shared/Mirror.swift").read_text()
    if ".simultaneousGesture(swipe)" not in view or ".simultaneousGesture(" not in view:
        raise SystemExit("Missing touch gesture wiring")
    # Keep the real normalization and room decoding. Exclude network clients.
    support = [
        find_one(ruz, r"\A(.*?)^enum RuzClient \{"),
        find_one(address, r"^(enum AddressFormat \{.*?^\})"),
        "enum Mirror {\n" + find_one(mirror, r"^(    static func mirrorOnly[^\n]+)") + "\n}",
        "enum Mark: String {\n" + find_one(mark, r"^enum Mark:[^\n]+\n( +case [^\n]+)") + "\n}",
        find_one(roll, r"// BEGIN ROLLCALL SWIPE POLICY\n(.*?)// END ROLLCALL SWIPE POLICY"),
        find_one(view, r"// BEGIN FIRST PAIR CAPTION\n(.*?)// END FIRST PAIR CAPTION"),
    ]
    # No SwiftUI / UIKit needed: lightweight stand-ins model just the transaction
    # and touch payload. Day/week shifts and both onEnded bodies are copied verbatim.
    support.append("""
#if canImport(CoreGraphics)
import CoreGraphics
#endif
enum Haptics {
    static var count = 0
    static func tap() { count += 1 }
}
struct Animation {
    static func spring(response: Double, dampingFraction: Double) -> Animation { Animation() }
}
func withAnimation(_ animation: Animation?, _ update: () -> Void) { update() }
struct Touch {
    let translation: CGSize
    var startLocation = CGPoint(x: 0, y: 0)
}
final class ScheduleView {
    static var todayIndex = 1
    var day = 1, weekOffset = 0
    var forward = true
""")
    for mode in ("days", "weeks"):
        support.append(find_one(view, rf"^(    private func shift\({mode} delta: Int\) \{{.*?^    \}})"))
    support.append("    func page(_ delta: Int) { shift(weeks: delta) }")
    support.append("    func drag(_ value: Touch) {" + find_one(
        view, r"DragGesture\(minimumDistance: 30\)\.onEnded \{ value in(.*?)^ {28}\}"
    ) + "\n    }\n}")
    support.append("""
final class HomeSwipe {
    let stripFrame = CGRect(x: 24, y: 120, width: 200, height: 32)
    var steps = [Int]()
    func step(_ delta: Int) { steps.append(delta) }
    func drag(_ v: Touch) {
""")
    support.append(find_one(
        view, r"DragGesture\(minimumDistance: 24, coordinateSpace: \.named\(Self.space\)\)\s*\.onEnded \{ v in(.*?)^ {12}\}"
    ) + "\n    }\n}")
    return "\n".join(support) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path, help="Prepared SAFU directory, not the original archive")
    args = parser.parse_args()
    app = args.app.resolve(strict=True)
    spec = (app / "project.yml").read_text()
    version = find_one(spec, r'^    MARKETING_VERSION: "([^"]+)"$')
    build = find_one(spec, r'^    CURRENT_PROJECT_VERSION: "([^"]+)"$')
    print(f"Offline schedule/gesture tests: {version} ({build})", flush=True)
    suite = Path(__file__).with_name("schedule-stress.swift").read_text()
    with tempfile.TemporaryDirectory(prefix="arktika-gestures-") as directory:
        tmp = Path(directory)
        (tmp / "main.swift").write_text(generate(app) + suite)
        subprocess.run(["swiftc", "-swift-version", "5", "-O", "-whole-module-optimization",
                        "-module-cache-path", str(tmp / "module-cache"),
                        str(app / "Shared/Schedule.swift"), str(app / "Shared/Subgroups.swift"),
                        str(tmp / "main.swift"), "-o", str(tmp / "offline-check")],
                       check=True, timeout=180)
        subprocess.run([str(tmp / "offline-check")], check=True,
                       env={**os.environ, "TZ": "Europe/Moscow"}, timeout=60)


if __name__ == "__main__":
    main()

