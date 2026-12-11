'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');
const { handler, _test } = require('../pulse');
test('admin and oversized inputs stop before database initialization', async () => {
  const prior = process.env.YDB_DATABASE;
  const old = Module._load;
  let queried = false;
  process.env.YDB_DATABASE = 'local-test-config';
  Module._load = function (id, ...args) {
    if (id === 'ydb-sdk') { queried = true; throw Error('Unexpected database access'); }
    return old.call(this, id, ...args);
  };
  try {
    assert.equal((await handler({httpMethod:'GET'})).statusCode,403);
    assert.equal((await handler({httpMethod:'POST',body:'{"action":"banner"}'})).statusCode,403);
    assert.equal((await handler({httpMethod:'PATCH'})).statusCode,405);
    assert.equal((await handler({httpMethod:'OPTIONS'})).statusCode,204);
    assert.equal((await handler({httpMethod:'POST',body:'ю'.repeat(1001)})).statusCode,413);
    assert.equal((await handler({httpMethod:'POST',body:Buffer.alloc(2001).toString('base64'),isBase64Encoded:true})).statusCode,413);
    assert.equal((await handler({httpMethod:'POST',body:{}})).statusCode,400);
    assert.equal(queried,false);
  } finally {
    Module._load = old;
    if (prior === undefined) delete process.env.YDB_DATABASE;
    else process.env.YDB_DATABASE = prior;
  }
});
test('network counts are pseudonymous only with a server secret and valid IP', () => {
  const prev = {network:process.env.PULSE_NETWORK_KEY,admin:process.env.ADMIN_TOKEN};
  try {
    delete process.env.PULSE_NETWORK_KEY;
    delete process.env.ADMIN_TOKEN;
    const at = Date.UTC(2026, 11, 11);
    assert.equal(_test.netPrint('192.0.2.1', at),'');
    process.env.PULSE_NETWORK_KEY = 'test-secret';
    assert.equal(_test.netPrint('not-an-ip', at),'');
    assert.match(_test.netPrint('2001:db8::1', at),/^[a-f0-9]{16}$/);
    assert.notEqual(_test.netPrint('192.0.2.1',at),_test.netPrint('192.0.2.1',at+86400000));
  } finally {
    for(const [k,v] of [['PULSE_NETWORK_KEY',prev.network],['ADMIN_TOKEN',prev.admin]])
      if(v===undefined)delete process.env[k];else process.env[k]=v;
  }
});
