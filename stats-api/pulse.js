// Счётчик «сейчас на сайте» для arktika-app.ru (функция Yandex Cloud, Node.js 22, точка входа pulse.handler).
//
// Страницы при открытии и раз в 5 минут присылают POST {s, p}: s — случайный номер браузера (без имени),
// p — раздел (main — дневник разработки, raspisanie, otmetki, …). Хранится одна строка на браузер, раздел и час:
// pulse(h, p, s, t, d, n). d — устройство, его определяет сервер по заголовку User-Agent («phone|iOS|Safari»),
// n — отпечаток сети: SHA-256 от IP-адреса с секретной солью, которая меняется каждые сутки. Сам IP не хранится
// и из отпечатка не восстанавливается; по нему можно только посчитать, сколько разных сетей было за день.
// Боты и поисковые роботы (по User-Agent) не считаются.
// Админка (site/admin/) спрашивает GET с заголовком X-Admin-Token и получает: сколько сейчас на сайте,
// сколько было за сегодня и за неделю, и график по часам за двое суток.
//
// Ещё админка может: повесить объявление на все страницы (оно приходит в ответ на тот же запрос счётчика,
// лишних запросов нет) и запустить обновление расписания или пересборку сайта на GitHub (переменная GH_TOKEN —
// токен GitHub с правом Actions: write только на репозиторий SAFU).
//
// Переменные: ADMIN_TOKEN — пароль админки (длинная случайная строка), YDB_DATABASE — путь к базе
// (можно ту же, что у «Отметок»; таблица pulse создаётся сама). Нужен сервисный аккаунт с ролью ydb.editor.
'use strict';
const crypto = require('crypto');

const ORIGINS = ['https://arktika-app.ru', 'https://www.arktika-app.ru', 'http://localhost:8790'];
const ONLINE_MS = 390e3;                       // «сейчас» — был на сайте за последние 6,5 минуты
// Потолок записей в сутки на экземпляр: держит счётчик в бесплатном объёме Yandex Cloud (1 млн вызовов функций и 1 млн RU
// базы YDB в месяц на всё облако; одна запись — около 2 RU, 6000 записей в сутки — около 360 тысяч RU в месяц).
const DAILY_CAP = +process.env.DAILY_CAP || 6000;
let capDay = '', capCount = 0;
let stoDay = '', stoPer = new Map();
const BIBOT = ua => BOT.test(ua);
// Optional short-lived keys live in the existing admin_kv table; the public total never expires.
const CHECK_TOTAL = 'check.count.v1', CHECK_TEMP = 'check.tmp.';
const CHECK_MAX_AGE_MS = 864e5, CHECK_SKEW_MS = 60000;
const CHECK_BROWSER_DAY = 30, CHECK_GLOBAL_DAY = 1500;
const checkLocalSecret = crypto.randomBytes(32);
const checkDay = t => new Date(t).toISOString().slice(0, 10);
const checkCount = v => /^\d+$/.test(String(v ?? '')) && Number.isSafeInteger(Number(v)) ? Number(v) : 0;
const isCheck = body => body?.ev === 'check' || body?.ev === 'check-count';

