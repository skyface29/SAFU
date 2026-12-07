/* Адрес функции статистики (stats-api/pulse.js). У себя: python3 antiplagiat/site_dev.py, пароль — local. */
const PULSE_DEFAULT = 'https://functions.yandexcloud.net/d4e43red8p3b1m9jftnf';
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const PULSE = LOCAL ? '/pulse' : PULSE_DEFAULT;
const REPO = 'skyface29/SAFU';
const SERVICES = [   // свои сервисы: что проверяем из браузера
  {name: 'Сайт arktika-app.ru', about: 'GitHub Pages', url: '../'},
  {name: 'Отметки · вход', about: 'функция Yandex Cloud', url: 'https://functions.yandexcloud.net/d4e8m5ak49b1ggo0cbkh', opaque: true},
  {name: 'Антиплагиат · помощник', about: 'функция Yandex Cloud', url: 'https://functions.yandexcloud.net/d4er34jsfe1f9gqu4vg8', opaque: true},
  {name: 'Статус САФУ · проверка', about: 'Cloudflare Worker, раз в 5 минут', url: 'https://safu-status.zarubin-kirillcka.workers.dev/status.json', safu: true},
];
const SECTIONS = ['main', 'raspisanie', 'otmetki', 'antiplagiat'];   // всегда в списке, даже если сегодня там пусто
const NAMES = {main: 'Дневник разработки', raspisanie: 'Расписание', otmetki: 'Отметки', antiplagiat: 'Антиплагиат', spravka: 'Справочник', status: 'Статус'};
const COLORS = {main: '#f472b6', raspisanie: '#60a5fa', otmetki: '#3ecf8e', antiplagiat: '#a78bfa', spravka: '#f5b94a', status: '#ff6b6b'};
const KIND_COLORS = {info: '#5aa0ff', warn: '#f6c25b', ok: '#46e0a6'};
const BUILD_ORDER = ['Сайт', 'Расписание РУЗ', 'Build IPA', 'Build macOS', 'Build Windows', 'App Store (TestFlight)', 'Пост в Telegram'];
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const fmt = n => Math.round(n).toLocaleString('ru-RU');
const githubRepoLink = value => {
  try {
    const url = new URL(value);
    if(url.origin === 'https://github.com' && !url.username && !url.password &&
      url.pathname.startsWith('/' + REPO + '/')) return url.href;
  } catch {}
  return 'https://github.com/' + REPO;
};
const ago = t => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 90 ? 'только что' : s < 3600 ? Math.round(s / 60) + ' мин назад' : s < 86400 ? Math.round(s / 3600) + ' ч назад' : Math.round(s / 86400) + ' дн назад'; };
const span = t => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 3600 ? Math.max(1, Math.round(s / 60)) + ' мин' : s < 86400 ? Math.round(s / 3600) + ' ч' : Math.round(s / 86400) + ' дн'; };
// Drop the old persisted credential. The new one lives only in this page's memory.
try { localStorage.removeItem('arktika.admin'); } catch (e) {}
let session = null;
const makeSession = token => ({token, controller: new AbortController()});
let timer = 0, side = 0, can = {}, last = null, lastOk = 0;
const EVERY = 30;   // секунд между обновлениями «сейчас на сайте»

