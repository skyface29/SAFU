'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const worker = require('../worker.js');
const local = require('../d1-local.js');
const { MAX_BODY_BYTES } = require('../core.js');
const base = 'https://worker.example/';
const g = 'aaaaaaaaaaaaaaaa', other = 'bbbbbbbbbbbbbbbb';
const w = 'A'.repeat(32), second = 'B'.repeat(32), cipher = 'X'.repeat(24);
function call(env, op, q = {}, data) {
  const url = base + '?' + new URLSearchParams({ op, ...q });
  const req = data ? new Request(url, { method: 'POST', body: JSON.stringify(data) }) : new Request(url);
  return worker.fetch(req, env);
}

test('D1 worker registers group atomically and updates only its own group', async () => {
  const env = { DB: local() };
  const writes = await Promise.all([call(env, 'create', {}, { g, w }), call(env, 'create', {}, { g, w: second })]);
  assert.deepEqual(writes.map(r => r.status).sort(), [200, 409]);
  const owner = writes[0].status === 200 ? w : second;
  assert.equal((await call(env, 'create', {}, { g, w: owner })).status, 200);
  assert.equal((await call(env, 'put', {}, { g, w: owner, items: [{ k: 'meta', d: cipher }] })).status, 200);
  assert.deepEqual(await (await call(env, 'get', { g, k: 'meta' })).json(), { d: cipher });
  assert.equal((await call(env, 'get', { g: other, k: 'meta' })).status, 404);
});

test('worker preflight is bodyless and rejects oversized bodies before opening the database', async () => {
  const pre = await worker.fetch(new Request(base, { method: 'OPTIONS' }), {});
  assert.equal(pre.status, 204);
  assert.equal(await pre.text(), '');
  const raw = new Uint8Array(MAX_BODY_BYTES + 1);
  const stream = new ReadableStream({ start(c) { c.enqueue(raw); c.close(); } });
  const r = await worker.fetch(new Request(base + '?op=put', { method: 'POST', body: stream, duplex: 'half' }), {});
  assert.equal(r.status, 413);
});

test('proxy passes normal posts only to TLS destination and forbids redirects', async t => {
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(new URL(url).protocol, 'https:');
    assert.equal(new URL(url).searchParams.get('op'), 'put');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.method, 'POST');
    assert.equal(JSON.parse(opts.body).w, w);
    return new Response('{"ok":1}');
  });
  const proxy = require('../proxy.js');
  const req = { httpMethod: 'POST', queryStringParameters: { op: 'put' }, isBase64Encoded: true, body: Buffer.from(JSON.stringify({ g, w })).toString('base64') };
  assert.equal((await proxy.handler(req)).statusCode, 200);
  assert.equal((await proxy.handler({ ...req, body: 'A'.repeat(Math.ceil(MAX_BODY_BYTES / 3) * 4 + 4) })).statusCode, 413);
  assert.equal(fetch.mock.callCount(), 1);
});
