'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { test } = require('node:test');
const { createGrab } = require('../yandex.js');

const safe4 = { address: '8.8.8.8', family: 4 };
const safe6 = { address: '2606:4700::1111', family: 6 };
const init = { method: 'GET', headers: {} };
const response = (statusCode, headers = {}, chunks = []) =>
  Object.assign(Readable.from(chunks.map(x => Buffer.from(x))), { statusCode, headers });
function transport(handler) {
  return (url, opts, cb) => {
    const req = new EventEmitter();
    req.end = body => { void handler(url, opts, body, cb, req); };
    return req;
  };
}
function address(url, opts, all = false) {
  return new Promise((resolve, reject) => opts.lookup(url.hostname, { all }, (err, ip, family) =>
    err ? reject(err) : resolve(all ? ip : { address: ip, family })));
}

test('reads public HTTPS and preserves its hostname and validated peer', async () => {
  let resolves = 0;
  let actual;
  const grab = createGrab({
    lookup: async () => { resolves++; return [safe6, safe4]; },
    request: transport(async (u, opts, body, cb) => {
      actual = { url: u.href, peer: await address(u, opts), all: await address(u, opts, true),
        family: opts.family, agent: opts.agent, wantedEncoding: opts.headers['Accept-Encoding'] };
      cb(response(200, { 'content-type': 'text/html' }, ['public content']));
    }),
  });
  const result = await grab('https://first.example/page', init);
  assert.deepEqual(actual, { url: 'https://first.example/page', peer: safe6, all: [safe6],
    family: 6, agent: false, wantedEncoding: 'identity' });
  assert.equal(result.status, 200);
  assert.equal(result.contentType, 'text/html');
  assert.equal(result.body.toString(), 'public content');
  assert.equal(resolves, 1);
});

test('each ordinary redirect validates the destination independently and closes its response', async () => {
  const resolved = [], connected = [];
  const redirect = response(302, { location: 'https://second.example/final' });
  const grab = createGrab({
    lookup: async host => { resolved.push(host); return [host === 'first.example' ? safe4 : safe6]; },
    request: transport(async (u, opts, body, cb) => {
      connected.push(await address(u, opts));
      cb(u.hostname === 'first.example' ? redirect : response(200));
    }),
  });
  assert.equal((await grab('https://first.example/', init)).url, 'https://second.example/final');
  assert.deepEqual(resolved, ['first.example', 'second.example']);
  assert.deepEqual(connected, [safe4, safe6]);
  assert.ok(redirect.destroyed);
});

test('invalid URL, private destination and unavailable DNS never reach transport', async () => {
  let calls = 0;
  for (const [url, resolve] of [
    ['file:///notes.txt', []], ['https://localhost/', []],
    ['https://private.example/', [{ address: '10.0.0.1', family: 4 }]],
    ['https://empty.example/', []],
  ]) {
    const grab = createGrab({ lookup: async () => resolve, request: () => { calls++; } });
    await assert.rejects(grab(url, init), { status: 400 });
  }
  assert.equal(calls, 0);
});

test('download uses a strict byte budget and destroys the stream at the limit', async () => {
  const file = response(200, {}, ['123', '456789', 'unused']);
  const grab = createGrab({ lookup: async () => [safe4], maxBytes: 5,
    request: transport((u, o, b, cb) => cb(file)) });
  assert.equal((await grab('https://first.example/', init)).body.toString(), '12345');
  assert.ok(file.destroyed);
});

test('a bounded GET fallback only uses another previously validated address', async () => {
  const peers = [];
  const grab = createGrab({ lookup: async () => [safe6, safe4],
    request: transport(async (u, o, b, cb, req) => {
      peers.push(await address(u, o));
      if (peers.length === 1) req.emit('error', new Error('test network refusal'));
      else cb(response(200));
    }) });
  assert.equal((await grab('https://first.example/', init)).status, 200);
  assert.deepEqual(peers, [safe6, safe4]);
});

test('the total deadline includes DNS and prevents late DNS from opening a connection', async () => {
  let finish, started = 0;
  const timer = new AbortController();
  const grab = createGrab({ lookup: () => new Promise(resolve => { finish = resolve; }),
    deadline: () => timer.signal, request: () => { started++; } });
  const download = grab('https://first.example/', init);
  timer.abort();
  await assert.rejects(download, { status: 504 });
  finish([safe4]);
  assert.equal(started, 0);
});

test('the same deadline is passed to the socket across redirects and response reads', async () => {
  const timer = new AbortController();
  const file = new Readable({ read() { timer.abort(); } });
  Object.assign(file, { statusCode: 200, headers: {} });
  const used = [];
  const grab = createGrab({ lookup: async () => [safe4], deadline: () => timer.signal,
    request: transport((u, o, b, cb) => {
      used.push(o.signal);
      if (u.pathname === '/start') return cb(response(302, { location: '/file' }));
      o.signal.addEventListener('abort', () => file.destroy(o.signal.reason), { once: true });
      cb(file);
    }) });
  await assert.rejects(grab('https://first.example/start', init), { status: 504 });
  assert.deepEqual(used, [timer.signal, timer.signal]);
  assert.ok(file.destroyed);
});

test('a redirect that changes POST to GET drops the body and its header', async () => {
  const calls = [];
  const grab = createGrab({ lookup: async () => [safe4],
    request: transport((u, o, body, cb) => {
      calls.push({ method: o.method, body, type: o.headers['Content-Type'] });
      cb(calls.length === 1 ? response(303, { location: '/results' }) : response(200));
    }) });
  await grab('https://cyberleninka.ru/api/search', { method: 'POST', body: 'test', headers: { 'Content-Type': 'application/json' } });
  assert.deepEqual(calls, [
    { method: 'POST', body: 'test', type: 'application/json' }, { method: 'GET', body: undefined, type: undefined },
  ]);
});
