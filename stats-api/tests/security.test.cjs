'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../pulse.js');
const { handle, memoryDb, netPrint, resetSto } = api._test;

const t0 = Date.UTC(2026, 10, 16, 8);
test('network pseudonymization requires a private secret and rotates across days', () => {
  const prev = { secret: process.env.PULSE_NETWORK_KEY, admin: process.env.ADMIN_TOKEN };
  try {
    delete process.env.PULSE_NETWORK_KEY;
    delete process.env.ADMIN_TOKEN;
    assert.equal(netPrint('192.0.2.1', t0), '');
    process.env.PULSE_NETWORK_KEY = 'synthetic secret used solely in this isolated test';
    assert.match(netPrint('192.0.2.1', t0), /^[a-f0-9]{16}$/);
    assert.equal(netPrint('192.0.2.1', t0), netPrint('192.0.2.1', t0 + 1000));
    assert.notEqual(netPrint('192.0.2.1', t0), netPrint('192.0.2.1', t0 + 86400000));
  } finally {
    if (prev.secret === undefined) delete process.env.PULSE_NETWORK_KEY; else process.env.PULSE_NETWORK_KEY = prev.secret;
    if (prev.admin === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = prev.admin;
  }
});

test('serverless handler bounds JSON in bytes before accessing storage', async () => {
  const event = { httpMethod: 'POST' };
  const b = JSON.stringify({ p: 'я'.repeat(1200) });
  assert.equal((await api.handler({ ...event, body: b })).statusCode, 413);
  assert.equal((await api.handler({ ...event, body: Buffer.from(b).toString('base64'), isBase64Encoded: true })).statusCode, 413);
  assert.equal((await api.handler({ ...event, body: '{' })).statusCode, 400);
});

test('daily write budget applies across browser sessions and resets next day', async () => {
  resetSto();
  const db = memoryDb();
  const h = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36' };
  for (let i = 0; i < 3002; i++) await handle('POST', { ev: 'sto', s: 'browser-' + i, fixed: 1 }, h, db, t0);
  assert.equal(await db.getKv('sto.count'), '3000');
  await handle('POST', { ev: 'sto', s: 'browser-0000', fixed: 1 }, h, db, t0 + 86400000);
  assert.equal(await db.getKv('sto.count'), '3001');
});
