#!/usr/bin/env bash
# Usage: bash ios-release/20.26/prepare.sh <fresh output directory> [--verify|--assemble-only]
# Keep all historical checks on the version each was written for.
set -euo pipefail
unset PYTHONOPTIMIZE
out="${1:?pass an output directory}"
mode="${2:---verify}"
if [[ "$#" -gt 2 || ( "$mode" != --verify && "$mode" != --assemble-only ) ]]; then
  echo 'Expected output directory and optionally --verify or --assemble-only' >&2
  exit 2
fi
# The normal iPhone build and QA share exactly the same transformations.
# Only QA needs to run the historical tests between them.
check() {
  if [[ "$mode" == --verify ]]; then "$@"; fi
}
mkdir -p "$out"
out="$(cd "$out" && pwd -P)"
app="$out/SAFU"
if [[ -e "$app" || -L "$app" ]]; then
  echo "Refusing to overwrite $app. Choose a fresh directory." >&2
  exit 1
fi
cd "$(dirname "$0")/../.."
echo 'af187015492d3a4606d592ef930f0c60c263b62029e0fc5d447db4a39aedfdec  SAFU.zip' | shasum -a 256 -c
unzip -q SAFU.zip -d "$out"
patch --batch --forward -F 0 -d "$app" -p1 < ios-release/20.13-main/restore-baseline.patch
for p in swipes sto first-pair-and-version full-journal; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.14/$p.patch"
done
for p in schedule-every-day iceberg-home iceberg-native version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.15/$p.patch"
done
for p in iceberg-tools iceberg-loader version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.16/$p.patch"
done
check bash "$app"/scripts/test-pair-numbers.sh
check bash ios-release/20.15/test-schedule-every-day.sh "$app"
for p in subgroups-core subgroups-schedule subgroups-live subgroups-version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.17/$p.patch"
done
for p in subgroup-stack iceberg-runtime version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.18/$p.patch"
done
grep -F 'accessibilityIdentifier("schedule.subgroups.menu")' "$app"/Sources/ScheduleView.swift
grep -F 'ToolsGrid { activeTool = $0 }' "$app"/Sources/ResourcesView.swift
grep -F 'case .iceberg: STOStudioView()' "$app"/Sources/Tools.swift
grep -F '.accessibilityIdentifier("home.tool." + t.rawValue)' "$app"/Sources/Tools.swift
if grep -Eq 'showIceberg|home\.iceberg' "$app"/Sources/ResourcesView.swift; then exit 1; fi
check bash ios-release/20.16/test-iceberg-loader.sh "$app"
check bash ios-release/20.17/test-subgroups.sh "$app"
check bash ios-release/20.17/test-live-subgroups.sh "$app"
check bash ios-release/20.18/test-subgroup-stack.sh "$app"
check bash ios-release/20.18/test-iceberg-runtime.sh "$app"
for p in subgroup-deck version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.19/$p.patch"
done
check bash ios-release/20.19/test-subgroup-deck.sh "$app"
for p in subgroup-motion version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.20/$p.patch"
done
check bash ios-release/20.20/test-subgroup-motion.sh "$app"
for p in startup-and-schedule iceberg-picker auth-hardening auth-transport marks-stats version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.21/$p.patch"
done
check bash ios-release/20.21/test-startup-and-schedule.sh "$app"
if [[ "$(uname -s)" == Darwin ]]; then
  check bash ios-release/20.21/test-iceberg-picker.sh "$app"/Sources/STOStudioView.swift
else
  echo "Skipping Apple-only NSFileCoordinator fixtures (20.21) outside macOS"
fi
check bash ios-release/20.21/test-auth-hardening.sh "$app" transport
check bash ios-release/20.21/test-marks-stats.sh "$app"
for p in attendance-dashboard home-profile version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.22/$p.patch"
done
check bash ios-release/20.22/test-attendance-dashboard.sh "$app"
for p in startup home-scroll subgroup-edge schedule-safe-area version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.23/$p.patch"
done
check bash ios-release/20.23/test-startup-scroll.sh "$app"
check bash ios-release/20.23/test-subgroup-edge.sh "$app"
check bash ios-release/20.23/test-schedule-safe-area.sh "$app"
for p in iceberg-import splash-spin scroll-latency scroll-watcher version; do
  patch --batch --forward -d "$app" -p1 < "ios-release/20.24/$p.patch"
done
for script in ios-release/20.24/test-*.sh; do
  check bash "$script" "$app"
done
python3 ios-release/20.24-hotfix/apply.py "$app"
python3 ios-release/20.25/apply-logo.py "$app"
python3 ios-release/20.25/apply-login.py "$app"
python3 ios-release/20.25/verify.py "$app"
check bash ios-release/20.21/test-auth-hardening.sh "$app" transport
check node ios-release/20.25/test-autofill.cjs "$app"
check swiftc -frontend -parse "$app"/Sources/{SAFUApp,ResourcesView,ScheduleView,STOStudioView,SiteOverlay,WebScreen}.swift

# Only after the verified 20.25 tree exists do we apply the candidate.
release=ios-release/20.26
for p in splash teacher-picker login version; do
  patch --batch --forward -F 0 -d "$app" -p1 < "$release/$p.patch"
done
# Never pass patch backups or rejects to the XcodeGen source scanner.
if [[ -n "$(find "$app" \( -name '*.orig' -o -name '*.rej' \) -print -quit)" ]]; then
  echo 'Patch left backup or reject files in the application tree.' >&2
  exit 1
fi
grep -Fqx '    MARKETING_VERSION: "20.26"' "$app/project.yml"
grep -Fqx '    CURRENT_PROJECT_VERSION: "177"' "$app/project.yml"
check swiftc -frontend -parse "$app"/Sources/*.swift "$app"/Shared/*.swift
check python3 "$release/test-splash.py" "$app"
check bash "$release/test-teacher-picker.sh" "$app"
check bash "$release/test-login.sh" "$app"
check bash ios-release/20.21/test-auth-hardening.sh "$app" transport
check node ios-release/20.25/test-autofill.cjs "$app"
check bash ios-release/20.24/test-home-native-scroll.sh "$app"
printf '20.26 (177) %s complete: %s\n' "$mode" "$app"
