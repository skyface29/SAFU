// Функция Yandex Cloud (index.handler, Node.js 22) — помощник страницы arktika-app.ru/antiplagiat/.
// Браузер не может сам прочитать чужой сайт (нет разрешения CORS), поэтому страницы, выдачу поисковиков
// и поиск КиберЛенинки он скачивает через эту функцию: GET ?url=… → тело страницы как есть.
// Функция ничего не хранит. Скачивает только из открытого интернета: адреса внутренних сетей запрещены.
'use strict';
const dns = require('dns').promises;
const net = require('net');
const http = require('node:http');
const https = require('node:https');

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

function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
      (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113);
  }
  if (!net.isIPv6(ip) || ip.includes('%')) return true;
  const host = new URL('http://[' + ip + ']/').hostname.slice(1, -1);
  // Only global unicast; exclude special-purpose, documentation and transition ranges.
  const [a, b] = host.split(':').map(part => parseInt(part || '0', 16));
  return a < 0x2000 || a >= 0x4000 || a === 0x2002 || a === 0x3fff ||
    (a === 0x2001 && (b < 0x0200 || b === 0x0db8));
}
const errorWithStatus = (message, status) => Object.assign(new Error(message), { status });
const timeExpired = () => errorWithStatus('страница не ответила вовремя', 504);

// dns.lookup has no AbortSignal support; stop awaiting it at the request deadline.
async function untilAbort(promise, signal) {
  signal.throwIfAborted();
  let onAbort;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    })]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

async function checkUrl(raw, lookup, signal) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.port || u.username || u.password) return null;
  const host = u.hostname;
  if (!host.includes('.') || net.isIP(host.replace(/^\[|\]$/g, ''))) return null;
  let addrs;
  try { addrs = await untilAbort(lookup(host, { all: true }), signal); }
  catch { signal.throwIfAborted(); return null; }
  if (!Array.isArray(addrs) || !addrs.length || addrs.some(a => !a || !a.family || net.isIP(a.address) !== a.family || privateIp(a.address))) return null;
  // Respect resolver order and reuse these exact vetted addresses for connection fallback.
  return { u, addrs };
}

function requestPinned(u, addr, init, signal, request) {
  return new Promise((resolve, reject) => {
    const req = request(u, {
      method: init.method, headers: { ...init.headers, 'Accept-Encoding': 'identity' },
      // A fresh socket per hop; URL hostname is preserved for Host, TLS SNI and certificate validation.
      agent: false, signal, family: addr.family, autoSelectFamily: false, maxHeaderSize: 16384,
      lookup(host, options, done) {
        if (host !== u.hostname) return done(new Error('неожиданное имя узла'));
        if (options.all) return done(null, [addr]);
        done(null, addr.address, addr.family);
      },
    }, resolve);
    req.once('error', reject);
    req.end(init.body);
  });
}

async function readCapped(response, max, signal) {
  const chunks = [];
  let size = 0;
  try {
    const encoding = String(response.headers['content-encoding'] || 'identity').trim().toLowerCase();
    // Built-in HTTP transport asks for identity and does not inflate untrusted responses.
    if (encoding !== 'identity') throw errorWithStatus('неподдерживаемое сжатие ответа', 502);
    for await (const chunk of response) {
      signal.throwIfAborted();
      const part = chunk.subarray(0, max - size);
      chunks.push(part);
      size += part.length;
      if (size >= max) break;
    }
    return Buffer.concat(chunks, size);
  } finally {
    response.destroy();
  }
}

function createGrab({
  lookup = dns.lookup,
  request = (url, opts, cb) => (url.protocol === 'https:' ? https : http).request(url, opts, cb),
  deadline = () => AbortSignal.timeout(12000),
  maxBytes = MAX,
} = {}) {
  return async function grab(raw, init) {
    const signal = deadline();
    let current = raw;
    try {
      for (let hop = 0; hop < 6; hop++) {
        signal.throwIfAborted();
        const target = await checkUrl(current, lookup, signal);
        if (!target) throw errorWithStatus('адрес не разрешён', 400);
        const { u, addrs } = target;
        let response;
        // Limit attempts without tying compatibility to one family.
        for (const addr of addrs.slice(0, 3)) {
          try { response = await requestPinned(u, addr, init, signal, request); break; }
          catch (error) {
            signal.throwIfAborted();
            // POST may already have reached the upstream; never retry it.
            if (init.method === 'POST') throw error;
          }
        }
        if (!response) throw errorWithStatus('страница не ответила', 502);
        const status = response.statusCode;
        const loc = response.headers.location;
        if ([301, 302, 303, 307, 308].includes(status) && loc) {
          response.destroy();
          current = new URL(loc, u).href;
          if (status === 303 || (init.method === 'POST' && (status === 301 || status === 302))) {
            const headers = { ...init.headers };
            delete headers['Content-Type'];
            init = { ...init, headers, method: 'GET', body: undefined };
          }
          if (init.method === 'POST' && !POST_OK.includes(current)) throw errorWithStatus('сюда отправлять нельзя', 403);
          continue;
        }
        const body = await readCapped(response, maxBytes, signal);
        return { status, contentType: response.headers['content-type'], url: u.href, body };
      }
      throw errorWithStatus('слишком много переадресаций', 502);
    } catch (error) {
      if (signal.aborted) throw timeExpired();
      throw error;
    }
  };
}

