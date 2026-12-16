#!/usr/bin/env python3
"""Verify the Arktika personal-cabinet opt-in against a scrubbed public form shape.
Runs an offline password-free Swift model and browser-only verification with test strings.
"""
import argparse
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
import sys

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('app', type=Path, help='assembled iOS SAFU source directory')
parser.add_argument('--native-only', action='store_true')
parser.add_argument('--browser', choices=['chromium','webkit'], default='chromium')
parser.add_argument('--executable', type=Path, help='optional local offline browser path')
parser.add_argument('--public-guest-html', type=Path,
                    help='optional fresh guest /login HTML; form only, values and active content discarded')
args = parser.parse_args()
src = args.app/'Sources'
policy = (src/'UniversityWebAutofill.swift').read_text()
settings = (src/'UniversityWebAutofillSettings.swift').read_text()
model = (src/'WebScreen.swift').read_text()
assert 'ForEach(UniversityWebSite.allCases)' in settings
assert 'case .cabinet: "Личный кабинет"' in policy
assert 'forMainFrameOnly: true, in: world' in policy
assert 'site.isEnabled()' in model
assert 'arguments: ["page": page.absoluteString, "nonce": nonce, "login": account.user, "secret": account.pass]' in model
start = re.search(r'Resource\(title: "Личный кабинет",[\s\S]*?url: "([^"]+)"', (src/'Models.swift').read_text())[1]
assert start == 'https://lk.narfu.ru'
page = start + '/login'
js = policy.split('static let source = #"""',1)[1].split('"""#',1)[0]
enum = policy.split('enum UniversityWebAutofill {',1)[0].replace('import WebKit\n','').replace('import UIKit\n','')
subprocess.run(['swiftc','-frontend','-parse',str(src/'UniversityWebAutofill.swift')],check=True)
with tempfile.TemporaryDirectory() as temp:
    f=Path(temp)/'main.swift'
    f.write_text(enum + r"""
struct SiteCredential: Codable { var host: String; var user: String; var pass: String }
enum Keychain {
    static var data: [String:Data] = [:]
    static func get(_ key: String, uncached: Bool) -> Data? {
        precondition(uncached)
        return data[key]
    }
    static func set(_ value: Data, for key: String, whenUnlocked: Bool) -> Bool {
        precondition(whenUnlocked)
        data[key] = value
        return true
    }
    static func delete(_ key: String) -> Bool { data.removeValue(forKey: key); return true }
    static func accounts() -> [String] { Array(data.keys) }
}
let site = UniversityWebSite.cabinet
var n = 0
func check(_ value: Bool) { precondition(value); n += 1 }
check(UniversityWebSite.allCases.contains(site))
check(UniversityWebSite.forPage(URL(string: "https://lk.narfu.ru/login")!) == site)
for other in ["https://lk.narfu.ru", "https://lk.narfu.ru/", "https://lk.narfu.ru/login/",
              "https://lk.narfu.ru/profile", "https://lk.narfu.ru/login#", "https://lk.narfu.ru/login?x=1",
              "https://lk.narfu.ru/log%69n", "https://lk.narfu.ru.example.net/login",
              "https://lk.narfu.ru:443/login", "https://u@lk.narfu.ru/login",
              "http://lk.narfu.ru/login", "https://www.lk.narfu.ru/login"] {
    check(UniversityWebSite.forPage(URL(string: other)!) == nil)
}
check(site.disable())
check(site.credential() == nil && !site.isEnabled())
check(!site.enable(.init(host: UniversityWebSite.sakai.host, user:"local",pass:"synthetic")))
check(!site.enable(.init(host: site.host, user:"local",pass:"")))
check(site.enable(.init(host: site.host, user:"local",pass:"synthetic")))
check(site.isEnabled() && site.credential()?.pass == "synthetic")
check(!UniversityWebSite.sakai.isEnabled() && UniversityWebSite.sakai.credential() == nil)
check(!UniversityWebSite.mail.isEnabled() && UniversityWebSite.mail.credential() == nil)
check(Keychain.data.keys.contains("web-autofill-v1:lk.narfu.ru") && Keychain.data.count == 1)
check(site.disable() && !site.isEnabled() && site.credential() == nil && Keychain.data.isEmpty)
print("LK native policy: \(n) checks passed (Swift; test-only Keychain)")
""".replace(r'\(n)', '\\(n)'))
    flags = ['-use-ld=lld'] if sys.platform == 'linux' and shutil.which('ld.lld') else []
    subprocess.run(['swiftc','-swift-version','5','-module-cache-path',temp,*flags,str(f),'-o',temp+'/test'],check=True)
    subprocess.run([temp+'/test'],check=True)

