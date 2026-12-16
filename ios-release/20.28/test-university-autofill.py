#!/usr/bin/env python3
"""Offline browser checks; no authentication requests, account information or clipboard access.

Run: python3 ios-release/20.28/test-university-autofill.py /path/to/assembled/SAFU
Optional arguments: --webkit path/to/pw_run.sh and --public-html dir containing fresh *public* Sakai and mail HTML.
"""
import argparse
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('app', type=Path)
parser.add_argument('--webkit', type=Path)
parser.add_argument('--public-html', type=Path)
args = parser.parse_args()
source = (args.app/'Sources/UniversityWebAutofill.swift').read_text()
js = source.split('static let source = #"""',1)[1].split('"""#',1)[0]
web = (args.app/'Sources/WebScreen.swift').read_text()
reload_guard = web.split('private static let plainRefreshAllowed = #"""',1)[1].split('"""#',1)[0]
home = 'https://sakai.narfu.ru/portal'
sakai = home+'/xlogin'
mail = 'https://edu.narfu.ru/?Skin=hPronto-'
challenge = '''<div id="sakai-login-dialog" class="modal position-static d-block">
<div class="modal-dialog"><div class="modal-content">
<form action="https://sakai.narfu.ru/portal/relogin" method="post" class="px-3">
<input id="eid" name="eid" type="text" autocomplete="username">
<input id="pw" name="pw" type="password" autocomplete="current-password">
<input id="showPw" type="checkbox" autocomplete="off">
<input id="submit" name="submit" type="submit" value="Вход в систему">
</form></div></div></div>'''
gateway = '''<header><form id="loginForm" class="d-none d-md-flex gap-2 ms-4 me-2" method="post" action="/portal/xlogin">
<input name="eid" type="text" id="eid" autocomplete="username">
<input name="pw" type="password" id="pw" autocomplete="current-password">
<button type="submit">Вход</button></form>
<button class="d-md-none" id="mobileLoginBtn">Вход</button></header>'''
pronto = '''<form action="" method="post" class="pronto-login__form" autocomplete="off" id="mainFrom">
<div id="pronto-login__start">
<input name="username" type="text" class="pronto-login__field pronto-login__login" autocomplete="on">
<div style="display:none"><select id="pronto-login__domain-selector"></select></div>
<input name="Password" type="password" class="pronto-login__field pronto-login__password">
<div class="pronto-login__error-common"></div><input type="submit" name="login" value="Войти">
</div>
<div style="display:none">
<input type="password" id="passwordModification_oldPassword">
<input type="password" id="passwordModification_newPassword">
<input type="password" id="passwordModification_verifyPassword">
<input type="text" id="username" name="Username">
</div></form>'''
if args.public_html:
    def public_fixture(name):
        html = (args.public_html/name).read_text()
        html = re.sub(r'<(?:script|iframe)\b[^>]*>[\s\S]*?</(?:script|iframe)>', '', html, flags=re.I)
        html = re.sub(r'<(?:link|img|base|meta)\b[^>]*>', '', html, flags=re.I)
        return re.search(r'<body\b[^>]*>([\s\S]+?)</body>', html, re.I)[1]
    gateway, challenge, pronto = (public_fixture(n) for n in ('sakai-noslash.html', 'sakai.html', 'mail-login.html'))
    pronto = pronto.replace('id="unsupported-screen"', 'id="unsupported-screen" hidden')
style = '''<meta name="viewport" content="width=device-width, initial-scale=1"><style>
.d-none,[hidden],#unsupported-screen,.pronto-login__unsupported-browser{display:none!important}
.modal:not(.show):not(.position-static){display:none}
@media(min-width:768px){.d-md-none{display:none!important}.d-md-flex{display:flex!important}}
.pronto-login__a2f,.pronto-login__2fa,.pronto-login__change-password,.pronto-login__recover-password-form{display:none}
</style>'''
call = 'globalThis.arktikaUniversityAutofill'
fp = 'synthetic-only"\\n\\\\♥'
account = 'local-test-account'
checks = 0

def check(ok, label):
    global checks
    assert ok, label
    checks += 1