function tick(){ $('clock').textContent = new Date().toLocaleString('ru-RU', {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit'}); }
tick(); setInterval(tick, 1000);
function toast(msg){ const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 3400); }
const metric = n => Number.isFinite(n) && n >= 0 ? fmt(n) : '—';
const healthTime = new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
let loadFailed = false;
function updateHealth() {
  const box = $('dataHealth');
  if(!lastOk || !last){
    box.dataset.state = 'none'; box.textContent = 'Нет полученных данных'; return;
  }
  const age = Math.max(0, Date.now() - lastOk, Date.now() - last.now);
  const stale = loadFailed || age > 65e3;
  box.dataset.state = stale ? 'stale' : 'fresh';
  box.textContent = (stale ? 'Последние данные' : 'Данные свежие') + ' · ' + healthTime.format(last.now) + ' МСК';
}
function paintMetric(el, to){
  // Never animate from a fabricated zero or ask the reader to wait for the real value.
  el.textContent = metric(to);
}
async function api(method, body, active = session){
  if(!active || session !== active) throw new DOMException('Сессия закрыта', 'AbortError');
  const headers = {'X-Admin-Token': active.token};
  if(body) headers['Content-Type'] = 'application/json';
  const r = await fetch(PULSE, {method, cache:'no-store', credentials:'omit', redirect:'error',
    referrerPolicy:'no-referrer', signal:active.controller.signal, headers, body: body ? JSON.stringify(body) : undefined});
  const d = await r.json().catch(() => ({}));
  if(session !== active) throw new DOMException('Сессия закрыта', 'AbortError');
  if(r.status === 401 || r.status === 403){ logout('Неверный пароль.'); throw new Error('нет доступа'); }
  if(!r.ok) throw new Error(d.error || 'сервер ответил ' + r.status);
  if(method==='GET' && (!Number.isFinite(d.now) || typeof d.online !== 'object' || !d.online)) {
    throw new Error('Вместо статистики сервер вернул другую страницу. Вход в Яндекс здесь не нужен.');
  }
  return d;
}

// The public STO totals endpoint is independent from the authenticated 14-day view.
async function fillStoFallback(active, snapshot) {
  const ctrl=new AbortController(), stop=()=>ctrl.abort();
  const timeout=setTimeout(stop,6000);
  active.controller.signal.addEventListener('abort',stop,{once:true});
  try {
    const response=await fetch(PULSE,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({ev:'sto-count'}),credentials:'omit',cache:'no-store',redirect:'error',
      referrerPolicy:'no-referrer',signal:ctrl.signal});
    if(!response.ok)return;
    const d=await response.json();
    const count=x=>Number.isSafeInteger(x)&&x>=0;
    if(session!==active||last!==snapshot||!count(d.n))return;
    snapshot.sto={total:d.n,fixed:count(d.fixed)?d.fixed:null,
      today:{n:count(d.today?.n)?d.today.n:null,f:count(d.today?.f)?d.today.f:null}};
    drawSto(snapshot.sto);
    $('overviewSto').textContent=metric(snapshot.sto.today.n);
  }catch{}finally{
    clearTimeout(timeout);
    active.controller.signal.removeEventListener('abort',stop);
  }
}
/* ---------- люди ---------- */
async function load(){
  const active = session;
  if(!active || active.loading) return;
  active.loading = true;
  clearTimeout(timer);
  $('refresh').disabled = true;
  if(!$('dash').classList.contains('hide') && !lastOk) $('dataHealth').textContent = 'Загружаю статистику…';
  try{
    const d = await api('GET', undefined, active);
    if(session !== active) return;
    showDash(); render(d);
    if(!Number.isFinite(d.sto?.total))void fillStoFallback(active,d);
    $('lamp').classList.remove('off'); $('lampText').textContent = 'на связи';
    $('onair').classList.remove('off'); $('onairText').textContent = 'в эфире'; lastOk = Date.now(); loadFailed = false; ticker(); $('copySnapshot').disabled = false;
  }catch(e){
    if(session !== active) return;
    $('lamp').classList.add('off'); $('lampText').textContent = 'нет связи';
    $('onair').classList.add('off'); $('onairText').textContent = 'нет связи';
    if($('dash').classList.contains('hide')) $('err').textContent = 'Не получилось: ' + e.message;
    else { loadFailed = true; updateHealth(); }
  }finally{
    active.loading = false;
    if(session===active) $('refresh').disabled = false;
  }
  if(session === active && document.visibilityState === 'visible') timer = setTimeout(load, EVERY * 1000);
}
function ticker(){   // «обновлено N с назад» и полоска до следующего обновления
  if(!lastOk) return;
  updateHealth();
  const s = Math.floor((Date.now() - lastOk) / 1000);
  $('upd').textContent = s < 3 ? 'обновлено только что' : 'обновлено ' + s + ' с назад';
  $('updBar').style.width = Math.min(100, 100 * s / EVERY) + '%';
}
setInterval(ticker, 1000);
function render(d){
  can = d.can || {}; last = d;
  const on = d.online || {}, day = d.today || {};
  paintMetric($('online'), d.onlineTotal); paintMetric($('today'), d.todayTotal); paintMetric($('week'), d.weekTotal);
  if(d.onlineNets != null) paintMetric($('netsNow'), d.onlineNets); else $('netsNow').textContent = '—';
  if(d.todayNets != null) paintMetric($('netsDay'), d.todayNets); else $('netsDay').textContent = '—';
  const online = d.onlineTotal;
  $('onlineWord').innerHTML = Number.isFinite(online)
    ? plural(online, 'браузер', 'браузера', 'браузеров') + ' на сайте<small>Активность за последние 6,5 минуты</small>'
    : 'Нет данных об активности<small>Окно: последние 6,5 минуты</small>';
  const secs = [...new Set([...SECTIONS, ...Object.keys(day), ...Object.keys(on)])];
  $('onlineBy').innerHTML = secs.map(p => '<span style="--c:' + (COLORS[p] || '#9ab') + '"' + (on[p] ? '' : ' class="zero"') + '><i></i>' + esc(NAMES[p] || p) + ' <b>' + fmt(on[p] || 0) + '</b></span>').join('');
  const dayTotal = Math.max(1, d.todayTotal || 0);
  $('secs').innerHTML = secs.sort((a, b) => (day[b] || 0) - (day[a] || 0)).map(p => { const n = on[p] || 0, t = day[p] || 0;
    return '<div class="sec" style="--c:' + (COLORS[p] || '#9ab') + '"><span class="nm"><i></i>' + esc(NAMES[p] || p) + '</span>' +
      '<span class="n now' + (n ? '' : ' z') + '" title="на сайте сейчас">' + fmt(n) + '<small>онлайн</small></span>' +
      '<span class="n" title="уникальных браузеров за сегодня">' + fmt(t) + '<small>за день</small></span>' +
      '<div class="bar"><span style="width:' + (100 * t / dayTotal).toFixed(1) + '%"></span></div></div>'; }).join('');
  drawDevices(d); drawChart(); drawLimits(d); drawBannerState(d.banner); drawSto(d.sto);
  $('navOnline').textContent = Number.isFinite(d.onlineTotal) ? fmt(d.onlineTotal) : '';
  $('overviewVisitors').textContent = metric(d.todayTotal);
  $('overviewSto').textContent = metric(d.sto?.today?.n);
  $('overviewCost').textContent = $('spent').textContent;
  $('overviewCostNote').textContent = Number.isFinite(d.usage?.cost) ? 'По выгрузке, до скидок' : $('limBadge').textContent;
  $('ctlNote').textContent = can.dispatch ? '' : 'Кнопки заработают, когда у функции будет задан GH_TOKEN (см. stats-api/README.md).';
  document.querySelectorAll('[data-wf]').forEach(b => b.disabled = !can.dispatch);
}
function plural(n, one, few, many){ n = Math.abs(n) % 100; const k = n % 10; return n > 10 && n < 20 ? many : k === 1 ? one : k >= 2 && k <= 4 ? few : many; }

/* ---------- устройства: тип, система и браузер определяет сервер по User-Agent ---------- */
const KINDS = [['phone', 'Телефоны', '#5ef2d0'], ['desktop', 'Компьютеры', '#5aa0ff'], ['tablet', 'Планшеты', '#8b7bff']];
function drawDevices(d){
  const dev = d.devices;
  if(!dev){ $('devNote').textContent = ''; $('devs').innerHTML = '<div class="muted">Функция статистики ещё старой версии — обновите arktika-pulse из stats-api/pulse.js, и здесь появятся настоящие данные об устройствах.</div>'; return; }
  const kinds = Object.create(null), oses = Object.create(null), brs = Object.create(null); let total = 0;
  for(const [k, n] of Object.entries(dev)){ if(!Number.isFinite(n) || n < 0)continue; const [kind, os, br] = k.split('|'); kinds[kind] = (kinds[kind] || 0) + n; oses[os] = (oses[os] || 0) + n; brs[br] = (brs[br] || 0) + n; total += n; }
  if(!total){ $('devNote').textContent = ''; $('devs').innerHTML = '<div class="muted">Сегодня пока никого не было (или данные начали собираться только что).</div>'; return; }
  $('devNote').textContent = fmt(total) + ' ' + plural(total, 'браузер', 'браузера', 'браузеров');
  const pct = n => Math.round(100 * n / total);
  const list = o => { const e = Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 5);
    return '<div class="dl">' + e.map(([k, n]) => '<div><span>' + esc(k) + '</span><span>' + pct(n) + '% · ' + fmt(n) + '</span><span class="b"><i style="width:' + pct(n) + '%"></i></span></div>').join('') + '</div>'; };
  $('devs').innerHTML = '<div class="split">' + KINDS.filter(([k]) => kinds[k]).map(([k, , c]) => '<span style="--c:' + c + ';flex-grow:' + kinds[k] + '"></span>').join('') + '</div>' +
    '<div class="dkinds">' + KINDS.map(([k, nm, c]) => '<div style="--c:' + c + '"><em>' + nm + '</em><b>' + pct(kinds[k] || 0) + '%</b><small>' + fmt(kinds[k] || 0) + '</small></div>').join('') + '</div>' +
    '<div class="dlists"><div><div class="sub">Система</div>' + list(oses) + '</div><div><div class="sub">Браузер</div>' + list(brs) + '</div></div>';
}

