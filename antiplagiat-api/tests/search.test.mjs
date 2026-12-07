import { test } from 'node:test';
import assert from 'node:assert/strict';
import yandex from '../yandex.js';
import pay from '../pay.js';

test('платный поиск требует настроек и отдельного билета на поиск', async () => {
  const keys = ['YSEARCH', 'FOLDER_ID', 'YDB_DATABASE', 'TICKET_SECRET'];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, { YSEARCH: 'on', FOLDER_ID: 'test', TICKET_SECRET: 'test-secret' });
    delete process.env.YDB_DATABASE;
    const request = { httpMethod: 'GET', queryStringParameters: { ysearch: 'проверка' } };
    assert.equal((await yandex.handler(request, {})).statusCode, 503);
    process.env.YDB_DATABASE = '/test';
    assert.equal((await yandex.handler(request, {})).statusCode, 402);
    request.queryStringParameters.t = pay._test.makeTicket('test-secret', 'AIS-TEST-TEST', Date.now(), 'format');
    assert.equal((await yandex.handler(request, {})).statusCode, 402);
    assert.equal((await yandex.handler({ ...request, queryStringParameters: { yop: 'expired' } }, {})).statusCode, 403);
  } finally {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
});
