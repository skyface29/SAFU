'use strict';

let connection;

const READ = `
DECLARE $day AS Utf8;
DECLARE $ticket AS Utf8;
SELECT bucket, hits FROM search_limits WHERE bucket = $day OR bucket = $ticket;
`;
const WRITE = `
DECLARE $day AS Utf8;
DECLARE $ticket AS Utf8;
DECLARE $dayCount AS Uint32;
DECLARE $ticketCount AS Uint32;
DECLARE $dayExpiry AS Uint64;
DECLARE $ticketExpiry AS Uint64;
UPSERT INTO search_limits (bucket, hits, expires)
VALUES ($day, $dayCount, $dayExpiry), ($ticket, $ticketCount, $ticketExpiry);
`;

function limit(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= 1000000 ? number : fallback;
}

async function withSearchDatabase(context, operation) {
  const token = context?.token?.access_token;
  if (!token || !process.env.YDB_DATABASE) throw new Error('YDB доступа к поиску не настроена');
  const sdk = require('ydb-sdk');
  const { Driver, TokenAuthService } = sdk;
  if (connection?.token !== token) {
    const driver = new Driver({
      endpoint: process.env.YDB_ENDPOINT || 'grpcs://ydb.serverless.yandexcloud.net:2135',
      database: process.env.YDB_DATABASE,
      authService: new TokenAuthService(token),
    });
    const previous = connection;
    connection = { token, driver, active: 0 };
    if (previous && !previous.active) void previous.driver.destroy().catch(() => undefined);
  }
  const current = connection;
  current.active++;
  try {
    if (!(await current.driver.ready(4000))) throw new Error('YDB не отвечает');
    return await operation(current.driver.tableClient, sdk);
  } finally {
    current.active--;
    if (current !== connection && !current.active) void current.driver.destroy().catch(() => undefined);
  }
}

async function reserveSearch(ticket, context, now = Date.now()) {
  return withSearchDatabase(context, async (table, { TypedData, TypedValues }) => {
    const day = Math.floor(now / 86400000);
    const dayKey = 'day:' + day;
    const ticketKey = 'ticket:' + ticket.id;
    const keys = { $day: TypedValues.utf8(dayKey), $ticket: TypedValues.utf8(ticketKey) };
    return table.withSessionRetry(async session => {
      const { id: txId } = await session.beginTransaction({ serializableReadWrite: {} });
      const tx = { txId, commitTx: false };
      try {
        const result = await session.executeQuery(READ, keys, tx);
        const counts = new Map(TypedData.createNativeObjects(result.resultSets[0]).map(row => [row.bucket, row.hits]));
        const dayCount = counts.get(dayKey) ?? 0;
        const ticketCount = counts.get(ticketKey) ?? 0;
        if (dayCount >= limit(process.env.YSEARCH_DAILY, 5000) || ticketCount >= limit(process.env.YTICKET_MAX, 250)) {
          await session.rollbackTransaction(tx);
          return false;
        }
        await session.executeQuery(WRITE, {
          ...keys,
          $dayCount: TypedValues.uint32(dayCount + 1),
          $ticketCount: TypedValues.uint32(ticketCount + 1),
          $dayExpiry: TypedValues.uint64((day + 1) * 86400),
          $ticketExpiry: TypedValues.uint64(Math.ceil(ticket.expires / 1000)),
        }, { ...tx, commitTx: true });
        return true;
      } catch (error) {
        await session.rollbackTransaction(tx).catch(() => undefined);
        throw error;
      }
    });
  });
}

let health = { until: 0, ready: false };
let healthCheck;
async function searchLimitsReady(context) {
  if (health.until > Date.now()) return health.ready;
  if (!healthCheck) {
    healthCheck = withSearchDatabase(context, table => table.withSession(session =>
      session.executeQuery('SELECT bucket FROM search_limits LIMIT 1;')))
      .then(() => true, () => false)
      .then(ready => {
        health = { ready, until: Date.now() + (ready ? 60000 : 10000) };
        return ready;
      })
      .finally(() => { healthCheck = null; });
  }
  return healthCheck;
}

module.exports = { reserveSearch, searchLimitsReady };