/* ---------- живой график по часам: наведение, выбор линий, текущий час обновляется каждые 30 секунд ---------- */
let range = 48, hidden = new Set(), drawn = false, hoverK = -1;
function chartData(){
  const d = last, hNow = Math.floor(d.now / 3600e3), hours = Array.from({length: range}, (_, k) => hNow - range + 1 + k), series = Object.create(null);
  for(const r of d.hourly || []) (series[r.p] = series[r.p] || {})[r.h] = r.n;
  const tot = {};
  if(d.hourlyTotal) for(const r of d.hourlyTotal) tot[r.h] = r.n;
  else for(const r of d.hourly || []) tot[r.h] = Math.max(tot[r.h] || 0, r.n);   // старая функция: без общего итога — берём самый большой раздел
  const ps = [...new Set([...SECTIONS.filter(p => series[p]), ...Object.keys(series)])];
  const lines = [{p: 'total', name: d.hourlyTotal ? 'Все разделы' : 'Максимум по разделу', c: '#7c9cff', v: hours.map(h => tot[h] || 0), total: true}]
    .concat(ps.map(p => ({p, name: NAMES[p] || p, c: COLORS[p] || '#9ab', v: hours.map(h => series[p][h] || 0)})));
  return {hours, lines};
}
function smooth(pts){   // монотонная кривая (без выбросов ниже нуля)
  if(pts.length < 2) return '';
  let s = 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
  for(let i = 0; i < pts.length - 1; i++){
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], dx = (x1 - x0) / 3;
    const m0 = i ? (y1 - pts[i - 1][1]) / 2 : y1 - y0, m1 = i < pts.length - 2 ? (pts[i + 2][1] - y0) / 2 : y1 - y0;
    const c0 = Math.sign(y1 - y0) === Math.sign(m0) || !i ? m0 : 0, c1 = Math.sign(y1 - y0) === Math.sign(m1) || i === pts.length - 2 ? m1 : 0;
    s += 'C' + (x0 + dx).toFixed(1) + ',' + (y0 + c0 / 3).toFixed(1) + ' ' + (x1 - dx).toFixed(1) + ',' + (y1 - c1 / 3).toFixed(1) + ' ' + x1.toFixed(1) + ',' + y1.toFixed(1);
  }
  return s;
}
function geo(){
  const svg = $('chart'), W = Math.max(280, svg.clientWidth), H = 280, L = 34, R = 14, T = 16, B = 26;
  const {hours, lines} = chartData(), vis = lines.filter(l => !hidden.has(l.p));
  const max = Math.max(4, ...vis.flatMap(l => l.v)), step = Math.max(1, Math.ceil(max / 4 / (max > 20 ? 5 : 1)) * (max > 20 ? 5 : 1)), top = step * 4;
  return {svg, W, H, L, R, T, B, hours, lines, vis, top, step, x: k => L + k / (hours.length - 1) * (W - L - R), y: v => T + (1 - v / top) * (H - T - B)};
}
function drawChart(){
  if(!last) return;
  const g = geo(), {W, H, L, R, T, B, hours, lines, vis, top, step, x, y} = g, n = hours.length;
  g.svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  let s = '<defs>' + lines.map((l, i) => '<linearGradient id="fill' + i + '" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="' + l.c + '" stop-opacity="' + (l.total ? .28 : .12) + '"/><stop offset="1" stop-color="' + l.c + '" stop-opacity="0"/></linearGradient>').join('') +
    '<filter id="glow" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>';
  for(let v = 0; v <= top; v += step) s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="rgba(148,163,184,' + (v ? .07 : .2) + ')"/><text x="' + (L - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end" fill="#6f7a8c" font-size="10.5" font-family="Onest,sans-serif">' + v + '</text>';
  hours.forEach((h, k) => { const t = new Date(h * 3600e3), hh = t.getHours();
    if(hh === 0) s += '<line x1="' + x(k) + '" x2="' + x(k) + '" y1="' + T + '" y2="' + (H - B) + '" stroke="rgba(148,163,184,.16)" stroke-dasharray="3 4"/><text x="' + (x(k) + 6) + '" y="' + (T + 10) + '" fill="#6f7a8c" font-size="10.5" font-family="Onest,sans-serif">' + t.toLocaleDateString('ru-RU', {day: 'numeric', month: 'short'}) + '</text>';
    if(hh % (range > 24 ? 6 : 3) === 0 && (W > 520 || hh % 12 === 0)) s += '<text x="' + x(k) + '" y="' + (H - 6) + '" text-anchor="middle" fill="#6f7a8c" font-size="10.5" font-family="Onest,sans-serif">' + String(hh).padStart(2, '0') + ':00</text>'; });
  lines.forEach((l, i) => { if(hidden.has(l.p)) return;
    const pts = l.v.map((v, k) => [x(k), y(v)]), path = smooth(pts);
    s += '<path d="' + path + 'L' + x(n - 1) + ',' + (H - B) + 'L' + L + ',' + (H - B) + 'Z" fill="url(#fill' + i + ')"/>';
    s += '<path class="ln" d="' + path + '" fill="none" stroke="' + l.c + '" stroke-width="' + (l.total ? 2.6 : 1.6) + '" stroke-linejoin="round" stroke-linecap="round"' + (l.total ? ' filter="url(#glow)"' : ' opacity=".9"') + '/>';
  });
  const tl = lines[0];
  if(!hidden.has('total')){
    const pk = tl.v.indexOf(Math.max(...tl.v));
    if(tl.v[pk] > 0) s += '<g><circle cx="' + x(pk) + '" cy="' + y(tl.v[pk]) + '" r="3.5" fill="#12151c" stroke="#7c9cff" stroke-width="2"/><text x="' + Math.min(W - R - 30, Math.max(L + 30, x(pk))) + '" y="' + (y(tl.v[pk]) - 10) + '" text-anchor="middle" fill="#9fe9ff" font-size="11" font-family="Onest,sans-serif">пик ' + tl.v[pk] + '</text></g>';
    s += '<circle class="nowdot" cx="' + x(n - 1) + '" cy="' + y(tl.v[n - 1]) + '" r="4" fill="#7c9cff"/><circle cx="' + x(n - 1) + '" cy="' + y(tl.v[n - 1]) + '" r="4" fill="#7c9cff"/>';
  }
  s += '<g id="hover" opacity="0"><line id="hx" y1="' + T + '" y2="' + (H - B) + '" stroke="rgba(148,163,184,.5)" stroke-dasharray="2 3"/><g id="hdots"></g></g>';
  s += '<rect id="hit" x="' + L + '" y="0" width="' + (W - L - R) + '" height="' + H + '" fill="transparent"/>';
  g.svg.innerHTML = s;
  if(!drawn && !matchMedia('(prefers-reduced-motion: reduce)').matches){ drawn = true;
    g.svg.querySelectorAll('.ln').forEach(p => { const len = p.getTotalLength(); p.style.strokeDasharray = len; p.style.strokeDashoffset = len; p.getBoundingClientRect(); p.style.transition = 'stroke-dashoffset 1.4s cubic-bezier(.16,1,.3,1)'; p.style.strokeDashoffset = 0; }); }
  const sumDay = tl.v.slice(-24).reduce((a, b) => a + b, 0), pkk = tl.v.indexOf(Math.max(...tl.v));
  $('cstats').innerHTML = '<span>в этот час<b>' + fmt(tl.v[n - 1]) + '</b></span><span>пик за ' + range + ' ч<b>' + fmt(tl.v[pkk]) + '</b>' + (tl.v[pkk] ? ' <span class="mono">в ' + String(new Date(hours[pkk] * 3600e3).getHours()).padStart(2, '0') + ':00</span>' : '') + '</span><span>в среднем<b>' + (sumDay / 24).toFixed(1) + '</b> в час за сутки</span>';
  $('legend').innerHTML = lines.map(l => '<button type="button" data-p="' + esc(l.p) + '" style="--c:' + l.c + '"' + (hidden.has(l.p) ? ' class="off"' : '') + ' aria-pressed="' + !hidden.has(l.p) + '"><i></i>' + esc(l.name) + '</button>').join('');
  if(hoverK >= 0) hover(hoverK);
}
function hover(k){
  const g = geo(), {hours, vis, x, y, W} = g, hg = $('hover'), tip = $('tip');
  if(k < 0 || !hg){ hoverK = -1; if(hg) hg.setAttribute('opacity', 0); tip.classList.remove('on'); return; }
  hoverK = k;
  hg.setAttribute('opacity', 1); $('hx').setAttribute('x1', x(k)); $('hx').setAttribute('x2', x(k));
  $('hdots').innerHTML = vis.map(l => '<circle cx="' + x(k) + '" cy="' + y(l.v[k]) + '" r="' + (l.total ? 4.5 : 3.5) + '" fill="' + l.c + '" stroke="#03060d" stroke-width="2"/>').join('');
  const t = new Date(hours[k] * 3600e3), hh = t.getHours(), isNow = k === hours.length - 1;
  tip.innerHTML = '<div class="t">' + t.toLocaleDateString('ru-RU', {weekday: 'short', day: 'numeric', month: 'short'}) + ' · ' + String(hh).padStart(2, '0') + ':00–' + String((hh + 1) % 24).padStart(2, '0') + ':00' + (isNow ? ' · идёт сейчас' : '') + '</div>' +
    vis.map(l => '<div' + (l.total ? ' class="tot"' : '') + ' style="--c:' + l.c + '"><i></i>' + esc(l.name) + '<b>' + fmt(l.v[k]) + '</b></div>').join('');
  tip.classList.add('on');
  const box = $('chartBox').clientWidth, tw = tip.offsetWidth, px = x(k) / W * box;
  tip.style.left = Math.max(0, Math.min(box - tw, px + (px > box / 2 ? -tw - 14 : 14))) + 'px'; tip.style.top = '8px';
}
$('chartBox').addEventListener('pointermove', e => { if(!last) return; const g = geo(), r = $('chart').getBoundingClientRect(), px = (e.clientX - r.left) / r.width * g.W;
  hover(Math.max(0, Math.min(g.hours.length - 1, Math.round((px - g.L) / (g.W - g.L - g.R) * (g.hours.length - 1))))); });
