'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { handle, http, LIM } = require('../core.js');
const makeStore = require('../store-d1.js');
const db = require('../d1-local.js')();
const store = makeStore(db);
const G = 'a'.repeat(16);
const K = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const cipher = n => n.repeat(32);
const today = new Date().toISOString().slice(0, 10);
const month = today.slice(0, 7);
const lesson = (suffix = 'a') => 'l/' + today + 'T0900-' + suffix.repeat(8);
const mark = (parts, suffix) => ({ k: lesson(suffix), d: JSON.stringify({ g: cipher('G'), s: parts }) });
const A = 'a'.repeat(16);
const B = 'b'.repeat(16);
const request = (op, params, body) => http({
  httpMethod: body ? 'POST' : 'GET',
  queryStringParameters: { op, g: G, ...params },
  body: body && JSON.stringify({ g: G, ...body }),
}, async () => store);

test('HTTP group registration preserves one credential and retry stays idempotent', async () => {
  const contenders = [K, OTHER];
  const outcomes = await Promise.all(contenders.map(w => request('create', {}, { w })));
  assert.deepEqual(outcomes.map(x => x.statusCode).sort(), [200, 409]);
  const winner = contenders[outcomes.findIndex(x => x.statusCode === 200)];
  assert.equal((await request('create', {}, { w: winner })).statusCode, 200);
  assert.equal((await request('create', {}, { w: contenders.find(w => w !== winner) })).statusCode, 409);
});

test('D1 preserves isolated student views across put, replace and delete', async () => {
  const g = 'c'.repeat(16);
  const api = (op, q, b) => handle(op, { g, ...q }, b && { g, w: K, ...b }, store);
  assert.equal((await api('create', {}, {}))[0], 200);
  assert.equal((await api('put', {}, { items: [mark({ [A]: cipher('A'), [B]: cipher('B') })] }))[0], 200);
  assert.deepEqual(await api('student', { m: month, t: A }), [200, { items: { [lesson()]: cipher('A') } }]);
  assert.deepEqual(await api('student', { m: month, t: B }), [200, { items: { [lesson()]: cipher('B') } }]);
  const calls = [];
  const observed = { ...store, get(g, k) { calls.push(k); return store.get(g, k); }, delMany(g, keys) { calls.push(keys); return store.delMany(g, keys); } };
  assert.equal((await handle('put', {}, { g, w: K, items: [mark({ [B]: cipher('C') })] }, observed))[0], 200);
  assert.deepEqual(calls, ['_w']);
  assert.deepEqual(await api('student', { m: month, t: A }), [200, { items: {} }]);
  assert.deepEqual(await api('student', { m: month, t: B }), [200, { items: { [lesson()]: cipher('C') } }]);
  assert.deepEqual(await api('month', { m: month }), [200, { items: { [lesson()]: JSON.stringify({ g: cipher('G'), t: [B] }) } }]);
  assert.equal((await handle('del', {}, { g, w: K, k: lesson() }, observed))[0], 200);
  assert.deepEqual(calls, ['_w', '_w', [lesson()]]);
  assert.deepEqual(await api('student', { m: month, t: B }), [200, { items: {} }]);
});

test('over-budget put is rejected before lesson storage reads or writes', async () => {
  const calls = [];
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(K));
  const digest = Buffer.from(b).toString('hex');
  const fake = {
    async get(g, k) { calls.push(k); return k === '_w' ? digest : null; },
    async put() { calls.push('put'); },
    async delMany() { calls.push('delMany'); },
  };
  const chars = 'abcdefghjklmnpqrstuvwxyz23456789';
  const parts = Object.fromEntries(Array.from({ length: 60 }, (_, i) => ['c'.repeat(14) + chars[i % 20] + chars[Math.floor(i / 20)], cipher('S')]));
  const items = Array.from({ length: Math.floor(LIM.rows / 61) + 1 }, (_, i) => mark(parts, chars[i]));
  assert.equal((await handle('put', {}, { g: G, w: K, items }, fake))[0], 413);
  assert.deepEqual(calls, ['_w']);
});

test('legacy store explicitly removes old separate student parts', async () => {
  const m = new Map();
  const fake = { get: async (g, k) => m.get(k), put: async (g, rows) => rows.forEach(r => m.set(r.k, r.d)), delMany: async (g, keys) => keys.forEach(k => m.delete(k)) };
  const go = (op, body) => handle(op, {}, { g: G, w: K, ...body }, fake);
  assert.equal((await go('create', {}))[0], 200);
  assert.equal((await go('put', { items: [mark({ [A]: cipher('A'), [B]: cipher('B') })] }))[0], 200);
  assert.equal((await go('put', { items: [mark({ [B]: cipher('C') })] }))[0], 200);
  assert.equal(m.has('s/' + A + '/' + lesson().slice(2)), false);
  assert.equal(m.get('s/' + B + '/' + lesson().slice(2)), cipher('C'));
  assert.equal((await go('del', { k: lesson() }))[0], 200);
  assert.equal(m.has('s/' + B + '/' + lesson().slice(2)), false);
});