function checkKeys(body, now, secret) {
  const match = typeof body.id === 'string' && /^(\d{13})-([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i.exec(body.id);
  if (!match || typeof body.s !== 'string' || !/^[\w-]{8,40}$/.test(body.s)) return null;
  const at = Number(match[1]);
  if (at < now - CHECK_MAX_AGE_MS || at > now + CHECK_SKEW_MS) return null;
  const day = checkDay(now);
  // No raw browser ID or event ID in storage. Receipt digests are independent of browser and not linkable to quotas.
  const hash = value => crypto.createHash('sha256').update(value).digest('hex');
  const rate = crypto.createHmac('sha256', secret).update('check-quota|' + day + '|' + body.s).digest('hex');
  return {
    receipt: CHECK_TEMP + checkDay(at) + '.r.' + hash(body.id.toLowerCase()),
    quota: CHECK_TEMP + day + '.b.' + rate,
    day: CHECK_TEMP + day + '.global',
    cutoff: CHECK_TEMP + checkDay(now - CHECK_MAX_AGE_MS - CHECK_SKEW_MS) + '.',
  };
}

async function plagiarismCounter(body, headers, db, now) {
  if (body.ev === 'check-count') return [200, { n: await db.checkTotal() }];
  const secret = process.env.CHECK_RATE_KEY || process.env.ADMIN_TOKEN || (!process.env.YDB_DATABASE && checkLocalSecret);
  if (!secret) return [503, { error: 'Счётчик пока не подключён.' }];
  const keys = checkKeys(body, now, secret);
  if (!keys) return [400, { error: 'Не удалось принять событие проверки.' }];
  const ua = headers['User-Agent'] || headers['user-agent'] || '';
  if (!ua || BIBOT(ua)) return [200, { n: await db.checkTotal(), recorded: false }];
  return [200, await db.checkRecord(keys)];
}

// Bound storage traffic per warm process, in addition to the persistent daily limits.
let checkIngressAt = 0, checkIngressTokens = 40;
function takeCheckIngress(now) {
  checkIngressTokens = Math.max(0, Math.min(40, checkIngressTokens + Math.max(0, now - checkIngressAt) * 0.015));
  checkIngressAt = now;
  if (checkIngressTokens < 1) return false;
  checkIngressTokens--;
  return true;
}
/** Сутки статистики СТО из хранилища: { n — работ, f — исправлено нарушений, k — по видам работ }. */
const parseDay = v => { try { const o = JSON.parse(v || '{}'); return { n: +o.n || 0, f: +o.f || 0, k: o.k && typeof o.k === 'object' ? o.k : {} }; } catch (e) { return { n: 0, f: 0, k: {} }; } };
/** Статистика СТО для админки: всего, сегодня и по дням за две недели. */
async function stoStats(db, now) {
  const dates = Array.from({length:14}, (_,i)=>new Date(now + MSK - (13-i) * 864e5).toISOString().slice(0,10));
  const keys=['sto.count','sto.fixed',...dates.map(d=>'sto.d.'+d)];
  const values=await db.getKvMany(keys);
  const days=dates.map(day=>({day,...parseDay(values.get('sto.d.'+day))}));
  const kinds=Object.create(null);
  for(const d of days)for(const [k,v] of Object.entries(d.k)){
    if(/^[a-z]{2,12}$/.test(k)&&Number.isSafeInteger(v)&&v>0)kinds[k]=(kinds[k]||0)+v;
  }
  return {total:+values.get('sto.count')||0,fixed:+values.get('sto.fixed')||0,today:days.at(-1),days,kinds};
}
let stoCache = null, stoPending = null;
async function getStoStats(db, now) {
  if(stoCache && now >= stoCache.at && now-stoCache.at < 120e3)return stoCache.v;
  if(!stoPending){
    stoPending=stoStats(db,now).then(v=>{
      stoCache={at:now,v};
      return v;
    }).catch(()=>stoCache?.v ?? null).finally(()=>{stoPending=null;});
  }
  return stoPending;
}
const HOUR = 3600e3, MSK = 3 * HOUR, KEEP_HOURS = 24 * 35;

function cors(origin) {
  return { 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token',
    'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0] };
}
const reply = (status, obj, head) => ({ statusCode: status, headers: { ...head, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) });
const sameSecret = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** Часы и границы суток по Москве. */
function clock(now) {
  const h = Math.floor(now / HOUR);
  const dayStart = Math.floor((now + MSK) / (24 * HOUR)) * 24 - 3;   // полночь по Москве, в часах от 1970
  return { h, dayStart, weekStart: h - 24 * 7 + 1, from48: h - 47, cut: now - ONLINE_MS };
}

/* ---------- расходы и бесплатные лимиты Yandex Cloud ----------
   Берутся из регулярной выгрузки детализации биллинга в бакет Object Storage (CSV раз в сутки).
   Переменные: BILLING_BUCKET — бакет, BILLING_PREFIX — папка выгрузки. Сервисному аккаунту нужна роль storage.viewer.
   Ответ кэшируется на 15 минут, чтобы не тратить запросы к хранилищу. */
const FREE = [   // бесплатный объём в месяц (yandex.cloud/ru/docs/billing/concepts/serverless-free-tier)
  { key: 'calls', label: 'Вызовы функций', service: /function/i, sku: /вызов|invocation|call/i, limit: 1e6, unit: 'вызовов' },
  { key: 'compute', label: 'Время работы функций', service: /function/i, sku: /время|execution|comput|гб.*ч|gb.*h/i, limit: 10, unit: 'ГБ×ч' },
  { key: 'ydbru', label: 'Запросы к базе YDB', service: /ydb|database/i, sku: /request|запрос/i, limit: 1e6, unit: 'RU' },
  { key: 'ydbgb', label: 'Данные в YDB', service: /ydb|database/i, sku: /хранен|storage|данн/i, limit: 1, unit: 'ГБ' },
];
function parseCsv(text, billing = false) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim());
  if (billing && (q || !['date', 'currency', 'cost'].every(k => head.includes(k)) || new Set(head).size !== head.length ||
       rows.some(r => r.some(Boolean) && r.length !== head.length))) {
    throw billingError('unavailable', 'Формат CSV детализации не распознан.');
  }
  return rows.filter(r => r.some(Boolean) && r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const billingError = (code, message) => Object.assign(new Error(message), { code });
function billingReadError(status) {
  if (status === 401 || status === 403) return billingError('unavailable', 'Сервисный аккаунт функции не может читать бакет. Проверьте право storage.viewer.');
  if (status === 404) return billingError('unavailable', 'Бакет или файл выгрузки не найден. Проверьте настройки экспорта.');
  return billingError('unavailable', 'Object Storage временно не отдал отчёт.');
}
const unescapeXml = s => s.replace(/&(amp|quot|apos|lt|gt);/g, (all, key) =>
  ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' })[key]);
async function billingText(url, headers, signal, maxBytes) {
  const r = await fetch(url, { headers, signal, redirect: 'error' });
  if (!r.ok) {
    void r.body?.cancel().catch(() => {});
    throw billingReadError(r.status);
  }
  if (!r.body || Number(r.headers.get('content-length')) > maxBytes) {
    void r.body?.cancel().catch(() => {});
    throw billingError('unavailable', 'Отчёт не получен или слишком большой.');
  }
  const reader = r.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let n = 0, text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      n += value.byteLength;
      if (n > maxBytes) throw billingError('unavailable', 'Отчёт слишком большой.');
      text += decoder.decode(value, { stream: true });
    }
  } finally { void reader.cancel().catch(() => {}); }
}

let usageCache = null;
let usageInFlight = null;
async function billingUsage(context, now) {
  const bucket = (process.env.BILLING_BUCKET || '').trim();
  const prefix = (process.env.BILLING_PREFIX || '').trim().replace(/^[/]+/, '');
  const folder = (process.env.BILLING_FOLDER_ID || '').trim();
  if (!bucket) return null;
  if(folder && !/^[a-z0-9]{10,40}$/.test(folder)) throw billingError('unavailable','Проверьте каталог отчёта.');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes('..')) {
    throw billingError('unavailable', 'Проверьте имя бакета выгрузки.');
  }
  const tok = context?.token?.access_token;
  if (typeof tok !== 'string' || !tok || /[\r\n]/.test(tok)) {
    throw billingError('unavailable', 'У функции не подключён сервисный аккаунт для чтения выгрузки.');
  }
  const month = new Date(now + MSK).toISOString().slice(0, 7);
  const scope = bucket + '\0' + prefix + '\0' + month + '\0' + folder;
  if (usageCache?.scope === scope && now >= usageCache.at && now - usageCache.at < 15 * 60e3) return usageCache.data;
  const left = context?.getRemainingTimeInMillis?.();
  const timeout = Number.isFinite(left) ? Math.min(6500, Math.floor(left - 1000)) : 6500;
  if (timeout <= 0) throw billingError('unavailable', 'Не хватило времени прочитать выгрузку.');
  const deadline = Date.now() + timeout;
  if (usageInFlight?.scope === scope) {
    const pending = usageInFlight;
    if (pending.deadline <= deadline) return pending.promise;
    // A caller with less time can stop waiting without aborting the shared read.
    let timer;
    try {
      return await Promise.race([
        pending.promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(billingError('unavailable', 'Не хватило времени прочитать выгрузку.')), timeout);
        })
      ]);
    } finally { clearTimeout(timer); }
  }
  const pending = { scope, deadline, promise: loadBillingUsage(bucket, prefix, folder, month, scope, now, tok, timeout) };
  usageInFlight = pending;
  try { return await pending.promise; }
  finally { if (usageInFlight === pending) usageInFlight = null; }
}

