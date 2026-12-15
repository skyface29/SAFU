#!/usr/bin/env bash
# Build the test candidate on top of the exact 20.26 source reconstruction.
set -euo pipefail
unset PYTHONOPTIMIZE
out="${1:?pass an output directory}"
mode="${2:---verify}"
if [[ "$#" -gt 2 || ( "$mode" != --verify && "$mode" != --assemble-only ) ]]; then
  echo 'Expected output directory and optionally --verify or --assemble-only' >&2
  exit 2
fi
root="$(cd "$(dirname "$0")/../.." && pwd -P)"
mkdir -p "$out"
out="$(cd "$out" && pwd -P)"
app="$out/SAFU"
bash "$root/ios-release/20.26/prepare.sh" "$out" "$mode"
release="$root/ios-release/20.27"
for patch in now-card home-teacher share-lesson offline-schedule building-cache version; do
  (
    cd "$app"
    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
    export GIT_CEILING_DIRECTORIES="$out"
    git apply --check "$release/$patch.patch"
    git apply "$release/$patch.patch"
  )
done
if [[ -n "$(find "$app" \( -name '*.orig' -o -name '*.rej' \) -print -quit)" ]]; then
  echo 'Patch left backup or reject files in the application tree.' >&2
  exit 1
fi
grep -Fqx '    MARKETING_VERSION: "20.27"' "$app/project.yml"
grep -Fqx '    CURRENT_PROJECT_VERSION: "178"' "$app/project.yml"
if [[ "$mode" == --verify ]]; then
  swiftc -frontend -parse "$app"/Sources/*.swift "$app"/Shared/*.swift
  bash "$release/test-share-lesson.sh" "$app"
  bash "$release/test-now-card.sh" "$app"
  bash "$release/test-offline-schedule.sh" "$app"
  bash "$release/test-share-stress.sh" "$app"
  python3 "$release/test-schedule-stress.py" "$app"
fi
printf '20.27 (178) %s complete: %s\n' "$mode" "$app"