const grab = createGrab();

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
async function opResult(op, token) {
  if (!op.done) return { done: false, op: op.id };
  if (op.error) throw Object.assign(new Error('поиск Яндекса: ' + (op.error.message || 'ошибка')), { code: 502 });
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
  for (let i = 0; i < 10 && !op.done; i++) {          // ждём до ~10 с, дальше страница спросит сама
    await new Promise(res => setTimeout(res, 1000));
    const p = await fetch(OPS + op.id, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(4000) });
    if (p.ok) op = await p.json();
  }
  return opResult(op, token);
}
/* Билет полной проверки: его выдаёт функция оплаты pay.js после списания проверки с кода.
   Подпись — HMAC-SHA256 общим секретом TICKET_SECRET. Без TICKET_SECRET поиск Яндекса открыт всем (как раньше). */
const crypto = require('crypto');
const ticketUse = new Map();   // билет → сколько запросов уже сделано (на экземпляр функции)
function ticketOk(t) {
  const secret = process.env.TICKET_SECRET;
  if (!secret) return true;
  const [payload, sig] = String(t || '').split('.');
  if (!payload || !sig) return false;
  const want = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return false;
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch (e) { return false; }
  const now = Date.now();
  if (!(data.e > now)) return false;
  for (const [k, v] of ticketUse) if (v.e <= now) ticketUse.delete(k);
  const use = ticketUse.get(payload) || { n: 0, e: data.e };
  if (++use.n > (+process.env.YTICKET_MAX || 250)) return false;   // глубокая проверка — около 150 запросов
  ticketUse.set(payload, use);
  return true;
}

async function yop(id, context) {
  const token = context && context.token && context.token.access_token;
  if (!token || !/^[\w-]{6,64}$/.test(id)) throw Object.assign(new Error('неверная операция'), { code: 400 });
  const p = await fetch(OPS + id, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(6000) });
  if (!p.ok) throw Object.assign(new Error('операция не найдена'), { code: 404 });
  return opResult(await p.json(), token);
}

module.exports.handler = async (event, context) => {
  const h = event.headers || {};
  const head = cors(h.Origin || h.origin || '');
  const method = event.httpMethod || 'GET';
  if (method === 'OPTIONS') return { statusCode: 204, headers: head, body: '' };
  const qs = event.queryStringParameters || {};
  const yandexOn = process.env.YSEARCH === 'on';
  if (qs.ysearch || qs.yop) {
    if (!yandexOn) return json(503, { error: 'поиск Яндекса выключен' }, head);
    if (qs.ysearch && !ticketOk(qs.t)) return json(402, { error: 'нужен код полной проверки' }, head);
    try { return json(200, qs.ysearch ? await ysearch(qs.ysearch, context) : await yop(qs.yop, context), head); }
    catch (e) { return json(e.code || 502, { error: e.message }, head); }
  }
  const url = qs.url;
  if (!url) return json(200, { ok: true, service: 'antiplagiat', yandex: yandexOn, paid: yandexOn && !!process.env.TICKET_SECRET }, head);
  let init = { method: 'GET', headers: { 'User-Agent': UA, 'Accept-Language': 'ru,en;q=0.8',
    'Accept': 'text/html,application/xhtml+xml,application/json,application/pdf;q=0.9,*/*;q=0.5' } };
  if (method === 'POST') {
    if (!POST_OK.includes(url)) return json(403, { error: 'сюда отправлять нельзя' }, head);
    let body = event.body || '';
    if (typeof body !== 'string' || (event.isBase64Encoded && body.length > 13336)) return json(413, { error: 'слишком большой запрос' }, head);
    if (event.isBase64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
    if (Buffer.byteLength(body, 'utf8') > 10000) return json(413, { error: 'слишком большой запрос' }, head);
    init = { method: 'POST', body, headers: { ...init.headers, 'Content-Type': 'application/json' } };
  } else if (method !== 'GET') return json(405, { error: 'метод не поддерживается' }, head);
  try {
    const { status, contentType, url: finalUrl, body } = await grab(url, init);
    return { statusCode: 200, isBase64Encoded: true, body: body.toString('base64'),
      headers: { ...head, 'Content-Type': contentType || 'application/octet-stream', 'X-Status': String(status),
        'X-Final-Url': finalUrl, 'Cache-Control': 'no-store' } };
  } catch (e) {
    return json(e.status || 502, { error: e.status ? e.message : 'страница не ответила' }, head);
  }
};

module.exports.createGrab = createGrab;