$('chartBox').addEventListener('pointerleave', () => hover(-1));
$('legend').addEventListener('click', e => { const b = e.target.closest('button'); if(!b) return; const p = b.dataset.p;
  if(hidden.has(p)) hidden.delete(p); else if(hidden.size < (last ? chartData().lines.length - 1 : 0)) hidden.add(p); drawChart(); });
$('range').addEventListener('click', e => { const b = e.target.closest('button'); if(!b) return; range = +b.dataset.h;
  $('range').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); hoverK = -1; drawChart(); });
new ResizeObserver(() => drawChart()).observe($('chartBox'));

/* ---------- деньги и лимиты ---------- */
function drawLimits(d){
  const u = d.usage;
  const help=$('billingHelp');
  if(!u || !Number.isFinite(u.cost)){
    $('spent').textContent = '—'; $('spent').className = 'spent'; $('gauges').replaceChildren(); $('skus').replaceChildren(); $('limDetails').classList.add('hide');
    const status = d.usageStatus || (d.usageError ? 'unavailable' : 'not_configured');
    const copy = {
      not_configured: ['Не подключено','Нужна регулярная выгрузка из биллинга в Object Storage. Вход в Яндекс не загрузит расходы сам.'],
      not_ready: ['Ждём данные','Выгрузка подключена, но отчёт за текущий месяц пока не появился.'],
      unavailable: ['Нет доступа к выгрузке','Проверь, что функция может читать закрытый бакет с отчётом. Остальные разделы работают отдельно.']
    }[status] || ['Нет данных','Подтверждённых данных о расходах пока нет.'];
    $('limBadge').textContent = copy[0]; $('limNote').textContent = copy[1]; help.hidden=false;
    return;
  }
  let currency;
  try { currency=new Intl.NumberFormat('ru-RU',{style:'currency',currency:u.currency || 'RUB'}); }
  catch { currency=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2}); }
  $('spent').textContent = currency.format(u.cost);
  $('spent').className = 'spent ' + (u.cost > 0 ? 'bad' : 'ok');
  $('limBadge').textContent='Отчёт получен';
  $('limNote').textContent=(u.updated ? 'Данные на ' + u.updated + '. ' : '') +
    'По выгрузке, не сумма к оплате. Обновляется не в реальном времени.';
  help.hidden=true;
  const n = v => v >= 1000 ? fmt(v) : (Math.round(v * 100) / 100).toLocaleString('ru-RU');
  $('gauges').innerHTML = (u.free || []).filter(f=>Number.isFinite(f.limit) && f.limit>0).map(f => { if(!Number.isFinite(f.used))return '<div class="g"><b>'+esc(f.label)+'</b><span class="muted">Нет данных в выгрузке</span></div>'; const pct = Math.max(0, Math.min(100, 100 * f.used / f.limit)), col = pct >= 90 ? 'var(--warn)' : pct >= 70 ? 'var(--gold)' : 'var(--a1)';
    return '<div class="g"><b>' + esc(f.label) + '</b><div class="track"><span style="width:' + pct + '%;background:' + col + ';box-shadow:0 0 10px ' + col + '"></span></div><div class="v"><span>' + n(f.used) + ' / ' + n(f.limit) + ' ' + esc(f.unit) + '</span><span>' + Math.round(pct) + '%</span></div></div>'; }).join('');
  const skus = u.skus || [];
  $('skus').innerHTML = '<tr><th>Сервис и услуга</th><th class="r">Объём</th><th class="r">Стоимость</th></tr>' + skus.map(e => '<tr><td>' + esc(e.service) + ' · ' + esc(e.sku) + '</td><td class="r">' + (Number.isFinite(e.quantity) ? (Math.round(e.quantity * 1000) / 1000).toLocaleString('ru-RU') + ' ' + esc(e.unit) : '—') + '</td><td class="r">' + esc(currency.format(e.cost)) + '</td></tr>').join('');
  $('limDetails').classList.toggle('hide', !skus.length);
}

