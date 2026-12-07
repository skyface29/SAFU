// Функция Yandex Cloud (index.handler, Node.js 22) — помощник страницы arktika-app.ru/antiplagiat/.
// Браузер не может сам прочитать чужой сайт (нет разрешения CORS), поэтому страницы, выдачу поисковиков
// и поиск КиберЛенинки он скачивает через эту функцию: GET ?url=… → тело страницы как есть.
// Функция ничего не хранит. Скачивает только из открытого интернета: адреса внутренних сетей запрещены.
'use strict';
const dns = require('dns').promises;
const net = require('node:net');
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

const localNetworks = new net.BlockList();
for (const [prefix, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) {
  localNetworks.addSubnet(prefix, bits, 'ipv4');
}
for (const [prefix, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  localNetworks.addSubnet(prefix, bits, 'ipv6');
}
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

function publicAddress({ address, family }) {
  if (family === 4) return net.isIPv4(address) && !localNetworks.check(address, 'ipv4');
  return family === 6 && net.isIPv6(address) && globalV6.check(address, 'ipv6') && !localNetworks.check(address, 'ipv6');
}

async function resolvePublic(raw) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return null;
  const host = url.hostname;
  if (!host.includes('.') || net.isIP(host.replace(/^\[|\]$/g, ''))) return null;
  let addresses;
  try { addresses = await dns.lookup(host, { all: true }); } catch { return null; }
  if (!addresses.length || !addresses.every(publicAddress)) return null;
  return { url, addresses };
}

// Use only the DNS results already checked for this hop. TLS still verifies the original hostname.
function requestPinned({ url, addresses }, options, signal) {
  const request = url.protocol === 'https:' ? https.request : http.request;
  const headers = { ...options.headers, 'Accept-Encoding': 'identity' };
  if (options.body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(options.body));
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: options.method, headers, agent: false, signal,
      lookup(_host, { all }, done) {
        if (all) done(null, addresses);
        else done(null, addresses[0].address, addresses[0].family);
      },
    }, resolve);
    req.once('error', reject);
    req.end(options.body);
  });
}

async function grab(raw, init) {
  const signal = AbortSignal.timeout(12000);
  let current = raw;
  for (let hop = 0; hop < 6; hop++) {
    const target = await resolvePublic(current);
    if (!target) throw Object.assign(new Error('адрес не разрешён'), { code: 400 });
    const response = await requestPinned(target, init, signal);
    const status = response.statusCode || 502;
    const loc = response.headers.location;
    if ([301, 302, 303, 307, 308].includes(status) && loc) {
      response.destroy();
      const next = new URL(loc, target.url);
      if (init.method === 'POST' && [301, 302, 303].includes(status)) init = { ...init, method: 'GET', body: undefined };
      if (init.method === 'POST' && next.origin !== target.url.origin) throw Object.assign(new Error('переадресация POST запрещена'), { code: 403 });
      current = next.href;
      continue;
    }
    const chunks = [];
    let size = 0;
    for await (const value of response) {
      const chunk = value.subarray(0, MAX - size);
      chunks.push(chunk);
      size += chunk.length;
      if (size === MAX) break;
    }
    return { status, url: target.url.href, type: response.headers['content-type'], body: Buffer.concat(chunks, size) };
  }
  throw Object.assign(new Error('слишком много переадресаций'), { code: 502 });
}

let proxyWindow = 0;
let proxyTotal = 0;
const proxyRequests = new Map();
function proxyAllowed(event, now = Date.now()) {
  const window = Math.floor(now / 60000);
  if (window !== proxyWindow) { proxyWindow = window; proxyTotal = 0; proxyRequests.clear(); }
  if (proxyTotal >= 2500) return false;
  const ip = event.requestContext?.identity?.sourceIp || event.requestContext?.http?.sourceIp || '?';
  if (!proxyRequests.has(ip) && proxyRequests.size >= 4096) return false;
  const used = proxyRequests.get(ip) || 0;
  if (used >= 600) return false;
  proxyRequests.set(ip, used + 1);
  proxyTotal++;
  return true;
}

/* ---------- поиск Яндекса (Yandex Search API v2, отложенный режим) ----------
   Включается переменной YSEARCH=on; нужен сервисный аккаунт функции с ролью search-api.webSearch.user
   и переменные FOLDER_ID, TICKET_SECRET и YDB_DATABASE. Лимиты поиска общие для всех экземпляров.
   GET ?ysearch=<запрос>&t=<билет>  → {done, results} или {done:false, op} — тогда страница спрашивает ?yop=<op>.
   Без действующего билета (см. pay.js) поиск отвечает 402. */
const YS = 'https://searchapi.api.cloud.yandex.net/v2/web/searchAsync', OPS = 'https://operation.api.cloud.yandex.net/operations/';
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
function opResult(op, signedOperation) {
  if (!op.done) return { done: false, op: signedOperation || signOperation(op.id) };
  if (op.error) throw Object.assign(new Error('ошибка поиска Яндекса'), { code: 502 });
  const raw = op.response && op.response.rawData;
  return { done: true, results: raw ? parseYandexXml(Buffer.from(raw, 'base64').toString('utf8')) : [] };
}
async function ysearch(query, context) {
  const token = context && context.token && context.token.access_token;
  if (!token || !process.env.FOLDER_ID) throw Object.assign(new Error('поиск Яндекса не настроен'), { code: 503 });
  const r = await fetch(YS, { method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { searchType: 'SEARCH_TYPE_RU', queryText: String(query).slice(0, 400), familyMode: 'FAMILY_MODE_NONE', fixTypoMode: 'FIX_TYPO_MODE_OFF' },
      groupSpec: { groupMode: 'GROUP_MODE_FLAT', groupsOnPage: '10', docsInGroup: '1' }, maxPassages: '2', l10n: 'LOCALIZATION_RU',
      folderId: process.env.FOLDER_ID, responseFormat: 'FORMAT_XML' }) });
  if (!r.ok) throw Object.assign(new Error('поиск Яндекса ответил ' + r.status), { code: 502 });
  return opResult(await r.json());
}
/* Билет полной проверки выдаёт оплата после списания проверки с кода. */
const crypto = require('node:crypto');
const { reserveSearch, searchLimitsReady } = require('./search-limits.js');
const signature = (secret, value) => crypto.createHmac('sha256', secret).update(value).digest('hex');

