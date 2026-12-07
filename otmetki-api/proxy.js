// Функция Yandex Cloud (index.handler): пересылает запросы в Cloudflare Worker.
'use strict';
const UP = process.env.UPSTREAM || 'https://otmetki-api.zarubin-kirillcka.workers.dev/';
const MAX_BODY_BYTES = 1110000; // same limit as core.js; this file is also deployed standalone
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };
const HEAD = { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const fail = (statusCode, error) => ({ statusCode, headers: HEAD, body: JSON.stringify({ error }) });
module.exports.handler = async (event) => {
  const method = event.httpMethod;
  if (method === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (method !== 'POST' && method !== 'GET') return fail(405, 'метод не поддерживается');
  const post = method === 'POST';
  let body = post ? (event.body || '') : undefined;
  if (post) {
    if (typeof body !== 'string') return fail(400, 'bad body');
    if (body.length > (event.isBase64Encoded ? Math.ceil(MAX_BODY_BYTES / 3) * 4 : MAX_BODY_BYTES)) return fail(413, 'слишком большой запрос');
    if (event.isBase64Encoded) {
      try {
        const bytes = Buffer.from(body, 'base64');
        if (bytes.length > MAX_BODY_BYTES) return fail(413, 'слишком большой запрос');
        body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch { return fail(400, 'bad body'); }
    } else if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) return fail(413, 'слишком большой запрос');
  }
  try {
    const target = new URL(UP);
    if (target.protocol !== 'https:' || target.username || target.password) return fail(502, 'неверный адрес сервера');
    target.search = new URLSearchParams(event.queryStringParameters || {}).toString();
    const r = await fetch(target.href, { method, headers: { 'Content-Type': 'text/plain' }, body, redirect: 'error', signal: AbortSignal.timeout(9000) });
    return { statusCode: r.status, headers: HEAD, body: await r.text() };
  } catch {
    console.error('otmetki upstream failed');
    return fail(502, 'сервер не ответил, попробуй ещё раз');
  }
};
