#!/usr/bin/env bash
# Portable tests execute the production URL policy, opt-in and WebModel checks
# with in-memory Keychain/WebKit stand-ins. They do not access Apple Passwords.
set -euo pipefail
app="$1"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
python3 - "$app/Sources" "$tmp/main.swift" <<'PY'
from pathlib import Path
import sys
src=Path(sys.argv[1])
site=(src/'UniversityWebAutofill.swift').read_text().split('enum UniversityWebAutofill {',1)[0].replace('import WebKit\n','').replace('import UIKit\n','')
web=(src/'WebScreen.swift').read_text()
ui=(src/'ProfileView.swift').read_text()
lock=(src/'LockGate.swift').read_text()
settings=(src/'UniversityWebAutofillSettings.swift').read_text()
for expected in ['add(UniversityFormReadyHandler(self)', 'ucc.addUserScript(UniversityWebAutofill.userScript)',
    '        applyRestore()\n        wakeUniversityAutofill()', 'if phase == .active { model.wakeUniversityAutofill() }',
    'webView.configuration', 'newValue']:
    if expected=='newValue': continue
    assert expected in web,expected
assert 'forMainFrameOnly: true, in: world' in (src/'UniversityWebAutofill.swift').read_text()
assert 'for site in UniversityWebSite.allCases { site.disable() }' in ui
assert ('Автозаполнение сайтов' in ui or 'Автозаполнение сайтов' in ui) and 'requirePasscode: true' in ui
assert 'if requirePasscode { unavailable = true } else { unlocked = true }' in lock
assert 'SecureField("Пароль"' in settings and '.confirmationDialog(' in settings
assert 'Keychain.set(data, for: item, whenUnlocked: true)' in site
assert 'Keychain.get(item, uncached: true)' in site
start=web.index('    private func canRefreshPlainPage(')
end=web.index('    func webView(_ webView: WKWebView, didStart',start)
guard=web[start:end]
start=web.index('    func universityFormReady(')
end=web.index('    func webView(_ webView: WKWebView, didFail',start)
logic=web[start:end]
Path(sys.argv[2]).write_text(site + '''
struct SiteCredential: Codable { var host: String; var user: String; var pass: String }
enum Keychain {
    static var data: [String:Data] = [:]
    static var reads = 0, writes = 0
    static var allowWrites = true
    static func get(_ key: String, uncached: Bool) -> Data? {
        precondition(uncached)
        reads += 1
        return data[key]
    }
    static func set(_ value: Data, for key: String, whenUnlocked: Bool) -> Bool {
        precondition(whenUnlocked)
        guard allowWrites else { return false }
        data[key] = value
        writes += 1
        return true
    }
    static func delete(_ key: String) -> Bool { data.removeValue(forKey: key); return true }
    static func accounts() -> [String] { Array(data.keys) }
}
struct UniversityWebAutofill {
    static let world = "ArktikaUniversityAutofill"
    static let probe = "fallback probe"
    static let messageName = "arktikaUniversityFormReady"
}
enum Activation { case foregroundActive, foregroundInactive, background }
final class Scene { var activationState: Activation = .foregroundActive }
class Window { var isKeyWindow = true; var windowScene: Scene? = Scene() }
final class SiteOverlayWindow: Window {}
enum OverlayVisibility { case visible, hidden }
final class SiteOverlayConfig { static let shared = SiteOverlayConfig(); var visibility = OverlayVisibility.visible }
final class SiteTab { var loadedModel: Model? }
final class SiteTabs {
    static let shared = SiteTabs()
    var active: SiteTab? = SiteTab()
    var showSwitcher = false
}
final class UIApplication {
    static let shared = UIApplication()
    var isProtectedDataAvailable = true
}
final class WKFrameInfo {
    let isMainFrame: Bool
    let securityOrigin: Origin
    init(_ host: String = "sakai.narfu.ru", main: Bool = true, protocol scheme: String = "https", port: Int = 0) {
        isMainFrame=main; securityOrigin=Origin(protocol: scheme, host: host, port: port)
    }
}
struct Origin { let `protocol`: String; let host: String; let port: Int }
struct WKScriptMessage {
    var name = UniversityWebAutofill.messageName
    let frameInfo: WKFrameInfo
    let webView: Web
    let body: Any
}
final class Web {
    var url: URL?
    var isLoading = false
    var window: Window? = Window()
    var invocations: [[String:Any]] = []
    var callbacks: [((Result<Any,Error>) -> Void)] = []
    func callAsyncJavaScript(_ js: String, arguments: [String:Any], in frame: WKFrameInfo?,
                             in contentWorld: String, completionHandler: ((Result<Any,Error>) -> Void)? = nil) {
        precondition(contentWorld == UniversityWebAutofill.world && frame?.isMainFrame != false)
        invocations.append(arguments)
        if let completionHandler { callbacks.append(completionHandler) }
    }
    func complete(_ value: Any) { callbacks.removeFirst()(.success(value)) }
}
final class Model {
    let webView = Web()
    var navigationGeneration = 3
    var universityProbe: UUID?
    var reconsiderUniversityForm = false
    var reportUniversityResult = false
    func showToast(_ text: String) {}
''' + guard + logic + '''
}
''')
PY
cat >> "$tmp/main.swift" <<'SWIFT'
let sakai = URL(string: "https://sakai.narfu.ru/portal/")!
let standalone = URL(string: "https://sakai.narfu.ru/portal/xlogin")!
let mail = URL(string: "https://edu.narfu.ru/?Skin=hPronto-")!
let unexpected = URL(string: "https://sakai.narfu.ru/portal/site/private")!
let ticket = String(repeating: "a1", count: 16)
let s = UniversityWebSite.sakai, m = UniversityWebSite.mail
defer { s.disable(); m.disable() }
var checks = 0
func check(_ value: Bool, _ label: String) { precondition(value,label); checks += 1 }
check(UniversityWebSite.forPage(URL(string:"https://sakai.narfu.ru/portal")!) == s &&
      UniversityWebSite.forPage(sakai) == s && UniversityWebSite.forPage(standalone) == s &&
      UniversityWebSite.forPage(mail) == m,"verified paths")