async function loadBillingUsage(bucket, prefix, folder, month, scope, now, tok, timeout) {
  const signal = AbortSignal.timeout(timeout);
  const headers = { Authorization: 'Bearer ' + tok };
  const base = 'https://storage.yandexcloud.net/' + bucket;
  const keys = new Set(), seen = new Set();
  let token = '';
  for (let page = 0; page < 10; page++) {
    const params = new URLSearchParams({ 'list-type': '2', 'encoding-type': 'url', prefix });
    if (token) params.set('continuation-token', token);
    const xml = await billingText(base + '?' + params, headers, signal, 3 * 1024 * 1024);
    if (!/<ListBucketResult\b/.test(xml)) throw billingError('unavailable', 'Object Storage вернул список неизвестного формата.');
    const encoded = /<EncodingType>url<\/EncodingType>/.test(xml);
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
      const raw = unescapeXml(m[1]);
      const k = encoded ? decodeURIComponent(raw) : raw;
      if (!k.startsWith(prefix) || !/\.csv$/i.test(k)) continue;
      const name = k.slice(prefix.length);
      if (name.includes(month) || name.includes(month.replace('-', ''))) keys.add(k);
    }
    const next = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
    if (!next && !/<IsTruncated>true<\/IsTruncated>/.test(xml)) break;
    token = next ? unescapeXml(next[1]) : '';
    if (!token || seen.has(token) || page === 9) throw billingError('unavailable', 'Список выгрузок неполный. Проверьте префикс экспорта.');
    seen.add(token);
  }
  const files = [...keys];
  const finish = data => { usageCache = { scope, at: now, data }; return data; };
  if (!files.length) return finish(null);
  if (files.length > 40) throw billingError('unavailable', 'Слишком много файлов текущего месяца. Укажите префикс одной регулярной выгрузки.');

  const groups = new Map(), currencies = new Set(), dateFiles = new Map();
  let cost = 0, last = '', matched = 0;
  async function readOne(k) {
    const parts = k.split('/');
    if (parts.some(p => p === '.' || p === '..')) throw billingError('unavailable', 'Не удалось прочитать имя объекта выгрузки.');
    const csv = await billingText(base + '/' + parts.map(encodeURIComponent).join('/'), headers, signal, 4 * 1024 * 1024);
    const rows = parseCsv(csv, true);
    for (const row of rows) {
      if(folder && !Object.hasOwn(row,'folder_id')) throw billingError('unavailable','В CSV нет идентификатора каталога.');
      if(folder && row.folder_id.trim() !== folder) continue;
      const date = row.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw billingError('unavailable', 'В выгрузке указана неверная дата строки.');
      if (!date.startsWith(month + '-')) continue;
      const previous = dateFiles.get(date);
      if (previous && previous !== k) throw billingError('unavailable', 'За один день найдено несколько файлов. Укажите префикс одной регулярной выгрузки.');
      dateFiles.set(date, k);
      const amount = row.cost.trim() ? Number(row.cost) : NaN;
      const quantity = row.pricing_quantity?.trim() ? Number(row.pricing_quantity) : NaN;
      if (!Number.isFinite(amount) || !['RUB', 'USD', 'KZT'].includes(row.currency)) {
        throw billingError('unavailable', 'В выгрузке не удалось проверить сумму или валюту.');
      }
      currencies.add(row.currency);
      matched++;
      if (date > last) last = date;
      const service = row.service_name || '', sku = row.sku_name || row.sku_id || '', unit = row.pricing_unit || '';
      const key = JSON.stringify([service, sku, unit]);
      const e = groups.get(key) || { service, sku, unit, quantity: 0, cost: 0 };
      if (!Number.isFinite(quantity)) e.quantity = null;
      else if (e.quantity !== null) e.quantity += quantity;
      e.cost += amount;
      groups.set(key, e);
      cost += amount;
    }
  }
  // Download with bounded parallelism and one deadline; any failed report makes the total unknowable.
  let cursor = 0;
  const reads = await Promise.allSettled(Array.from({ length: Math.min(4, files.length) }, async () => {
    while (cursor < files.length && !signal.aborted) await readOne(files[cursor++]);
  }));
  const failed = reads.find(r => r.status === 'rejected');
  if (failed) throw failed.reason;
  if (signal.aborted) throw billingError('unavailable', 'Не хватило времени прочитать выгрузку.');
  if (!matched) return finish(null);
  if (currencies.size !== 1) throw billingError('unavailable', 'Выгрузка содержит разные валюты; общий итог не рассчитан.');
  const list = [...groups.values()].sort((a, b) => b.cost - a.cost || (b.quantity ?? 0) - (a.quantity ?? 0));
  const free = FREE.map(f => {
    const rows = list.filter(e => f.service.test(e.service) && f.sku.test(e.sku));
    const normalize = e => {
      if(!Number.isFinite(e.quantity))return null;
      const unit=String(e.unit).toLowerCase().replace(/\s+/g,'');
      const m=unit.match(/^(1[km]\*)?(.+)$/);
      if(!m)return null;
      const u=m[2], scaled=m[1]==='1m*'?1e6:m[1]==='1k*'?1e3:1;
      if(f.key==='calls' && /^(invocation|calls?|requests?)$/.test(u)) return e.quantity*scaled;
      if(f.key==='ydbru' && /^(ru|request_units?)$/.test(u)) return e.quantity*scaled;
      if(f.key==='compute' && /^(gb|gbyte|gib)[*·](hour|h)$/.test(u)) return e.quantity*scaled;
      // The export uses GB-hours for YDB storage; it is not directly a GB meter.
      if(f.key==='ydbgb' && /^(gb|gbyte|gib)$/.test(u)) return e.quantity*scaled;
      return null;
    };
    const values=rows.map(normalize);
    const used=values.length && values.every(Number.isFinite) ? values.reduce((a,b)=>a+b,0) : null;
    return { key: f.key, label: f.label, unit: f.unit, limit: f.limit, used };
  });
  return finish({ month, currency: [...currencies][0], cost: Math.round(cost * 100) / 100, updated: last, files: files.length, free, skus: list.slice(0, 20) });
}

