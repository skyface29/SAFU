#!/usr/bin/env bash
# Validate scope on any runner, then compile the exact shipped rules with Apple WebKit on macOS.
set -euo pipefail
checkout="${1:-SAFU}"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
python3 - "$checkout/Sources/STOStudioView.swift" "$temp/iceberg-rules.json" <<'PY'
from pathlib import Path
import json, re, sys

source = Path(sys.argv[1]).read_text()
raw = re.search(r'let metricsOnly = #""".*?\n(.*?)\n\s*"""#', source, re.S)
assert raw is not None, "Missing app content rules"
text = raw.group(1)
rules = json.loads(text)
assert len(rules) == 2 and all(r['action'] == {'type': 'block'} for r in rules)
patterns = [re.compile(r['trigger']['url-filter']) for r in rules]
endpoint = 'https://functions.yandexcloud.net/d4e43red8p3b1m9jftnf'
for suffix in ['', '/', '/metrics', '?k=sto_total', '/?k=sto_total']:
    assert any(p.search(endpoint + suffix) for p in patterns), suffix
for other in [endpoint+'-different', endpoint.replace('functions.', 'functionsz'),
              endpoint.replace('https:', 'http:'), 'https://arktika-app.ru/antiplagiat/',
              'https://functions.yandexcloud.net/other-pay-api', 'https://example.com/?url='+endpoint]:
    assert not any(p.search(other) for p in patterns), other
prepare = source[source.index('private func prepare('):source.index('private func navigate(')]
assert 'guard let rules else' in prepare, "Never start without the compiled rules"
assert prepare.index('userContentController.add(rules)') < prepare.rindex('self.navigate(web, token: token)')
Path(sys.argv[2]).write_text(text)
print('Iceberg content rules: telemetry-only scope and install-before-load passed')
PY
if [[ "$(uname -s)" != Darwin ]]; then
  echo 'Skipping Apple WebKit compiler check on this platform'
  exit 0
fi
cat > "$temp/compile.swift" <<'SWIFT'
import Foundation
import WebKit

func compile(_ source: String, expectSuccess: Bool) {
    var completed = false
    var compiled = false
    var resultError: Error?
    let identifier = "iceberg-regression-" + UUID().uuidString
    WKContentRuleListStore.default().compileContentRuleList(
        forIdentifier: identifier, encodedContentRuleList: source
    ) { rules, error in
        DispatchQueue.main.async {
            compiled = rules != nil
            resultError = error
            completed = true
        }
    }
    let deadline = Date().addingTimeInterval(10)
    while !completed && Date() < deadline {
        RunLoop.current.run(until: Date().addingTimeInterval(0.01))
    }
    precondition(completed, "WebKit content rule compilation timed out")
    precondition(compiled == expectSuccess && (resultError == nil) == expectSuccess,
                 "Unexpected WebKit rule result: \(String(describing: resultError))")
}

let old = #"[{"trigger":{"url-filter":"^https://functions\\.yandexcloud\\.net/d4e43red8p3b1m9jftnf(/|\\?|$)"},"action":{"type":"block"}}]"#
compile(old, expectSuccess: false)
let current = try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
compile(current, expectSuccess: true)
print("Apple WebKit: previous rules rejected, exact shipped rules compiled")
SWIFT
swift "$temp/compile.swift" "$temp/iceberg-rules.json"
