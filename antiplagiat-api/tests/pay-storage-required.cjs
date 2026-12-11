'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { handler, _test } = require('../pay');
test('HTTP handler requires durable payment storage for requests and result callbacks', async () => {
  const prior = process.env.YDB_DATABASE;
  const external = global.fetch;
  global.fetch = () => { throw new Error('Tests must not contact external services'); };
  try {
    for (const v of [undefined, '   ']) {
      if (v === undefined) delete process.env.YDB_DATABASE;
      else process.env.YDB_DATABASE = v;
      const req = await handler({ httpMethod: 'POST', headers: {Origin:'https://arktika-app.ru'}, body: '{"action":"create","plan":"one"}' }, {});
      assert.equal(req.statusCode, 503);
      assert.equal(req.headers['Cache-Control'], 'no-store');
      assert.equal(req.headers['Access-Control-Allow-Origin'], 'https://arktika-app.ru');
      assert.deepEqual(Object.keys(JSON.parse(req.body)), ['error']);
      const callback = await handler({ httpMethod: 'POST', queryStringParameters:{robokassa:'result'}, body:'OutSum=79.00&InvId=1' }, {});
      assert.equal(callback.statusCode, 503);
      assert.equal(callback.body, 'error');
      const preflight = await handler({ httpMethod: 'OPTIONS', headers:{} }, {});
      assert.equal(preflight.statusCode, 204);
    }
    assert.equal(typeof _test.memoryDb, 'function');
  } finally {
    if (prior === undefined) delete process.env.YDB_DATABASE;
    else process.env.YDB_DATABASE = prior;
    global.fetch = external;
  }
});
