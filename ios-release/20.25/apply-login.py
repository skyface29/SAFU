from pathlib import Path
import sys

file = Path(sys.argv[1]) / 'Sources/WebScreen.swift'
s = file.read_text()
marker = 'struct WebScreen: View {'
if s.count(marker) != 1:
    raise SystemExit('Unexpected WebScreen structure')
inject = r'''private enum SchoolPasswordAutofill {
    static var userScript: WKUserScript {
        WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient)
    }
    private static let source = #"""
    (() => {
      'use strict';
      const permitted = new Set(['https://sakai.narfu.ru', 'https://edu.narfu.ru', 'https://office.edu.narfu.ru']);
      if (window.top !== window || !permitted.has(location.origin)) return;
      function ownTarget(action) {
        try {
          const url = new URL(action, location.href);
          return url.origin === location.origin && !url.username && !url.password;
        } catch { return false; }
      }
      function eligible(control) {
        return !control.disabled && !control.readOnly && control.getClientRects().length > 0;
      }
      function annotate(form) {
        if (!form || form.method !== 'post' || !ownTarget(form.action) ||
            (form.getAttribute('autocomplete') || '').toLowerCase() === 'off') return;
        const controls = Array.from(form.elements);
        if (controls.some(el => el.hasAttribute('formaction') && !ownTarget(el.formAction))) return;
        const inputs = controls.filter(el => el.tagName === 'INPUT');
        const passwords = inputs.filter(el => el.type === 'password');
        const usernames = inputs.filter(el => ['text','email','tel'].includes(el.type) && eligible(el));
        if (passwords.length !== 1 || usernames.length !== 1 || !eligible(passwords[0])) return;
        const tagged = [[usernames[0], 'username'], [passwords[0], 'current-password']];
        if (tagged.some(([el, token]) => el.hasAttribute('autocomplete') && el.getAttribute('autocomplete') !== token)) return;
        for (const [el, token] of tagged) if (!el.hasAttribute('autocomplete')) el.setAttribute('autocomplete', token);
      }
      for (const form of document.forms) annotate(form);
      document.addEventListener('focusin', event => annotate(event.target.form), true);
    })();
    """#
}

'''
s = s.replace(marker, inject + marker)
for before, after in (
    ('        webView = WKWebView(frame: .zero, configuration: config)',
     '        config.userContentController.addUserScript(SchoolPasswordAutofill.userScript)\n        webView = WKWebView(frame: .zero, configuration: config)'),
    ('        ucc.removeAllUserScripts()', '        ucc.removeAllUserScripts()\n        ucc.addUserScript(SchoolPasswordAutofill.userScript)'),
):
    if s.count(before) != 1:
        raise SystemExit(f'Unexpected registration anchor: {before}')
    s = s.replace(before, after)
file.write_text(s)
