#!/usr/bin/env bash
# Run after all 20.25 layers and login.patch. No network, clipboard or actual credentials.
set -euo pipefail
root="${1:-SAFU}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

python3 - "$root" "$tmp" <<'PY'
from pathlib import Path
import sys
src, out = Path(sys.argv[1]) / 'Sources', Path(sys.argv[2])
overlay = (src / 'SiteOverlay.swift').read_text()
app = (src / 'SAFUApp.swift').read_text()
tabs = (src / 'SiteTabs.swift').read_text()
web = (src / 'WebScreen.swift').read_text()
mail = (src / 'MailWatch.swift').read_text()

# Entry points: the real card and standalone web screen must use the same WKWebView.
for line in ('SiteTabs.shared.open(r, origin:', 'WebScreen(resource: tab.resource, model: tab.model,'):
    assert line in tabs, line
assert 'func makeUIView(context: Context) -> WKWebView { model.webView }' in web
assert 'visibility: .init(splash: showSplash, shielded: shielded,' in app
assert 'inactive: scenePhase == .inactive' in app
assert 'privacyShield && scenePhase != .active' in app
assert 'SiteOverlay.applyVisibility(mode)' in overlay
assert 'privacyCover.backgroundColor = .systemBackground' in overlay
assert 'if privacyCover.superview != nil { return privacyCover }' in overlay
assert 'if let tab = tabs.active, !tab.isFile, !tabs.busy { return hit }' in overlay
assert 'navigationGeneration &+= 1' in web
assert web.count('self.canRefreshPlainPage(page, generation)') == 2
assert 'evaluateJavaScript(Self.plainRefreshAllowed, in: nil, in: .defaultClient)' in web
assert '.textContentType(.username)' in mail and '.textContentType(.password)' in mail
for token in ('CredentialStore.', 'UIPasteboard.general.string', 'pendingCredential', '__safuFill', 'safuCredential'):
    assert token not in web, token
helper = web.split('private enum SchoolPasswordAutofill {', 1)[1].split('struct WebScreen: View', 1)[0]
for token in ('.value', '.submit(', '.requestSubmit(', 'clipboard', 'preventDefault(', 'stopPropagation(', 'postMessage('):
    assert token not in helper, token

def block(text, start, end):
    return text[text.index(start):text.index(end, text.index(start))]
# Compile the production policy and lifecycle handlers against a minimal window double.
(out/'policy.swift').write_text('import Foundation\n' +
    block(overlay, 'enum SiteOverlayVisibility {', '\n}\n') + '\n}\n' +
    '''enum Overlay {
    static let front = Window(), back = Window()
    static var window: Window? = front
    static func mainWindow(of scene: Scene) -> Window? { back }
    ''' + block(overlay, 'static func applyVisibility(', '    private static func mainWindow(') + '''
}
struct Page {
    let webView: Web
    let navigationGeneration = 3
    ''' + block(web, 'private func canRefreshPlainPage(', '    func webView(_ webView: WKWebView, didStart').replace('private func', 'func') + '\n}\n')
PY

cat > "$tmp/main.swift" <<'SWIFT'
import Foundation
final class SiteTabs {
    static let shared = SiteTabs()
    var activeID: Int? = 1
}
enum Phase { case foregroundActive, foregroundInactive, background }
final class Scene { var activationState: Phase = .foregroundActive }
final class Window {
    var isHidden = true { didSet { if isHidden { isKeyWindow = false } } }
    var isKeyWindow = false
    var windowScene: Scene? = Scene()
    var covered = false
    var handoffs = 0
    func setCovered(_ value: Bool) { covered = value }
    func makeKey() { handoffs += 1; isKeyWindow = true }
}
final class Web {
    var url: URL?
    var isLoading = false
    var window: Window?
}
var tests = 0
func check(_ result: Bool, _ label: String) {
    precondition(result, label)
    tests += 1
}
let w = Overlay.front
func show(_ splash: Bool = false, _ shield: Bool = false, _ inactive: Bool = false) {
    Overlay.applyVisibility(.init(splash: splash, shielded: shield, inactive: inactive))
}
show(true, true, true)
check(w.isHidden && !w.covered, "splash wins")
show()
check(w.isKeyWindow && !w.isHidden && !w.covered, "website owns keyboard")
let before = w.handoffs
show(false, true, true)
check(!w.isHidden && w.covered && w.isKeyWindow && Overlay.back.handoffs == 0, "inactive masks without key handoff")
show()
check(!w.isHidden && !w.covered && w.handoffs == before, "AutoFill returns to same window")
show(false, false, true)
check(!w.isHidden && !w.covered, "user opted out of shield")
show(false, true, true)
show(false, true, false)
check(w.isHidden && Overlay.back.handoffs == 1, "protected background really hides site")
show(false, true, true)
check(w.isHidden, "do not reveal on intermediate resume")
show()
check(w.isKeyWindow && !w.isHidden, "resume with unchanged activeID")
show(false, true, true)
SiteTabs.shared.activeID = nil
show()
check(Overlay.back.handoffs == 2, "collapsed card returns keyboard to main window")