/* ---------- сервисы ---------- */
async function probe(s){
  const t0 = performance.now(), ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 12000);
  try{
    const r = await fetch(s.url, {cache: 'no-store', signal: ctl.signal, mode: s.opaque ? 'no-cors' : 'cors'});
    const ms = Math.round(performance.now() - t0), unknown = r.type==='opaque', ok = !unknown && r.ok;
    return {ok, unknown, ms, data: s.safu && r.ok ? await r.json().catch(() => null) : null};
  }catch(e){ return {ok: false, ms: Math.round(performance.now() - t0)}; }
  finally{ clearTimeout(tm); }
}
function overviewServiceStatus(res, safu) {
  const at = Number(safu?.checked);
  const fresh = at > 0 && Date.now() - at <= 15 * 60e3;
  const remote = fresh && Array.isArray(safu.services) ? safu.services.filter(s => s && ['up','slow','down'].includes(s.state)) : [];
  const local = res.map((r, i) => (!SERVICES[i].safu && !r.unknown && r.ok) ? (r.ms > 3000 ? 'slow' : 'up') : null).filter(Boolean);
  const seen = [...local, ...remote.map(s => s.state)];
  const failures = seen.filter(s => s === 'down').length;
  const slow = seen.filter(s => s === 'slow').length;
  const status = failures ? failures + ' со сбоем' : slow ? slow + ' медленно' : seen.length ? 'Без сбоев' : '—';
  $('overviewServices').textContent = status;
  $('overviewServicesNote').textContent = seen.length
    ? 'Видно: ' + seen.length + (remote.length ? ' · САФУ и сайт' : ' · только сайт')
    : 'Нет свежей проверки';
}
async function services(){
  const active = session;
  if(!active)return;
  const res = await Promise.all(SERVICES.map(probe));
  if(session!==active)return;
  $('svcMine').innerHTML = SERVICES.map((s, i) => { const r = res[i], st = r.unknown ? 'slow' : !r.ok ? 'down' : r.ms > 3000 ? 'slow' : 'up';
    return '<div class="row"><span class="st ' + st + '"></span><span>' + esc(s.name) + '<small>' + esc(s.about) + '</small></span><span class="v">' + (r.unknown ? 'статус не виден' : r.ok ? r.ms + ' мс' : 'не отвечает') + '</span></div>'; }).join('');
  const safu = (res[SERVICES.findIndex(s => s.safu)] || {}).data;
  overviewServiceStatus(res, safu);
  if(safu && Array.isArray(safu.services)){
    const dayAgo = Date.now() - 86400e3, inc = Object.create(null);
    for(const x of safu.incidents || []) if((x.end || Date.now()) > dayAgo) inc[x.id] = (inc[x.id] || 0) + 1;
    $('svcSafu').innerHTML = safu.services.map(x => { const st = x.state === 'up' ? 'up' : x.state === 'slow' ? 'slow' : x.state === 'down' ? 'down' : '';
      const extra = (x.since ? (x.state === 'down' ? 'не работает ' : 'состояние ' ) + span(x.since) : '') + (inc[x.id] ? ' · сбоев за сутки: ' + inc[x.id] : '');
      return '<div class="row"><span class="st ' + st + '"></span><span>' + esc(x.name) + '<small>' + esc(x.about || '') + (extra ? ' · ' + extra : '') + '</small></span><span class="v">' + (['up','slow'].includes(x.state) && Number.isFinite(x.ms) ? fmt(x.ms) + ' мс' : esc(x.why || (x.state === 'down' ? 'не работает' : 'нет данных'))) + '</span></div>'; }).join('')
      + (safu.checked ? '<div class="muted" style="font-size:12px;margin-top:6px">проверено ' + ago(safu.checked) + '</div>' : '');
  } else $('svcSafu').innerHTML = '<div class="muted">Нет данных проверки САФУ.</div>';
  $('svcUpd').textContent = new Date().toLocaleTimeString('ru-RU');
}

