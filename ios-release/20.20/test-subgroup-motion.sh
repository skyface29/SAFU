#!/usr/bin/env bash
# Layout/action wiring checks; the device target build performs Swift type checking.
set -euo pipefail
app="${1:?SAFU source directory}"
python3 - "$app/Sources/ScheduleView.swift" <<'PY'
from pathlib import Path
import sys

source = Path(sys.argv[1]).read_text()

def section(start, end):
    return source[source.index(start):source.index(end, source.index(start) + len(start))]

deck = section("private func subgroupScheduleBlock", "private func subgroupCover")
assert "subgroupCover(block, expanded: expanded)" in deck
assert "if expanded" in deck and "block.deckRows" in deck
assert deck.index("subgroupCover") < deck.index("if expanded") < deck.index("subgroupAlternativeCard")
assert "scheduleCard(slot)" in deck
assert ".transition(subgroupCardTransition(row.ordinal))" in deck
assert "CompactAlternative" not in source

alternative = section("private func subgroupAlternativeCard", "/// Прошлая неделя")
assert "SlotRow(slot: slot, onMap: {}, mapIsInteractive: false, isSubgroupAlternative: true)" in alternative
assert "saveSubgroup(teacher, subject: slot.lesson.subject)" in alternative
assert ".contextMenu" in alternative and "openMap(slot.address)" in alternative
assert '.accessibilityAction(named: Text("Открыть пару"))' in alternative

motion = section("private func subgroupCardTransition", "private struct DeckAlternative")
assert "guard !reduceMotion else { return .identity }" in motion
assert "min(ordinal, 5)" in motion and ".spring(" in motion
assert ".asymmetric(insertion: arrival, removal: departure)" in motion
row = section("struct SlotRow: View", "// MARK: - Подробности пары")
assert "let isPersonal = showsAssignment && !isSubgroupAlternative" in row
assert "let active = isPersonal &&" in row
assert "if isPersonal { homeworkLine }" in row

print("PASS: expanded full cards, per-card motion, Reduce Motion and selection/detail wiring")
PY