for value in ["https://edu.narfu.ru/", "https://edu.narfu.ru/?Skin=cg-web", "https://edu.narfu.ru/?Skin=hPronto-&next=elsewhere",
              "http://sakai.narfu.ru/portal/", "https://sakai.narfu.ru:444/portal/",
              "https://sakai.narfu.ru.example.net/portal/", "https://u:s@sakai.narfu.ru/portal/",
              "https://sakai.narfu.ru/portal/xlogin#test","https://sakai.narfu.ru/portal/%78login",
              "https://sakai.narfu.ru/portal/site/private", "https://sakai.narfu.ru/portal/xlogin?a=b"] {
    check(UniversityWebSite.forPage(URL(string:value)!) == nil, "blocked URL")
}
s.disable(); m.disable()
let model = Model()
model.webView.url = sakai
model.considerUniversityAutofill()
check(model.webView.invocations.isEmpty && Keychain.reads == 0,"opt-out never probes or reads")
let account = SiteCredential(host: s.host, user:"local-user",pass:"offline-test")
check(!m.enable(account) && Keychain.writes == 0,"cross-site legacy record refused")
check(!s.enable(.init(host:s.host,user:"other",pass:"")),"empty password refused")
Keychain.allowWrites = false
check(!s.enable(account) && !s.isEnabled(),"failed storage doesn't enable")
Keychain.allowWrites = true
check(s.enable(account) && s.isEnabled() && !m.isEnabled(),"explicit setting is per site")
model.considerUniversityAutofill()
check(model.webView.invocations.count == 1 && model.webView.invocations[0]["secret"] == nil &&
      model.webView.invocations[0]["allowOpen"] as? Bool == true,"guest auto-open first call contains no credentials")
model.considerUniversityAutofill()
check(model.webView.invocations.count == 1,"coalesce concurrent offers")
model.webView.url = unexpected
model.navigationGeneration += 1
model.webView.complete(ticket)
check(model.webView.invocations.count == 1 && Keychain.reads == 0,"navigation before callback blocks Keychain")
model.webView.url = sakai
model.considerUniversityAutofill()
s.disable()
model.webView.complete(ticket)
check(Keychain.reads == 0 && model.webView.invocations.count == 2,"disable while probe waits")
check(s.enable(account),"re-enable explicitly")
for frame in [
    WKFrameInfo(main:false), WKFrameInfo("other.invalid"), WKFrameInfo(protocol:"http"), WKFrameInfo(port:444)
] {
    model.universityFormReady(.init(frameInfo:frame,webView:model.webView,body:ticket))
}
model.universityFormReady(.init(frameInfo:WKFrameInfo(),webView:model.webView,body:"not a nonce"))
model.universityFormReady(.init(frameInfo:WKFrameInfo(),webView:Web(),body:ticket))
check(model.webView.invocations.count == 2,"wrong webview, origin, frame and payload blocked")
UIApplication.shared.isProtectedDataAvailable = false
model.considerUniversityAutofill()
check(model.webView.invocations.count == 2,"protected inactive device")
UIApplication.shared.isProtectedDataAvailable = true
model.webView.window?.windowScene?.activationState = .foregroundInactive
model.considerUniversityAutofill()
check(model.webView.invocations.count == 2,"no fill on background snapshot")
model.webView.window?.windowScene?.activationState = .foregroundActive
model.universityFormReady(.init(frameInfo:WKFrameInfo(), webView:model.webView, body:ticket))
check(model.webView.invocations.count == 3 && model.webView.invocations.last?["allowOpen"] as? Bool == false,
      "verified form notice does not reopen")