/** Логика поверх хранилища db: beat(row), stats(clock) → ответ, purge(hour). */
const REPO = 'skyface29/SAFU', WORKFLOWS = { 'ruz.yml': 'Обновить расписание', 'site.yml': 'Пересобрать сайт' };
let cfgCache = null;
async function getConfig(db, now) {
  if (cfgCache && now - cfgCache.at < 60e3) return cfgCache.v;      // раз в минуту на экземпляр — почти бесплатно
  let v = {};
  try { v = JSON.parse((await db.getKv('config')) || '{}'); } catch (e) { v = {}; }
  cfgCache = { at: now, v };
  return v;
}
function liveBanner(cfg, now) {
  const b = cfg && cfg.banner;
  return b && b.text && (!b.until || b.until > now) ? b : null;
}
const isAdmin = headers => {
  const token = process.env.ADMIN_TOKEN || '';
  return !!token && sameSecret(headers['X-Admin-Token'] || headers['x-admin-token'] || '', token);
};

/* ---------- устройство и сеть: только на сервере, по заголовкам запроса ---------- */
const BOT = /bot\/|\bbot\b|telegrambot|twitterbot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|vkshare|python|curl|wget|node-fetch|axios|go-http/i;
function device(ua, touch) {
  ua = String(ua || '');
  let os = 'другая';
  if (/iPhone|iPod/.test(ua)) os = 'iOS';
  else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch)) os = 'iPadOS';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'macOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  const kind = os === 'iPadOS' || /Tablet/i.test(ua) || (os === 'Android' && !/Mobile/.test(ua)) ? 'tablet'
    : os === 'iOS' || /Mobi|Android/.test(ua) ? 'phone' : 'desktop';
  const br = /YaBrowser|YaSearchBrowser/.test(ua) ? 'Яндекс Браузер' : /Edg[A-Z]?\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /SamsungBrowser/.test(ua) ? 'Samsung' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS|Chromium/.test(ua) ? 'Chrome'
    : /Safari/.test(ua) ? 'Safari' : 'другой';
  return kind + '|' + os + '|' + br;
}
function netPrint(ip, now) {
  if (!ip) return '';
  const day = new Date(now + MSK).toISOString().slice(0, 10);   // соль меняется в полночь по Москве
  const salt = crypto.createHmac('sha256', process.env.ADMIN_TOKEN || 'arktika-pulse').update('net|' + day).digest();
  return crypto.createHmac('sha256', salt).update(String(ip)).digest('hex').slice(0, 16);
}

