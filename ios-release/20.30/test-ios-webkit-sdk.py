#!/usr/bin/env python3
"""Check the real callback/isolated-world APIs with the installed Apple iPhoneOS SDK."""
from pathlib import Path
import subprocess
import sys
import tempfile

if not __debug__:
    raise SystemExit("Run without Python optimization")
app = Path(sys.argv[1])
sources = app / "Sources"
web = (sources / "WebScreen.swift").read_text()
production = sources / "UniversityWebAutofill.swift"

def section(first, last):
    start = web.index(first)
    return web[start:web.index(last, start + len(first))]

signature = "in: frame, in: UniversityWebAutofill.world"
runtime = section("    func universityFormReady(", "    func webView(_ webView: WKWebView, didFail")
assert runtime.count("callAsyncJavaScript(") == runtime.count(signature) == 2, "Unexpected callback selector"
assert "contentWorld: UniversityWebAutofill.world" not in runtime
context = section("    private func canRefreshPlainPage(", "    func webView(_ webView: WKWebView, didStart")
wire = section("        webView.configuration.userContentController.add(UniversityFormReadyHandler(self)", "        webView.navigationDelegate")
assert "contentWorld: UniversityWebAutofill.world" in wire, "The message handler API uses a different label"
if sys.platform != "darwin":
    print("PASS: exact source uses the documented SDK callback selectors; Apple SDK typecheck not available on Linux")
    sys.exit(0)

stub = """
import Foundation
import UIKit
import WebKit
import SwiftUI

struct SiteCredential: Codable { var host: String; var user: String; var pass: String }
enum Keychain {
    static func get(_ key: String, uncached: Bool) -> Data? { nil }
    static func set(_ value: Data, for key: String, whenUnlocked: Bool) -> Bool { false }
    static func delete(_ key: String) -> Bool { false }
    static func accounts() -> [String] { [] }
}
final class SiteOverlayWindow: UIWindow {}
enum OverlayVisibility { case visible, hidden }
final class SiteOverlayConfig { static let shared = SiteOverlayConfig(); var visibility = OverlayVisibility.visible }
final class SiteTab { var loadedModel: WebModel? }
final class SiteTabs { static let shared = SiteTabs(); var active: SiteTab?; var showSwitcher = false }
final class WebModel: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    let webView = AutofillWebView(frame: .zero, configuration: WKWebViewConfiguration())
    private var navigationGeneration = 0
    private var universityProbe: UUID?
    private var reconsiderUniversityForm = false
    private var reportUniversityResult = false
    func showToast(_ text: String) {}
    func installReviewedIsland() {
        webView.configuration.userContentController.addUserScript(UniversityWebAutofill.userScript)
""" + wire + """
    }
""" + context + runtime + """
}
"""
with tempfile.TemporaryDirectory(prefix="arktika-iphone-webkit-sdk-") as tmp:
    main = Path(tmp) / "Probe.swift"
    main.write_text(stub)
    sdk = subprocess.check_output(["xcrun", "--sdk", "iphoneos", "--show-sdk-path"], text=True).strip()
    subprocess.run(["xcrun", "--sdk", "iphoneos", "swiftc", "-typecheck", "-swift-version", "5",
                    "-target", "arm64-apple-ios17.7", "-sdk", sdk, "-module-cache-path", str(Path(tmp) / "cache"),
                    str(main), str(production)], check=True)
print("PASS: real iPhoneOS SDK typechecked the app's origin guard, message handler and both callback invocations")
