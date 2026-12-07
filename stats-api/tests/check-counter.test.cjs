'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { handler, _test } = require('../pulse.js');
const { handle, memoryDb, checkKeys, CHECK_BROWSER_DAY, CHECK_GLOBAL_DAY, CHECK_TOTAL } = _test;

const t0 = Date.UTC(2026, 11, 7, 18);
const headers = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36' };
const browser = 'test_browser_identifier';
const event = (s = browser, at = t0) => ({ ev: 'check', s, id: at + '-' + randomUUID() });
const call = (db, data, at = t0, h = headers) => handle('POST', data, h, db, at);
const counter = db => call(db, { ev: 'check-count' });

test('only observed checks are counted, independently of STO, with idempotent retry', async () => {
  const d = memoryDb();
  assert.deepEqual(await counter(d), [200, { n: 0 }]);
  await call(d, { ev: 'sto', s: browser, fixed: 8 });
  assert.deepEqual(await counter(d), [200, { n: 0 }]);
  const check = event();
  const result = await Promise.all(Array.from({ length: 10 }, () => call(d, check)));
  assert.equal(result.filter(([, r]) => r.recorded).length, 1);
  assert.deepEqual(await call(d, { ...check, s: 'other_browser_id' }, t0 + 8.64e6), [200, { n: 1, recorded: false }]);
  assert.deepEqual(await call(d, event()), [200, { n: 2, recorded: true }]);
  assert.deepEqual(await counter(d), [200, { n: 2 }]);
});

test('rejects invalid IDs and expired timestamps; known automated traffic does not increment', async () => {
  const d = memoryDb();
  assert.equal((await call(d, { ...event(), id: 'invalid' }))[0], 400);
  assert.equal((await call(d, event(browser, t0 - 864e5 - 1)))[0], 400);
  assert.equal((await call(d, event(browser, t0 + 61000)))[0], 400);
  assert.equal((await call(d, event('bad')))[0], 400);
  assert.deepEqual(await call(d, event(), t0, {}), [200, { n: 0, recorded: false }]);
  assert.deepEqual(await call(d, event(), t0, { 'user-agent': 'Googlebot/2.1' }), [200, { n: 0, recorded: false }]);
});

test('enforces quota per browser and across browsers; a new UTC day renews quotas', async () => {
  const d = memoryDb();
  for (let i = 0; i < CHECK_BROWSER_DAY; i++) assert.equal((await call(d, event()))[1].recorded, true);
  assert.deepEqual(await call(d, event()), [200, { n: CHECK_BROWSER_DAY, recorded: false }]);
  for (let i = CHECK_BROWSER_DAY; i < CHECK_GLOBAL_DAY; i++) await call(d, event('browser-' + i));
  assert.deepEqual(await call(d, event('another_browser')), [200, { n: CHECK_GLOBAL_DAY, recorded: false }]);
  const next = t0 + 864e5;
  assert.deepEqual(await call(d, event(browser, next), next), [200, { n: CHECK_GLOBAL_DAY + 1, recorded: true }]);
});

test('storage receives temporary derived keys only; pruning leaves aggregate intact', async () => {
  const d = memoryDb();
  const check = event();
  const keys = checkKeys(check, t0, 'test only');
  for (const v of Object.values(keys)) {
    assert.ok(!v.includes(check.s));
    assert.ok(!v.includes(check.id));
  }
  assert.notEqual(keys.quota, checkKeys(check, t0 + 8.64e7, 'test only').quota);
  assert.equal(keys.receipt, checkKeys(check, t0 + 8.64e7, 'test only').receipt);
  await d.checkRecord(keys);
  assert.equal(await d.getKv(keys.receipt), '1');
  const later = t0 + 3 * 864e5;
  await d.checkRecord(checkKeys(event(browser, later), later, 'test only'));
  assert.equal(await d.getKv(keys.receipt), null);
  assert.equal(await d.getKv(keys.quota), null);
  assert.equal(await d.getKv(CHECK_TOTAL), '2');
});

test('public handler uses stable production storage only and serves browser endpoint without secrets', async () => {
  const body = JSON.stringify({ ev: 'check-count' });
  assert.equal((await handler({ httpMethod: 'POST', headers, body }, { functionName: 'fixture' })).statusCode, 503);
  assert.equal((await handler({ httpMethod: 'POST', headers: { ...headers, origin: 'https://example.test' }, body })).statusCode, 403);
  const local = { ...headers, origin: 'https://arktika-app.ru' };
  const ranged = await handler({ httpMethod: 'POST', headers: local, body });
  assert.equal(ranged.statusCode, 200);
  assert.equal(ranged.headers['Access-Control-Allow-Origin'], 'https://arktika-app.ru');
  assert.deepEqual(JSON.parse(ranged.body), { n: 0 });
});
