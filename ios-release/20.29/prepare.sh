#!/usr/bin/env bash
# 20.29 keeps the validated 20.28 behavior and waits for real launch completions.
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
release="$root/ios-release/20.29"
bash "$root/ios-release/20.28/prepare.sh" "$out" "$mode"
for patch in splash-completion version; do
  (
    cd "$app"
    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
    export GIT_CEILING_DIRECTORIES="$out"
    git apply --check "$release/$patch.patch"
    git apply "$release/$patch.patch"
  )
done
if [[ -n "$(find "$app" \( -name '*.orig' -o -name '*.rej' -o -name 'test-splash-completion.py' -o -name 'test-ios-webkit-sdk.py' \) -print -quit)" ]]; then
  echo 'Unexpected build/test fixture in the application source tree.' >&2
  exit 1
fi
grep -Fqx '    MARKETING_VERSION: "20.29"' "$app/project.yml"
grep -Fqx '    CURRENT_PROJECT_VERSION: "180"' "$app/project.yml"
if [[ "$mode" == --verify ]]; then
  swiftc -frontend -parse "$app"/Sources/*.swift "$app"/Shared/*.swift "$app"/Widget/*.swift
  python3 "$release/test-splash-completion.py" "$app"
fi
printf '20.29 (180) %s complete: %s\n' "$mode" "$app"