async function handle(method, body, headers, db, now = Date.now(), context = null, ip = '') {
  if (method === 'POST' && isCheck(body)) return plagiarismCounter(body, headers, db, now);
  if (method === 'POST' && body && body.action) {                    // команды админки
    if (!isAdmin(headers)) return [403, { error: 'Нужен пароль администратора.' }];
    if (body.action === 'banner') {
      const text = String(body.text || '').trim().slice(0, 300);
      const kind = ['info', 'warn', 'ok'].includes(body.kind) ? body.kind : 'info';
      const sections = (Array.isArray(body.sections) ? body.sections : []).filter(x => /^[a-z]{2,20}$/.test(x)).slice(0, 10);
      const hours = Math.min(Math.max(+body.hours || 0, 0), 24 * 30);
      const cfg = await getConfig(db, now);
      cfg.banner = text ? { id: now.toString(36), text, kind, sections, until: hours ? now + hours * HOUR : 0, at: now } : null;
      await db.setKv('config', JSON.stringify(cfg));
      cfgCache = { at: now, v: cfg };
      return [200, { ok: true, banner: cfg.banner }];
    }
    if (body.action === 'dispatch') {
      const wf = String(body.workflow || '');
      if (!WORKFLOWS[wf]) return [400, { error: 'Неизвестное действие.' }];
      if (!process.env.GH_TOKEN) return [400, { error: 'Кнопки управления не подключены: задайте GH_TOKEN у функции.' }];
      const r = await fetch('https://api.github.com/repos/' + REPO + '/actions/workflows/' + wf + '/dispatches', { method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'arktika-pulse', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'main' }) });
      if (r.status !== 204) return [502, { error: 'GitHub ответил ' + r.status }];
      return [200, { ok: true, started: WORKFLOWS[wf] }];
    }
    return [400, { error: 'Неизвестная команда.' }];
  }
  if (method === 'POST' && body && (body.ev === 'sto' || body.ev === 'sto-count')) {   // статистика оформления по СТО
    const s = String(body.s || ''), ua = headers['User-Agent'] || headers['user-agent'] || '';
    const mday = new Date(now + MSK).toISOString().slice(0, 10);   // сутки по Москве
    let n = +(await db.getKv('sto.count')) || 0, fixed = +(await db.getKv('sto.fixed')) || 0;
    let today = parseDay(await db.getKv('sto.d.' + mday));
    if (body.ev === 'sto' && /^[\w-]{8,40}$/.test(s) && !BIBOT(ua)) {
      const day = new Date(now).toISOString().slice(0, 10), k = day + s;
      if (stoDay !== day) { stoDay = day; stoPer.clear(); }
      const c = (stoPer.get(k) || 0) + 1; stoPer.set(k, c);
      if (c <= 30) {   // с одного браузера — не больше 30 работ в сутки
        const f = Math.max(0, Math.min(2000, Math.round(+body.fixed || 0)));   // исправленных нарушений в одной работе
        n++; fixed += f; today.n++; today.f += f;
        const kind = /^[a-z]{2,12}$/.test(String(body.kind || '')) ? String(body.kind) : '';
        if (kind) today.k[kind] = (today.k[kind] || 0) + 1;
        await db.setKv('sto.count', String(n)); await db.setKv('sto.fixed', String(fixed)); await db.setKv('sto.d.' + mday, JSON.stringify(today));
      }
    }
    return [200, { n, fixed, today: { n: today.n, f: today.f } }];
  }
  if (method === 'POST') {
    const s = body && String(body.s || ''), p = body && String(body.p || '');
    if (!/^[\w-]{8,40}$/.test(s) || !/^[a-z]{2,20}$/.test(p)) return [400, { error: 'bad' }];
    const day = new Date(now).toISOString().slice(0, 10);
    if (day !== capDay) { capDay = day; capCount = 0; }
    const ua = headers['User-Agent'] || headers['user-agent'] || '';
    if (BOT.test(ua)) return [200, {}];                                // роботов не считаем
    const d = device(ua, body.m === 1), n = netPrint(ip, now);
    if (++capCount <= DAILY_CAP) await db.beat({ h: Math.floor(now / HOUR), p, s, t: now, d, n });   // сверх лимита молча не пишем
    const b = liveBanner(await getConfig(db, now), now);
    return [200, b && (!b.sections.length || b.sections.includes(p)) ? { b: { id: b.id, text: b.text, kind: b.kind } } : {}];
  }
  if (method === 'GET') {
    if (!isAdmin(headers)) return [403, { error: 'Нужен пароль администратора.' }];
    const c = clock(now);
    const stoP = getStoStats(db, now);
    const res = await db.stats(c);
    if (Math.random() < 0.05) db.purge(c.h - KEEP_HOURS).catch(() => {});   // изредка чистим старое
    let usage = null, usageError = null, usageStatus = 'not_configured';
    if ((process.env.BILLING_BUCKET || '').trim()) {
      try {
        usage = await billingUsage(context, now);
        usageStatus = usage ? 'ready' : 'not_ready';
      } catch (e) {
        usageStatus = 'unavailable';
        usageError = e?.code === 'unavailable' ? e.message : 'Не удалось прочитать выгрузку из Object Storage.';
      }
    }
    const cfg = await getConfig(db, now);
    const sto = await stoP;
    return [200, { now, ...res, usage, usageError, usageStatus, banner: liveBanner(cfg, now), sto,
      can: { dispatch: !!process.env.GH_TOKEN, billing: !!(process.env.BILLING_BUCKET || '').trim() } }];
  }
  return [405, { error: 'Метод не поддерживается.' }];
}

