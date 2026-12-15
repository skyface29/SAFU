#!/usr/bin/env bash
# Verify the actual Swift route policy without needing a live network or WebKit.
set -euo pipefail
source_only=0
checkout=""
for arg in "$@"; do
  if [[ "$arg" == --source-only ]]; then source_only=1; else checkout="$arg"; fi
done
checkout="${checkout:-SAFU}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 - "$checkout/Sources/STOStudioView.swift" "$tmp/policy.swift" <<'PY'
import re, sys
from pathlib import Path
src = Path(sys.argv[1]).read_text()
def extract(name):
    m = re.search(r"^    static func " + name + r"\(_ url: URL\) -> Bool \{.*?^    }", src, re.M | re.S)
    assert m, name
    return m.group(0)
consts = "\n".join(re.search(r"^    static let " + key + r" = .*$", src, re.M).group(0) for key in ["start", "host"])
harness = """import Foundation
enum Policy {
""" + consts + "\n" + extract("trusted") + "\n" + extract("page") + """
}
func assertRoute(_ url: String, _ expected: Bool) {
    guard let u = URL(string: url) else { fatalError("invalid test URL: " + url) }
    precondition(Policy.page(u) == expected, "incorrect route policy: " + url)
}
precondition(Policy.page(Policy.start), "the app's own startup URL must be allowed")
[
 "https://arktika-app.ru/antiplagiat",
 "https://arktika-app.ru/antiplagiat/",
 "https://arktika-app.ru/antiplagiat/index.html#sto",
 "https://arktika-app.ru:443/antiplagiat/#sto",
].forEach { assertRoute($0, true) }
[
 "http://arktika-app.ru/antiplagiat/",
 "https://evil.example/antiplagiat/",
 "https://arktika-app.ru.evil.example/antiplagiat/",
 "https://user:pass@arktika-app.ru/antiplagiat/",
 "https://arktika-app.ru:8443/antiplagiat/",
 "https://arktika-app.ru/antiplagiat/sto-print.html",
 "https://arktika-app.ru/Antiplagiat/",
 "https://arktika-app.ru/antiplagiat%2F",
 "https://arktika-app.ru/antiplagiat/extra",
].forEach { assertRoute($0, false) }
print("Iceberg route policy: 14 checks passed")
"""
Path(sys.argv[2]).write_text(harness)
# Structural checks, not a simulator test: a failed handshake must land in the
# bounded error route and make Retry accessible, without enabling file import.
assert re.search(r"self\.prepare\(web, token: token\).*?Task\.sleep\(nanoseconds: 15_000_000_000\).*?self\.fail\(web, token: token", src, re.S)
assert re.search(r"guard attempt == token else \{ return \}.*?stop\(\).*?owner\.studio\.reset\(\).*?owner\.loading = false", src[src.index("private func fail("):], re.S)
assert "guard let token = attempt, let tracked = initialNavigation, navigation === tracked else { return }" in src
assert re.search(r"if !studio\.ready && !loading \{\s*Button\(\"Повторить\"\).*?iceberg\.retry", src, re.S)
assert ".disabled(loading || !studio.ready || studio.busy)" in src
assert "if location.origin" not in src and "location.origin !== 'https://arktika-app.ru'" in src
print("Iceberg startup lifecycle source checks passed")
PY
if [[ "$source_only" == 0 ]]; then
  swift "$tmp/policy.swift"
fi
