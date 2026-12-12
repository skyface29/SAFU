from pathlib import Path
import sys

path = Path(sys.argv[1]) / 'Sources/SAFUApp.swift'
source = path.read_text()

def once(s, old, new):
    if s.count(old) != 1:
        raise SystemExit(f'Expected exactly one 20.24 (175) match: {old[:120]}')
    return s.replace(old, new, 1)

root, marker, view = source.partition('struct SplashView: View {')
assert marker
root = once(root, 'let remaining = 0.32 - Date().timeIntervalSince(splashVisibleAt)',
                  'let remaining = 0.45 - Date().timeIntervalSince(splashVisibleAt)')
view = once(view, '@State private var spinning = false', '@State private var pop = false\n\n    private var presented: Bool { reduceMotion || pop }')
left = view.index('                if reduceMotion {\n                    snowflake\n')
right = view.index('                Text(AppInfo.name)', left)
assert 'repeatForever(autoreverses: false)' in view[left:right]
view = view[:left] + '''                snowflake
                    .scaleEffect(presented ? 1 : 0.4)
                    .rotationEffect(.degrees(presented ? 0 : -120))
''' + view[right:]
left = view.index('                Text(AppInfo.name)')
right = view.index('        .overlay(alignment: .bottom)', left)
text = view[left:right]
text = once(text, '.font(.system(size: 36, weight: .heavy, design: .rounded))', '''.font(.system(size: 36, weight: .heavy, design: .rounded))
                    .opacity(presented ? 1 : 0)
                    .offset(y: presented ? 0 : 12)''')
text = once(text, '.font(.subheadline)\n                    .foregroundStyle(.secondary)', '''.font(.subheadline)
                    .foregroundStyle(.secondary)
                    .opacity(presented ? 1 : 0)''')
text = once(text, '.foregroundStyle(Color.brand)', '''.foregroundStyle(Color.brand)
                    .opacity(presented ? 0.9 : 0)''')
text = once(text, '.font(.caption.weight(.semibold))\n                    .foregroundStyle(.secondary)', '''.font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .opacity(presented ? 1 : 0)''')
view = view[:left] + text + '''        .task(id: reduceMotion) {
            guard !reduceMotion, !pop else { return }
            // Commit the initial pose before the original, one-shot spring.
            try? await Task.sleep(nanoseconds: 20_000_000)
            guard !Task.isCancelled else { return }
            withAnimation(.spring(response: 0.5, dampingFraction: 0.62)) { pop = true }
        }
''' + view[right:]
path.write_text(root + marker + view)