let web = Web()
let page = Page(webView: web)
let uri = URL(string:"https://edu.narfu.ru/")!
web.url = uri
web.window = w
w.makeKey()
check(page.canRefreshPlainPage(uri, 3), "stable document")
check(!page.canRefreshPlainPage(uri, 2), "new navigation to identical URL")
check(!page.canRefreshPlainPage(URL(string:"https://edu.narfu.ru/other")!, 3), "page changed")
web.isLoading = true
check(!page.canRefreshPlainPage(uri, 3), "loading")
web.isLoading = false
w.windowScene?.activationState = .foregroundInactive
check(!page.canRefreshPlainPage(uri, 3), "Face ID")
w.windowScene?.activationState = .background
check(!page.canRefreshPlainPage(uri, 3), "background")
w.windowScene?.activationState = .foregroundActive
w.isKeyWindow = false
check(!page.canRefreshPlainPage(uri, 3), "covered by another window")
web.window = nil
check(!page.canRefreshPlainPage(uri, 3), "offscreen")
print("Login lifecycle: \(tests) Swift checks passed")
SWIFT
swiftc -swift-version 5 "$tmp/main.swift" "$tmp/policy.swift" -o "$tmp/login-test"
"$tmp/login-test"

node - "$root" <<'NODE'
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(process.argv[2] + '/Sources/WebScreen.swift', 'utf8');
const js = source.split('private enum SchoolPasswordAutofill {')[1].match(/#"""\n([\s\S]*?)\n\s*"""#/)[1];
const check = source.match(/let plainRefreshAllowed = #"""\n([\s\S]*?)\n\s*"""#/)[1];
const r7 = 'https://office.edu.narfu.ru';
let tests = 0;
function run(opts, expected) {
  function input(id, type, hint) {
    const attrs = new Map(hint === undefined ? [] : [['autocomplete',hint]]);
    return { tagName:'INPUT', type, id, hasAttribute:k => attrs.has(k),
      getAttribute:k => attrs.get(k) ?? null, setAttribute:(k,v) => attrs.set(k,v),
      getClientRects:() => [1],
      get value() { throw Error('read'); }, set value(_) { throw Error('write'); } };
  }
  const origin = opts.origin || r7;
  const u=input('login','text',opts.u), p=input('pwd','password',opts.p);
  const reminder = input('studio_emailPwdReminder','email');
  const elements = opts.extra ? [u, p, reminder] : [u,p];
  if (opts.get) elements.push({ tagName:'BUTTON', hasAttribute:k=>k==='formmethod', formMethod:'get' });
  const form={id:opts.id || 'aspnetForm',method:'post',action:origin+'/Auth.aspx',getAttribute:()=>null,elements};
  const window={}; window.top=window;
  const seen={};
  vm.runInNewContext(js, {window, URL, location:{origin,href:opts.href || origin+'/Auth.aspx'},
    document:{ forms:[], addEventListener:(k,fn)=>seen[k]=fn }});
  seen.pointerdown?.({target:{form}});
  assert.deepEqual([u,p,reminder].map(el=>el.getAttribute('autocomplete')), [...expected,null]);
  tests++;
}
const yes=['username','current-password'], no=[null,null];
run({extra:true, p:'current-password'},yes);
run({extra:true, origin:'https://sakai.narfu.ru'},no);
run({extra:true, id:'otherForm'},no);
run({u:'on',p:'ON'},yes);
run({u:'off'},['off',null]);
run({get:true},no);
run({href:'https://example@office.edu.narfu.ru/Auth.aspx'},no);
for (const [visible,busy,allowed] of [[true,true,false],[true,false,true],[false,false,false]]) {
  const document={visibilityState:visible?'visible':'hidden',querySelector:()=>busy ? {} : null};
  assert.equal(vm.runInNewContext(check,{document}),allowed);
  tests++;
}
console.log('Login DOM: '+tests+' JS checks passed without reading secrets');
NODE
