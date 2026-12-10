#!/usr/bin/env bash
# Exact SwiftUI source after applying 20.24, then the native-reader fixtures
# on macOS and the WebKit bridge scripts in a simulated DOM.
set -euo pipefail
f="${1:-SAFU}/Sources/STOStudioView.swift"
python3 - "$f" <<'PY'
import pathlib, sys
s = pathlib.Path(sys.argv[1]).read_text()
assert 'Button(action: chooseDocument)' in s and '.accessibilityIdentifier("iceberg.pick")' in s
assert 'case importDocument' not in s and '.fileImporter(' not in s
assert 'anchor?.viewIfLoaded?.window' in s and 'host.present(picker, animated: true)' in s
assert 'guard activePicker === picker else { return }' in s
assert 'forOpeningContentTypes: [.item], asCopy: false' in s
choose = s.split('private func chooseDocument()', 1)[1].split('private var nativeSurface', 1)[0]
assert choose.index('startAccessingSecurityScopedResource') < choose.index('documentTask = Task')
assert 'defer { if hasAccess { url.stopAccessingSecurityScopedResource() } }' in choose
pick = s.split('    func pick(_ url:', 1)[1].split('    func format()', 1)[0]
assert pick.index('pendingName =') < pick.index('Task.detached') < pick.index('let token = generation')
assert pick.index('guard ready else') < pick.index('let token = generation')
assert 'Движок Айсберга перезапустился' in pick
assert 'if !importing { busy = false; message = nil }' in s
assert "location.origin !== 'https://arktika-app.ru'" in s
print('Chooser routing, local file lease, and loader-reset regression guards passed')
PY
node --input-type=module - "$f" <<'JS'
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { File } from 'node:buffer';
const s = fs.readFileSync(process.argv[2], 'utf8');
const read = s.split('    func pick(_ url:', 2)[1].split('    func format()', 1)[0];
const blocks = [...read.matchAll(/run\("""\n([^]*?)\n\s*""", arguments:/g)].map(x => x[1]);
assert.equal(blocks.length, 2);
const push = new Function('window', 'chunk', blocks[0]);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const submit = new AsyncFunction('window', 'File', 'name', 'mime', 'stoPick', 'document', 'STO', 'WorkKinds', blocks[1]);
for (const [fileName, mime, bytes] of [
  ['Курсовая.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', [80,75,3,4,0,1,2]],
  ['Работа.PDF', 'application/pdf', [37,80,68,70,45,1,2]]
]) {
  const window = { __arktikaSTOChunks: [] };
  for (const part of [bytes.slice(0,4), bytes.slice(4)]) {
    assert(push(window, Buffer.from(part).toString('base64')));
  }
  const STO = { kind: 'referat', kindReady: true, titleP: Promise.resolve() };
  const WorkKinds = { KINDS: { referat: { name: 'Реферат' } } };
  const result = await submit(window, File, fileName, mime, async file => {
    assert.equal(file.name, fileName);
    assert.equal(file.type, mime);
    assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], bytes);
    return true;
  }, {}, STO, WorkKinds);
  assert(!('__arktikaSTOChunks' in window));
  assert.deepEqual(result, { selected: 'referat', ready: true, options: [{ id: 'referat', title: 'Реферат' }] });
  const denied = await submit({__arktikaSTOChunks: []}, File, fileName, mime, async () => false,
     {getElementById: () => ({textContent: 'Не удалось прочитать PDF.'})}, STO, WorkKinds);
  assert.deepEqual(denied, {error: 'Не удалось прочитать PDF.'});
}
assert.throws(() => push({__arktikaSTOChunks: new Array(64)}, 'Zg=='), /limit/);
console.log('Native JavaScript bridge: DOCX/PDF bytes, names, classification, errors, 64-chunk limit passed');
JS
if command -v xcrun >/dev/null 2>&1; then
    xcrun swiftc -frontend -parse "$f"
    previous="$(cd "$(dirname "${BASH_SOURCE[0]}")/../20.21" && pwd)/test-iceberg-picker.sh"
    # Reuse actual macOS Foundation fixtures, excluding superseded modal routing assertions.
    bash -s -- "$f" < <(printf '%s\n' 'set -euo pipefail' 'f=$1'; sed -n '/^scratch=/,$p' "$previous")
fi