/* ---------- сборки (открытые данные GitHub, без ключей) ---------- */
async function builds(){
  try{
    const gh = p => fetch('https://api.github.com/repos/' + REPO + p, {headers: {Accept: 'application/vnd.github+json'}}).then(r => r.ok ? r.json() : Promise.reject(new Error('GitHub ' + r.status)));
    const [runs, rel, ruz] = await Promise.all([gh('/actions/runs?per_page=50'), gh('/releases?per_page=30').catch(() => []), gh('/commits?sha=ruz-data&per_page=1').catch(() => [])]);
    const latest = Object.create(null);
    for(const r of runs.workflow_runs || []) if(!latest[r.name] && (r.head_branch === 'main' || r.event === 'schedule' || r.event === 'workflow_dispatch')) latest[r.name] = r;
    const pos = n => { const i = BUILD_ORDER.indexOf(n); return i < 0 ? 99 : i; };
    const names = Object.keys(latest).filter(n => !/stress/i.test(n)).sort((a, b) => pos(a) - pos(b));
    let html = names.slice(0, 7).map(n => { const r = latest[n], st = r.status !== 'completed' ? 'run' : r.conclusion === 'success' ? 'up' : r.conclusion === 'cancelled' || r.conclusion === 'skipped' ? '' : 'down';
      const word = r.status !== 'completed' ? 'идёт сейчас' : ({success: 'успешно', failure: 'ошибка', cancelled: 'отменено', skipped: 'пропущено', timed_out: 'не успело'})[r.conclusion] || r.conclusion;
      return '<div class="row"><span class="st ' + st + '"></span><span><a href="' + esc(githubRepoLink(r.html_url)) + '" target="_blank" rel="noopener">' + esc(n) + '</a><small>' + esc(word) + ' · ' + ago(Date.parse(r.updated_at)) + '</small></span><span class="v">#' + fmt(r.run_number) + '</span></div>'; }).join('');
    if(ruz[0]){ const t = Date.parse(ruz[0].commit.committer.date), old = Date.now() - t > 6 * 3600e3;
      html += '<div class="sub">Расписание</div><div class="row"><span class="st ' + (old ? 'slow' : 'up') + '"></span><span>Последняя копия из РУЗа<small>' + esc((ruz[0].commit.message || '').split('\n')[0].slice(0, 70)) + '</small></span><span class="v">' + ago(t) + '</span></div>'; }
    const pub = (rel || []).filter(r => !r.draft);
    const total = pub.reduce((s, r) => s + r.assets.reduce((a, x) => a + x.download_count, 0), 0);
    if(pub[0]) html += '<div class="sub">Приложение</div><div class="row"><span class="st up"></span><span><a href="' + esc(githubRepoLink(pub[0].html_url)) + '" target="_blank" rel="noopener">' + esc(pub[0].name || pub[0].tag_name) + '</a><small>последний релиз · ' + ago(Date.parse(pub[0].published_at)) + '</small></span><span class="v">' + fmt(total) + ' скачиваний<small>за ' + pub.length + ' релизов</small></span></div>';
    $('builds').innerHTML = html || '<div class="muted">Нет данных.</div>';
  }catch(e){ $('builds').innerHTML = '<div class="muted">GitHub не ответил (' + esc(e.message) + '). Без ключа он даёт 60 запросов в час — попробуйте позже.</div>'; }
}

