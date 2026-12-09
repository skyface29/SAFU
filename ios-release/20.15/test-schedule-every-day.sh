#!/usr/bin/env bash
# Usage: bash test-schedule-every-day.sh /path/to/SAFU [--source-only]
set -euo pipefail
app="${1:?pass the SAFU source directory}"
src="$app/Sources/ScheduleView.swift"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Check the actual SwiftUI entry point, not just the formatter.
sed -n '/@ViewBuilder private var dayContent: some View {/,/ForEach(Array(slots.enumerated())/p' "$src" > "$tmp/day.swift"
grep -Fq 'ScheduleEngine.slots(on: selectedDate, data: schedule.data)' "$tmp/day.swift"
grep -Fq 'if slots.isEmpty {' "$tmp/day.swift"
grep -Fq 'if let first = slots.min(by: { $0.start < $1.start }) {' "$tmp/day.swift"
grep -Fq 'firstPairBadge(first)' "$tmp/day.swift"
if grep -Eq 'isToday|isDateInToday' "$tmp/day.swift"; then
    echo 'Arrival badge is still gated on today' >&2
    exit 1
fi

sed -n '/BEGIN FIRST PAIR CAPTION/,/END FIRST PAIR CAPTION/p' "$src" > "$tmp/caption.swift"
if [[ "${2:-}" == '--source-only' ]]; then
    grep -Fq 'case 2: return "Ко второй паре"' "$tmp/caption.swift"
    grep -Fq 'case 3: return "К третьей паре"' "$tmp/caption.swift"
    grep -Fq 'default: return "Начало в \(time)"' "$tmp/caption.swift"
    echo 'PASS: selected day, first actual slot, no today-only gate or invented number (source checks)'
    exit
fi
cat >> "$tmp/caption.swift" <<'SWIFT'
let fixtures: [(Int?, String)] = [
    (1, "К первой паре"), (2, "Ко второй паре"), (3, "К третьей паре"),
    (4, "К четвёртой паре"), (5, "К пятой паре"), (6, "К шестой паре"),
    (7, "К седьмой паре"), (nil, "Начало в 9:05"), (0, "Начало в 9:05"), (99, "Начало в 9:05")
]
for (pair, expected) in fixtures {
    precondition(FirstPairCaption.label(pair: pair, time: "9:05") == expected, "caption mismatch: \(String(describing: pair))")
}
print("PASS: confirmed bell numbers and no-number fallback")
SWIFT
swift "$tmp/caption.swift"