model.webView.complete(ticket)
check(model.webView.invocations.count == 4 && model.webView.invocations.last?["secret"] as? String == account.pass &&
      Keychain.reads == 1,"only the validated route receives locally enabled credentials")
model.considerUniversityAutofill()
check(model.webView.invocations.count == 4,"in-flight fill coalesced")
model.webView.complete(true)
model.webView.url = mail
model.considerUniversityAutofill()
check(model.webView.invocations.count == 4,"Sakai credentials never follow to mail")
check(m.enable(.init(host:m.host,user:"mail-fixture",pass:"not-the-sakai-fixture")),"enable mail separately")
model.considerUniversityAutofill()
model.webView.complete(ticket)
check(model.webView.invocations.count == 6 && model.webView.invocations.last?["login"] as? String == "mail-fixture",
      "mail uses its own credential")
model.webView.complete(true)
check(m.disable() && !m.hasAutofillAccount() && !m.isEnabled(), "remove local auth")
model.webView.url = sakai
model.considerUniversityAutofill()
model.universityFormReady(.init(frameInfo:WKFrameInfo(),webView:model.webView,body:ticket))
check(model.webView.invocations.count == 7 && model.reconsiderUniversityForm, "form notification during first probe retained")
model.webView.complete(NSNull())
check(model.webView.invocations.count == 8 && !model.reconsiderUniversityForm, "run deferred probe when the first reports no form")
model.webView.complete(ticket)
check(model.webView.invocations.count == 9, "deferred probe fills now-visible form")
model.webView.complete(true)
model.considerUniversityAutofill()
check(model.webView.invocations.count == 10, "new page can probe")
model.webView.complete(NSNull())
model.webView.window = nil
model.wakeUniversityAutofill()
check(model.webView.invocations.count == 10, "document ready before view attachment")
model.webView.window = Window()
model.webView.window?.isKeyWindow = false
model.wakeUniversityAutofill()
check(model.webView.invocations.count == 10, "attached non-key overlay still denied")
model.webView.window?.isKeyWindow = true
model.wakeUniversityAutofill()
check(model.webView.invocations.count == 11, "own late key wake resumes probe")
model.wakeUniversityAutofill()
check(model.reconsiderUniversityForm, "settle or key wake during probe not lost")
model.webView.complete(NSNull())
check(model.webView.invocations.count == 12, "one wake retained after in-flight probe")
model.webView.complete(ticket)
check(model.webView.invocations.count == 13 && model.webView.invocations.last?["login"] as? String == "local-user",
      "late-key wake fills only the configured site")
model.webView.complete(true)
let overlay = SiteOverlayWindow()
model.webView.window = overlay
SiteTabs.shared.active?.loadedModel = Model()
model.wakeUniversityAutofill()
check(model.webView.invocations.count == 13,"under card sharing exact key overlay cannot receive credentials")
SiteTabs.shared.active?.loadedModel = model
SiteTabs.shared.showSwitcher = true
model.wakeUniversityAutofill()
check(model.webView.invocations.count == 13,"stack switcher cannot receive credentials")
SiteTabs.shared.showSwitcher = false
SiteOverlayConfig.shared.visibility = .hidden
model.wakeUniversityAutofill()
check(model.webView.invocations.count == 13,"hidden overlay cannot receive credentials")
SiteOverlayConfig.shared.visibility = .visible
model.checkUniversityAutofill()
check(model.webView.invocations.count == 14 && model.webView.invocations.last?["allowOpen"] as? Bool == false,
      "active owner can check the currently visible form without opening a different one")
model.webView.complete(NSNull())
check(!model.reportUniversityResult,"manual no-form response resets reporting")
print("University native test harness: \(checks)/\(checks) SSL origin, opt-in, storage and async navigation policy checks")
SWIFT
flags=()
if [[ "$(uname -s)" == Linux ]] && command -v ld.lld >/dev/null; then flags+=(-use-ld=lld); fi
swiftc -swift-version 5 -module-cache-path "$tmp/cache" "${flags[@]}" "$tmp/main.swift" -o "$tmp/probe"
(cd "$tmp"; "$tmp/probe")
