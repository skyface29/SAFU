// Точка входа Cloudflare Worker (otmetki-api): привязка D1 с именем DB. Тот же протокол, что у функции Yandex.
'use strict';
const { http, MAX_BODY_BYTES } = require('./core');
const d1Store = require('./store-d1');
async function readBody(req) {
  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES) return null;
  if (!req.body) return '';
  const reader = req.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let n = 0, text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      n += value.byteLength;
      if (n > MAX_BODY_BYTES) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally { void reader.cancel().catch(() => {}); }
}

const reject = (status, error) => new Response(JSON.stringify({ error }), {
  status, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
module.exports = {
  async fetch(req, env) {
    const u = new URL(req.url);
    let body;
    try { body = req.method === 'POST' ? await readBody(req) : ''; }
    catch { return reject(400, 'bad body'); }
    if (body === null) return reject(413, 'слишком большой запрос');
    const event = { httpMethod: req.method, queryStringParameters: Object.fromEntries(u.searchParams), body };
    const r = await http(event, async () => d1Store(env.DB));
    return new Response(r.statusCode === 204 ? null : r.body, { status: r.statusCode, headers: r.headers });
  },
};
