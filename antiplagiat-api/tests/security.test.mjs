import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import helper from '../yandex.js';
import payment from '../pay.js';
import ring from '../ring.js';

test('Yandex outbound request uses the checked public DNS answer, including on redirects', async () => {
  const calls = [], answers = { 'example.com': '93.184.215.14', 'www.example.org': '93.184.215.15' };
  const lookup = async (host, opts) => {
    assert.equal(opts.all, true);
    return [{ address: answers[host], family: 4 }];
  };
  const result = await helper._test.grab('https://example.com/search', { method: 'GET' }, {
    lookup, connect: async (target, init, signal) => {
      assert.equal(init.method, 'GET');
      assert.equal(signal.aborted, false);
      calls.push([target.url.hostname, target.address.address]);
      return calls.length === 1
        ? { statusCode: 302, headers: { location: 'https://www.example.org/result' }, destroy() {} }
        : { statusCode: 200, headers: {} };
    },
  });
  assert.equal(result.url, 'https://www.example.org/result');
  assert.deepEqual(calls, Object.entries(answers));
});

test('public proxy returns bounded plain bytes from a compressed upstream', async () => {
  const stream = Readable.from([gzipSync(Buffer.from('a'.repeat(2500200)))]);
  stream.headers = { 'content-encoding': 'gzip' };
  const result = await helper._test.readCapped(stream);
  assert.equal(result.length, 2500000);
  assert.equal(result[0], 97);
});

test('only the authorized type and lifetime are encoded in a search capability', () => {
  const key = 'local-test-key';
  const now = Date.now();
  const ticket = payment._test.makeTicket(key, 'AIS-ABCD-EFGH', now, 'check');
  assert.deepEqual(helper._test.decodeSigned(ticket, key).k, 'check');
  assert.equal(helper._test.decodeSigned(ticket, 'another-test-key'), null);
  const old = payment._test.makeTicket(key, 'AIS-ABCD-EFGH', now - 3 * 3600000, 'check');
  assert.equal(helper._test.decodeSigned(old, key), null);
  const oldEnv = process.env.TICKET_SECRET;
  try {
    process.env.TICKET_SECRET = key;
    assert.equal(helper._test.ticketOk(ticket), true);
    const fmt = payment._test.makeTicket(key, 'AIS-ABCD-EFGH', now, 'format');
    assert.equal(helper._test.ticketOk(fmt), false);
  } finally {
    if (oldEnv === undefined) delete process.env.TICKET_SECRET;
    else process.env.TICKET_SECRET = oldEnv;
  }
});

test('paid search stays disabled without a shared secret', async () => {
  const oldOn = process.env.YSEARCH, oldKey = process.env.TICKET_SECRET;
  try {
    process.env.YSEARCH = 'on';
    delete process.env.TICKET_SECRET;
    const h = await helper.handler({ httpMethod: 'GET' }, {});
    assert.equal(JSON.parse(h.body).yandex, false);
  } finally {
    if (oldOn === undefined) delete process.env.YSEARCH; else process.env.YSEARCH = oldOn;
    if (oldKey === undefined) delete process.env.TICKET_SECRET; else process.env.TICKET_SECRET = oldKey;
  }
});

test('collection shares a bounded redacted excerpt and deletes by the owner key', async () => {
  const { handle, memoryDb } = ring._test;
  const db = memoryDb();
  const text = 'Автор example@example.org. ' + 'Учебный материал и пример анализа. '.repeat(60);
  const fps = Array.from({ length: 60 }, (_, i) => [i * 3, 10 + i * 18]);
  const [created, entry] = await handle({ action: 'add', title: 'Отчёт', text, fps, meta: { year: '2026' } }, db, 'test');
  assert.equal(created, 200);
  const [matched, result] = await handle({ action: 'query', fps: fps.map(f => f[0]) }, db, 'test');
  assert.equal(matched, 200);
  assert.equal(result.docs.length, 1);
  assert.ok(result.docs[0].excerpt.length > 0 && result.docs[0].excerpt.length <= Math.floor(text.length * .15));
  assert.ok(!result.docs[0].excerpt.includes('example@example.org'));
  assert.ok(!('key' in result.docs[0]) && !('id' in result.docs[0]) && !('owner' in result.docs[0]));
  assert.equal((await handle({ action: 'delete', id: entry.id, key: entry.key }, db, 'test'))[0], 200);
  assert.deepEqual((await handle({ action: 'query', fps: fps.map(f => f[0]) }, db, 'test'))[1].docs, []);
});

test('paid search pending capability round trips through the public handler', async () => {
  const prior = Object.fromEntries(['YSEARCH', 'TICKET_SECRET', 'FOLDER_ID'].map(k => [k, process.env[k]]));
  const realFetch = globalThis.fetch;
  try {
    Object.assign(process.env, { YSEARCH: 'on', TICKET_SECRET: 'unit-secret', FOLDER_ID: 'unit-folder' });
    const ctx = { token: { access_token: 'unit-token' } };
    let providerPolls = 0;
    globalThis.fetch = async (target, init) => {
      assert.equal(init.headers.Authorization, 'Bearer unit-token');
      if (init.method === 'POST') return Response.json({ id: 'test-operation-12', done: false });
      assert.match(String(target), /^https:\/\/operation\.api\.cloud\.yandex\.net\/operations\//);
      providerPolls++;
      if (providerPolls < 3) return Response.json({ id: 'test-operation-12', done: false });
      const xml = '<doc><url>https://example.com/</url><title>Статья</title></doc>';
      return Response.json({ done: true, response: { rawData: Buffer.from(xml).toString('base64') } });
    };
    const t = payment._test.makeTicket('unit-secret', 'AIS-ABCD-EFGH', Date.now(), 'check');
    const pending = JSON.parse((await helper.handler({ httpMethod: 'GET', queryStringParameters: { ysearch: 'Учебная статья', t } }, ctx)).body);
    assert.equal(pending.done, false);
    assert.match(pending.op, /^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/);
    const response = await helper.handler({ httpMethod: 'GET', queryStringParameters: { yop: pending.op } }, ctx);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { done: true, results: [{ url: 'https://example.com/', title: 'Статья', snippet: '' }] });
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(prior)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