if args.native_only:
    raise SystemExit(0)

from playwright.sync_api import sync_playwright

# Public guest form shape transcribed 2026-12-16. Only test strings and no scripts,
# CSS files, images, cookies, CSRF token from the site, or network authentication.
form = '''<form method="POST" action="https://lk.narfu.ru/login">
<input type="hidden" name="_token" value="local-fixture"><h2>Вход в систему</h2>
<label>Имя пользователя / E-mail <input type="text" name="login" value="" required="required" autofocus="autofocus"></label>
<label>Пароль <input type="password" name="password" required="required" autocomplete="current-password"></label>
<label><input type="checkbox" name="remember">Запомнить меня</label>
<button type="submit">Войти</button></form>'''
public_shape=None
if args.public_guest_html:
    guest = args.public_guest_html.read_text()
    markup = re.search(r'<form\b(?=[^>]*\baction="' + re.escape(page) + r'")[^>]*>[\s\S]*?</form\s*>',
                       guest, flags=re.I)
    assert markup, 'the verified public guest form shape changed'
    public_shape = re.sub(r'<(?:script|iframe)\b[^>]*>[\s\S]*?</(?:script|iframe)\s*>', '', markup[0], flags=re.I)
    public_shape = re.sub(r'<(?:link|img|base|meta|script|iframe)\b[^>]*>', '', public_shape, flags=re.I)
    public_shape = re.sub(r"""\s+(?:value|on[a-z]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)""", "", public_shape, flags=re.I)
account = ['local-only-test-user', 'synthetic-only"\\♥']
hook = 'globalThis.arktikaUniversityAutofill'
class Suite:
    def __init__(self): self.n=0
    def check(self, test, label):
        assert test, label
        self.n += 1

