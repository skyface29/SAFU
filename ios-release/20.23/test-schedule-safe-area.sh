#!/usr/bin/env bash
set -euo pipefail
python3 - "${1:-SAFU}/Sources/ScheduleView.swift" <<'PY'
from pathlib import Path
import sys
s = Path(sys.argv[1]).read_text()
body = s[s.index("    // MARK: body", s.index("struct ScheduleView:")):s.index("    // MARK: отправить ребятам", s.index("struct ScheduleView:"))]
assert 'ScrollView(showsIndicators: false)' in body
assert 'ScreenHeader(caption: weekCaption, title: "Пары")' in body
assert '.statusBarScrim()' not in body, "transparent overlay lets the title bleed into the status bar"
assert '.safeAreaInset(edge: .top, spacing: 0)' in body
inset = body.split('.safeAreaInset(edge: .top, spacing: 0) {', 1)[1].split('.refreshable', 1)[0]
assert 'Color(uiColor: .systemBackground)' in inset
assert '.background(Color(uiColor: .systemBackground), ignoresSafeAreaEdges: .top)' in inset
assert '.frame(height: 1)' in inset
assert '.allowsHitTesting(false)' in inset and '.accessibilityHidden(true)' in inset
assert '.opacity(' not in inset
assert '.offset(' not in inset
assert '.refreshable { await schedule.sync(force: true) }' in body
assert 'proxy.scrollTo(' in body
print("PASS: schedule owns an opaque adaptive top safe area; scrolling and refresh stay in place")
PY