/* ---------- в памяти (только для проверки у себя) ---------- */
function memoryDb() {
  const rows = new Map(), kv = new Map(); let checkCleanupAt = '';   // "h|p|s" → {h,p,s,t}
  const distinct = (filter, key) => { const m = new Map(); for (const r of rows.values()) if (filter(r)) { const k = key(r); if (!m.has(k.g)) m.set(k.g, new Set()); m.get(k.g).add(k.v); } return m; };
  return {
    async beat(r) { rows.set(r.h + '|' + r.p + '|' + r.s, r); },
    async stats(c) {
      const by = (filter) => { const m = distinct(filter, r => ({ g: r.p, v: r.s })); const o = {}; for (const [p, set] of m) o[p] = set.size; return o; };
      const all = (filter) => new Set([...rows.values()].filter(filter).map(r => r.s)).size;
      const on = r => r.h >= c.h - 1 && r.t > c.cut, day = r => r.h >= c.dayStart, week = r => r.h >= c.weekStart;
      const nets = f => new Set([...rows.values()].filter(r => f(r) && r.n).map(r => r.n)).size;
      const hourly = [], hourlyTotal = [], devices = {};
      for (const [k, set] of distinct(r => r.h >= c.from48, r => ({ g: r.h + '|' + r.p, v: r.s }))) { const [h, p] = k.split('|'); hourly.push({ h: +h, p, n: set.size }); }
      for (const [h, set] of distinct(r => r.h >= c.from48, r => ({ g: r.h, v: r.s }))) hourlyTotal.push({ h: +h, n: set.size });
      for (const [d, set] of distinct(r => day(r) && r.d, r => ({ g: r.d, v: r.s }))) devices[d] = set.size;
      return { online: by(on), onlineTotal: all(on), today: by(day), todayTotal: all(day), weekTotal: all(week), hourly, hourlyTotal,
        devices, onlineNets: nets(on), todayNets: nets(day) };
    },
    async purge(h) { for (const [k, r] of rows) if (r.h < h) rows.delete(k); },
    async checkTotal() { return checkCount(kv.get(CHECK_TOTAL)); },
    async checkRecord(keys) {
      let n = checkCount(kv.get(CHECK_TOTAL));
      const b = checkCount(kv.get(keys.quota)), day = checkCount(kv.get(keys.day));
      if (kv.has(keys.receipt) || b >= CHECK_BROWSER_DAY || day >= CHECK_GLOBAL_DAY) return { n, recorded: false };
      if (n >= Number.MAX_SAFE_INTEGER) throw new Error('check total is out of range');
      kv.set(CHECK_TOTAL, String(++n));
      kv.set(keys.receipt, '1');
      kv.set(keys.quota, String(b + 1));
      kv.set(keys.day, String(day + 1));
      if (checkCleanupAt !== keys.cutoff) {
        checkCleanupAt = keys.cutoff;
        for (const k of kv.keys()) if (k.startsWith(CHECK_TEMP) && k < keys.cutoff) kv.delete(k);
      }
      return { n, recorded: true };
    },
    async getKvMany(keys) { return new Map(keys.map(k=>[k,kv.get(k)])); },
    async getKv(k) { return kv.get(k) || null; },
    async setKv(k, v) { kv.set(k, v); },
  };
}

