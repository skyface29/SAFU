#!/usr/bin/env bash
set -euo pipefail

app="${1:-SAFU}"
python3 - "$app" <<'PY'
from pathlib import Path
import re
import sys

sources = Path(sys.argv[1]) / "Sources"
home = (sources / "ResourcesView.swift").read_text()
schedule = (sources / "ScheduleView.swift").read_text()
watcher = (sources / "SiteOverlay.swift").read_text().split("final class ScrollTuckWatcher", 1)[1]
feed = home[home.index("    var body: some View"):home.index("    private func homeFeedBlock")]
row = home[home.index("    private func homeFeedBlock"):home.index("    private var addMenu")]
zone = home[home.index("private struct HomeFeedDropZone"):]
assert "ScrollView(showsIndicators: false)" in feed
assert "ForEach(sections, id: \\.self)" in feed and "homeFeedBlock(sec, quick: quick, homework: homework)" in feed
assert ".modifier(HomeFeedDropZone(editing: arrange.editing == .home))" in feed
assert re.search(r'if arrange\.editing == \.home \{\s+block\.arrangeable\("home:".*?\}\s*else \{\s+block\s*\}', row, re.S)
assert re.search(r'if editing \{\s+content\.arrangeDropZone\(\.home\)\s+\} else \{\s+content\s*\}', zone)
assert 'Button { arrange.enter(.home) }' in home and 'ArrangeDoneBar()' in feed
assert 'shift(days: value.translation.width < 0 ? 1 : -1)' in schedule
assert 'step(w < 0 ? 1 : -1)' in schedule
assert "shouldReceive touch: UITouch" in watcher and "var view = touch.view" in watcher
assert "!config.followsBar" in watcher and "!tabs.dockTabs.isEmpty" in watcher
assert "shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }" in watcher
assert "abs(velocity.y) > abs(velocity.x) * 1.5" in watcher
assert ".hitTest(" not in watcher
print("Home scrolling, edit-only drag/drop, and existing schedule swipe source regressions passed")
PY