/* ---------- объявление ---------- */
function bKind(){ return (document.querySelector('input[name=bKind]:checked') || {}).value || 'info'; }
function preview(){ $('bPreview').style.setProperty('--c', KIND_COLORS[bKind()]); $('bPreviewText').textContent = $('bText').value.trim() || 'Так увидят посетители — внизу страницы.'; }
['input', 'change'].forEach(ev => $('p-banner').addEventListener(ev, preview));
function drawOverviewBanner(b){
  $('overviewBanner').textContent = b === undefined ? '—' : b?.text ? 'активно' : 'не опубликовано';
}
function drawBannerState(b){
  drawOverviewBanner(b);
  if(!b){ $('bLive').textContent = 'Сейчас объявлений нет.'; return; }
  const where = b.sections && b.sections.length ? b.sections.map(s => NAMES[s] || s).join(', ') : 'на всех страницах';
  const until = b.until ? 'до ' + new Date(b.until).toLocaleString('ru-RU', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : 'без срока';
  $('bLive').innerHTML = '<span style="color:' + (KIND_COLORS[b.kind] || KIND_COLORS.info) + '">●</span> Сейчас висит: «' + esc(b.text) + '» — ' + esc(where) + ', ' + until;
}
$('bPublish').onclick = async () => {
  const text = $('bText').value.trim(); if(!text){ toast('Напишите текст объявления.'); $('bText').focus(); return; }
  try{ const d = await api('POST', {action: 'banner', text, kind: bKind(), hours: +$('bHours').value, sections: [...document.querySelectorAll('.bSec:checked')].map(i => i.value)}); drawBannerState(d.banner); toast('Объявление опубликовано.'); }
  catch(e){ toast(e.message); }
};
$('bRemove').onclick = async () => { try{ await api('POST', {action: 'banner', text: ''}); drawBannerState(null); toast('Объявление снято.'); }catch(e){ toast(e.message); } };

/* ---------- управление ---------- */
document.querySelectorAll('[data-wf]').forEach(b => b.onclick = async () => {
  if(!confirm(b.dataset.title + '?')) return;
  b.disabled = true;
  try{ const d = await api('POST', {action: 'dispatch', workflow: b.dataset.wf}); toast('Запущено: ' + (d.started || b.dataset.title) + '. Статус — в «Сборках».'); setTimeout(builds, 8000); }
  catch(e){ toast(e.message); }
  finally{ b.disabled = !can.dispatch; }
});

/* ---------- оформление по СТО: сегодня, 14 дней, виды работ ---------- */
const KIND_NAMES = {referat: 'Реферат', kursovaya: 'Курсовая', kproekt: 'Курсовой проект', laba: 'Лабораторная', prakt: 'Практическая', kontrol: 'Контрольная', esse: 'Эссе', doklad: 'Доклад',
  rgr: 'РГР', praktika: 'Отчёт о практике', nir: 'Отчёт о НИР', statya: 'Статья', tezisy: 'Тезисы', vkr: 'ВКР бакалавра', specialist: 'ВКР специалиста', magistr: 'Магистерская'};
function drawSto(st){
  const hasDays=Array.isArray(st?.days)&&st.days.some(d=>Number.isFinite(d?.n)&&Number.isFinite(d?.f));
  $('stoDetails').hidden=!hasDays;
  $('stoHistoryNote').hidden=hasDays;
  if(!st){
    $('stoHistoryNote').textContent='Статистика СТО пока не получена.';
    $('stoBars').replaceChildren();
    $('stoKinds').replaceChildren(); $('navSto').textContent = '';
    ['stoT','stoW','stoN','stoF','stoToday','stoWavg','stoFavg','stoTf'].forEach(id => $(id).textContent = '—');
    $('stoTodayNote').textContent = 'Данные не получены';
    return;
  }
  const days = hasDays ? st.days.filter(d => Number.isFinite(d?.n) && Number.isFinite(d?.f)) : [];
  $('stoHistoryNote').textContent='Общий счётчик работает. История по дням пока не загрузилась.';
  const sum = days.length ? days.reduce((a, d) => a + d.n, 0) : null, t = st.today || {};
  paintMetric($('stoT'), t.n); paintMetric($('stoW'), sum); paintMetric($('stoN'), st.total); paintMetric($('stoF'), st.fixed); paintMetric($('stoToday'), t.n);
  $('stoTf').textContent = Number.isFinite(t.f) ? 'исправлено ' + fmt(t.f) + ' ' + plural(t.f, 'нарушение', 'нарушения', 'нарушений') : 'Нет данных об исправлениях';
  $('stoWavg').textContent = days.length ? 'в среднем ' + (sum / days.length).toFixed(1).replace('.', ',') + ' в день' : 'Нет данных по дням';
  $('stoFavg').textContent = st.total > 0 && Number.isFinite(st.fixed) ? 'в среднем ' + Math.round(st.fixed / st.total) + ' на работу' : '—';
  $('stoTodayNote').textContent = Number.isFinite(t.n) ? $('stoTf').textContent : 'Данные за сегодня не получены';
  $('navSto').textContent = Number.isFinite(t.n) ? fmt(t.n) : '';
  const max = Math.max(1, ...days.map(d => d.n));
  $('stoBars').innerHTML = days.length ? days.map((d, i) => { const dt = new Date(d.day + 'T12:00:00'), lab = i === days.length - 1 ? 'сегодня' : dt.toLocaleDateString('ru-RU', {day: 'numeric', month: 'numeric'});
    return '<div' + (i === days.length - 1 ? ' class="today"' : '') + ' title="' + esc(d.day) + ': ' + fmt(d.n) + ' ' + plural(d.n, 'работа', 'работы', 'работ') + ', исправлено ' + fmt(d.f) + '"><i style="height:' + Math.max(2, 100 * d.n / max).toFixed(1) + '%">' + (d.n ? '<b>' + fmt(d.n) + '</b>' : '') + '</i><small>' + lab + '</small></div>'; }).join('') : '<div class="muted">Нет данных по дням.</div>';
  const kinds = Object.entries(st.kinds || {}).filter(([,n])=>Number.isFinite(n) && n>0).sort((a, b) => b[1] - a[1]), kt = kinds.reduce((a, [, n]) => a + n, 0);
  $('stoKinds').innerHTML = kinds.length ? kinds.slice(0, 8).map(([k, n]) => '<div><span>' + esc(KIND_NAMES[k] || k) + '</span><span>' + fmt(n) + ' · ' + Math.round(100 * n / kt) + '%</span><span class="b"><i style="width:' + (100 * n / kinds[0][1]).toFixed(1) + '%"></i></span></div>').join('')
    : '<div class="muted">Нет данных по видам работ.</div>';
}
/* ---------- тема ---------- */
function setTheme(t){ document.documentElement.dataset.theme = t; $('theme').textContent = t === 'light' ? 'Тёмная тема' : 'Светлая тема'; try{ localStorage.setItem('admin.theme', t); }catch(e){} if(last) drawChart(); }
$('theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
try{ if(localStorage.getItem('admin.theme') === 'light') setTheme('light'); }catch(e){}

/* ---------- вход и вкладки ---------- */
function showDash(){
  if(!$('dash').classList.contains('hide')) return;
  document.body.classList.add('authed');
  $('login').classList.add('hide'); $('dash').classList.remove('hide'); $('logout').classList.remove('hide'); $('refresh').classList.remove('hide');
  services(); builds(); clearInterval(side);
  side = setInterval(() => { if(document.visibilityState === 'visible'){ services(); builds(); } }, 300000);
}
function logout(msg){
  const previous = session;
  session = null;
  previous?.controller.abort();
  clearTimeout(timer); clearInterval(side);
  last = null; lastOk = 0; loadFailed = false; can = {};
  updateHealth();
  $('overviewServices').textContent='—'; $('overviewServicesNote').textContent='Проверяю…';
  $('copySnapshot').disabled=true; $('snapshotText').value=''; $('snapshotText').hidden=true; $('refresh').disabled=false;
  document.body.classList.remove('authed');
  $('dash').classList.add('hide'); $('logout').classList.add('hide'); $('refresh').classList.add('hide'); $('login').classList.remove('hide');
  $('lamp').classList.add('off'); $('lampText').textContent = 'нет связи'; $('err').textContent = msg || ''; $('pass').value = '';
}
$('enter').onclick = () => {
  const token = $('pass').value.trim();
  if(!token) return;
  logout();
  session = makeSession(token);
  load();
};
$('pass').addEventListener('keydown', e => { if(e.key === 'Enter') $('enter').click(); });
$('logout').onclick = () => logout();
$('refresh').onclick = () => { load(); services(); builds(); toast('Обновляю всё…'); };
$('copySnapshot').onclick = async () => {
  if(!session || !last) return;
  const active=session, field=$('snapshotText');
  const f=n=>Number.isFinite(n) ? fmt(n) : 'нет данных';
  const date=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'}).format(lastOk || Date.now());
  const summary=['Арктика: сводка на '+date, 'Браузеры онлайн: '+f(last.onlineTotal), 'Уникальные браузеры сегодня: '+f(last.todayTotal),
    'Работ оформлено сегодня: '+f(last.sto?.today?.n)].join('\n');
  try {
    await navigator.clipboard.writeText(summary);
    if(session===active)toast('Сводка скопирована.');
  }catch{
    if(session!==active)return;
    field.value=summary; field.hidden=false; field.focus(); field.select();
  }
};
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible' && session) load(); });
/* подсветка вкладки: последний раздел, чей верх уже выше трети экрана */
let spy = 0;
addEventListener('scroll', () => { cancelAnimationFrame(spy); spy = requestAnimationFrame(() => {
  const ids = ['p-now', 'p-sto', 'p-people', 'p-svc', 'p-money', 'p-banner', 'p-ctl'], line = innerHeight / 3;
  let cur = ids[0];
  for(const id of ids) if($(id).getBoundingClientRect().top < line) cur = id;
  if(innerHeight + scrollY >= document.documentElement.scrollHeight - 4) cur = ids[ids.length - 1];
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + cur));
}); }, {passive: true});
addEventListener('pagehide', () => logout());
