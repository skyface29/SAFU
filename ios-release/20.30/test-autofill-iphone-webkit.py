#!/usr/bin/env python3
"""Native simulator smoke. Real UIKit windows + WKWebView with synthetic HTTPS responses.

No production credentials, Apple Keychain, network login, screenshots or theme changes.
A --prepare-only result is only source generation, not a simulator pass.
"""
import argparse
from pathlib import Path
import platform
import plistlib
import subprocess as sp
import tempfile
import time

if not __debug__:
    raise SystemExit("Never omit native fixture assertions.")

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("app", type=Path)
parser.add_argument("--device", default="booted")
parser.add_argument("--prepare-only", type=Path)
args=parser.parse_args()
sources=args.app/"Sources"
site=(sources/"UniversityWebAutofill.swift").read_text()
screen=(sources/"WebScreen.swift").read_text()
tabs=(sources/"SiteTabs.swift").read_text()
passwords=(sources/"Passwords.swift").read_text()
overlay_source=(sources/"SiteOverlay.swift").read_text()
overlay_window=overlay_source[overlay_source.index("final class SiteOverlayWindow:"):overlay_source.index("\nenum SiteOverlay {")]
overlay_policy=overlay_source[overlay_source.index("    static func applyVisibility("):overlay_source.index("\nprivate struct SiteOverlayRoot:")]
assert "var hasPrivacyCover: Bool" in overlay_window and "privacyCover.removeFromSuperview()" in overlay_window
assert "let removingPrivacyCover = w.hasPrivacyCover" in overlay_policy
assert "model.webView.window === w" in overlay_policy and "model.wakeUniversityAutofill()" in overlay_policy

assert "SiteTabs.shared.open(r" in tabs
assert "WebScreen(resource: tab.resource, model: tab.model, embeddedInset:" in tabs
assert "tab.loadedModel?.wakeUniversityAutofill()" in tabs
assert "wakeAutofillForLiveCard()" in tabs.split("    func settle() {",1)[1].split("    private func wakeAutofillForLiveCard",1)[0]
assert 'webView.autofillWake = { [weak self] in self?.wakeUniversityAutofill() }' in screen

def section(a,b):
    start=screen.index(a)
    return screen[start:screen.index(b,start+len(a))]

wrapper=section("struct WebView: UIViewRepresentable", "/// Сайт внутри приложения.")
native_gate=section("    private func canRefreshPlainPage(", "    func webView(_ webView: WKWebView, didStart")
wire=section("        webView.configuration.userContentController.add(UniversityFormReadyHandler(self)",
             "        webView.navigationDelegate")
runtime=section("    func universityFormReady(", "    func webView(_ webView: WKWebView, didFail")
did_appear=section("    func webView(_ webView: WKWebView, didStartProvisionalNavigation", "    func webView(_ webView: WKWebView, didCommit")
did_appear=did_appear.replace("        errorText = nil\n        update()\n","")
assert "origin.protocol == \"https\"" in runtime
assert "SiteTabs.shared.active?.loadedModel === self" in runtime
assert section("    func webView(_ webView: WKWebView, didFinish", "    // Only the isolated").rstrip().endswith("wakeUniversityAutofill()\n    }")
assert len(wire.splitlines()) >= 4
credential=passwords[passwords.index("struct SiteCredential:"):passwords.index("enum CredentialStore")]
keychain=r"""
import Foundation

// Only this isolated simulator binary uses a small fake store. No Apple Keychain.
enum Keychain {
    private static var records: [String:Data] = [:]
    static func get(_ item: String, uncached: Bool) -> Data? { records[item] }
    static func set(_ value: Data, for item: String, whenUnlocked: Bool = false) -> Bool {
        records[item] = value
        return true
    }
    static func delete(_ item: String) -> Bool {
        records.removeValue(forKey: item)
        return true
    }
    static func accounts() -> [String] { Array(records.keys) }
}
""" + credential

