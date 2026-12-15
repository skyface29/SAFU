#!/usr/bin/env bash
# Portable checks of the packaging entry point; no Xcode or network.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd -P)"
prepare="$root/ios-release/20.27/prepare.sh"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
export LC_ALL=C
good() { printf 'ok - %s\n' "$1"; }
if bash "$prepare" >"$scratch/missing" 2>&1; then exit 1; fi
grep -Fq 'pass an output directory' "$scratch/missing"
good 'missing output directory refused'
if bash "$prepare" "$scratch/bad" --deploy >"$scratch/bad.log" 2>&1; then exit 1; fi
[[ ! -e "$scratch/bad" ]]
good 'unknown mode is rejected before creating a destination'
if bash "$prepare" "$scratch/extras" --assemble-only extra >"$scratch/extras.log" 2>&1; then exit 1; fi
[[ ! -e "$scratch/extras" ]]
good 'extra arguments do not create a destination'
mkdir -p "$scratch/sentinel/SAFU"
printf 'preserve\n' > "$scratch/sentinel/SAFU/marker"
if bash "$prepare" "$scratch/sentinel" --assemble-only >"$scratch/sentinel.log" 2>&1; then exit 1; fi
grep -Fqx 'preserve' "$scratch/sentinel/SAFU/marker"
good 'existing app tree is not overwritten'
mkdir "$scratch/link"
ln -s "$scratch/sentinel/SAFU" "$scratch/link/SAFU"
if bash "$prepare" "$scratch/link" --assemble-only >"$scratch/link.log" 2>&1; then exit 1; fi
[[ -L "$scratch/link/SAFU" ]]
good 'existing destination symlink is refused'
for place in "$scratch/with spaces" "$scratch/second"; do
  bash "$prepare" "$place" --assemble-only > "$place.log"
  grep -Fqx '    MARKETING_VERSION: "20.27"' "$place/SAFU/project.yml"
  grep -Fqx '    CURRENT_PROJECT_VERSION: "178"' "$place/SAFU/project.yml"
  [[ -z "$(find "$place/SAFU" \( -name '*.orig' -o -name '*.rej' \) -print -quit)" ]]
done
good 'two fresh trees have correct iOS version and no patch leftovers'
diff -qr "$scratch/with spaces/SAFU" "$scratch/second/SAFU"
good 'two reconstructions are byte-for-byte identical'
git -c init.defaultBranch=main init -q "$scratch/parent"
bash "$prepare" "$scratch/parent/inner" --assemble-only > "$scratch/inside.log"
diff -qr "$scratch/second/SAFU" "$scratch/parent/inner/SAFU"
good 'reconstruction inside a Git checkout applies to the app only'