/* ---------- YDB ---------- */
let ydb = null, slow = null;
const SLOW_MS = 10 * 60e3;
// The SDK executes a table query as one serializable read/write transaction (AUTO_TX).
// Parallel invocations therefore cannot both admit a duplicate or overwrite an increment.
const CHECK_WRITE_YQL = `
DECLARE $total AS Utf8; DECLARE $day AS Utf8;
DECLARE $quota AS Utf8; DECLARE $receipt AS Utf8;
DECLARE $browserLimit AS Uint64; DECLARE $dayLimit AS Uint64;
$t = (SELECT COALESCE(MAX(CAST(v AS Uint64)), 0ul) AS n FROM admin_kv WHERE k = $total);
$d = (SELECT COALESCE(MAX(CAST(v AS Uint64)), 0ul) AS n FROM admin_kv WHERE k = $day);
$b = (SELECT COALESCE(MAX(CAST(v AS Uint64)), 0ul) AS n FROM admin_kv WHERE k = $quota);
$r = (SELECT COUNT(*) AS n FROM admin_kv WHERE k = $receipt);
$before = (SELECT t.n AS n, d.n AS dn, b.n AS bn,
  (b.n < $browserLimit AND d.n < $dayLimit AND r.n = 0ul AND t.n < 9007199254740991ul) AS recorded
FROM $t AS t CROSS JOIN $d AS d CROSS JOIN $b AS b CROSS JOIN $r AS r);
$next = (SELECT n + IF(recorded, 1ul, 0ul) AS n, dn + 1ul AS dn, bn + 1ul AS bn, recorded FROM $before);
$changes = (
    SELECT $total AS k, CAST(n AS Utf8) AS v FROM $next WHERE recorded
    UNION ALL SELECT $day AS k, CAST(dn AS Utf8) AS v FROM $next WHERE recorded
    UNION ALL SELECT $quota AS k, CAST(bn AS Utf8) AS v FROM $next WHERE recorded
    UNION ALL SELECT $receipt AS k, "1"u AS v FROM $next WHERE recorded);
SELECT n, recorded FROM $next;
UPSERT INTO admin_kv (k, v) SELECT k, v FROM $changes;
`;
let lastCheckCutoff = '';
function ydbDb(context) {
  const { Driver, TokenAuthService, getCredentialsFromEnv, TypedValues, TypedData, Types, TableDescription, AlterTableDescription, Column } = require('ydb-sdk');
  const tok = context && context.token && context.token.access_token;
  if (!ydb || (tok && tok !== ydb.tok)) {
    if (ydb) ydb.driver.destroy().catch(() => {});
    const driver = new Driver({ endpoint: process.env.YDB_ENDPOINT || 'grpcs://ydb.serverless.yandexcloud.net:2135', database: process.env.YDB_DATABASE,
      authService: tok ? new TokenAuthService(tok) : getCredentialsFromEnv() });
    const ready = Promise.race([(async () => {
      if (!(await driver.ready(5000))) throw new Error('YDB не отвечает');
      await driver.tableClient.withSession(async s => {
        try { await s.describeTable('admin_kv'); } catch (e) {
          await s.createTable('admin_kv', new TableDescription()
            .withColumns(new Column('k', Types.optional(Types.UTF8)), new Column('v', Types.optional(Types.UTF8))).withPrimaryKeys('k'));
        }
        try { await s.describeTable('pulse'); } catch (e) {
          await s.createTable('pulse', new TableDescription()
            .withColumns(new Column('h', Types.optional(Types.UINT32)), new Column('p', Types.optional(Types.UTF8)),
              new Column('s', Types.optional(Types.UTF8)), new Column('t', Types.optional(Types.UINT64)),
              new Column('d', Types.optional(Types.UTF8)), new Column('n', Types.optional(Types.UTF8)))
            .withPrimaryKeys('h', 'p', 's'));
        }
        // таблица из прошлой версии — дописываем столбцы устройства и сети (один раз)
        const have = new Set(((await s.describeTable('pulse')).columns || []).map(c => c.name));
        const add = ['d', 'n'].filter(c => !have.has(c));
        if (add.length) {
          const alter = new AlterTableDescription();
          alter.addColumns = add.map(c => new Column(c, Types.optional(Types.UTF8)));
          await s.alterTable('pulse', alter);
        }
      });
      return driver;
    })(), new Promise((_, rej) => setTimeout(() => rej(new Error('YDB не отвечает')), 8000))]);
    ydb = { driver, tok, ready };
    ready.catch(() => { if (ydb && ydb.driver === driver) { ydb = null; driver.destroy().catch(() => {}); } });
  }
  const U = TypedValues.utf8, H = TypedValues.uint32, T = TypedValues.uint64;
  const q = async (text, params) => {
    const d = await ydb.ready;
    return d.tableClient.withSessionRetry(async s => {
      const r = await s.executeQuery(text, params);
      return (r.resultSets || []).map(rs => TypedData.createNativeObjects(rs).map(o => ({ ...o })));
    });
  };
  const toObj = rows => { const o = {}; for (const r of rows || []) o[r.p] = Number(r.n); return o; };
  return {
    async beat(r) {
      await q('DECLARE $h AS Uint32; DECLARE $p AS Utf8; DECLARE $s AS Utf8; DECLARE $t AS Uint64; DECLARE $d AS Utf8; DECLARE $n AS Utf8;' +
        ' UPSERT INTO pulse (h, p, s, t, d, n) VALUES ($h, $p, $s, $t, $d, $n);',
        { $h: H(r.h), $p: U(r.p), $s: U(r.s), $t: T(r.t), $d: U(r.d || ''), $n: U(r.n || '') });
    },
    async stats(c) {
      const one = rows => Number(((rows || [])[0] || {}).n || 0);
      // «Сейчас», «сегодня» и текущий час — каждый раз (график живой); неделя, прошлые часы, устройства и сети читают
      // много строк, поэтому не чаще раза в 10 минут.
      const [onBy, onAll, onNets, dayBy, dayAll, hourBy, hourAll] = await q([
          'DECLARE $h AS Uint32; DECLARE $cut AS Uint64; DECLARE $day AS Uint32;',
          'SELECT p, COUNT(DISTINCT s) AS n FROM pulse WHERE h >= $h - 1 AND t > $cut GROUP BY p;',
          'SELECT COUNT(DISTINCT s) AS n FROM pulse WHERE h >= $h - 1 AND t > $cut;',
          'SELECT COUNT(DISTINCT n) AS n FROM pulse WHERE h >= $h - 1 AND t > $cut AND n IS NOT NULL AND n != ""u;',
          'SELECT p, COUNT(DISTINCT s) AS n FROM pulse WHERE h >= $day GROUP BY p;',
          'SELECT COUNT(DISTINCT s) AS n FROM pulse WHERE h >= $day;',
          'SELECT p, COUNT(*) AS n FROM pulse WHERE h = $h GROUP BY p;',
          'SELECT COUNT(DISTINCT s) AS n FROM pulse WHERE h = $h;'].join('\n'),
        { $h: H(c.h), $cut: T(c.cut), $day: H(c.dayStart) });
      if (!slow || Date.now() - slow.at > SLOW_MS) {
        const [weekAll, hourly, hourlyTotal, devices, dayNets] = await q([
          'DECLARE $week AS Uint32; DECLARE $from AS Uint32; DECLARE $day AS Uint32;',
          'SELECT COUNT(DISTINCT s) AS n FROM pulse WHERE h >= $week;',
          'SELECT h, p, COUNT(*) AS n FROM pulse WHERE h >= $from GROUP BY h, p ORDER BY h LIMIT 1000;',
          'SELECT h, COUNT(DISTINCT s) AS n FROM pulse WHERE h >= $from GROUP BY h ORDER BY h LIMIT 100;',
          'SELECT d, COUNT(DISTINCT s) AS n FROM pulse WHERE h >= $day AND d IS NOT NULL AND d != ""u GROUP BY d LIMIT 200;',
          'SELECT COUNT(DISTINCT n) AS n FROM pulse WHERE h >= $day AND n IS NOT NULL AND n != ""u;'].join('\n'),
          { $week: H(c.weekStart), $from: H(c.from48), $day: H(c.dayStart) });
        const dev = {}; for (const r of devices || []) dev[r.d] = Number(r.n);
        slow = { at: Date.now(), weekTotal: one(weekAll), hourly: (hourly || []).map(r => ({ h: Number(r.h), p: r.p, n: Number(r.n) })),
          hourlyTotal: (hourlyTotal || []).map(r => ({ h: Number(r.h), n: Number(r.n) })), devices: dev, todayNets: one(dayNets) };
      }
      // текущий час подставляем свежий поверх закэшированного графика
      const hourly = slow.hourly.filter(r => r.h !== c.h).concat((hourBy || []).map(r => ({ h: c.h, p: r.p, n: Number(r.n) })));
      const hourlyTotal = slow.hourlyTotal.filter(r => r.h !== c.h).concat([{ h: c.h, n: one(hourAll) }]);
      const todayTotal = one(dayAll);
      return { online: toObj(onBy), onlineTotal: one(onAll), onlineNets: one(onNets), today: toObj(dayBy), todayTotal,
        weekTotal: Math.max(slow.weekTotal, todayTotal), hourly, hourlyTotal, devices: slow.devices, todayNets: slow.todayNets,
        slowAt: slow.at };
    },
    async purge(h) { await q('DECLARE $h AS Uint32; DELETE FROM pulse WHERE h < $h;', { $h: H(h) }); },
    async checkTotal() {
      const [rows] = await q('DECLARE $k AS Utf8; SELECT v FROM admin_kv WHERE k = $k;', { $k: U(CHECK_TOTAL) });
      return checkCount(rows?.[0]?.v);
    },
    async checkRecord(keys) {
      const [rows] = await q(CHECK_WRITE_YQL, { $total: U(CHECK_TOTAL), $day: U(keys.day), $quota: U(keys.quota), $receipt: U(keys.receipt),
        $browserLimit: T(CHECK_BROWSER_DAY), $dayLimit: T(CHECK_GLOBAL_DAY) });
      const value = Number(rows?.[0]?.n);
      if (!Number.isSafeInteger(value) || value < 0 || typeof rows?.[0]?.recorded !== 'boolean') throw new Error('check counter query response is invalid');
      if (rows[0].recorded && lastCheckCutoff !== keys.cutoff) {
        lastCheckCutoff = keys.cutoff;
        try {
          await q('DECLARE $lo AS Utf8; DECLARE $hi AS Utf8; DELETE FROM admin_kv WHERE k >= $lo AND k < $hi;',
            { $lo: U(CHECK_TEMP), $hi: U(keys.cutoff) });
        } catch { if (lastCheckCutoff === keys.cutoff) lastCheckCutoff = ''; }
      }
      return { n: value, recorded: rows[0].recorded };
    },
    async getKvMany(keys) {
      if(!keys.length || keys.length>32)throw new Error('Invalid statistics key batch size');
      const names=keys.map((_,i)=>'$k'+i);
      const declarations=names.map(name=>'DECLARE '+name+' AS Utf8;').join(' ');
      const [rows]=await q(declarations+' SELECT k, v FROM admin_kv WHERE k IN ('+names.join(', ')+');',
        Object.fromEntries(names.map((name,i)=>[name,U(keys[i])])));
      return new Map((rows||[]).map(r=>[r.k,r.v]));
    },
    async getKv(k) { const [rows] = await q('DECLARE $k AS Utf8; SELECT v FROM admin_kv WHERE k = $k;', { $k: U(k) }); return rows && rows[0] ? rows[0].v : null; },
    async setKv(k, v) { await q('DECLARE $k AS Utf8; DECLARE $v AS Utf8; UPSERT INTO admin_kv (k, v) VALUES ($k, $v);', { $k: U(k), $v: U(v) }); },
  };
}

