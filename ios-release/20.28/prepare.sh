#!/usr/bin/env bash
# 20.28 is a small QA-only overlay on the validated 20.27 app tree.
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
release="$root/ios-release/20.28"
# Historical checks run against the exact earlier version, not the new controls.
bash "$root/ios-release/20.27/prepare.sh" "$out" "$mode"
for patch in teacher-long-press university-autofill university-autofill-hardening autofill-delete-retry webkit-sdk-compat version; do
  (
    cd "$app"
    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
    export GIT_CEILING_DIRECTORIES="$out"
    git apply --check "$release/$patch.patch"
    git apply "$release/$patch.patch"
  )
done
if [[ -n "$(find "$app" \( -name '*.orig' -o -name '*.rej' -o -name 'QAColdBootProbe.swift' -o -name 'QAOfflineTransport.swift' -o -name 'teacher-long-press.patch' -o -name 'test-teacher-long-press.sh' -o -name 'workflow.template' -o -name 'recipient.key' \) -print -quit)" ]]; then
  echo 'Unexpected build/test fixture in the application source tree.' >&2
  exit 1
fi
grep -Fqx '    MARKETING_VERSION: "20.28"' "$app/project.yml"
grep -Fqx '    CURRENT_PROJECT_VERSION: "179"' "$app/project.yml"
if [[ "$mode" == --verify ]]; then
  swiftc -frontend -parse "$app"/Sources/*.swift "$app"/Shared/*.swift "$app"/Widget/*.swift
  bash "$release/test-teacher-long-press.sh" "$app"
  bash "$release/test-university-native.sh" "$app"
  settings="$app/Sources/UniversityWebAutofillSettings.swift"
  grep -Fq 'if statuses.contains(site) || savedAutofill.contains(site)' "$settings"
  grep -Fq 'savedAutofill.insert(site)' "$settings"
  grep -Fq 'savedAutofill = Set(UniversityWebSite.allCases.filter { $0.hasAutofillAccount() })' "$settings"
  swift "$release/test-autofill-delete-retry.swift"
fi
printf '20.28 (179) %s complete: %s\n' "$mode" "$app"
