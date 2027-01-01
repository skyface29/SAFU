#!/usr/bin/env bash
set -euo pipefail
app="${1:-SAFU}"
boot="$app/Sources/LaunchGuard.swift"
root="$app/Sources/SAFUApp.swift"
store="$app/Sources/ScheduleStore.swift"
schedule="$app/Sources/ScheduleView.swift"
grep -q -F 'UIApplication.shared.isProtectedDataAvailable' "$boot"
grep -q -F 'completeFileProtectionUntilFirstUserAuthentication' "$boot"
grep -q -F 'UIApplication.protectedDataDidBecomeAvailableNotification' "$root"
grep -q -F 'accessibilityHidden(true)' "$root"
! grep -q -F 'if contentReady' "$root"
grep -q -F 'privacyShield && scenePhase != .active' "$root"
grep -q -F 'var current = self.data' "$store"
grep -q -F 'self.data.ruzGroupID == snapshot.ruzGroupID' "$store"
test "$(grep -c -F 'ScheduleEngine.subgroupRows(on: selectedDate' "$schedule")" = 1
grep -q -F '.id("\(weekOffset)-\(day)")' "$schedule"
echo 'Startup and schedule regression source checks passed'