let mem = null;
process.on('unhandledRejection', e => console.error('unhandled', e && e.message));
module.exports.handler = async (event, context) => {
  const h = event.headers || {};
  const head = cors(h.Origin || h.origin || '');
  const method = event.httpMethod || 'GET';
  if (method === 'OPTIONS') return { statusCode: 204, headers: head, body: '' };
  let body = event.body || '';
  if (event.isBase64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
  if (body.length > 2000) return reply(413, { error: 'big' }, head);
  try { body = body ? JSON.parse(body) : {}; } catch (e) { return reply(400, { error: 'bad' }, head); }
  try {
    const now = Date.now();
    const browserOrigin = h.Origin || h.origin || '';
    if (method === 'POST' && isCheck(body)) {
      if (!process.env.YDB_DATABASE && context?.functionName) return reply(503, { error: 'Счётчик пока не подключён.' }, head);
      if (browserOrigin && !ORIGINS.includes(browserOrigin)) return reply(403, { error: 'Недопустимый источник.' }, head);
      if (!takeCheckIngress(now)) return reply(429, { error: 'Слишком много запросов.' }, head);
    }
    const db = process.env.YDB_DATABASE ? ydbDb(context) : (mem = mem || memoryDb());
    const ip = (event.requestContext && event.requestContext.identity && event.requestContext.identity.sourceIp)
      || String(h['X-Forwarded-For'] || h['x-forwarded-for'] || '').split(',')[0].trim();
    const [status, obj] = await handle(method, body, h, db, now, context, ip);
    return reply(status, obj || {}, head);
  } catch (e) {
    console.error('pulse', e && e.message);
    return reply(500, { error: 'Статистика сейчас недоступна.' }, head);
  }
};
module.exports._test = { CHECK_TOTAL, CHECK_GLOBAL_DAY, CHECK_BROWSER_DAY, checkKeys, handle, memoryDb, clock, parseCsv, billingUsage, device, netPrint, resetSto: () => { stoCache = null; stoPending = null; stoDay = ''; stoPer.clear(); } };
