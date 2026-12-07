// Функция Yandex Cloud (index.handler, Node.js 22) — помощник страницы arktika-app.ru/antiplagiat/.
// Браузер не может сам прочитать чужой сайт (нет разрешения CORS), поэтому страницы, выдачу поисковиков
// и поиск КиберЛенинки он скачивает через эту функцию: GET ?url=… → тело страницы как есть.
// Функция ничего не хранит. Скачивает только из открытого интернета: адреса внутренних сетей запрещены.
'use strict';
const dns = require('dns').promises;
const net = require('net');
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ORIGINS = ['https://arktika-app.ru', 'https://www.arktika-app.ru', 'http://localhost:8790'];
const POST_OK = ['https://cyberleninka.ru/api/search'];   // POST — только поиск КиберЛенинки
const MAX = 2500000;                                       // ответ функции до 3,5 МБ, а base64 раздувает в 4/3
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

function cors(origin) {
  const h = { 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Expose-Headers': 'X-Status, X-Final-Url', 'Access-Control-Max-Age': '86400' };
  // чужим сайтам — адрес своего сайта: браузер увидит несовпадение и не отдаст им ответ
  // (без этого заголовка Yandex сам подставляет «*», то есть «можно всем»)
  h['Access-Control-Allow-Origin'] = ORIGINS.includes(origin) ? origin : ORIGINS[0];
  return h;
}
const json = (status, obj, head) => ({ statusCode: status, headers: { ...head, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) });

const localNetworks = new net.BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) localNetworks.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
]) localNetworks.addSubnet(ip, bits, 'ipv6');
const publicV6 = new net.BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const publicAddress = ({ address, family }) => {
  if (net.isIP(address) !== family) return false;
  const type = family === 4 ? 'ipv4' : 'ipv6';
  return (family === 4 || publicV6.check(address, type)) && !localNetworks.check(address, type);
};
const fail = (message, code) => Object.assign(new Error(message), { code });
const deadline = (promise, signal) => new Promise((resolve, reject) => {
  const abort = () => reject(signal.reason);
  if (signal.aborted) { abort(); return; }
  signal.addEventListener('abort', abort, { once: true });
  promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
});

/** Resolve once per hop, reject mixed public/private responses, and pin the answer at connect time. */
async function checkUrl(raw, signal, lookup = dns.lookup) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.href.length > 4096 || !/^https?:$/.test(u.protocol) || u.port || u.username || u.password) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.') || net.isIP(host.replace(/^\[|\]$/g, '')) || /(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host)) return null;
  let addrs;
  try { addrs = await deadline(lookup(host, { all: true, order: 'ipv4first' }), signal); } catch { return null; }
  if (!addrs.length || !addrs.every(publicAddress)) return null;
  return { url: u, address: addrs[0] };
}

function requestPinned({ url, address }, init, signal) {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(url, {
      method: init.method, headers: { ...init.headers, 'Accept-Encoding': 'identity' },
      signal, agent: false, maxHeaderSize: 16384, autoSelectFamily: false, family: address.family,
      // Preserve the URL hostname, Host header and TLS verification; only replace DNS.
      lookup: (_host, _opts, cb) => cb(null, address.address, address.family),
    }, resolve);
    req.once('error', reject);
    req.end(init.body);
  });
}

async function grab(url, init, { lookup, connect = requestPinned } = {}) {
  const signal = AbortSignal.timeout(12000);
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    const dest = await checkUrl(current, signal, lookup);
    if (!dest) throw fail('адрес не разрешён', 400);
    const r = await connect(dest, init, signal);
    const loc = r.headers.location;
    if ([301, 302, 303, 307, 308].includes(r.statusCode) && loc) {
      r.destroy();
      const next = new URL(loc, dest.url);
      if (init.method === 'POST' && [307, 308].includes(r.statusCode) && !POST_OK.includes(next.href)) {
        // Never forward the search body to an unapproved redirect target.
        throw fail('переадресация отправки не разрешена', 403);
      }
      if (r.statusCode === 303 || (init.method === 'POST' && (r.statusCode === 301 || r.statusCode === 302))) {
        init = { ...init, method: 'GET', body: undefined };
      }
      if (dest.url.protocol === 'https:' && next.protocol !== 'https:') throw fail('небезопасная переадресация', 403);
      current = next.href;
      continue;
    }
    return { r, url: dest.url.href };
  }
  throw fail('слишком много переадресаций', 502);
}

