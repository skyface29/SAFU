#!/usr/bin/env bash
set -euo pipefail
app="${1:-SAFU}"
root="$app/Sources/SAFUApp.swift"
home="$app/Sources/ResourcesView.swift"
boot="$app/Sources/LaunchGuard.swift"
test "$(grep -cF 'SplashView(message: bootMessage' "$root")" = 1
if grep -Eq 'Открываю Арктику|450_000_000|80_000_000' "$root"; then exit 1; fi
grep -qF 'guard boot.stores != nil, showSplash' "$root"
grep -qF 'withAnimation(reduceMotion ? nil : .easeOut' "$root"
grep -qF 'protectedDataDidBecomeAvailableNotification' "$root"
grep -qF 'guard stores == nil, LaunchGuard.dataAvailable()' "$boot"
grep -qF 'privacyShield && scenePhase != .active' "$root"
grep -qF 'VStack(alignment: .leading, spacing: compact ? 14 : 24)' "$home"
if grep -Eq 'LazyVStack\(alignment: \.leading, spacing: compact|value: store\.(recentIDs|items)|value: appeared' "$home"; then exit 1; fi
test "$(grep -cF 'let sections = homeSections' "$home")" = 1
grep -qF 'ForEach(sections, id: \.self)' "$home"
grep -qF '.arrangeDropZone(.home)' "$home"
echo 'Startup and scroll source regressions passed'
