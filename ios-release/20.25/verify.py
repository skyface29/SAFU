from pathlib import Path
import sys
p = Path(sys.argv[1])
project = p / "project.yml"
s = project.read_text()
for old, new in (('MARKETING_VERSION: "20.24"', 'MARKETING_VERSION: "20.25"'),
                 ('CURRENT_PROJECT_VERSION: "175"', 'CURRENT_PROJECT_VERSION: "176"')):
    if s.count(old) != 1:
        raise SystemExit(f"Unexpected project version: {old}")
    s = s.replace(old, new, 1)
project.write_text(s)
start = (p / 'Sources/SAFUApp.swift').read_text()
root, _, logo = start.partition('struct SplashView: View {')
assert root.count('SplashView(message: bootMessage') == 1
assert 'if !reduceMotion {\n                    // A fast cold launch' in root
assert '0.45 - Date().timeIntervalSince(splashVisibleAt)' in root
assert 'boot.stores != nil && splashVisibleAt != nil' in root
for item in ['reduceMotion || pop', 'presented ? 1 : 0.4', 'presented ? 0 : -120',
             'guard !reduceMotion, !pop else { return }',
             'spring(response: 0.5, dampingFraction: 0.62)']:
    assert item in logo, item
assert 'repeatForever(autoreverses: false)' not in logo
iceberg = (p / 'Sources/STOStudioView.swift').read_text()
assert iceberg.count('.fileImporter(') == 1
assert 'startAccessingSecurityScopedResource()' in iceberg
assert 'stopAccessingSecurityScopedResource()' in iceberg
web = (p / 'Sources/WebScreen.swift').read_text()
for removed in ('pendingCredential', '__safuFill', 'safuCredential'):
    assert removed not in web, removed
print('Verified final 20.25 (176) tree: startup, Reduce Motion, Files entry, no legacy credential interception')
