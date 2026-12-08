'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { billingUsage, handle, memoryDb } = require('../pulse.js')._test;

const now = Date.UTC(2026, 11, 12);
const context = { token: { access_token: 'fixture-only-iam' }, getRemainingTimeInMillis: () => 9000 };
const env = (t, bucket) => {
  const values = { BILLING_BUCKET: bucket, BILLING_PREFIX: '/export/', BILLING_FOLDER_ID: undefined, ADMIN_TOKEN: 'fixture-admin' };
  const old = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]));
  for (const [k,v] of Object.entries(values)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  t.after(() => { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
};
const auth = { 'x-admin-token': 'fixture-admin' };
const header = 'date,currency,service_name,sku_name,pricing_quantity,pricing_unit,cost,credit\r\n';
const list = (inner = '') => '<ListBucketResult>' + inner + '</ListBucketResult>';

test('admin reads paginated S3 with its service account and returns only real current-month totals', async t => {
  env(t, 'billing-fixture-success');
  t.mock.method(globalThis, 'fetch', async (raw, { headers, signal, redirect }) => {
    const u = new URL(raw);
    assert.equal(u.origin, 'https://storage.yandexcloud.net');
    assert.equal(redirect, 'error');
    assert.equal(headers.Authorization, 'Bearer fixture-only-iam');
    assert.ok(signal instanceof AbortSignal);
    if (u.searchParams.get('list-type') === '2') {
      assert.equal(u.searchParams.get('prefix'), 'export/');
      assert.equal(u.searchParams.get('encoding-type'), 'url');
      if (!u.searchParams.has('continuation-token')) return new Response(list('<EncodingType>url</EncodingType><IsTruncated>true</IsTruncated><Key>export%2F2026-12-01.csv</Key><NextContinuationToken>next&amp;page</NextContinuationToken>'));
      assert.equal(u.searchParams.get('continuation-token'), 'next&page');
      return new Response(list('<IsTruncated>false</IsTruncated><Key>export/2026-12-01.csv</Key><Key>export/2026-12-02% report.csv</Key><Key>export/2026-11-30.csv</Key>'));
    }
    if (u.pathname.endsWith('/2026-12-01.csv')) return new Response(header + '2026-12-01,USD,Cloud Functions,Function invocation,100,calls,1.25,-0.25\r\n');
    assert.match(u.pathname, /2026-12-02%25%20report\.csv$/);
    return new Response(header + '2026-12-02,USD,Cloud Functions,Function invocation,200,calls,2.50,0\r\n2026-11-30,USD,YDB,Storage,1,GB,99,0\r\n');
  });
  const reply = (await handle('GET', {}, auth, memoryDb(), now, context))[1];
  assert.equal(reply.usageStatus, 'ready');
  assert.equal(reply.usage.cost, 3.75);
  assert.equal(reply.usage.currency, 'USD');
  assert.equal(reply.usage.updated, '2026-12-02');
  assert.equal(reply.usage.files, 2);
  assert.equal(reply.usage.free.find(x => x.key === 'calls').used, 300);
  assert.equal(reply.usage.free.find(x => x.key === 'ydbgb').used, null);
  await billingUsage(context, now + 30e3);
  assert.equal(fetch.mock.callCount(), 4);
});

test('missing configuration and missing service account are different; neither performs network requests', async t => {
  env(t, undefined);
  t.mock.method(globalThis, 'fetch', async () => assert.fail('must not fetch'));
  const load = () => handle('GET', {}, auth, memoryDb(), now, {});
  const [, off] = await load();
  assert.equal(off.usage, null);
  assert.equal(off.usageStatus, 'not_configured');
  process.env.BILLING_BUCKET = 'billing-fixture-no-account';
  const [, bad] = await load();
  assert.equal(bad.usage, null);
  assert.equal(bad.usageStatus, 'unavailable');
  assert.match(bad.usageError, /сервисный аккаунт/);
});

test('empty export remains unknown, and permission errors are sanitized', async t => {
  env(t, 'billing-fixture-empty');
  let status = 200;
  t.mock.method(globalThis, 'fetch', async () => new Response(status === 200 ? list() : 'private provider details', { status }));
  const [, empty] = await handle('GET', {}, auth, memoryDb(), now, context);
  assert.equal(empty.usage, null);
  assert.equal(empty.usageStatus, 'not_ready');
  status = 403;
  process.env.BILLING_BUCKET = 'billing-fixture-forbidden';
  const [, denied] = await handle('GET', {}, auth, memoryDb(), now, context);
  assert.equal(denied.usage, null);
  assert.equal(denied.usageStatus, 'unavailable');
  assert.match(denied.usageError, /storage\.viewer/);
  assert.doesNotMatch(denied.usageError, /private provider/);
});

test('a failed or malformed daily report cannot be displayed as a partial bill', async t => {
  env(t, 'billing-fixture-partial');
  let malformed = false;
  t.mock.method(globalThis, 'fetch', async raw => {
    const u = new URL(raw);
    if (u.search) return new Response(list('<Key>export/2026-12-01.csv</Key><Key>export/2026-12-02.csv</Key>'));
    if (u.pathname.endsWith('/2026-12-01.csv')) return new Response(header + '2026-12-01,RUB,Cloud Functions,Function invocation,100,calls,1.25,0\r\n');
    return malformed ? new Response('date,currency,cost\r\n2026-12-02,RUB,not-a-cost') : new Response('private provider details', { status: 404 });
  });
  const get = () => handle('GET', {}, auth, memoryDb(), now, context);
  const [, fail] = await get();
  assert.equal(fail.usageStatus, 'unavailable');
  assert.equal(fail.usage, null);
  malformed = true;
  const [, bad] = await get();
  assert.equal(bad.usageStatus, 'unavailable');
  assert.equal(bad.usage, null);
});

test('overlapping regular exports cannot double-count the same day', async t => {
  env(t, 'billing-fixture-overlap');
  t.mock.method(globalThis, 'fetch', async raw => {
    const u = new URL(raw);
    if (u.search) return new Response(list('<Key>export/first-2026-12-01.csv</Key><Key>export/second-2026-12-01.csv</Key>'));
    return new Response(header + '2026-12-01,RUB,Cloud Functions,Function invocation,100,calls,1.25,0\r\n');
  });
  const [, r] = await handle('GET', {}, auth, memoryDb(), now, context);
  assert.equal(r.usage, null);
  assert.equal(r.usageStatus, 'unavailable');
  assert.match(r.usageError, /несколько файлов/);
});

test('folder-scoped export excludes unrelated charges and converts billed million-units', async t => {
  env(t, 'billing-fixture-folder');
  process.env.BILLING_FOLDER_ID='fixturearktikafolder';
  t.mock.method(globalThis,'fetch',async raw=>new URL(raw).search
    ? new Response(list('<Key>export/2026-12-01.csv</Key>'))
    : new Response('folder_id,'+header+
      'fixturearktikafolder,2026-12-01,RUB,Cloud Functions,Function invocation,0.09,1m*invocation,0.11,0\r\n'+
      'otherprivatefolder,2026-12-01,USD,YDB,Storage,1,GB,99,0\r\n'));
  const r=await billingUsage(context,now);
  assert.equal(r.cost,0.11);
  assert.equal(r.free.find(x=>x.key==='calls').used,90000);
});

test('concurrent admin refreshes share one list/download batch and can retry a failure', async t => {
  env(t, 'billing-fixture-concurrent');
  let gotList = 0, gotGet = 0, fail = true;
  t.mock.method(globalThis, 'fetch', async raw => {
    if (new URL(raw).search) {
      gotList++;
      return new Response(list('<Key>export/2026-12-01.csv</Key>'));
    }
    gotGet++;
    if (fail) return new Response('temporary failure', { status: 503 });
    return new Response(header + '2026-12-01,RUB,Cloud Functions,Function invocation,100,calls,1.25,0\r\n');
  });
  const db = memoryDb();
  const refresh = () => handle('GET', {}, auth, db, now, context);
  const a = await Promise.all(Array.from({ length: 5 }, refresh));
  assert.deepEqual(a.map(([, r]) => r.usageStatus), Array(5).fill('unavailable'));
  assert.deepEqual([gotList, gotGet], [1, 1]);
  fail = false;
  const b = await Promise.all(Array.from({ length: 5 }, refresh));
  assert.deepEqual(b.map(([, r]) => [r.usageStatus, r.usage.cost]), Array.from({ length: 5 }, () => ['ready', 1.25]));
  await refresh();
  assert.deepEqual([gotList, gotGet], [2, 2]);
});