with sync_playwright() as pw:
    launch = {}
    if args.executable:
        launch['executable_path'] = str(args.executable.resolve())
    if args.browser == 'chromium':
        launch['args'] = ['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']
    browser = getattr(pw,args.browser).launch(headless=True,**launch)
    for width in (320,390,430,800):
        suite=Suite()
        ctx=browser.new_context(viewport={'width':width,'height':900},
                            proxy={'server':'http://127.0.0.1:9'}, service_workers='block')
        fixtures={}
        attempted=[]
        def intercept(route):
            request=route.request
            if request.method=='GET' and request.url in fixtures:
                entry=fixtures[request.url]
                route.fulfill(status=200, content_type='text/html', body='<!doctype html>'+entry)
            else:
                attempted.append((request.method,request.resource_type))
                route.abort()
        ctx.route('**/*',intercept)
        p=ctx.new_page()
        def visit(url=page, markup=form, *, from_root=False):
            fixtures[url]=markup
            fixtures[start+'/']='<script>location.replace("/login");</script>'
            p.goto(start if from_root else url, wait_until='commit')
            p.wait_for_url(url, wait_until='domcontentloaded')
            p.evaluate("""() => {
              globalThis.submits=0; globalThis.clicks=0;
              document.addEventListener('submit',e=>{globalThis.submits++; e.preventDefault()}, true);
              document.addEventListener('click',()=>globalThis.clicks++,true);
            }""")
        def install(): p.evaluate(js)
        def nonce(url=page):
            return p.evaluate(f'u=>{hook}?.offer(u,false)??null', url)
        def fill(token, url=page):
            return p.evaluate(f'args=>{hook}?.fill(...args)??false', [url,token,*account])
        def fields():
            return p.evaluate("Array.from(document.querySelectorAll('input[name=login], input[name=password]')).map(e=>e.value)")

        visit(from_root=True)
        suite.check(p.url==page, 'actual resource URL redirects to the verified surface')
        install()
        token=nonce()
        suite.check(bool(token and re.fullmatch('[a-f0-9]{32}',token)), 'initial offer')
        install()
        suite.check(nonce()==token, 'reinstall of isolated bootstrap leaves ticket intact')
        suite.check(fill(token) and fields()==account, 'real shape fills correct pair')
        suite.check(not fill(token) and not nonce(), 'one document cannot fill twice')
        suite.check(p.evaluate('submits===0 && clicks===0'), 'no submit or click')
        if public_shape:
            visit(markup=public_shape); install(); token=nonce()
            suite.check(bool(token) and fill(token) and fields()==account and p.evaluate('submits===0'),
                        'scrubbed real public markup, synthetic data only')
        visit(); p.locator('[name=login]').fill(account[0]); install()
        suite.check(fill(nonce()) and fields()==account, 'same username is kept')
        visit(); p.locator('[name=login]').fill('user-typed'); install()
        suite.check(not fill(nonce()) and fields()==['user-typed',''], 'other username stays')
        visit(); p.locator('[name=password]').fill('user-typed'); install()
        suite.check(nonce() is None and fields()==['','user-typed'], 'existing password stays')
        visit(); install(); token=nonce()
        p.evaluate("""document.querySelector('input[name=password]').replaceWith(
          document.querySelector('input[name=password]').cloneNode(true))""")
        suite.check(not fill(token), 'replaced input invalidates ticket')
        visit(); install(); token=nonce()
        p.evaluate("document.querySelector('form').action='https://lk.narfu.ru/support'")
        suite.check(not fill(token), 'mutated action after probe blocks fill')
        visit(); install(); token=nonce()
        p.evaluate("history.replaceState(null,'','/login?next=foreign')")
        suite.check(not fill(token), 'client-side route change invalidates ticket')

        cases = {
          'different path': (start+'/support',form),
          'different scheme': (page.replace('https:','http:'),form),
          'query string': (page+'?next=/support',form),
          'fragment': (page+'#modal',form),
          'port': (page.replace('.ru','.ru:444'),form),
          'host suffix': (page.replace('.ru','.ru.example.net'),form),
          'different action': (page,form.replace(f'action="{page}"',f'action="{start}/support"')),
          'external action': (page,form.replace(f'action="{page}"','action="https://example.invalid/login"')),
          'GET': (page,form.replace('method="POST"','method="GET"')),
          'autofill disabled': (page,form.replace('method="POST"','autocomplete="off" method="POST"')),
          'popup target': (page,form.replace('method="POST"','target="_blank" method="POST"')),
          'base target': (page,'<base target="_blank">'+form),
          'alternate submit action': (page,form.replace('type="submit"','type="submit" formaction="/other"')),
          'alternate submit method': (page,form.replace('type="submit"','type="submit" formmethod="get"')),
          'alternate submit target': (page,form.replace('type="submit"','type="submit" formtarget="_blank"')),
          'missing submit': (page,form.replace('type="submit"','type="button"')),
          'missing CSRF input': (page,form.replace('name="_token"','name="other"')),
          'recovery page': (page,form.replace('name="password"','name="new_password"')),
          'new password hint': (page,form.replace('current-password','new-password')),
          'disabled login': (page,form.replace('type="text"','type="text" disabled')),
          'readonly password': (page,form.replace('type="password"','type="password" readonly')),
          'extra field': (page,form.replace('</form>','<input type="email" name="backup"></form>')),
          'hidden duplicate': (page,form.replace('</form>','<input type="hidden" name="login"></form>')),
          'duplicate form': (page,form+form),
          'hidden form': (page,'<div hidden>'+form+'</div>'),
        }
        for label,(url,markup) in cases.items():
            visit(url,markup); install()
            suite.check(nonce(url) is None and all(not value for value in fields()), label)
        # A first-party iframe with an otherwise exact, visible form is not eligible.
        fixtures[page]=form
        frame_url=start+'/iframe-fixture'
        fixtures[frame_url]=f'<iframe src="{page}"></iframe>'
        p.goto(frame_url,wait_until='load')
        child=p.frames[-1]
        child.evaluate(js)
        suite.check(child.evaluate(f'!{hook}'), 'iframe never exposes bridge')
        suite.check(not any(method=='POST' for method,_ in attempted), 'nothing sends credentials')
        print(f'LK {args.browser} {width}px: {suite.n} checks passed')
        ctx.close()
    browser.close()