function signedValue(value, secret, domain = '') {
  if (!secret || typeof value !== 'string' || value.length > 512) return null;
  const match = /^([\w-]+)\.([a-f0-9]{64})$/.exec(value);
  if (!match) return null;
  const [, payload, sig] = match;
  const expected = signature(secret, domain + payload);
  if (!crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data && Number.isSafeInteger(data.e) && data.e > Date.now() ? { data, payload } : null;
  } catch { return null; }
}

function searchTicket(value) {
  const ticket = signedValue(value, process.env.TICKET_SECRET);
  if (!ticket || ticket.data.k !== 'check' || typeof ticket.data.n !== 'string') return null;
  return { id: crypto.createHash('sha256').update(ticket.payload).digest('hex'), expires: ticket.data.e };
}

function signOperation(id) {
  const payload = Buffer.from(JSON.stringify({ id, e: Date.now() + 120000 })).toString('base64url');
  return payload + '.' + signature(process.env.TICKET_SECRET, 'op:' + payload);
}

async function yop(id, context, signedOperation) {
  const token = context && context.token && context.token.access_token;
  if (!token || !/^[\w-]{6,64}$/.test(id)) throw Object.assign(new Error('неверная операция'), { code: 400 });
  const p = await fetch(OPS + id, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(6000) });
  if (!p.ok) throw Object.assign(new Error('операция не найдена'), { code: 404 });
  return opResult(await p.json(), signedOperation);
}

module.exports.handler = async (event, context) => {
  const h = event.headers || {};
  const head = cors(h.Origin || h.origin || '');
  const method = event.httpMethod || 'GET';
  if (method === 'OPTIONS') return { statusCode: 204, headers: head, body: '' };
  const qs = event.queryStringParameters || {};
  const yandexOn = process.env.YSEARCH === 'on' && !!process.env.TICKET_SECRET && !!process.env.YDB_DATABASE && !!process.env.FOLDER_ID;
  if (qs.ysearch || qs.yop) {
    if (method !== 'GET') return json(405, { error: 'метод не поддерживается' }, head);
    if (!yandexOn) return json(503, { error: 'поиск Яндекса выключен или не настроен' }, head);
    try {
      if (qs.ysearch) {
        const ticket = searchTicket(qs.t);
        if (!ticket) return json(402, { error: 'нужен код полной проверки' }, head);
        if (!(await reserveSearch(ticket, context))) return json(429, { error: 'лимит поиска исчерпан' }, head);
        return json(200, await ysearch(qs.ysearch, context), head);
      }
      const op = signedValue(qs.yop, process.env.TICKET_SECRET, 'op:');
      if (!op) return json(403, { error: 'операция не разрешена' }, head);
      if (!proxyAllowed(event)) return json(429, { error: 'слишком много запросов' }, head);
      return json(200, await yop(op.data.id, context, qs.yop), head);
    } catch (e) {
      if (!e.code || typeof e.code !== 'number' || e.code < 400 || e.code > 599) {
        console.error('search:', e?.message);
        return json(503, { error: 'поиск временно недоступен' }, head);
      }
      return json(e.code, { error: e.message }, head);
    }
  }
  const url = qs.url;
  if (!url) {
    const ready = yandexOn && await searchLimitsReady(context);
    return json(200, { ok: true, service: 'antiplagiat', yandex: ready, paid: ready }, head);
  }
  if (!proxyAllowed(event)) return json(429, { error: 'слишком много запросов' }, head);
  let init = { method: 'GET', headers: { 'User-Agent': UA, 'Accept-Language': 'ru,en;q=0.8',
    'Accept': 'text/html,application/xhtml+xml,application/json,application/pdf;q=0.9,*/*;q=0.5' } };
  if (method === 'POST') {
    if (!POST_OK.includes(url)) return json(403, { error: 'сюда отправлять нельзя' }, head);
    let body = event.body || '';
    if (event.isBase64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
    if (body.length > 10000) return json(413, { error: 'слишком большой запрос' }, head);
    init = { method: 'POST', body, headers: { ...init.headers, 'Content-Type': 'application/json' } };
  } else if (method !== 'GET') return json(405, { error: 'метод не поддерживается' }, head);
  try {
    const { r, url: finalUrl } = await grab(url, init);
    const buf = await readCapped(r);
    return { statusCode: 200, isBase64Encoded: true, body: buf.toString('base64'),
      headers: { ...head, 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', 'X-Status': String(r.status),
        'X-Final-Url': finalUrl, 'Cache-Control': 'no-store' } };
  } catch (e) {
    return typeof e.code === 'number' ? json(e.code, { error: e.message }, head) : json(502, { error: 'страница не ответила' }, head);
  }
};