with sync_playwright() as pw:
    if args.webkit:
        browser = pw.webkit.launch(headless=True, executable_path=str(args.webkit.resolve()))
    else:
        browser = pw.chromium.launch(headless=True,
                                     args=['--no-first-run','--disable-background-networking'])
    checks_by_width = {}
    for width in (320,390,430,800):
        context = browser.new_context(proxy={"server":"http://127.0.0.1:9"}, service_workers='block', viewport={'width': width,'height':900})
        sent = []
        pages = {}
        def handle(route):
            r=route.request
            if r.method == 'GET' and r.url in pages:
                route.fulfill(status=200, content_type='text/html', body='<!doctype html>'+style+pages[r.url])
            else:
                sent.append((r.method,r.resource_type))
                route.abort()
        context.route('**/*',handle)
        p = context.new_page()
        def visit(url, markup):
            pages[url] = markup
            p.goto(url, wait_until='domcontentloaded')
            p.evaluate(
                """() => {
                  window.submitted=0; window.offers=[]; window.opened=0;
                  window.addEventListener('submit',e=>{window.submitted++;e.preventDefault()},true);
                  window.webkit={messageHandlers:{arktikaUniversityFormReady:{postMessage(x){offers.push(x)}}}};
                }"""
            )
        def attach():
            p.evaluate(js)
        def val(expr):
            return p.evaluate(expr)
        def nonce(url, *, auto=False):
            return val(f'{call}?.offer({url!r}, {str(auto).lower()}) ?? null')
        def fill(url, n):
            return p.evaluate(f'([page,n,login,secret])=>{call}?.fill(page,n,login,secret) ?? false', [url,n,account,fp])
        def fields():
            return val('Array.from(document.querySelectorAll("input#eid, input#pw, input.pronto-login__field[name=username], input.pronto-login__field[name=Password]")).slice(-2).map(x=>x.value)')
        def filled(url, label):
            n=nonce(url)
            check(isinstance(n,str) and re.fullmatch('[a-f0-9]{32}',n), label + ': valid ticket')
            check(fill(url,n) and fields()==[account,fp] and val('submitted')==0, label + ': fill only')
            check(not fill(url,n) and not nonce(url), label + ': no replay')

        visit(sakai,challenge)
        attach(); filled(sakai,'direct Sakai')
        visit(mail,pronto)
        attach(); filled(mail,'current Pronto login incl. recovery fields')
        visit(sakai,challenge)
        p.locator('#eid').fill(account)
        attach(); filled(sakai,'already correct username retained')
        visit(sakai,challenge)
        p.locator('#eid').fill('typed-other')
        attach(); n=nonce(sakai)
        check(n and not fill(sakai,n) and fields()==['typed-other',''], 'typed other username not overwritten')
        visit(sakai,challenge)
        p.locator('#pw').fill('typed-by-user')
        attach()
        check(not nonce(sakai) and fields()==['','typed-by-user'], 'typed password blocks a ticket')

        cases=[
            ('other-path',home+'site/fake',challenge),
            ('query-redirect',sakai+'?next=https%3A%2F%2Fwrong.invalid',challenge),
            ('different-protocol',sakai.replace('https:','http:'),challenge),
            ('different-port',sakai.replace('.ru','.ru:444'),challenge),
            ('different-host',sakai.replace('.ru','.ru.example.invalid'),challenge),
            ('rdw',sakai,challenge.replace('/relogin','/loginOther')),
            ('get',sakai,challenge.replace('method="post"','method="get"')),
            ('invalid',sakai,challenge.replace('id="pw"','id="pw" class="is-invalid"')),
            ('wrong-input',sakai,challenge.replace('name="pw"','name="changed"')),
            ('alternate-action',sakai,challenge.replace('type="submit"','type="submit" formaction="https://other.invalid/"')),
            ('wrong-frame-target',sakai,challenge.replace('class="px-3"','class="px-3" target="_blank"')),
            ('hidden',sakai,challenge.replace('id="pw"','id="pw" hidden')),
            ('transparent-ancestor',sakai,challenge.replace('class="px-3"','class="px-3" style="opacity:0"')),
            ('inherited-disabled',sakai,challenge.replace('<input id="pw"','<fieldset disabled><input id="pw"').replace('autocomplete="current-password">','autocomplete="current-password"></fieldset>')),
            ('disabled',sakai,challenge.replace('id="pw"','id="pw" disabled')),
            ('readonly',sakai,challenge.replace('id="pw"','id="pw" readonly')),
            ('competing-fields',sakai,challenge.replace('</form>','<input type="password"></form>')),
            ('form-off-not-Pronto',sakai,challenge.replace('class="px-3"','class="px-3" autocomplete="off"')),
            ('alternate-mail-skin','https://edu.narfu.ru/?Skin=cg-web',pronto),
            ('wrong-mail-scope',mail,pronto.replace('id="pronto-login__start"','id="other"')),
            ('wrong-mail-action',mail,pronto.replace('action=""','action="/bad"')),
        ]
        for label,url,html in cases:
            if html==challenge and url==sakai: continue  # no replacement on a server-changed fixture
            if html==pronto and url==mail: continue
            visit(url,html); attach()
            check(not nonce(url) and not fill(url,'0'*32) and val('submitted')==0, label)

        visit(sakai,challenge); attach(); n=nonce(sakai)
        p.wait_for_timeout(2100)
        check(n and not fill(sakai,n) and fields()==['',''], 'ticket expires')
        n=nonce(sakai)
        p.evaluate('history.replaceState(null,"","/portal/another")')
        check(not fill(sakai,n), 'live navigation changes URI in same document')
        visit(sakai,challenge); attach(); n=nonce(sakai)
        visit(sakai,challenge); attach()
        check(not fill(sakai,n), 'same URL, new document cannot use old ticket')
        n=nonce(sakai)
        p.evaluate('()=>{const f=document.querySelector("form.px-3");f.replaceWith(f.cloneNode(true))}')
        check(not fill(sakai,n), 'form changed between probe and fill')
        visit(sakai,challenge); attach(); n=nonce(sakai)
        p.evaluate('document.querySelector("form.px-3").action="https://other.invalid/"')
        check(not fill(sakai,n), 'action changed between probe and fill')

        visit(home,gateway)
        pages[sakai]=challenge
        p.evaluate("""() => {
            document.getElementById('mobileLoginBtn').addEventListener('click',async ()=>{
              opened++;
              // Same top-frame load and xlogin fragment as the public portal.login.mobile.js.
              const r=await fetch('/portal/xlogin'), html=await r.text();
              const fragment=new DOMParser().parseFromString(html,'text/html').querySelector('.modal-dialog');
              const modal=document.createElement('div'); modal.id='mobileLoginModal'; modal.className='modal mobile-login';
              document.body.append(modal);
              modal.append(fragment); modal.classList.add('show');
            });
        }""")
        attach()
        check(not nonce(home,auto=False) if width < 768 else bool(nonce(home,auto=False)), 'no automatic opening without instruction')
        if width < 768:
            nonce(home,auto=True)
            p.wait_for_selector('#mobileLoginModal.show input#pw',state='visible')
            p.wait_for_function('window.offers.length === 1')
            check(val('opened')==1, 'guest-only control opens official modal')
            filled(home,'actual iPhone mobile route')
            check(val('opened')==1 and val('submitted')==0,'native does not submit or re-open')
        else:
            filled(home,'desktop route')
            check(val('opened')==0,'desktop does not open mobile form')

        visit(home+'/',gateway); attach()
        check((not nonce(home+'/')) if width < 768 else bool(nonce(home+'/')), 'trailing-slash gateway variant')

        visit(home,'<header><button id="user-menu">Профиль</button></header>')
        attach()
        check(not nonce(home,auto=True) and val('opened')==0, 'signed-in page left untouched')

        visit(mail,pronto); attach()
        p.evaluate('()=>{const f=document.querySelector("#pronto-login__start");f.classList.add("test-focused"); const extra=document.createElement("input"); extra.type = "password"; extra.id = "fixture-extra"; f.append(extra); }')
        check(not nonce(mail), 'additional visible credential control blocks')
        p.evaluate('document.getElementById("fixture-extra").remove()')
        check(bool(nonce(mail)), 'recognized fields allowed after dynamic extra disappears')

        visit(sakai,'<iframe></iframe>')
        frame = p.frames[-1]
        frame.evaluate('''() => {document.body.innerHTML='<form class="px-3"><input id="eid"><input id="pw" type="password"></form>'}''')
        frame.evaluate(js)
        check(not frame.evaluate(f'Boolean({call})'), 'not installed in subframe')
        # A harmless local page should refresh; input inside iframe or closed
        # ShadowRoot must suppress the previous one-time plain-mode reload.
        visit(home,'<div id="shadow"></div><iframe></iframe>')
        check(val(reload_guard), 'idle plain page may refresh')
        p.evaluate('''() => { const host=document.getElementById('shadow'); const r=host.attachShadow({mode:'closed'}); r.innerHTML='<input>'; r.firstChild.focus();}''')
        check(not val(reload_guard), 'closed ShadowRoot focus suppresses reload')
        p.evaluate('''() => { const d=document.querySelector('iframe').contentDocument; d.body.innerHTML='<input>'; d.body.firstChild.focus(); }''')
        check(not val(reload_guard), 'focus inside iframe suppresses reload')
        check(not sent, 'all page navigation and fixture resources served offline, no POST')
        checks_by_width[width]=checks
        context.close()
    print(f'{browser.browser_type.name} {browser.version}: {checks} offline checks; cumulative {checks_by_width}; no authentication requests.')
