#!/usr/bin/env bash
# 20.30 keeps the exact 20.29 app and applies the reviewed window/login/catalog overlays.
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
release="$root/ios-release/20.30"
bash "$root/ios-release/20.29/prepare.sh" "$out" "$mode"
for patch in autofill-window-readiness autofill-active-card autofill-card-settle autofill-privacy-uncover lk-cabinet password-site-catalog password-site-catalog-managed version; do
  (
    cd "$app"
    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
    export GIT_CEILING_DIRECTORIES="$out"
    git apply --check "$release/$patch.patch"
    git apply "$release/$patch.patch"
  )
done
if [[ -n "$(find "$app" \( -name '*.orig' -o -name '*.rej' -o -name '*iphone-webkit.py' -o -name 'AutofillFixture.swift' -o -name '*test-ios-webkit-sdk.py' \) -print -quit)" ]]; then
  echo 'Unexpected build/test fixture in the application source tree.' >&2
  exit 1
fi
grep -Fqx '    MARKETING_VERSION: "20.30"' "$app/project.yml"
grep -Fqx '    CURRENT_PROJECT_VERSION: "181"' "$app/project.yml"
if [[ "$mode" == --verify ]]; then
  swiftc -frontend -parse "$app"/Sources/*.swift "$app"/Shared/*.swift "$app"/Widget/*.swift
  bash "$release/test-autofill-window-policy.sh" "$app"
  python3 "$release/test-lk-cabinet.py" "$app" --native-only
  python3 "$release/test-password-site-catalog-managed.py" "$app"
  fixture="$(mktemp -d)"
  trap 'rm -rf -- "$fixture"' EXIT
  python3 "$release/test-autofill-iphone-webkit.py" "$app" --prepare-only "$fixture"
  swiftc -frontend -parse "$fixture"/*.swift
fi
printf '20.30 (181) %s complete: %s\n' "$mode" "$app"
