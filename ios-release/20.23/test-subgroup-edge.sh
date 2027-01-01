#!/usr/bin/env bash
set -euo pipefail
python3 - "${1:-SAFU}/Sources/ScheduleView.swift" <<'PY'
from pathlib import Path
import sys
s = Path(sys.argv[1]).read_text()
start = s.index("private func subgroupScheduleBlock")
cover = s.index("private func subgroupCover", start)
edge = s.index("private func subgroupDeckEdge", cover)
motion = s.index("private func subgroupCardTransition", edge)
block = s[start:cover]
assert block.index("subgroupCover(block, expanded: expanded)") < block.index("if !expanded") < block.index("if expanded")
assert "VStack(spacing: 0)" in block and "ZStack(alignment: .top)" in block
assert "height: 9" in block and "height: 5" in block
assert ".transition(reduceMotion ? .identity : .opacity)" in block
assert ".allowsHitTesting(false)" in block and ".accessibilityHidden(true)" in block
assert ".background(alignment: .bottom)" not in s[cover:edge]
assert ".offset" not in s[edge:motion]
assert ".frame(height: height, alignment: .bottom)\n            .clipped()" in s[edge:motion]
assert ".transition(subgroupCardTransition(row.ordinal))" in block
print("PASS: collapsed edges are clipped below the card; expanded cards keep their transitions")
PY
