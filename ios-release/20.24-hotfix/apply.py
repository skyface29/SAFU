from pathlib import Path
import sys

sources = Path(sys.argv[1])
def change(text, before, after):
    if text.count(before) != 1:
        raise SystemExit(f'Expected exactly one match: {before[:120]}')
    return text.replace(before, after, 1)

picker = sources / 'Sources/STOStudioView.swift'
s = picker.read_text()
s = change(s, '    @StateObject private var documentPicker = STODocumentPickerPresenter()\n    @State private var documentTask: Task<Void, Never>?\n', '    @State private var showDocumentImporter = false\n')
left = s.index('        .background {\n            STODocumentPickerAnchor')
right = s.index('        .sheet(isPresented: $showPreview)', left)
s = s[:left] + '''        .fileImporter(isPresented: $showDocumentImporter, allowedContentTypes: [.item]) { result in
            switch result {
            case .success(let url):
                // Retain provider access before the system dismisses Files.
                let hasAccess = url.startAccessingSecurityScopedResource()
                studio.selectedName = String(url.lastPathComponent.prefix(140))
                Task { @MainActor in
                    defer { if hasAccess { url.stopAccessingSecurityScopedResource() } }
                    await studio.pick(url, booting: { loading }, onAccepted: { lastFile = nil })
                }
            case .failure(let error):
                let failure = error as NSError
                if failure.domain != NSCocoaErrorDomain || failure.code != NSUserCancelledError {
                    studio.message = "«Файлы» не смогли передать документ. Попробуй скопировать его в «На iPhone»."
                }
            }
        }
''' + s[right:]
left = s.index('        .onDisappear {\n            documentTask')
right = s.index('    private var nativeSurface:', left)
s = s[:left] + '    }\n\n' + s[right:]
s = change(s, '                    Button(action: chooseDocument) {', '''                    Button {
                        studio.message = nil
                        showDocumentImporter = true
                    } label: {''')
s = change(s, 'if let pendingName = studio.pendingName {', 'if let pendingName = studio.pendingName ?? (studio.name.isEmpty ? studio.selectedName : nil) {')
left = s.index('/// Gives the picker the window of this specific Iceberg screen.')
right = s.index('private struct STODocumentInput:', left)
s = s[:left] + s[right:]
s = change(s, '    @Published var pendingName: String?\n', '    @Published var pendingName: String?\n    @Published var selectedName: String?\n')
s = change(s, '        pendingName = String(url.lastPathComponent.prefix(140))\n', '        pendingName = selectedName\n')
# Assert the actual UI entry point, cancellation boundary, and secure local bridge are retained.
assert s.count('.fileImporter(') == 1
assert s.index('.fileImporter(') < s.index('.sheet(isPresented: $showPreview)')
assert 'STODocumentPickerPresenter' not in s and 'documentTask?.cancel()' not in s
assert 'startAccessingSecurityScopedResource()' in s and 'stopAccessingSecurityScopedResource()' in s
assert "location.origin !== 'https://arktika-app.ru'" in s
assert 'NSFileCoordinator' in s and 'try await run(' in s
picker.write_text(s)

startup = sources / 'Sources/SAFUApp.swift'
s = startup.read_text()
s = change(s, '    @State private var showSplash = true\n', '    @State private var showSplash = true\n    @State private var splashVisibleAt: Date?\n')
s = change(s, '                    SplashView(message: bootMessage, retry: bootPhase == .active ? { startBoot() } : nil)\n', '''                    SplashView(message: bootMessage, retry: bootPhase == .active ? { startBoot() } : nil)
                        .onAppear { if splashVisibleAt == nil { splashVisibleAt = .now } }
''')
s = change(s, '''                await Task.yield()
                guard !Task.isCancelled else { return }
                startBoot()
''', '''                // Task.yield alone does not let the first frame reach the display.
                if !reduceMotion {
                    try? await Task.sleep(nanoseconds: 45_000_000)
                }
                guard !Task.isCancelled else { return }
                startBoot()
''')
s = change(s, '''            .task(id: boot.stores != nil) {
                guard boot.stores != nil, showSplash else { return }
                // Подложка уже смонтирована; не держим человека на заставке по таймеру.
                await Task.yield()
                guard !Task.isCancelled else { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { showSplash = false }
            }
''', '''            .task(id: boot.stores != nil && splashVisibleAt != nil) {
                guard boot.stores != nil, showSplash, let splashVisibleAt else { return }
                if !reduceMotion {
                    // A fast cold launch otherwise removes the view before the
                    // logo has visibly moved. Count from the actual presentation.
                    let remaining = 0.32 - Date().timeIntervalSince(splashVisibleAt)
                    if remaining > 0 {
                        try? await Task.sleep(nanoseconds: UInt64(remaining * 1_000_000_000))
                    }
                }
                guard !Task.isCancelled else { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.16)) { showSplash = false }
            }
''')
s = change(s, '    @State private var spinStart = Date()\n', '    @State private var spinning = false\n')
s = change(s, '''                    TimelineView(.animation(paused: scenePhase == .background)) { frame in
                        let elapsed = max(0, frame.date.timeIntervalSince(spinStart))
                        snowflake.rotationEffect(.degrees(
                            elapsed.truncatingRemainder(dividingBy: 1.2) / 1.2 * 360
                        ))
                    }
''', '''                    snowflake
                        .rotationEffect(.degrees(spinning ? 360 : 0))
                        .animation(.linear(duration: 0.9).repeatForever(autoreverses: false), value: spinning)
                        .task {
                            // Make the initial angle visible before scheduling the animation.
                            try? await Task.sleep(nanoseconds: 20_000_000)
                            guard !Task.isCancelled else { return }
                            spinning = true
                        }
''')
s = change(s, '    @Environment(\\.scenePhase) private var scenePhase\n    @State private var spinning', '    @State private var spinning')
startup.write_text(s)

project = sources / 'project.yml'
project.write_text(change(project.read_text(), '    CURRENT_PROJECT_VERSION: "174"', '    CURRENT_PROJECT_VERSION: "175"'))
print('Applied 20.24 (175): SwiftUI Files presentation and visible cold-launch rotation')
