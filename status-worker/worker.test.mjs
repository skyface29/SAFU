import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// Keep the Worker deployable as a standalone ES module without a package.json.
const source = await readFile(new URL('./worker.js', import.meta.url), 'utf8');
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const request = (path = '/status.json', method = 'GET') => new Request('https://status.test' + path, { method });

test('serves the saved snapshot with a one-minute cache', async t => {
  const snapshot = { checked: 1, services: { ruz: { state: 'up' } }, incidents: [{ id: 'ruz', start: 1 }], days: { '2026-01-01': { ruz: [1, 1] } } };
  const kv = {
    get: t.mock.fn(async () => snapshot),
    put: t.mock.fn(async () => {}),
  };
  const probe = t.mock.method(globalThis, 'fetch', async () => { throw new Error('network disabled'); });
  const result = await worker.fetch(request(), { STATUS: kv });
  const body = await result.json();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'public, max-age=60');
  assert.equal(result.headers.get('access-control-allow-origin'), '*');
  assert.equal(body.checked, snapshot.checked);
  assert.equal(body.services.find(s => s.id === 'ruz').state, 'up');
  assert.deepEqual(body.incidents, snapshot.incidents);
  assert.deepEqual(body.days, snapshot.days);
  assert.equal(probe.mock.callCount(), 0);
  assert.equal(kv.put.mock.callCount(), 0);
  assert.deepEqual(kv.get.mock.calls[0].arguments, ['state', 'json']);
});

for (const [label, read] of [
  ['empty KV', async () => null],
  ['unusable snapshot', async () => ({ checked: 0 })],
  ['storage error', async () => { throw new Error('storage error'); }],
]) {
  test(label + ' returns an uncached unavailable snapshot', async t => {
    const kv = { get: t.mock.fn(read), put: t.mock.fn(async () => {}) };
    const probes = t.mock.method(globalThis, 'fetch', async () => { throw new Error('network disabled'); });
    const result = await worker.fetch(request(), { STATUS: kv });
    const body = await result.json();
    assert.equal(result.status, 503);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.get('access-control-allow-origin'), '*');
    assert.equal(body.status, 'unavailable');
    assert.equal(body.checked, null);
    assert.equal(body.services.length, 4);
    assert.ok(body.services.every(s => s.state === 'unknown'));
    assert.deepEqual(body.incidents, []);
    assert.deepEqual(body.days, {});
    assert.equal(kv.get.mock.callCount(), 1);
    assert.equal(kv.put.mock.callCount(), 0);
    assert.equal(probes.mock.callCount(), 0);
  });
}

test('preflight, unsupported method and redirect leave storage untouched', async () => {
  const env = {};
  assert.equal((await worker.fetch(request('/status.json', 'OPTIONS'), env)).headers.get('access-control-allow-methods'), 'GET, OPTIONS');
  const rejected = await worker.fetch(request('/status.json', 'POST'), env);
  assert.equal(rejected.status, 405);
  assert.equal(rejected.headers.get('allow'), 'GET, OPTIONS');
  const redirected = await worker.fetch(request('/'), env);
  assert.equal(redirected.status, 302);
  assert.equal(redirected.headers.get('location'), 'https://arktika-app.ru/status/');
});

test('Cron still probes the four services and persists one snapshot', async t => {
  const probes = t.mock.method(globalThis, 'fetch', async () =>
    new Response('Расписание учебных занятий · Sakai · Личный кабинет · Pronto'));
  const kv = { get: t.mock.fn(async () => null), put: t.mock.fn(async () => {}) };
  let refresh;
  await worker.scheduled({}, { STATUS: kv }, { waitUntil: promise => { refresh = promise; } });
  await refresh;
  assert.equal(probes.mock.callCount(), 4);
  assert.equal(kv.put.mock.callCount(), 1);
  const [key, json] = kv.put.mock.calls[0].arguments;
  assert.equal(key, 'state');
  assert.ok(Object.values(JSON.parse(json).services).every(s => s.state === 'up'));
});