model=r"""
import Foundation
import UIKit
import WebKit
import SwiftUI

// Model state is isolated. UIKit, SwiftUI, WebKit and the app's dispatch/response
// code below are real. No network request or credential from a user's profile.
final class CardMotorView: UIView {}
final class StackSwitcherView: UIView {}
enum SiteOverlayVisibility { case visible, hidden, covered }
final class SiteOverlayConfig { static let shared = SiteOverlayConfig(); var visibility = SiteOverlayVisibility.visible }
final class SiteTab {
    let id = UUID()
    var isFile = false
    var loadedModel: WebModel?
}
final class SiteTabs {
    static let shared = SiteTabs()
    var active: SiteTab?
    var activeID: UUID? { active?.id }
    var showSwitcher = false
    var busy = false
    var barRect = CGRect.zero
}
""" + overlay_window + r"""
enum SiteOverlay {
    static var window: SiteOverlayWindow?
""" + overlay_policy + r"""
final class WebModel: NSObject, ObservableObject, WKNavigationDelegate {
    let webView: AutofillWebView
    private var navigationGeneration = 0
    private var universityProbe: UUID?
    private var reconsiderUniversityForm = false
    private var reportUniversityResult = false
    var didFinishCount = 0
    var blockedFixtureNavigations = 0
    private var allowedSimulatedDocument: URL?
    private(set) var lastToast: String?
    func showToast(_ message: String) { lastToast = message }

    init(installScript: Bool) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if installScript { config.userContentController.addUserScript(UniversityWebAutofill.userScript) }
        webView = AutofillWebView(frame: .zero, configuration: config)
        super.init()
""" + wire + r"""
        webView.navigationDelegate = self
    }
""" + native_gate + did_appear + r"""
    func loadSyntheticPage(_ url: URL, html: String) {
        let csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
                  "form-action 'none'; connect-src 'none'; frame-src 'none'; base-uri 'none'"
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type":"text/html; charset=utf-8",
                                                      "Content-Security-Policy":csp])!
        allowedSimulatedDocument = url
        _ = webView.loadSimulatedRequest(URLRequest(url: url), response: response, responseData: Data(html.utf8))
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == true, let expected = allowedSimulatedDocument,
           action.request.url == expected, action.navigationType == .other,
           (action.request.httpMethod ?? "GET") == "GET" {
            allowedSimulatedDocument = nil
            decisionHandler(.allow)
            return
        }
        blockedFixtureNavigations += 1
        decisionHandler(.cancel)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        allowedSimulatedDocument = nil
        didFinishCount += 1
        wakeUniversityAutofill()
    }
""" + runtime + r"""
    func readFixture() async throws -> String {
        try await withCheckedThrowingContinuation { (reply: CheckedContinuation<String,Error>) in
            webView.evaluateJavaScript("document.body.dataset.submitted ? 'submitted' : (document.body.dataset.proof || 'empty')",
                                       in: nil, in: .page) { result in
                switch result {
                case .success(let value): reply.resume(returning: (value as? String) ?? "empty")
                case .failure(let error): reply.resume(throwing: error)
                }
            }
        }
    }
}
""" + wrapper