async function readCapped(r) {
  const enc = (r.headers['content-encoding'] || 'identity').toLowerCase();
  const decoders = { gzip: zlib.createGunzip, br: zlib.createBrotliDecompress, deflate: zlib.createInflate };
  if (enc !== 'identity' && !Object.hasOwn(decoders, enc)) { r.destroy(); throw fail('неизвестное сжатие ответа', 502); }
  const stream = enc === 'identity' ? r : decoders[enc]();
  if (stream !== r) {
    r.once('error', err => stream.destroy(err));
    r.pipe(stream);
  }
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      const part = chunk.subarray(0, MAX - size);
      chunks.push(part); size += part.length;
      if (size >= MAX) break;
    }
    return Buffer.concat(chunks, size);
  } finally { r.destroy(); }
}

const proxySafetyHeaders = {
  'Content-Disposition': 'attachment',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

/* ---------- поиск Яндекса (Yandex Search API v2, отложенный режим) ----------
   Включается переменной YSEARCH=on; нужен сервисный аккаунт функции с ролью search-api.webSearch.user
   и переменная FOLDER_ID. Дневной лимит запросов на экземпляр — YSEARCH_DAILY (защита от перерасхода).
   GET ?ysearch=<запрос>&t=<билет>  → {done, results} или {done:false, op} — тогда страница спрашивает ?yop=<op>.
   Если задан TICKET_SECRET, без действующего билета (см. pay.js) поиск отвечает 402. */
const YS = 'https://searchapi.api.cloud.yandex.net/v2/web/searchAsync', OPS = 'https://operation.api.cloud.yandex.net/operations/';
let ysDay = '', ysCount = 0;
function ysAllowed() {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== ysDay) { ysDay = day; ysCount = 0; }
  return ++ysCount <= (+process.env.YSEARCH_DAILY || 5000);
}
const unxml = s => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim();
function parseYandexXml(xml) {
  const out = [];
  for (const m of xml.matchAll(/<doc\b[\s\S]*?<\/doc>/g)) {
    const doc = m[0], url = (/<url>([\s\S]*?)<\/url>/.exec(doc) || [])[1];
    if (!url) continue;
    const title = (/<title>([\s\S]*?)<\/title>/.exec(doc) || [])[1] || '';
    const passages = [...doc.matchAll(/<passage>([\s\S]*?)<\/passage>/g)].map(x => unxml(x[1])).join(' … ');
    out.push({ url: unxml(url), title: unxml(title), snippet: passages });
  }
  return out;
}
const validOp = id => typeof id === 'string' && /^[\w-]{6,64}$/.test(id);
function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}
function decodeSigned(value, secret) {
  if (!secret || typeof value !== 'string' || value.length > 1024) return null;
  const m = /^([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(value);
  if (!m || !crypto.timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(sign(m[1], secret), 'hex'))) return null;
  try {
    const data = JSON.parse(Buffer.from(m[1], 'base64url'));
    return data && Number.isSafeInteger(data.e) && data.e > Date.now() ? data : null;
  } catch { return null; }
}
const encodeSigned = (data, secret) => {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return payload + '.' + sign(payload, secret);
};

function opResult(op, id) {
  if (!op.done) {
    if (!validOp(id)) throw fail('неверная операция', 502);
    return { done: false, op: encodeSigned({ k: 'pending-search', id, e: Date.now() + 120000 }, process.env.TICKET_SECRET) };
  }
  if (op.error) throw fail('поиск Яндекса завершился ошибкой', 502);
  const raw = op.response && op.response.rawData;
  return { done: true, results: raw ? parseYandexXml(Buffer.from(raw, 'base64').toString('utf8')) : [] };
}
async function ysearch(query, context) {
  const token = context && context.token && context.token.access_token;
  if (!token || !process.env.FOLDER_ID) throw Object.assign(new Error('поиск Яндекса не настроен'), { code: 503 });
  if (!ysAllowed()) throw Object.assign(new Error('дневной лимит поиска исчерпан'), { code: 429 });
  const r = await fetch(YS, { method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { searchType: 'SEARCH_TYPE_RU', queryText: String(query).slice(0, 400), familyMode: 'FAMILY_MODE_NONE', fixTypoMode: 'FIX_TYPO_MODE_OFF' },
      groupSpec: { groupMode: 'GROUP_MODE_FLAT', groupsOnPage: '10', docsInGroup: '1' }, maxPassages: '2', l10n: 'LOCALIZATION_RU',
      folderId: process.env.FOLDER_ID, responseFormat: 'FORMAT_XML' }) });
  if (!r.ok) throw Object.assign(new Error('поиск Яндекса ответил ' + r.status), { code: 502 });
  let op = await r.json();
  for (let i = 0; i < 2 && !op.done; i++) {          // ждём до ~10 с, дальше страница спросит сама
    if (!validOp(op.id)) throw fail('неверная операция', 502);
    await new Promise(res => setTimeout(res, 1000));
    const p = await fetch(OPS + op.id, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(4000) });
    if (p.ok) op = await p.json();
  }
  return opResult(op, op.id);
}

