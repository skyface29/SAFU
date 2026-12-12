'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(process.argv[2] + '/Sources/WebScreen.swift', 'utf8');
const body = source.split('private enum SchoolPasswordAutofill {')[1];
assert.ok(body.includes('forMainFrameOnly: true, in: .defaultClient'));
assert.equal(source.split('addUserScript(SchoolPasswordAutofill.userScript)').length - 1, 2);
const payload = body.match(/#"""\n([\s\S]*?)\n\s*"""#/)[1];
const sakai = 'https://sakai.narfu.ru';
let total = 0;
function run(name, options = {}, expected = [null, null]) {
  const mock = (type, hint, extra) => {
    const attrs = new Map(Object.entries(hint == null ? {} : {autocomplete: hint}));
    return {
      tagName: 'INPUT', type, disabled: false, readOnly: false,
      get value() { throw new Error('Value must not be read'); },
      set value(_) { throw new Error('Value must not be written'); },
      getClientRects() { return [1]; },
      hasAttribute: k => attrs.has(k),
      getAttribute: k => attrs.get(k) ?? null,
      setAttribute: (k,v) => attrs.set(k,v),
      ...extra
    };
  };
  const origin = options.origin || sakai;
  const u = mock('text', options.user);
  const p = mock('password', options.hint, {readOnly: !!options.readOnly});
  const form = {
    method: options.method || 'post',
    action: options.action || origin + '/login',
    getAttribute: () => options.formOff ? 'off' : null,
    submit: () => { throw new Error('Form must not be submitted'); },
    elements: [u, p]
  };
  if (options.extra) form.elements.push(mock(options.extra));
  if (options.override) form.elements.push({
    tagName: 'BUTTON', hasAttribute: k => k === 'formaction', formAction: options.override
  });
  const window = {}; window.top = options.iframe ? {} : window;
  let focus;
  vm.runInNewContext(payload, {URL, window, location:{origin,href:origin+'/portal/login'},
    document:{forms:options.delayed ? [] : [form], addEventListener:(name, fn) => {if (name === 'focusin') focus = fn;}}});
  if (options.delayed) focus({target:{form}});
  assert.deepEqual([u.getAttribute('autocomplete'),p.getAttribute('autocomplete')],expected,name);
  total++;
}
const yes = ['username', 'current-password'];
for (const origin of [sakai,'https://edu.narfu.ru','https://office.edu.narfu.ru']) run(origin,{origin},yes);
run('dynamic login form', {delayed:true}, yes);
run('keeps already explicit login annotations', {user:'username',hint:'current-password'}, yes);
for (const key of ['http://sakai.narfu.ru','https://sakai.narfu.ru:444','https://sakai.narfu.ru.example.net','https://unrelated.example.net']) run(key,{origin:key});
run('iframe',{iframe:true});
run('GET',{method:'get'});
run('blocked credential recipient',{action:'https://outside.example.net/login'});
run('blocked embedded user info',{action:'https://user:pass@sakai.narfu.ru/login'});
run('form off',{formOff:true});
run('two password fields',{extra:'password'});
run('two user fields',{extra:'email'});
run('readonly password',{readOnly:true});
run('honor new-password',{hint:'new-password'},[null,'new-password']);
run('honor autocomplete off',{hint:'off'},[null,'off']);
run('cross-origin submit override',{override:'https://outside.example.net/login'});
console.log(`Autofill: ${total}/${total} synthetic cases; never reads values or submits.`);
