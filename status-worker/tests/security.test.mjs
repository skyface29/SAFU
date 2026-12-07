import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';

test('public status reads only the stored snapshot; no probes before schedule has run', async (t) => {
  t.mock.method(globalThis, 'fetch', () => { throw Error('public handler must not probe'); });
  const STATUS = { get: async () => null, put: async () => assert.fail('public handler must not write') };
  const url = 'https://worker.example/status.json';
  const empty = await worker.fetch(new Request(url), { STATUS });
  assert.equal(empty.status, 503);
  assert.equal(empty.headers.get('cache-control'), 'no-store');
  assert.equal((await worker.fetch(new Request(url, { method: 'POST' }), { STATUS })).status, 405);
  STATUS.get = async () => ({ checked: 1, services: {}, incidents: [], days: {} });
  const cached = await worker.fetch(new Request(url), { STATUS });
  assert.equal(cached.status, 200);
  assert.equal((await cached.json()).services.length, 4);
  const head = await worker.fetch(new Request(url, { method: 'HEAD' }), { STATUS });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(fetch.mock.callCount(), 0);
});