runner=r'''
@MainActor
final class FixtureStreams {
    let common = """
      <script>
      window.record = () => {
        const s = document.querySelector('#pronto-login__start, #mobileLoginModal, #cabinet-test-form');
        const u = s?.querySelector('input[type=text]'), p = s?.querySelector('input[type=password]');
        const account = location.host === 'sakai.narfu.ru' ? 'test-sakai' :
          (location.host === 'lk.narfu.ru' ? 'test-cabinet' : 'test-mail');
        document.body.dataset.proof = u?.value === account && p?.value === 'local-fixture-not-a-password'
          ? 'filled' : (u?.value || p?.value ? 'unexpected' : 'empty');
      };
      document.addEventListener('input', window.record);
      document.addEventListener('submit', event => { document.body.dataset.submitted = 'yes'; event.preventDefault(); });
      </script>
    """

    var sakai: String { """
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <header>
        <form id="loginForm" class="d-md-flex" action="/portal/xlogin" method="post" hidden>
          <input type="text" name="eid" id="eid"><input type="password" name="pw" id="pw">
        </form>
        <button id="mobileLoginBtn" class="d-md-none" type="button">Вход</button>
      </header>
      <script>
      document.getElementById('mobileLoginBtn').addEventListener('click', () => {
        const modal = document.createElement('div');
        modal.className = 'modal mobile-login';
        modal.id = 'mobileLoginModal';
        document.body.appendChild(modal);
        setTimeout(() => {
          modal.innerHTML =
            '<div class="modal-dialog"><div class="modal-content">' +
            '<form action="/portal/relogin" method="post" class="px-3">' +
            '<input type="text" name="eid" id="eid" autocomplete="username">' +
            '<input type="password" name="pw" id="pw" autocomplete="current-password">' +
            '<button type="submit">Войти</button></form></div></div>';
          modal.classList.add('show');
        }, 20);
      });
      </script>
    """ + common }

    var mail: String { """
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <form action="" method="post" class="pronto-login__form" autocomplete="off" id="mainFrom">
        <div id="pronto-login__start">
          <input name="username" type="text" class="pronto-login__login" autocomplete="on">
          <input name="Password" type="password" class="pronto-login__password">
          <button type="submit">Войти</button>
        </div>
      </form>
    """ + common }

    var cabinet: String { """
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <form id="cabinet-test-form" method="post" action="https://lk.narfu.ru/login">
        <input type="hidden" name="_token" value="local-only-fixture-token">
        <input type="text" name="login" required autocomplete="username">
        <input type="password" name="password" required autocomplete="current-password">
        <button type="submit">Войти</button>
      </form>
    """ + common }

    func html(for url: URL) -> String {
        let body: String
        switch url.absoluteString {
        case "https://sakai.narfu.ru/portal": body = sakai
        case "https://edu.narfu.ru/?Skin=hPronto-": body = mail
        case "https://lk.narfu.ru/login": body = cabinet
        default: preconditionFailure("Not a synthetic fixture URL")
        }
        return "<!doctype html><meta charset=utf-8><body>" + body + "</body>"
    }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {}

@objc(AutofillScene)
final class AutofillScene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    var overlay: UIWindow?
    var running = false

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let main = UIWindow(windowScene: scene)
        main.rootViewController = UIViewController()
        main.makeKeyAndVisible()
        window = main
        progress("scene-connected")
        let child = SiteOverlayWindow(windowScene: scene)
        child.windowLevel = .normal + 1
        overlay = child
        SiteOverlay.window = child
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        guard !running else { return }
        running = true
        progress("scene-active")
        Task { @MainActor in
            do {
                try await verify()
                writeReport("PASS: real iOS WKWebView; six scenarios including already-key privacy uncover, no submit")
            } catch {
                writeReport("FAIL: " + error.localizedDescription)
            }
        }
    }

    private func require(_ value: Bool, _ why: String) throws {
        if !value { throw NSError(domain: "ArktikaFixture", code: 2, userInfo: [NSLocalizedDescriptionKey: why]) }
    }

    private func wait(for condition: () async throws -> Bool, _ label: String) async throws {
        for _ in 0..<300 {
            if try await condition() { return }
            try await Task.sleep(nanoseconds: 80_000_000)
        }
        try require(false, label)
    }

    private func verify() async throws {
        let fixture = FixtureStreams()
        let scenarios: [(UniversityWebSite,String,String,Bool,Bool,Bool,Bool,String)] = [
            (.sakai, "test-sakai", "https://sakai.narfu.ru/portal", true, true, false, false, "sakai late key"),
            (.mail, "test-mail", "https://edu.narfu.ru/?Skin=hPronto-", false, true, false, false, "mail absent bridge"),
            (.mail, "test-mail", "https://edu.narfu.ru/?Skin=hPronto-", true, false, false, false, "mail opt-out"),
            (.mail, "test-mail", "https://edu.narfu.ru/?Skin=hPronto-", true, true, true, false, "same-key inactive card"),
            (.cabinet, "test-cabinet", "https://lk.narfu.ru/login", true, true, false, false, "cabinet opt-in"),
            (.mail, "test-mail", "https://edu.narfu.ru/?Skin=hPronto-", true, true, false, true, "already-key privacy uncover")
        ]
        for (site,account,url,installScript,optIn,inactiveCardFirst,coveredFirst,label) in scenarios {
            progress(label + ": setup")
            window!.makeKey()
            overlay!.isHidden = true
            SiteOverlayConfig.shared.visibility = .visible
            (overlay as? SiteOverlayWindow)?.setCovered(false)
            site.disable()
            if optIn {
                try require(site.enable(.init(host: site.host, user: account, pass: "local-fixture-not-a-password")),
                            "Could not write synthetic credential record")
                try require(site.hasAutofillAccount(), "Synthetic credential metadata unavailable")
            }
            let model = WebModel(installScript: installScript)
            let page = URL(string: url)!
            model.loadSyntheticPage(page, html: fixture.html(for: page))
            try await wait(for: { model.didFinishCount == 1 }, "WK navigation failed")
            try require(model.webView.url == page, "Simulated navigation lost the test HTTPS URL")
            try require(model.webView.window == nil, "First navigation must complete while detached")
            progress(label + ": detached document ready")
            let tab = SiteTab()
            tab.loadedModel = model
            SiteTabs.shared.active = inactiveCardFirst ? SiteTab() : tab
            overlay!.rootViewController = UIHostingController(rootView: WebView(model: model))
            overlay!.isHidden = false
            try await wait(for: { model.webView.window === self.overlay }, "Real SwiftUI hosting did not attach")
            try require(window!.isKeyWindow && !overlay!.isKeyWindow, "Do not grant key until first callbacks have elapsed")
            let before = try await model.readFixture()
            try require(before == "empty", "Non-key overlay must not fill")
            if coveredFirst {
                SiteOverlayConfig.shared.visibility = .covered
                SiteOverlay.applyVisibility(.covered)
                try require((overlay as? SiteOverlayWindow)?.hasPrivacyCover == true, "Production cover did not attach")
            }
            overlay!.makeKey()
            try await wait(for: { self.overlay!.isKeyWindow }, "Overlay failed to become key")
            progress(label + ": attached key window")
            if coveredFirst {
                try await Task.sleep(nanoseconds: 650_000_000)
                let stillCovered = try await model.readFixture()
                try require(stillCovered == "empty", "Privacy-covered key window filled")
                SiteOverlayConfig.shared.visibility = .visible
                SiteOverlay.applyVisibility(.visible)
                try require(overlay!.isKeyWindow && (overlay as? SiteOverlayWindow)?.hasPrivacyCover == false,
                            "Privacy uncover should keep the existing key window")
            }
            if inactiveCardFirst {
                try await Task.sleep(nanoseconds: 650_000_000)
                let inactive = try await model.readFixture()
                try require(inactive == "empty", "Nonactive card filled inside a shared key window")
                model.checkUniversityAutofill()
                try require(model.lastToast?.contains("Открой активную форму") == true,
                            "A manual check must not claim fill on an inactive card")
                // Same dispatch as the applied SiteTabs activation callback.
                SiteTabs.shared.active = tab
                SiteTabs.shared.active?.loadedModel?.wakeUniversityAutofill()
            }
            if optIn {
                try await wait(for: { try await model.readFixture() == "filled" },
                               label + " did not fill after native readiness")
            } else {
                try await Task.sleep(nanoseconds: 450_000_000)
                let after = try await model.readFixture()
                try require(after == "empty", "Opt-out disclosed a synthetic credential")
            }
            let final = try await model.readFixture()
            try require(final != "submitted" && model.blockedFixtureNavigations == 0,
                        "Unexpected navigation or automatic submit")
            progress(label + ": verified")
            site.disable()
        }
    }

    private func progress(_ event: String) {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: docs, withIntermediateDirectories: true)
        try? Data(event.utf8).write(to: docs.appendingPathComponent("autofill-wk-stage.txt"), options: .atomic)
    }

    private func writeReport(_ result: String) {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: docs, withIntermediateDirectories: true)
        try? Data((result + "\n").utf8).write(to: docs.appendingPathComponent("autofill-wk-result.txt"), options: .atomic)
    }
}
'''
bundle_id="ru.student.arktika.autofill.integration.fixture"
plist={
  "CFBundleIdentifier":bundle_id,
  "CFBundleExecutable":"ArktikaAutofillFixture",
  "CFBundleName":"Arktika Autofill Fixture",
  "CFBundlePackageType":"APPL",
  "CFBundleVersion":"1",
  "CFBundleShortVersionString":"1.0",
  "MinimumOSVersion":"17.7",
  "UILaunchScreen":{},
  "UIDeviceFamily":[1],
  "UIApplicationSceneManifest":{
    "UIApplicationSupportsMultipleScenes":False,
    "UISceneConfigurations":{"UIWindowSceneSessionRoleApplication":[{"UISceneConfigurationName":"Fixture",
                                                                     "UISceneDelegateClassName":"AutofillScene"}]}
  }
}