/* Search tickets and polling proofs are scoped separately and expire automatically. */
const ticketUse = new Map(), pendingUse = new Map(), proxyUse = new Map();
function withinBudget(uses, key, expiry, limit) {
  const now = Date.now(), prior = uses.get(key);
  if (prior && prior.e > now) {
    if (prior.n >= limit) return false;
    prior.n++;
    return true;
  }
  if (uses.size >= 10000) {
    for (const [k,v] of uses) if (v.e <= now) uses.delete(k);
    if (uses.size >= 10000) return false;
  }
  uses.set(key, { n: 1, e: expiry });
  return true;
}
function ticketOk(t) {
  const ticket = decodeSigned(t, process.env.TICKET_SECRET);
  return ticket?.k === 'check' && withinBudget(ticketUse, t, ticket.e, +process.env.YTICKET_MAX || 250);
}
async function yop(value, context) {
  const token = context?.token?.access_token;
  const op = decodeSigned(value, process.env.TICKET_SECRET);
  if (!token || op?.k !== 'pending-search' || !validOp(op.id)) throw fail('неверная операция', 400);
  if (!withinBudget(pendingUse, op.id, op.e, 45)) throw fail('лимит ожидания поиска исчерпан', 429);
  const p = await fetch(OPS + op.id, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(6000) });
  if (!p.ok) throw fail('операция не найдена', 404);
  const next = await p.json();
  // Return the same proof until completion, without extending its expiry.
  return next.done ? opResult(next, op.id) : { done: false, op: value };
}

module.exports.handler = async (event, context) => {
  const h = event.headers || {};
  const head = cors(h.Origin || h.origin || '');
  const method = event.httpMethod || 'GET';
  if (method === 'OPTIONS') return { statusCode: 204, headers: head, body: '' };
  const qs = event.queryStringParameters || {};
  const yandexOn = process.env.YSEARCH === 'on' && !!process.env.TICKET_SECRET;
  if (qs.ysearch || qs.yop) {
    if (method !== 'GET') return json(405, { error: 'метод не поддерживается' }, head);
    if (!yandexOn) return json(503, { error: 'поиск Яндекса выключен' }, head);
    if (qs.ysearch && !ticketOk(qs.t)) return json(402, { error: 'нужен код полной проверки' }, head);
    try { return json(200, qs.ysearch ? await ysearch(qs.ysearch, context) : await yop(qs.yop, context), head); }
    catch (e) { return json(Number.isInteger(e.code) ? e.code : 502, { error: Number.isInteger(e.code) ? e.message : 'поиск не ответил' }, head); }
  }
  const url = qs.url;
  if (!url) return json(200, { ok: true, service: 'antiplagiat', yandex: yandexOn, paid: yandexOn && !!process.env.TICKET_SECRET }, head);
  const source = event.requestContext?.identity?.sourceIp;
  if (typeof source === 'string' && net.isIP(source)) {
    const now = Date.now(), period = 60000, start = Math.floor(now / period) * period;
    if (!withinBudget(proxyUse, source, start + period, 600)) return json(429, { error: 'слишком много запросов' }, head);
  }
  let init = { method: 'GET', headers: { 'User-Agent': UA, 'Accept-Language': 'ru,en;q=0.8',
    'Accept': 'text/html,application/xhtml+xml,application/json,application/pdf;q=0.9,*/*;q=0.5' } };
  if (method === 'POST') {
    if (!POST_OK.includes(url)) return json(403, { error: 'сюда отправлять нельзя' }, head);
    let body = event.body || '';
    if (Buffer.byteLength(body) > (event.isBase64Encoded ? 14000 : 10000)) return json(413, { error: 'слишком большой запрос' }, head);
    if (event.isBase64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
    if (Buffer.byteLength(body) > 10000) return json(413, { error: 'слишком большой запрос' }, head);
    init = { method: 'POST', body, headers: { ...init.headers, 'Content-Type': 'application/json' } };
  } else if (method !== 'GET') return json(405, { error: 'метод не поддерживается' }, head);
  try {
    const { r, url: finalUrl } = await grab(url, init);
    const buf = await readCapped(r);
    return { statusCode: 200, isBase64Encoded: true, body: buf.toString('base64'),
      headers: { ...head, ...proxySafetyHeaders, 'Content-Type': r.headers['content-type'] || 'application/octet-stream', 'X-Status': String(r.statusCode),
        'X-Final-Url': finalUrl, 'Cache-Control': 'no-store' } };
  } catch (e) {
    return json(Number.isInteger(e.code) ? e.code : 502, { error: Number.isInteger(e.code) ? e.message : 'страница не ответила' }, head);
  }
};

module.exports._test = { checkUrl, grab, decodeSigned, encodeSigned, readCapped, ticketOk };
