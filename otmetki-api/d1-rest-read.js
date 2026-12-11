'use strict';
// Server-to-server, read-only path to the same D1 database. No client-supplied SQL.
module.exports = function d1RestRead({ account, database, token }, fetcher = globalThis.fetch) {
  if (!/^[a-f0-9]{32}$/i.test(account || '') ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(database || '') ||
      typeof token !== 'string' || !token.trim()) throw new Error('D1 reader is not configured');
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`;
  async function all(sql, params) {
    if (!/^SELECT /i.test(sql) || params.some(p => typeof p !== 'string')) throw new Error('Invalid read query');
    const r = await fetcher(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4800),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    });
    if (!r.ok) throw new Error('D1 reader HTTP ' + r.status);
    const j = await r.json();
    if (j?.success !== true || j.result?.length !== 1 || j.result[0]?.success !== true ||
        !Array.isArray(j.result[0].results)) throw new Error('Invalid D1 read response');
    return { results: j.result[0].results };
  }
  return {
    prepare(sql) {
      return { bind(...params) {
        return { all: () => all(sql, params), first: async () => (await all(sql, params)).results[0] ?? null };
      } };
    },
  };
};
