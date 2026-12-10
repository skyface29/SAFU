#!/usr/bin/env bash
set -euo pipefail
f="${1:-SAFU}/Sources/SAFUApp.swift"
test "$(grep -cF 'SplashView(message: bootMessage' "$f")" = 1
! grep -Eq 'Открываю Арктику|450_000_000|80_000_000' "$f"
grep -qF 'TimelineView(.animation(paused: scenePhase == .background))' "$f"
grep -qF 'if reduceMotion {' "$f"
grep -qF 'snowflake.rotationEffect' "$f"
echo 'Splash rotation and startup invariants passed'
