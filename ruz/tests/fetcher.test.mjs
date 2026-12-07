import test from 'node:test';
import assert from 'node:assert/strict';
import { _test } from '../colleges/fetcher/fetch.mjs';

test('known department URLs produce stable PDF paths', () => {
  const cases = [
    ['/upload/stc/gruppy-s-02.11.pdf', 'ltk/gruppy-s-02.11.pdf'],
    ['/upload/stc/расписание.pdf', 'sevtk/semester-расписание.pdf'],
    ['/sf/stc/forstud/rasp/02.11.26-O.pdf', 'sevtk/zamena/02.11.26-O.pdf'],
  ];
  cases.forEach(([url, path], i) => assert.equal(_test.scheduleLink('https://narfu.ru' + url, '', _test.SOURCES[i]).path, path));
  assert.equal(_test.scheduleLink('https://example.org/rasp/02.11.26-O.pdf', '', _test.SOURCES[2]), null);
});

test('same university redirects and small PDF download work with a controlled fetch', async t => {
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(opts.redirect, 'manual');
    assert.equal(url.protocol, 'https:');
    if (url.hostname === 'narfu.ru') return new Response(null, { status: 301, headers: { Location: 'https://www.narfu.ru/file.pdf' } });
    assert.equal(url.hostname, 'www.narfu.ru');
    return new Response('%PDF-test');
  });
  assert.equal((await _test.get('https://narfu.ru/file.pdf', true)).toString(), '%PDF-test');
  assert.equal(fetch.mock.callCount(), 2);
});

test('oversized source is not fully buffered', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array(2 * 1024 * 1024 + 1)));
  await assert.rejects(_test.get('https://narfu.ru/schedule'), /слишком большой/);
});