def prepare(path):
    path.mkdir(parents=True,exist_ok=True)
    (path/"AutofillFixture.swift").write_text(model+runner)
    (path/"UniversityWebAutofill.swift").write_text(site)
    (path/"Passwords.swift").write_text(keychain)
    with (path/"Info.plist").open('wb') as f: plistlib.dump(plist,f)

if args.prepare_only:
    prepare(args.prepare_only)
    print("Fixture prepared; Apple runtime NOT executed")
    raise SystemExit(0)

if platform.system()!="Darwin":
    raise SystemExit("Required: Xcode and a booted iOS simulator. No Linux fallback.")
with tempfile.TemporaryDirectory(prefix="arktika-native-fixture-") as directory:
    tmp=Path(directory)
    prepare(tmp)
    app=tmp/"ArktikaAutofillFixture.app"
    app.mkdir()
    (app/"Info.plist").write_bytes((tmp/"Info.plist").read_bytes())
    sdk=sp.check_output(["xcrun","--sdk","iphonesimulator","--show-sdk-path"],text=True,timeout=45).strip()
    arch=platform.machine()
    print("Compiling real UIKit/WebKit fixture; not a runtime pass yet:",arch,flush=True)
    sp.run(["xcrun","--sdk","iphonesimulator","swiftc","-parse-as-library","-swift-version","5",
            "-sdk",sdk,"-target",f"{arch}-apple-ios17.7-simulator","-module-cache-path",str(tmp/"cache"),
            "-o",str(app/"ArktikaAutofillFixture"),*[str(p) for p in tmp.glob("*.swift")]],check=True,timeout=220)
    sp.run(["codesign","--force","--sign","-",str(app)],check=True,timeout=45)
    sp.run(["xcrun","simctl","install",args.device,str(app)],check=True,timeout=135)
    container=Path(sp.check_output(["xcrun","simctl","get_app_container",args.device,bundle_id,"data"],
                                  text=True,timeout=75).strip())
    result=container/"Documents/autofill-wk-result.txt"
    marker=result.with_name("autofill-wk-stage.txt")
    result.unlink(missing_ok=True)
    marker.unlink(missing_ok=True)
    sp.run(["xcrun","simctl","launch","--terminate-running-process",args.device,bundle_id],check=True,timeout=120)
    last=""
    for _ in range(300):
        if marker.is_file():
            observed=marker.read_text().strip()[:100]
            if observed != last:
                print("Stage:",observed,flush=True)
                last=observed
        if result.exists():
            status=result.read_text().strip()
            print(status)
            raise SystemExit(0 if status.startswith("PASS:") else 1)
        time.sleep(0.5)
    raise SystemExit("No native result after 150 seconds; last stage: "+(last or "before UIWindow scene connected"))
