// Cloudflare Worker — тот же помощник страницы arktika-app.ru/antiplagiat/, что и yandex.js, на случай,
// если функция Yandex недоступна. GET ?url=… → тело страницы как есть; POST — только поиск КиберЛенинки.
// Ничего не хранит. Воркеры Cloudflare и так не достают до внутренних сетей; дополнительно запрещены
// IP-адреса вместо имён, нестандартные порты и служебные имена.
const ORIGINS = ['https://arktika-app.ru', 'https://www.arktika-app.ru', 'http://localhost:8790'];
const POST_OK = ['https://cyberleninka.ru/api/search'];
const MAX = 2500000;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

function cors(origin) {
  const h = { 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Expose-Headers': 'X-Status, X-Final-Url', 'Access-Control-Max-Age': '86400' };
  // чужим сайтам — адрес своего сайта: браузер увидит несовпадение и не отдаст им ответ
  // (без этого заголовка Yandex сам подставляет «*», то есть «можно всем»)
  h['Access-Control-Allow-Origin'] = ORIGINS.includes(origin) ? origin : ORIGINS[0];
  return h;
}
const json = (status, obj, head) => new Response(JSON.stringify(obj), { status, headers: { ...head, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

function allowed(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if (u.href.length > 4096 || !/^https?:$/.test(u.protocol) || u.port || u.username || u.password) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.') || /^[\d.]+$/.test(host)) return null;  // имя, а не IP-адрес
  if (/(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host)) return null;
  return u;
}

async function grab(url, init) {
  const signal = AbortSignal.timeout(12000);
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    const u = allowed(current);
    if (!u) throw Object.assign(new Error('адрес не разрешён'), { code: 400 });
    const r = await fetch(u.href, { ...init, redirect: 'manual', signal });
    const loc = r.headers.get('location');
    if ([301, 302, 303, 307, 308].includes(r.status) && loc) {
      void r.body?.cancel().catch(() => {});
      const next = new URL(loc, u);
      if (init.method === 'POST' && [307, 308].includes(r.status) && !POST_OK.includes(next.href)) throw Object.assign(new Error('переадресация отправки не разрешена'), { code: 403 });
      if (u.protocol === 'https:' && next.protocol !== 'https:') throw Object.assign(new Error('небезопасная переадресация'), { code: 403 });
      current = next.href;
      if (r.status === 303 || (init.method === 'POST' && (r.status === 301 || r.status === 302))) init = { ...init, method: 'GET', body: undefined };
      continue;
    }
    return { r, url: u.href };
  }
  throw Object.assign(new Error('слишком много переадресаций'), { code: 502 });
}

async function readCapped(r, max = MAX) {
  if (!r.body) return new Uint8Array(0);
  const reader = r.body.getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(0, max - size);
    chunks.push(part);
    size += part.length;
    if (size >= max) { try { await reader.cancel(); } catch (e) { /* уже закрыто */ } break; }
  }
  const out = new Uint8Array(size);
  let pos = 0;
  for (const c of chunks) { const part = c.subarray(0, out.length - pos); out.set(part, pos); pos += part.length; if (pos >= out.length) break; }
  return out;
}

export default {
  async fetch(request) {
    const head = cors(request.headers.get('Origin') || '');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: head });
    const url = new URL(request.url).searchParams.get('url');
    if (!url) return json(200, { ok: true, service: 'antiplagiat' }, head);
    let init = { method: 'GET', headers: { 'User-Agent': UA, 'Accept-Language': 'ru,en;q=0.8',
      'Accept': 'text/html,application/xhtml+xml,application/json,application/pdf;q=0.9,*/*;q=0.5' } };
    if (request.method === 'POST') {
      if (!POST_OK.includes(url)) return json(403, { error: 'сюда отправлять нельзя' }, head);
      if (Number(request.headers.get('Content-Length')) > 10000) return json(413, { error: 'слишком большой запрос' }, head);
      let bytes;
      try { bytes = await readCapped(request, 10001); } catch { return json(400, { error: 'запрос не прочитан' }, head); }
      if (bytes.length > 10000) return json(413, { error: 'слишком большой запрос' }, head);
      const body = new TextDecoder().decode(bytes);
      init = { method: 'POST', body, headers: { ...init.headers, 'Content-Type': 'application/json' } };
    } else if (request.method !== 'GET') return json(405, { error: 'метод не поддерживается' }, head);
    try {
      const { r, url: finalUrl } = await grab(url, init);
      const body = await readCapped(r);
      return new Response(body, { status: 200, headers: { ...head, 'Content-Type': r.headers.get('content-type') || 'application/octet-stream',
        'Content-Disposition': 'attachment', 'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Status': String(r.status), 'X-Final-Url': finalUrl, 'Cache-Control': 'no-store' } });
    } catch (e) {
      return json(Number.isInteger(e.code) ? e.code : 502, { error: Number.isInteger(e.code) ? e.message : 'страница не ответила' }, head);
    }
  },
};
