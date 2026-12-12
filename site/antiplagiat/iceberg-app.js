/* Адрес помощника, который скачивает страницы сайтов и выдачу поисковиков (antiplagiat-api/ в репозитории).
   Пусто — работает только Википедия и своя коллекция. Для проверки у себя: python3 antiplagiat/site_dev.py */
const API_DEFAULT = 'https://functions.yandexcloud.net/d4er34jsfe1f9gqu4vg8'; // функция Yandex Cloud antiplagiat (antiplagiat-api/yandex.js)
const API_LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? '/proxy' : '';
Iceberg.setApi((() => { try { return localStorage.getItem('antiplagiat.api') || ''; } catch (e) { return ''; } })() || API_LOCAL || API_DEFAULT);
/* База работ САФУ (antiplagiat-api/ring.js, функция antiplagiat-ring). Пусто — база скрыта. У себя: python3 antiplagiat/site_dev.py даёт /ring в памяти. */
const RING_DEFAULT = 'https://functions.yandexcloud.net/d4efe2dr49jj79kqt4lb';
const RING_URL = (API_LOCAL ? '/ring' : '') || RING_DEFAULT;
Iceberg.setRing(RING_URL);
/* Оплата полной проверки (antiplagiat-api/pay.js). Пусто — блок полной проверки и цены скрыты. */
const PAY_DEFAULT = '';
const PAY_URL = (API_LOCAL ? '/pay' : '') || PAY_DEFAULT;

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt = x => (Math.round(x * 10) / 10).toLocaleString('ru-RU', {minimumFractionDigits: 1, maximumFractionDigits: 1});
const KIND = {web:'интернет', wiki:'Википедия', science:'наука', sci:'наука', library:'коллекция', ring:'база САФУ'};
const S = {result:null, enabled:new Set(), focus:null, spans:[], flags:{}, run:null, useQuotes:true, name:''};
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
function plural(n, a, b, c){ const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c); }
function hueOf(s){ let h = 0; for(const ch of s || '?') h = (h * 31 + ch.charCodeAt(0)) % 360; return h; }
const avatar = (domain, kind) => '<span class="av" style="--h:' + (kind === 'library' ? 150 : kind === 'ring' ? 190 : hueOf(domain)) + '">' + esc(((domain || 'К').replace(/^(www|ru|en|m)\./, '')[0] || '?').toUpperCase()) + '</span>';
const noUrlText = kind => kind === 'ring' ? 'работа из базы САФУ' : 'документ из вашей коллекции';

/* ---------- тема: круг от кнопки ---------- */
$('btnTheme').onclick = e => {
  const apply = () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    if(next === 'light') document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
    try{ localStorage.setItem('theme', next); }catch(err){}
  };
  if(calm || !document.startViewTransition) return apply();
  const x = e.clientX || innerWidth - 40, y = e.clientY || 40, r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(apply).ready.then(() => document.documentElement.animate(
    {clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`]},
    {duration: 750, easing: 'cubic-bezier(.16,1,.3,1)', pseudoElement: '::view-transition-new(root)'})).catch(() => {});
};

/* ---------- заголовок по словам, появление при прокрутке, свет за курсором ---------- */
(function(){
  document.querySelectorAll('.stats div').forEach((d, k) => d.style.setProperty('--i', k));
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting){ e.target.classList.add('in'); io.unobserve(e.target); } }), {threshold: .12}) : null;
  document.querySelectorAll('.reveal').forEach(el => io ? io.observe(el) : el.classList.add('in'));
  if(calm) return;
  let pm = null;   // подсветка за курсором — не чаще одного раза за кадр
  document.addEventListener('pointermove', e => {
    if(pm || document.documentElement.classList.contains('lite')) { if(pm) pm.e = e; return; }
    pm = {e}; requestAnimationFrame(() => {
      const ev = pm.e; pm = null;
      const p = ev.target.closest && ev.target.closest('.panel, .feat');
      if(!p) return;
      const r = p.getBoundingClientRect();
      p.style.setProperty(p.classList.contains('feat') ? '--px' : '--mx', (ev.clientX - r.left) + 'px');
      p.style.setProperty(p.classList.contains('feat') ? '--py' : '--my', (ev.clientY - r.top) + 'px');
    });
  }, {passive: true});
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest('.primary,.btn,.ghost'); if(!b) return;
    const r = b.getBoundingClientRect(), s = Math.max(r.width, r.height) * 1.2, sp = document.createElement('span');
    sp.className = 'ripple'; sp.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
    if(getComputedStyle(b).position === 'static') b.style.position = 'relative';
    b.style.overflow = 'hidden'; b.appendChild(sp); setTimeout(() => sp.remove(), 750);
  });
})();

/* ---------- сегментный переключатель ---------- */
function moveThumb(){
  const labels = [...document.querySelectorAll('#seg label')], k = labels.findIndex(l => l.querySelector('input').checked);
  document.querySelector('#seg .thumb').style.transform = 'translateX(' + (k * 100) + '%)';
}
document.querySelectorAll('#seg input').forEach(i => i.addEventListener('change', moveThumb)); moveThumb();

/* ---------- коллекция: только в этом браузере ---------- */
const LIB_KEY = 'antiplagiat.library';
function libLoad(){ try{ return JSON.parse(localStorage.getItem(LIB_KEY) || '[]'); }catch(e){ return []; } }
function libSave(items){ try{ localStorage.setItem(LIB_KEY, JSON.stringify(items)); return true; }catch(e){ alert('Не хватает места в браузере для коллекции. Удалите часть документов.'); return false; } }
function libAdd(name, text){
  text = (text || '').trim();
  if(text.length < 100) throw new Error('Документ слишком короткий для коллекции.');
  name = (name || 'Документ').replace(/\.[A-Za-z0-9]{1,5}$/, '').slice(0, 120);
  const items = libLoad().filter(i => i.name !== name); items.push({name, text: text.slice(0, 600000)}); return libSave(items);
}

/* ---------- ввод ---------- */
function updateCounter(){
  const t = $('text').value, n = (t.match(/[\p{L}\p{N}]+/gu) || []).length;
  $('counter').textContent = n.toLocaleString('ru-RU') + ' ' + plural(n, 'слово', 'слова', 'слов') + ' · ' + t.length.toLocaleString('ru-RU') + ' ' + plural(t.length, 'знак', 'знака', 'знаков');
}
$('text').addEventListener('input', () => { updateCounter(); S.flags = {}; if(S.gost){ S.gost = null; renderGost(); } S.name = ''; $('fileNote').textContent = '.docx · .pdf · .txt'; updateFab(); });
let checkImport;
async function takeFile(file){
  checkImport?.abort();
  const controller = checkImport = new AbortController();
  $('inputError').textContent = ''; $('fileNote').textContent = 'Читаю файл…';
  try{
    const r = await Iceberg.readFile(file, { signal: controller.signal, onProgress: state => {
      if (controller.signal.aborted) return;
      const label = StoInput.label(state);
      if ($('fileNote').textContent !== label) $('fileNote').textContent = label;
    } });
    if (controller.signal.aborted) return;
    if(!r.text || r.text.trim().length < 20) throw new Error('В файле недостаточно текста для проверки.');
    $('text').value = r.text.trim(); updateCounter(); S.flags = r.flags || {}; S.name = file.name; S.gost = r.gost || null; S.docx = /\.docx$/i.test(file.name) ? file : null; renderGost();
    $('fileNote').textContent = [file.name, r.pdfNote].filter(Boolean).join(' · '); updateFab();
  }catch(e){ if (controller.signal.aborted) return; $('fileNote').textContent = '.docx · .pdf · .txt'; $('inputError').textContent = e.message; }
}
$('btnFile').onclick = () => $('file').click();
$('file').onchange = e => { if(e.target.files[0]) takeFile(e.target.files[0]); e.target.value = ''; };
const drop = $('drop');
['dragenter','dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave','drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if(f) takeFile(f); });

/* ---------- экраны ---------- */
function show(which){
  ['check','progressCard','report'].forEach(id => $(id).classList.toggle('hide', id !== which));
  // разделы шагов не прячем: какой шаг виден, решает панель шагов (body[data-mode])
  const el = $(which); el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
  const top = el.getBoundingClientRect().top + scrollY - 20;
  if(Math.abs(scrollY - top) > 40) window.scrollTo({top, behavior: calm ? 'auto' : 'smooth'});
  updateFab();
}

/* ---------- живой ход проверки: текст подсвечивается по мере находок ---------- */
const LIVE = {text:'', starts:[], ends:[], sents:[], cat:null, queries:new Map(), limitWords:0, timer:0};
function liveStart(info){
  LIVE.text = info.text; LIVE.starts = info.starts; LIVE.ends = info.ends; LIVE.sents = info.sents;
  LIVE.cat = new Uint8Array(info.starts.length); LIVE.queries = new Map();
  LIVE.limitWords = Math.min(info.starts.length, Math.max(0, upperWord(14000)));
  renderLive();
}
function upperWord(chars){ let lo = 0, hi = LIVE.starts.length; while(lo < hi){ const m = (lo + hi) >> 1; if(LIVE.starts[m] < chars) lo = m + 1; else hi = m; } return lo; }
function liveFound(src){
  for(const sp of src.spans){ const code = sp.type === 'exact' ? 1 : 2; for(let w = sp.ws; w <= sp.we && w < LIVE.cat.length; w++) if(!LIVE.cat[w] || code === 1) LIVE.cat[w] = code; }
  const box = $('liveSources');
  const row = document.createElement('div'); row.className = 'lsrc';
  row.innerHTML = avatar(src.domain, src.kind) + '<span>' + esc(src.title) + '</span><em>' + src.words + ' сл.</em>';
  box.prepend(row); while(box.children.length > 6) box.lastChild.remove();
  clearTimeout(LIVE.timer); LIVE.timer = setTimeout(renderLive, 60);
}
function liveQuery(i){ LIVE.queries.set(i, Date.now()); clearTimeout(LIVE.timer); LIVE.timer = setTimeout(renderLive, 60); }
function renderLive(){
  if(!LIVE.text) return;
  const T = LIVE.text, n = LIVE.limitWords, now = Date.now();
  const sentOf = new Int32Array(n).fill(-1);
  LIVE.sents.forEach(([a, b], i) => { const t = LIVE.queries.get(i); if(t && now - t < 9000) for(let w = a; w < b && w < n; w++) sentOf[w] = i; });
  const out = []; let pos = 0, i = 0;
  while(i < n){
    const c = LIVE.cat[i], q = sentOf[i] >= 0;
    if(!c && !q){ i++; continue; }
    let j = i; while(j + 1 < n && LIVE.cat[j + 1] === c && (sentOf[j + 1] >= 0) === q) j++;
    const a = LIVE.starts[i], b = LIVE.ends[j];
    out.push(esc(T.slice(pos, a)), '<span class="' + (c ? 'h' + c : 'q') + '">', esc(T.slice(a, b)), '</span>');
    pos = b; i = j + 1;
  }
  out.push(esc(T.slice(pos, n < LIVE.starts.length ? LIVE.starts[n] : T.length)));
  if(n < LIVE.starts.length) out.push('…');
  $('liveDoc').innerHTML = out.join('');
}
function setProgress(p){ const v = Math.max(0, Math.min(1, p)); $('pv').style.strokeDashoffset = 339.3 * (1 - v); $('pctNum').textContent = Math.round(v * 100) + '%'; }
function setCounters(c){
  c = c || {};
  [['cQ', c.queries], ['cP', c.pages], ['cS', c.sources]].forEach(([id, v]) => {
    const b = $(id), s = String(v || 0);
    if(b.textContent !== s){ b.textContent = s; if(!calm){ b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); } }
  });
}

$('btnCheck').onclick = async () => {
  const text = $('text').value;
  if((text.match(/[\p{L}\p{N}]+/gu) || []).length < 20){ $('inputError').textContent = 'Нужно хотя бы 20 слов.'; $('text').focus(); return; }
  if(text.length > 600000){ $('inputError').textContent = 'Текст слишком большой — больше 600 тысяч знаков. Разбейте его на части.'; return; }
  $('inputError').textContent = '';
  S.useQuotes = $('oQuotes').checked;
  const options = {
    depth: document.querySelector('input[name=depth]:checked').value,
    web: $('oWeb').checked, wiki: $('oWiki').checked, science: $('oSci').checked,
    library: $('oLib').checked ? libLoad() : [], ring: !!RING_URL && $('oRing').checked,
    skip_bibliography: $('oBib').checked, quotes: S.useQuotes, flags: S.flags,
    urls: $('urls').value.split(/\s+/).filter(u => /^https?:\/\//.test(u)).slice(0, 10),
  };
  const run = S.run = {cancelled: false, log: []};
  setProgress(0); setCounters(); $('stage').textContent = 'Подготовка'; $('log').textContent = ''; $('liveSources').innerHTML = ''; $('liveDoc').textContent = '';
  show('progressCard');
  const mine = f => (...a) => { if(S.run === run) f(...a); };
  try{
    const result = await Iceberg.runCheck(text, options, {
      say: mine(m => { run.log.push(m); $('log').textContent = run.log.slice(-3).join('\n'); }),
      set: mine((stage, p) => { $('stage').textContent = stage; setProgress(p); }),
      counters: mine(setCounters),
      start: mine(liveStart), found: mine(liveFound), query: mine(liveQuery),
      cancelled: () => run.cancelled,
    });
    if(S.run === run){
      setProgress(1);
      setTimeout(() => {
        if(S.run !== run) return;
        if(run.cancelled){ show('check'); $('inputError').textContent = 'Проверка отменена.'; return; }
        openReport(result);
        window.IcebergCheckCount?.complete();
      }, calm ? 0 : 450);
    }
  }catch(e){
    if(S.run === run){ show('check'); $('inputError').textContent = e.message || 'Проверка не удалась.'; }
  }
};
$('btnCancel').onclick = () => { if(S.run) S.run.cancelled = true; };
$('btnNew').onclick = () => show('check');

/* ---------- отчёт ---------- */
function openReport(R){
  S.result = R; S.focus = null; S.spans = [];
  S.enabled = new Set(R.sources.map(s => s.id));
  R.sources.forEach(s => s.spans.forEach(sp => S.spans.push({src:s.id, ws:sp.ws, we:sp.we, type:sp.type, excerpt:sp.excerpt})));
  $('detail').classList.add('hide'); $('btnAddLib').textContent = 'Добавить в коллекцию';
  show('report'); renderAll(true);
  const rep = $('report');
  rep.querySelectorAll('.legend div, .alert, .note').forEach((el, k) => el.style.setProperty('--i', k));
  rep.querySelectorAll('.src').forEach((el, k) => el.style.setProperty('--i', Math.min(k, 14)));
  rep.querySelectorAll('#doc mark').forEach((el, k) => el.style.setProperty('--i', Math.min(k, 40)));
  rep.classList.remove('stagger'); void rep.offsetWidth; rep.classList.add('stagger');
  clearTimeout(window.__stg); window.__stg = setTimeout(() => rep.classList.remove('stagger'), 4500);
}
function compute(){
  const R = S.result, n = R.words.length / 2, area = R.area_end;
  const cat = new Uint8Array(n), spanOf = new Int32Array(n).fill(-1);
  S.spans.forEach((sp, idx) => {
    if(!S.enabled.has(sp.src)) return;
    const code = sp.type === 'exact' ? 1 : 2;
    for(let w = sp.ws; w <= sp.we && w < area; w++) if(cat[w] === 0 || (code === 1 && cat[w] === 2)){ cat[w] = code; spanOf[w] = idx; }
  });
  if(S.useQuotes) for(const [a, b] of R.quotes) for(let w = a; w < b && w < area; w++) if(cat[w]) cat[w] = 3;
  const c = [0, 0, 0, 0]; for(let w = 0; w < area; w++) c[cat[w]]++;
  const tot = Math.max(1, area);
  S.cat = cat; S.spanOf = spanOf;
  S.pct = {orig: 100 * c[0] / tot, exact: 100 * c[1] / tot, para: 100 * c[2] / tot, cite: 100 * c[3] / tot};
}
function markedText(){
  const R = S.result, T = R.text, W = R.words, area = R.area_end, n = W.length / 2;
  const out = []; let pos = 0, i = 0;
  while(i < area){
    const c = S.cat[i], sp = S.spanOf[i];
    if(!c){ i++; continue; }
    let j = i; while(j + 1 < area && S.cat[j + 1] === c && S.spanOf[j + 1] === sp) j++;
    const a = W[2 * i], b = W[2 * j + 1], src = S.spans[sp].src;
    out.push(esc(T.slice(pos, a)));
    out.push('<mark class="m' + c + (S.focus !== null && S.focus !== src ? ' dim' : '') + '" data-sp="' + sp + '">' + esc(T.slice(a, b)) + '</mark><sup class="ref">' + (src + 1) + '</sup>');
    pos = b; i = j + 1;
  }
  if(area < n){ const a = W[2 * area]; out.push(esc(T.slice(pos, a)), '<span class="bib">', esc(T.slice(a)), '</span>'); } else out.push(esc(T.slice(pos)));
  return out.join('');
}
const PARTS = p => [['Оригинальный текст', p.orig, 'var(--ok)'], ['Дословные совпадения', p.exact, 'var(--exact)'], ['Перефразирование', p.para, 'var(--para)'], ['Цитирования', p.cite, 'var(--cite)']];
function ringHTML(){
  const C = 2 * Math.PI * 52; let off = 0;
  let s = '<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" fill="none" stroke="var(--line2)" stroke-width="7"/>';
  PARTS(S.pct).forEach(([, v, color]) => {
    if(v <= 0) return; const len = C * v / 100, gap = v < 99.5 ? Math.min(2.2, len / 3) : 0;
    s += '<circle cx="60" cy="60" r="52" fill="none" stroke="' + color + '" stroke-width="7" stroke-dasharray="' + (len - gap) + ' ' + (C - len + gap) + '" stroke-dashoffset="' + (-off) + '" transform="rotate(-90 60 60)"/>';
    off += len;
  });
  return s + '</svg>';
}
const legendHTML = () => PARTS(S.pct).map(x => '<div><b>' + fmt(x[1]) + '%</b><span><i class="dot" style="background:' + x[2] + ';color:' + x[2] + '"></i>' + x[0] + '</span></div>').join('');
function verdict(){ const o = S.pct.orig; return o >= 85 ? 'Высокая оригинальность' : o >= 70 ? 'Хорошая оригинальность' : o >= 50 ? 'Средняя оригинальность' : 'Низкая оригинальность'; }
const WARN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5m0 3v.1"/></svg>';
function alertsHTML(){
  const R = S.result, s = R.suspicious, out = [];
  if(s.alert){
    const items = [];
    if(s.swapped_words >= 3) items.push('подмена букв похожими из другого алфавита — в ' + s.swapped_words + ' ' + plural(s.swapped_words, 'слове', 'словах', 'словах') + ' (например: ' + s.swapped_samples.slice(0, 4).map(esc).join(', ') + ')');
    if(s.zero_width >= 5) items.push('невидимые символы внутри текста — ' + s.zero_width + ' шт.');
    if(s.hidden_chars >= 20) items.push('скрытые вставки в документе (' + Object.keys(s.hidden_kinds).map(esc).join(', ') + ') — ' + s.hidden_chars + ' ' + plural(s.hidden_chars, 'знак', 'знака', 'знаков'));
    out.push('<div class="alert">' + WARN_ICON + '<div><b>Найдены признаки попытки обойти проверку</b>' + items.join('; ') + '. Приёмы обезврежены: текст сравнивался в исправленном виде, скрытые вставки исключены.</div></div>');
  }
  if(R.bibliography) out.push('<div class="note">Список литературы найден и исключён из расчёта — в тексте он показан серым.</div>');
  if(!R.stats.proxy) out.push('<div class="note">Интернет и научные статьи в этот раз не проверялись: помощник для скачивания страниц недоступен. Проверка прошла только по Википедии' + (R.sources.some(s => s.kind === 'library') ? ' и вашей коллекции' : '') + '.</div>');
  else if(R.stats.web_blocked) out.push('<div class="note">Основной поисковик ограничивал частоту запросов, часть поиска прошла через запасной. Для полноты повторите проверку позже.</div>');
  return out.join('');
}
function metaText(){ const R = S.result, st = R.stats; return R.created + ' · ' + R.area_end.toLocaleString('ru-RU') + ' ' + plural(R.area_end, 'слово', 'слова', 'слов') + ' · запросов: ' + (st.web + st.wiki + st.sci + (st.oa || 0)) + ' · страниц: ' + st.pages + ' · ' + Math.round(st.seconds) + ' с'; }
function countUp(el, to){
  if(calm){ el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 1300;
  (function step(t){ const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 4); el.textContent = fmt(to * e); if(k < 1) requestAnimationFrame(step); })(t0);
}
function renderAll(first){
  compute();
  const R = S.result;
  $('ring').innerHTML = ringHTML();
  if(first === true && !calm){
    const arcs = [...$('ring').querySelectorAll('circle')].slice(1), fin = arcs.map(c => [c.getAttribute('stroke-dasharray'), c.getAttribute('stroke-dashoffset')]);
    arcs.forEach(c => { c.setAttribute('stroke-dasharray', '0 327'); c.setAttribute('stroke-dashoffset', '0'); });
    requestAnimationFrame(() => requestAnimationFrame(() => arcs.forEach((c, i) => { c.setAttribute('stroke-dasharray', fin[i][0]); c.setAttribute('stroke-dashoffset', fin[i][1]); })));
    countUp($('pOrig'), S.pct.orig);
  } else $('pOrig').textContent = fmt(S.pct.orig);
  $('legend').innerHTML = legendHTML();
  $('verdict').innerHTML = esc(verdict()) + passHTML(); $('meta').textContent = metaText(); $('gostReport').innerHTML = S.gost ? gostHTML(S.gost, false) : '';
  $('alerts').innerHTML = alertsHTML();
  $('doc').innerHTML = markedText();
  $('srcCount').textContent = R.sources.length ? '· ' + R.sources.length : '';
  $('srcHint').classList.toggle('hide', !R.sources.length);
  const top = Math.max(1, ...R.sources.map(s => s.percent));
  const hidden = R.sources.filter(srcLocked).length;
  $('sources').innerHTML = R.sources.length ? R.sources.map(srcView).map(s =>
    '<div class="src' + (s.locked ? ' locked' : '') + (S.enabled.has(s.id) ? '' : ' off') + (S.focus === s.id ? ' focus' : '') + '" data-id="' + s.id + '">' +
    '<input type="checkbox" ' + (S.enabled.has(s.id) ? 'checked' : '') + ' title="Учитывать источник" aria-label="Учитывать источник">' +
    avatar(s.domain, s.kind) +
    '<div class="t">' + (s.id + 1) + '. ' + esc(s.title) + '</div>' +
    '<div class="p">' + fmt(s.percent) + '%</div>' +
    '<div class="d"><span class="badge">' + (KIND[s.kind] || 'интернет') + '</span>' + (s.url ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.domain) + '</a>' : noUrlText(s.kind)) + '</div>' +
    '<div class="meter"><i style="width:' + Math.max(3, 100 * s.percent / top) + '%"></i></div></div>').join('') +
    (hidden ? '<button class="src-more" type="button" data-pay="check">Ещё ' + hidden + ' ' + plural(hidden, 'источник скрыт', 'источника скрыты', 'источников скрыто') + ' — открыть в полной проверке · ' + payFrom('checks') + '</button>' : '')
    : '<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/></svg>Совпадений с открытыми источниками не найдено.</div>';
}
$('sources').addEventListener('click', e => {
  const row = e.target.closest('.src'); if(!row) return;
  const id = +row.dataset.id;
  if(e.target.tagName === 'INPUT'){ e.target.checked ? S.enabled.add(id) : S.enabled.delete(id); renderAll(); return; }
  if(e.target.tagName === 'A') return;
  S.focus = S.focus === id ? null : id; renderAll();
  if(S.focus !== null){ const m = document.querySelector('#doc mark:not(.dim)'); if(m) m.scrollIntoView({behavior:'smooth', block:'center'}); }
});
$('doc').addEventListener('click', e => {
  const m = e.target.closest('mark'); if(!m) return;
  document.querySelectorAll('#doc mark.sel').forEach(x => x.classList.remove('sel')); m.classList.add('sel');
  const sp = S.spans[+m.dataset.sp], src = srcView(S.result.sources[sp.src]);
  const kind = m.classList.contains('m3') ? 'Цитата' : (sp.type === 'exact' ? 'Дословное совпадение' : 'Перефразирование');
  $('detail').innerHTML = '<b>' + kind + '</b> · источник ' + (src.id + 1) + '<div style="margin-top:4px">' + esc(src.title) + '</div>' +
    (src.locked ? '<button class="link" type="button" data-pay="check" style="margin-top:8px">Открыть источник в полной проверке →</button>' :
    '<div class="muted" style="margin-top:8px">Фрагмент в источнике:</div><q>' + esc(sp.excerpt) + '</q>' +
    (src.url ? '<a href="' + esc(src.url) + '" target="_blank" rel="noopener noreferrer">Открыть источник →</a>' : noUrlText(src.kind)[0].toUpperCase() + noUrlText(src.kind).slice(1)));
  const d = $('detail'); d.classList.add('hide'); void d.offsetWidth; d.classList.remove('hide');
  if(window.innerWidth <= 820) d.scrollIntoView({behavior:'smooth', block:'center'}); else document.querySelector('.side').scrollTo({top: 0, behavior: 'smooth'});
});
$('btnPrint').onclick = () => window.print();
$('btnDownload').onclick = () => {
  const R = S.result, css = document.querySelector('style').textContent;
  const rows = R.sources.filter(s => S.enabled.has(s.id)).map(srcView).map(s => '<tr><td>' + (s.id + 1) + '</td><td>' + esc(s.title) + '<br>' +
    (s.url ? '<a href="' + esc(s.url) + '">' + esc(s.url) + '</a>' : noUrlText(s.kind)) + '</td><td>' + (KIND[s.kind] || 'интернет') + '</td><td style="text-align:right">' + fmt(s.percent) + '%</td></tr>').join('');
  const html = '<!doctype html><html lang="ru" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Отчёт о проверке на заимствования</title>' +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><style>` + css +
    'main{margin:0 auto;padding-top:40px}.grain{display:none}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border-top:1px solid var(--line);padding:9px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{border-top:0;color:var(--muted);font-weight:600}mark{cursor:default}</style></head><body><main>' +
    '<h1 style="font:500 30px/1.15 var(--display);letter-spacing:-.03em;margin:0 0 8px">Отчёт о проверке на заимствования</h1><div class="muted" style="margin-bottom:22px">' + (S.name ? esc(S.name) + ' · ' : '') + esc(metaText()) + '</div>' +
    '<div class="panel"><div class="r-head"><div class="gauge">' + ringHTML() + '<div class="num"><b>' + fmt(S.pct.orig) + '<small>%</small></b><span>оригинальность</span></div></div>' +
    '<div><p class="verdict">' + verdict() + '</p><div class="legend">' + legendHTML() + '</div></div></div><div id="alerts">' + alertsHTML() + '</div></div>' +
    '<div class="panel" style="padding:28px"><h2>Источники</h2>' + (rows ? '<table><tr><th>№</th><th>Источник</th><th>Тип</th><th style="text-align:right">Доля</th></tr>' + rows + '</table>' : '<div class="muted">Совпадений не найдено.</div>') + '</div>' +
    '<div class="panel" style="padding:28px"><h2>Текст</h2><div id="doc">' + markedText() + '</div></div>' +
    '<p class="muted">Отчёт создан на arktika-app.ru/antiplagiat. Поиск выполнялся по открытым источникам; закрытые базы вузов не проверялись.</p></main></body></html>';
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], {type:'text/html'}));
  a.download = 'Отчёт о заимствованиях.html'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('btnAddLib').onclick = () => {
  const name = prompt('Название документа в коллекции:', S.name || 'Документ ' + new Date().toLocaleDateString('ru-RU'));
  if(!name) return;
  try{ if(libAdd(name, S.result.text)) $('btnAddLib').textContent = 'Добавлено в коллекцию'; }catch(e){ alert(e.message); }
};

/* ---------- окно коллекции ---------- */
function refreshLib(){
  const items = libLoad();
  $('libList').innerHTML = items.length ? items.map((i, k) => '<div class="lib"><span>' + esc(i.name) + ' <span class="muted">· ' + Math.max(1, Math.round(i.text.length / 1000)) + ' тыс. знаков</span></span><button class="link" data-del="' + k + '">удалить</button></div>').join('')
    : '<div class="muted" style="padding:10px 0">Пока пусто.</div>';
}
$('libList').addEventListener('click', e => {
  const k = e.target.dataset.del; if(k === undefined) return;
  const items = libLoad();
  if(items[+k] && confirm('Удалить «' + items[+k].name + '» из коллекции?')){ items.splice(+k, 1); libSave(items); refreshLib(); }
});
$('btnLibAdd').onclick = () => $('libFile').click();
$('libFile').onchange = async e => {
  for(const f of e.target.files){ try{ const r = await Iceberg.readFile(f); libAdd(f.name, r.text); }catch(err){ alert(f.name + ': ' + err.message); } }
  e.target.value = ''; refreshLib();
};
$('btnSettings').onclick = () => { $('modal').classList.add('on'); refreshLib(); };
$('btnClose').onclick = () => $('modal').classList.remove('on');
$('modal').addEventListener('click', e => { if(e.target === $('modal')) $('modal').classList.remove('on'); });
document.addEventListener('keydown', e => { if(e.key === 'Escape') $('modal').classList.remove('on'); });

/* ---------- кнопка «Проверить» у нижнего края на телефоне ---------- */
let mainBtnVisible = true;
function updateFab(){
  const words = ($('text').value.match(/[\p{L}\p{N}]+/gu) || []).length;
  $('fab').classList.toggle('show', !$('check').classList.contains('hide') && !mainBtnVisible && !stoVisible && words >= 20);
}
let stoVisible = false;
if('IntersectionObserver' in window) new IntersectionObserver(es => { stoVisible = es[0].isIntersecting; updateFab(); }).observe($('sto'));
if('IntersectionObserver' in window) new IntersectionObserver(es => { mainBtnVisible = es[0].isIntersecting; updateFab(); }).observe($('btnCheck'));
$('fab').onclick = () => $('btnCheck').click();

/* ---------- «Кольцо САФУ» ---------- */
const RING_KEY = 'antiplagiat.ring';
function ringMine(){ try{ return JSON.parse(localStorage.getItem(RING_KEY) || '[]'); }catch(e){ return []; } }
function ringSaveMine(list){ try{ localStorage.setItem(RING_KEY, JSON.stringify(list)); }catch(e){} }
function ringUi(){
  const on = !!RING_URL;
  $('ringSw').classList.toggle('hide', !on); $('btnRing').classList.toggle('hide', !on); $('ringBox').classList.toggle('hide', !on); $('stoRingOpt').classList.toggle('hide', !on);
}
function refreshRing(){
  const mine = ringMine();
  $('ringList').innerHTML = mine.length ? mine.map((r, k) => '<div class="lib"><span>' + esc(r.title || 'Без названия') + ' <span class="muted">· ' + esc(r.date) + ' · код ' + esc(r.id) + '</span></span><button class="link" data-rdel="' + k + '">удалить из базы</button></div>').join('')
    : '<div class="muted" style="padding:10px 0">Пока нет.</div>';
}
$('ringList').addEventListener('click', async e => {
  const k = e.target.dataset.rdel; if(k === undefined) return;
  const mine = ringMine(), r = mine[+k];
  if(!r || !confirm('Удалить «' + (r.title || 'работу') + '» из базы САФУ? Это нельзя отменить.')) return;
  try{ await Iceberg.ringDelete(r.id, r.key); }
  catch(err){ if(!/не найдена/.test(err.message)){ alert(err.message); return; } }
  mine.splice(+k, 1); ringSaveMine(mine); refreshRing();
});
/* Карточка работы для базы САФУ — из формы титульника и вида работы; ФИО в неё не попадает, а из текста вычищается. */
function ringCard(){
  const d = titleData(), K = (window.WorkKinds && WorkKinds.KINDS[STO.kind]) || null, tt = StoTools.TITLE_TYPES[d.type] || {};
  const school = (d.school || '').replace(/^Высшая школа /, 'ВШ ');
  return { title: (d.topic || '').trim(), meta: { kind: (K && K.name) || tt.name || '', discipline: d.discipline || '', school, year: d.year || String(new Date().getFullYear()) },
    names: [d.student, d.teacher].filter(Boolean) };
}
async function ringSubmit(text, title, card){
  const r = await Iceberg.ringAdd(title, text, card.meta, card.names);
  const mine = ringMine(); mine.push({id: r.id, key: r.key, title: title || card.meta.discipline || 'Работа', date: new Date().toLocaleDateString('ru-RU')}); ringSaveMine(mine);
  return r;
}
$('btnRing').onclick = async () => {
  if(!S.result) return;
  const ok = confirm('Добавить эту работу в базу работ САФУ?\n\n' +
    '• По базе ищется списывание в работах других студентов.\n' +
    '• Текст отправится на сервер, совпавшие фрагменты появятся в чужих отчётах.\n' +
    '• Сайт пытается убрать титул и ФИО, но может пропустить их. Не отправляй личные или закрытые данные.\n' +
    '• Удалить работу можно в любой момент: «Коллекция» → «Мои работы в базе САФУ».');
  if(!ok) return;
  const card = ringCard();
  const title = prompt('Тема работы (видна другим в отчёте, без ФИО):', card.title || S.name.replace(/\.(docx|pdf|txt|md)$/i, ''));
  if(title === null) return;
  const b = $('btnRing'); b.disabled = true; const was = b.innerHTML; b.textContent = 'Добавляю…';
  try{ await ringSubmit(S.result.text, title.trim(), card); b.textContent = 'Добавлено в базу САФУ ✓'; }
  catch(err){ alert(err.message); b.innerHTML = was; b.disabled = false; }
};
/* После «Айсберга»: оформленная работа уходит в базу, только если стоит галочка. */
async function ringFromSto(blob){
  if(!RING_URL || !$('stoRing').checked) return '';
  try{
    const { text } = await Iceberg.docxToText(await blob.arrayBuffer());
    const card = ringCard();
    await ringSubmit(text, card.title, card);
    return 'Работа добавлена в базу САФУ. Удалить: «Коллекция» → «Мои работы в базе САФУ».';
  }catch(e){ return 'В базу САФУ не добавлено: ' + (e.message || e); }
}
const openModalPlain = $('btnSettings').onclick;
$('btnSettings').onclick = () => { openModalPlain(); refreshRing(); };
const openReportRing = openReport;
openReport = function(R){ openReportRing(R); const b = $('btnRing'); b.disabled = false; b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.2"/></svg>В базу работ САФУ'; };
ringUi();
updateCounter();

/* ---------- оформление по ГОСТу ---------- */
function gostHTML(g, closed){
  const n = g.problems;
  return '<div class="gost' + (closed ? ' closed' : '') + '"><h4 data-gost><span>Оформление по ГОСТу</span><span class="tag' + (n ? ' bad' : '') + '">' +
    (n ? n + ' ' + plural(n, 'замечание', 'замечания', 'замечаний') : 'всё по ГОСТу') + '</span></h4><ul>' +
    g.items.map((x, i) => '<li class="' + (x.ok ? 'ok' : 'no') + '" style="--i:' + i + '"><i>' + (x.ok ? '✓' : '!') + '</i><div>' + esc(x.name) + ': ' + esc(x.found) +
      (x.ok ? '' : '<small>Нужно: ' + esc(x.need) + '</small>') + '</div></li>').join('') + '</ul></div>';
}
function renderGost(){
  const box = $('gostBox');
  if(!S.gost){ box.classList.add('hide'); box.innerHTML = ''; return; }
  box.classList.remove('hide'); box.innerHTML = gostHTML(S.gost, false).replace(/^<div class="gost[^"]*">|<\/div>$/g, '') +
    (S.docx ? '<button class="btn" id="btnStoFix" type="button" style="margin-top:12px">Исправить оформление по СТО САФУ автоматически</button>' : '');
  box.classList.toggle('closed', false);
}
document.addEventListener('click', e => { const h = e.target.closest('[data-gost]'); if(h) h.parentElement.classList.toggle('closed'); });

/* ---------- оформление по СТО САФУ ---------- */
const STO = { file: null, url: null, kind: null, kindReady: false, kindConfirmed: false };
function stoStep(n){ document.querySelectorAll('#stoSteps li').forEach((li, i) => { li.classList.toggle('done', i < n - 1); li.classList.toggle('on', i === n - 1); }); }
/* ---------- вид работы ---------- */
function kindChips(){
  const K = WorkKinds.KINDS, keys = Object.keys(K);
  // выбранный вид — всегда среди первых, чтобы не прятался под «Все виды»
  const order = ['kursovaya','referat','laba','prakt','kontrol','esse','doklad','kproekt','praktika','rgr','nir','statya','tezisy','vkr','specialist','magistr'].filter(k => K[k]);
  const sel = STO.kind, top = order.slice(0, 6);
  if(sel && top.indexOf(sel) < 0){ order.splice(order.indexOf(sel), 1); order.splice(5, 0, sel); }
  $('kChips').innerHTML = order.map(k => '<button type="button" class="kchip' + (k === sel ? ' on' : '') + '" role="radio" aria-checked="' + (k === sel) + '" data-kind="' + k + '"><b>' + esc(K[k].name) + '</b><small>' + esc(K[k].hint) + '</small></button>').join('');
}
/* имя файла часто говорит само: «Зарубин_ЛР3.docx», «ПР-10 Сети.docx», «Курсовая.docx».
   Учитываем, только если внутри файла нет ни титула, ни шапки — их слово главнее */
function byFileName(g, name){
  if(!g || g.by === 'title' || g.by === 'header' || g.by === 'cover') return g;
  const n = StoInput.stem(String(name || '')).replace(/[_\-.]+/g, ' ');
  const kinds = [
    [/(?<![а-яёa-z0-9])(?:лр|лаб|лабораторная(?:\s+работа)?)\s*№?\s*(\d{1,3})?(?![а-яёa-z0-9])/iu,'laba'],
    [/(?<![а-яёa-z0-9])(?:пр|практ|практическая\s+(?:работа|занятие))\s*№?\s*(\d{1,3})?(?![а-яёa-z0-9])/iu,'prakt'],
    [/(?<![а-яёa-z0-9])(?:кр|контрольная(?:\s+работа)?)\s*№?\s*(\d{1,3})?(?![а-яёa-z0-9])/iu,'kontrol'],
    [/(?<![а-яёa-z0-9])курсовой\s+проект(?![а-яёa-z0-9])/iu,'kproekt'],
    [/(?<![а-яёa-z0-9])курсовая(?:\s+работа)?(?![а-яёa-z0-9])/iu,'kursovaya'],
    [/(?<![а-яёa-z0-9])отч[её]т\s+(?:о\s+)?(?:прохождении\s+)?(?:\S+\s+){0,2}практик[аеуыи]?(?![а-яёa-z0-9])/iu,'praktika'],
    [/(?<![а-яёa-z0-9])магистерская\s+диссертация(?![а-яёa-z0-9])/iu,'magistr'],
    [/(?<![а-яёa-z0-9])дипломный\s+проект(?![а-яёa-z0-9])/iu,'specialist'],
    [/(?<![а-яёa-z0-9])(?:вкр|диплом)(?![а-яёa-z0-9])/iu,'vkr'],
    ...Object.entries({реферат:'referat',эссе:'esse',доклад:'doklad',ргр:'rgr',нир:'nir',статья:'statya',тезисы:'tezisy'}).map(([label,k])=>[new RegExp('(?<![а-яёa-z0-9])'+label+'(?![а-яёa-z0-9])','iu'),k])
  ];
  const hits=kinds.map(([re,k])=>[re.exec(n),k]).filter(([m])=>m);
  if(!hits.length) return g;
  if(hits.length>1) return {...g,conf:Math.min(.7,g.conf),why:'в имени файла указано несколько видов'};
  const [[m,k]]=hits;
  if(g.by==='structure' && g.conf>=.8 && g.kind!==k) return {...g,conf:.74,why:'название файла и структура указывают на разные виды'};
  const r={...g,kind:k,by:'filename',conf:.88,why:'по названию файла'};
  if(m[1]) r.header={...(g.header||{}),kind:k,num:m[1]};
  return r;
}
function syncStoGo(){
  const btn=$('stoGo');
  btn.disabled=!STO.file || !STO.kindReady || stoLoading || stoRunning;
  if(stoRunning)return;
  btn.firstChild.textContent=STO.kindReady && !STO.kindConfirmed ? 'Выбрать вид работы' :
    (btn.dataset.formatLabel || 'Оформить по СТО');
}
function stoReveal(el,block='center'){
  // Viewport movement must not interrupt a conversion in an embedded browser.
  try { el.scrollIntoView({block,behavior:'instant'}); } catch { try{ el.scrollIntoView(); }catch{} }
}
function stoResultMode(ready){
  $('stoFmt').classList.toggle('is-ready',ready);
  $('stoFmt').classList.remove('is-editing');
  document.body.classList.toggle('sto-result-mode',ready);
}
function invalidateStoResult(){
  if(!STO.last) return;
  if(STO.url) URL.revokeObjectURL(STO.url);
  STO.url=null; STO.last=null; STO.share=null;
  stoResultMode(false);
  $('stoRes').textContent='Вид работы изменён. Нажми «Оформить» ещё раз, чтобы скачать новую версию.';
  $('stoZOut').replaceChildren(); if(defenseTheme) defenseTheme.onChoice=null;
  if(window.zSync) zSync();
}
function setKind(k, auto, info){
  if(!WorkKinds.KINDS[k]) k = 'referat';
  if(!auto && STO.kind!==k) invalidateStoResult();
  STO.kind = k; const K = WorkKinds.KINDS[k];
  STO.kindConfirmed = !auto || Boolean(info && info.conf >= .85);
  $('kConfirm').classList.toggle('hide',STO.kindConfirmed);
  $('kConfirm').textContent='Использовать: '+K.name;
  $('stoToc').checked = !!K.toc;   // содержание — только там, где оно нужно
  const sure = auto && info && info.conf >= .85, why = auto && info && info.why ? info.why : '';
  $('kNote').textContent = (K.toc ? 'Содержание добавлю автоматически' : 'Содержание для этого вида не нужно') +
    (K.pages ? ', обычный объём ' + K.pages[0] + '–' + K.pages[1] + ' стр.' : '') + (K.src ? ', источников от ' + K.src : '') + '.';
  $('kNote').textContent = $('kNote').textContent.replace(/\.\.$/, '.');
  $('kFound').innerHTML = '<b>' + esc(K.name) + (STO.header && STO.header.num && (k === 'laba' || k === 'prakt') ? ' №' + esc(STO.header.num) : '') + '</b>' +
    '<small>' + (auto ? (sure ? 'Предложение: ' : 'Нужно подтвердить: ') + esc(why || 'явных признаков в документе нет') : 'выбрано вручную') + '</small>';
  $('kFoundBox').classList.toggle('unsure', !!auto && !sure);
  if(auto && !sure){ $('kPick').classList.remove('hide'); $('kChange').textContent = 'Готово'; }
  else if(auto){ $('kPick').classList.add('hide'); $('kChange').textContent = 'Изменить'; }
  // вид титульного листа идёт за видом работы, если титул не взят из файла
  const tt = WorkKinds.TO_TITLE[k]; if(tt && (!auto || !STO.fileTitleType)) $('tType').value = tt;
  titleSync();
  kindChips();
  const w = { kursovaya: 'курсовую', kproekt: 'курсовой проект', referat: 'реферат', esse: 'эссе', doklad: 'доклад', kontrol: 'контрольную', laba: 'лабораторную', prakt: 'практическую', rgr: 'РГР', praktika: 'отчёт о практике', nir: 'отчёт о НИР', statya: 'статью', tezisy: 'тезисы', vkr: 'ВКР', specialist: 'дипломный проект', magistr: 'диссертацию' }[k];
  $('stoGo').dataset.formatLabel = 'Оформить ' + (w || 'работу') + ' по СТО';
  if(!STO.last) stoStep(2);
  if(STO.last) stoKindReport();
  syncStoGo();
}
$('kConfirm').onclick = () => { if(STO.kindReady && !stoRunning && !stoLoading) setKind(STO.kind); };
$('kChips').addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if(b && STO.kindReady && !stoLoading && !stoRunning) setKind(b.dataset.kind); });
$('kMore').onclick = () => { const c = $('kChips'); c.classList.toggle('few'); $('kMore').textContent = c.classList.contains('few') ? 'Все виды работ ›' : 'Свернуть'; };
let stoSelection=0, stoRunning=false, stoLoading=false, stoImport;
for(const id of ['zCancelPdf','stoCancelPdf']) $(id).onclick=()=>stoImport?.abort();
async function stoPick(source){
  if(!source || stoRunning) return false;
  const errors=[$('stoErr'),$('zImportErr')], progress=[$('stoProgress'),$('zImport')];
  const tellError=text=>errors.forEach(el=>{el.textContent=text;});
  const tellProgress=(text='')=>{
    stoLoading=!!text;
    progress.forEach(el=>{
      if(el.textContent!==text) el.textContent=text;
      el.classList.toggle('hide',!text);
    });
    for(const id of ['zCancelPdf','stoCancelPdf']) $(id).classList.toggle('hide',!text);
  };
  tellError('');
  if(!StoInput.accepts(source)){ tellError('Загрузите DOCX или PDF. Старый .doc можно сохранить в Word как DOCX.'); return false; }
  const selection=++stoSelection;
  stoImport?.abort();
  stoImport=new AbortController();
  tellProgress();
  $('stoGo').disabled=true;
  $('stoZTop').disabled=true;
  let file=source;
  try {
    if(StoInput.isPdf(source)){
      tellProgress('Открываю PDF…');
      file=await StoInput.toDocx(source,{signal:stoImport.signal,onProgress:state=>{
        if(selection===stoSelection) tellProgress(StoInput.label(state));
      }});
    } else {
      stoLoading=true;
      await StoInput.checkDocx(source);
    }
  } catch(e) {
    if(selection===stoSelection){
      tellProgress();
      const reason=e.name==='AbortError' ? 'Импорт PDF отменён.' : e.message;
      tellError(reason+(STO.source ? ' Текущий файл не изменился.' : ''));
      syncStoGo();
      $('stoZTop').disabled=!STO.file||zBuilding;
    }
    return false;
  }
  if(selection !== stoSelection) return false;
  tellProgress();
  stoResultMode(false);
  $('stoRes').innerHTML = ''; $('stoZOut').innerHTML = ''; $('zBuildGate').classList.add('hide'); if(defenseTheme) defenseTheme.onChoice = null;
  if(STO.url){ URL.revokeObjectURL(STO.url); STO.url = null; }
  STO.source = source; STO.file = file; STO.last = null; STO.kindReady=false; STO.kindConfirmed=false; $('stoName').textContent = file.name; $('stoHint').textContent = 'проверь вид работы и титульник ниже';
  $('stoDrop').classList.add('has'); syncStoGo();
  if($('stoZTop') && window.Zashita) $('stoZTop').disabled = zBuilding;
  STO.fileTitle = false;
  // данные со старого титульника работы: собираем титул по форме СТО без ручного ввода
  $('stoKind').classList.add('hide');
  $('stoHint').textContent='Определяю вид работы…';
  STO.before = null; $('errSum').classList.add('hide'); $('errView').classList.add('hide'); $('errView').innerHTML = ''; delete $('errView').dataset.file;
  if (!StoInput.isPdf(source)) file.arrayBuffer().then(b => StoInspect.inspect(b, { all: true })).then(r => { if(STO.file === file){ STO.before = r; errSummary(); } }).catch(() => {});
  // поля конкретной работы — только из этого файла: тема и дисциплина прошлой работы сюда не переезжают
  ['tDiscipline','tTopic','tNum'].forEach(id => $(id).value = ''); STO.header = null; STO.fileTitleType = null;
  STO.titleP = file.arrayBuffer().then(b => Formatter.readTitle(b).catch(() => null).then(d => WorkKinds.guessDetailed(b, d && d.found ? d.type || d.workKind : null).catch(() => ({ kind: 'referat', by: 'default', conf: .2, why: '' })).then(g => {
    g = byFileName(g, file.name);
    if(STO.file !== file) return d;
    STO.header = g.header || null;
    if(d && d.found && d.type) STO.fileTitleType = d.type;
    setKind(g.kind, true, g); return d; }))).then(d => {
    if(STO.file !== file) return;
    if(d && d.found){
      // поля конкретной работы берём из файла, а личные (ФИО, группа…) — если в файле они есть
      ['type','num','discipline','topic','school','student','gender','direction','course','group','teacher','year'].forEach(k => { if(d[k] && $(tId(k))) $(tId(k)).value = d[k]; });
      STO.fileTitle = true;
    } else if(STO.header){
      // титульника нет, но есть шапка «Практическая работа №10 / тема» — из неё и соберём титул
      const h = STO.header; if(h.topic) $('tTopic').value = h.topic; if(h.num) $('tNum').value = h.num; if(h.discipline) $('tDiscipline').value = h.discipline;
    }
    titleSync();
    if(!STO.useTitle) $('stoTitle').open = true;   // не хватает ФИО или темы — сразу показываем поля
  }).catch(() => { if(STO.file===file) {setKind('referat',true,{conf:0});titleSync();} }).finally(()=>{
    if(STO.file!==file) return;
    STO.kindReady=true;
    $('stoKind').classList.remove('hide');
    $('stoHint').textContent=StoInput.isPdf(source) ? StoInput.note(file) : 'Проверь вид работы и титульник ниже.';
    syncStoGo();
  });
  const pdf=StoInput.isPdf(source);
  for(const id of ['zSourcePdf','stoSourcePdf']) $(id).classList.toggle('hide',!pdf);
  return true;
}
function stoOut(name){ return StoInput.stem(name) + ' (СТО САФУ).docx'; }
/* «Готовность к сдаче»: оформление после правки + правила вида работы */
async function stoKindReport(){
  const L = STO.last, box = $('stoReady'), kind=STO.kind || 'referat'; if(!L || !box) return;
  let kc = null;
  try{ kc = await WorkKinds.check(await L.blob.arrayBuffer(), kind, true); }catch(e){ if(STO.last===L) box.innerHTML = ''; return; }
  const gl = L.gost ? L.gost.items.filter(x => !x.ok && x.name !== 'Структура работы') : [];
  if(STO.last!==L || kind!==(STO.kind || 'referat')) return;
  const ins = L.ins, insRules = ins ? Object.keys(ins.byRule) : [];
  const errs = kc.items.filter(x => x.level === 'err'), warns = kc.items.filter(x => x.level === 'warn');
  const review = [...new Set(L.notes || [])], inspectorWarnings = ins?.warnings || [];
  const row = (text,how) => '<li><div>' + esc(text) + (how ? '<small class="how">' + esc(how) + '</small>' : '') + '</div></li>';
  const formatCount=ins?.issues.length || 0;
  const list=errs.concat(warns).map(x=>row(x.text,x.how));
  const checklist=review.map(t=>row(t)).concat(inspectorWarnings.slice(0,20).map(x=>row([x.where,x.rule,x.found].filter(Boolean).join(' · '),x.hint || x.need)));
  const reviewCount=review.length+inspectorWarnings.length;
  const group=(id,label,rows)=>rows.length ? '<details id="'+id+'"><summary>'+esc(label)+'</summary><ul>'+rows.join('')+'</ul></details>' : '';
  const count=(n,a,b,c)=>n+' '+plural(n,a,b,c);
  const items=[];
  if(formatCount) items.push(count(formatCount,'место по оформлению','места по оформлению','мест по оформлению'));
  if(list.length) items.push(count(list.length,'пункт по структуре','пункта по структуре','пунктов по структуре'));
  if(reviewCount) items.push(count(reviewCount,'подсказка','подсказки','подсказок'));
  box.innerHTML = '<div class="sto-summary"><strong>Что проверить перед сдачей</strong><p aria-live="polite">' +
    (items.length ? esc(items.join(' · ')) : (ins ? 'Автопроверка не нашла замечаний.' : 'Автопроверка оформления не завершилась.')) + '</p>' +
    group('stoStrict','Оформление · '+formatCount,insRules.map(r=>row(r+' ('+ins.byRule[r].length+')',
      ins.byRule[r].slice(0,3).map(x=>x.where+': '+x.found+' (нужно '+x.need+')').join(' • ')))) +
    group('kindGist','Структура: '+kc.name,list) +
    group('stoReview','Подсказки · '+reviewCount,checklist) +
    (ins ? '<details id="stoDetails"><summary>Подробный отчёт</summary><button class="btn" id="stoFinalReport" type="button">Скачать отчёт (.docx)</button><button class="btn" id="stoShare" type="button">Поделиться итогом</button><span class="muted" id="stoReportStatus" role="status"></span></details>' : '') +
    (gl.length || L.report?.length ? '<details id="stoGist"><summary>Что исправил сайт</summary><ul>' +
      (L.report || []).map(x=>row(x)).join('')+gl.map(x=>row('Дополнительная проверка: '+x.name,x.found+' (нужно '+x.need+')')).join('')+'</ul></details>' : '') +
    '</div>';

}
document.addEventListener('click',async e=>{
  const button=e.target.closest('#stoFinalReport');
  const current=STO.last;
  if(!button || !current?.ins || button.disabled) return;
  button.disabled=true;
  const name=stoOut(STO.file.name);
  try{
    const ins=current.ins;
    const manual=[...new Set(current.notes || [])].map(text=>({rule:'Ручная сверка',found:text,need:'Сверить перед сдачей'}));
    const blob=await StoReport.docx({...ins,warnings:[...ins.warnings,...manual]},{name});
    if(STO.last===current && button.isConnected) saveBlob(blob,StoInput.stem(name)+' (отчёт проверки).docx');
  }catch{
    if(button.isConnected) $('stoReportStatus').textContent='Не удалось скачать отчёт. Попробуй ещё раз.';
  }finally{button.disabled=false;}
});
/* предпросмотр страниц: docx-preview (Apache-2.0) + JSZip (MIT) — грузятся только по кнопке */
function loadScript(src){ return new Promise((ok, no) => { if(document.querySelector('script[src="' + src + '"]')) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Не загрузилось: ' + src)); document.head.appendChild(s); }); }
/* постраничная вёрстка .docx в box: docx-preview; возвращает host со страницами */
async function renderPages(box, buf, guides){
  await loadScript('vendor/jszip.min.js'); await loadScript('vendor/docx-preview.min.js?v=sto-notes-math1');
  const host = document.createElement('div'); host.className = 'pv-pages';
  await window.docx.renderAsync(buf, host, null, { className: 'pv', inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: true, renderHeaders: true, renderFooters: true, renderFootnotes: true, renderAltChunks: false, experimental: true, useBase64URL: true });
  for(const a of host.querySelectorAll('a[href]')){
    if(!a.getAttribute('href').startsWith('#')) a.removeAttribute('href');
  }
  box.appendChild(host);
  const pages = host.querySelectorAll('section.pv');
  pages.forEach((sec, i) => { const cs = getComputedStyle(sec);
    if(guides){ const g = document.createElement('div'); g.className = 'pv-guide'; g.style.cssText = 'top:' + cs.paddingTop + ';right:' + cs.paddingRight + ';bottom:' + cs.paddingBottom + ';left:' + cs.paddingLeft; sec.appendChild(g); }
    const n = document.createElement('span'); n.className = 'pv-n'; n.textContent = (i + 1) + ' / ' + pages.length; sec.appendChild(n); });
  // масштаб — у каждой страницы свой (альбомный лист шире книжного); zoom меняет и раскладку, высоту считать не нужно
  const fit = () => { const w = box.clientWidth - 24; pages.forEach(sec => { sec.style.zoom = ''; const k = Math.min(1, w / sec.offsetWidth); sec.style.zoom = k < 1 ? k.toFixed(4) : ''; }); };
  fit(); addEventListener('resize', fit);
  return host;
}
/* «Все ошибки с картинками»: исходный файл постранично, места с нарушениями обведены и пронумерованы */
const RULE_MANUAL = new Set(['Название таблицы: над таблицей']);
function errSummary(){
  const ins = STO.before, el = $('errSum'); if(!ins){ el.classList.add('hide'); return; }
  const paras = new Set(ins.issues.filter(x => x.gi >= 0).map(x => x.gi)).size;
  el.classList.remove('hide');
  el.innerHTML = ins.issues.length
    ? '<div><b>' + ins.issues.length + '</b> ' + plural(ins.issues.length, 'нарушение', 'нарушения', 'нарушений') + ' СТО' + (paras ? ' · отмечено абзацев: <b>' + paras + '</b>' : '') + '<small>' + (ins.grade ? esc(ins.grade) + ' · ' + ins.score + '% · ' : '') + (ins.warnings && ins.warnings.length ? ins.warnings.length + ' ' + plural(ins.warnings.length, 'рекомендация', 'рекомендации', 'рекомендаций') + ' · ' : '') + Object.keys(ins.byRule).slice(0, 3).map(r => esc(r) + ' — ' + ins.byRule[r].length).join(' · ') + '</small></div><button class="btn" id="errBtn" type="button">Посмотреть все — с картинками</button><button class="btn" id="repBtn" type="button">Скачать отчёт проверки</button>'
    : '<div><b>Нарушений не нашёл</b><small>' + (ins.grade ? esc(ins.grade) + ' · ' + ins.score + '% · ' : '') + ins.checked + ' ' + plural(ins.checked, 'абзац', 'абзаца', 'абзацев') + ' проверено — оформление всё равно приведу к единому виду</small></div><button class="btn" id="repBtn" type="button">Скачать отчёт проверки</button>';
}
async function openErrView(){
  const box = $('errView'), ins = STO.before; if(!ins || !STO.file) return;
  if(!box.classList.contains('hide')){ box.classList.add('hide'); $('errBtn').textContent = 'Посмотреть все — с картинками'; return; }
  box.classList.remove('hide'); $('errBtn').textContent = 'Скрыть';
  if(box.dataset.file === STO.file.name + STO.file.size) return;
  box.dataset.file = STO.file.name + STO.file.size;
  box.innerHTML = '<div class="muted" style="padding:14px">Вёрстаю страницы и отмечаю места…</div>';
  try{
    const buf = await STO.file.arrayBuffer();
    const pv = document.createElement('div'); pv.className = 'sto-prev';
    box.innerHTML = ''; box.appendChild(pv);
    const host = await renderPages(pv, buf, false);
    const rp = [...host.querySelectorAll('article p')], norm = t => (t || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    const find = x => { const want = norm(x.text); if(rp[x.gi] && norm(rp[x.gi].textContent) === want) return rp[x.gi];
      for(let d = 1; d < 25; d++) for(const k of [x.gi + d, x.gi - d]) if(rp[k] && norm(rp[k].textContent) === want) return rp[k]; return null; };
    // группы по абзацам, в порядке документа
    const groups = new Map();
    ins.issues.filter(x => x.gi >= 0).sort((a, b) => a.gi - b.gi).forEach(x => { const g = groups.get(x.gi) || { x, list: [] }; g.list.push(x); groups.set(x.gi, g); });
    let n = 0; const rows = [];
    for(const g of groups.values()){
      const el = find(g.x); n++;
      if(el){ el.classList.add('pv-err'); el.dataset.n = n; el.id = 'pvErr' + n; }
      rows.push('<li' + (el ? ' data-go="' + n + '"' : '') + '><b class="en">' + n + '</b><div><span class="et">' + esc(g.x.text || g.x.where) + '</span>' +
        g.list.map(x => '<small' + (x.hint ? ' title="' + esc(x.hint) + '"' : '') + '>' + esc(x.rule) + (x.clause ? ' <em class="cl">п. ' + esc(x.clause) + '</em>' : '') + ': ' + esc(String(x.found)) + ' → ' + esc(String(x.need)) + ' <em class="' + (RULE_MANUAL.has(x.rule) ? 'man' : 'auto') + '">' + (RULE_MANUAL.has(x.rule) ? 'вручную' : 'исправлю') + '</em></small>').join('') + '</div></li>');
    }
    const other = ins.issues.filter(x => x.gi < 0);
    box.insertAdjacentHTML('beforeend', '<ol class="err-list">' + rows.join('') + other.map(x => '<li><b class="en">•</b><div><span class="et">' + esc(x.where) + '</span><small' + (x.hint ? ' title="' + esc(x.hint) + '"' : '') + '>' + esc(x.rule) + (x.clause ? ' <em class="cl">п. ' + esc(x.clause) + '</em>' : '') + ': ' + esc(String(x.found)) + ' → ' + esc(String(x.need)) + ' <em class="auto">исправлю</em></small></div></li>').join('') + (ins.warnings||[]).map(x => '<li><b class="en">•</b><div><span class="et">' + esc(x.where) + '</span><small' + (x.hint ? ' title="' + esc(x.hint) + '"' : '') + '>' + esc(x.rule) + (x.clause ? ' <em class="cl">п. ' + esc(x.clause) + '</em>' : '') + ': ' + esc(String(x.found)) + ' <em class="man">рекомендация</em></small></div></li>').join('') + '</ol>');
    box.querySelectorAll('[data-go]').forEach(li => li.onclick = () => { const t = document.getElementById('pvErr' + li.dataset.go); if(!t) return;
      const top = t.getBoundingClientRect().top - pv.getBoundingClientRect().top + pv.scrollTop - 60;
      pv.scrollTo({ top, behavior: calm ? 'auto' : 'smooth' }); t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash'); });
  }catch(e){ box.innerHTML = '<div class="err" style="padding:12px">Не получилось показать страницы: ' + esc(e.message || String(e)) + '</div>'; }
}
document.addEventListener('click', e => { if(e.target.closest('#errBtn')) openErrView(); });
async function stoReportDl(){
  if(!STO.before || !STO.file) return;
  try{
    const blob = await StoReport.docx(STO.before, STO.file);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = STO.file.name.replace(/\.docx$/i, '') + ' — проверка СТО.docx';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }catch(e){ alert('Не получилось собрать отчёт: ' + (e.message || e)); }
}
document.addEventListener('click', e => { if(e.target.closest('#repBtn')) stoReportDl(); });
/* общая статистика оформления (функция arktika-pulse): работ сегодня, исправлено нарушений, всего */
const STO_COUNT_URL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? '/pulse' : 'https://functions.yandexcloud.net/d4e43red8p3b1m9jftnf';
function stoStatShow(d){
  const el = $('stoCount'); if(!el || !d) return;
  const v = { today: d.today ? +d.today.n || 0 : null, fixed: d.fixed != null ? +d.fixed : null, n: d.n != null ? +d.n : null };
  for(const [k, n] of Object.entries(v)){ const b = el.querySelector('[data-k="' + k + '"]'); if(!b) continue; const no = n == null || isNaN(n); b.parentNode.classList.toggle('nodata', no); if(!no) b.textContent = n.toLocaleString('ru-RU'); }
  const t = el.querySelector('[data-k="today"]'); if(t && v.today != null) t.nextElementSibling.textContent = plural(v.today, 'работа сегодня', 'работы сегодня', 'работ сегодня');
  const f = el.querySelector('[data-k="fixed"]'); if(f && v.fixed != null) f.nextElementSibling.textContent = plural(v.fixed, 'нарушение исправлено', 'нарушения исправлено', 'нарушений исправлено');
  const a = el.querySelector('[data-k="n"]'); if(a && v.n != null) a.nextElementSibling.textContent = plural(v.n, 'работа всего', 'работы всего', 'работ всего');
  el.classList.toggle('on', !!v.n);   // пока работ нет, пустую полоску из нулей не показываем
}
function stoCount(ev, extra){
  let s = ''; try{ s = localStorage.getItem('arktika.pid') || ''; }catch(e){}
  fetch(STO_COUNT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ ev, s }, extra || {})), keepalive: true })
    .then(r => r.ok ? r.json() : null).then(stoStatShow).catch(() => {});
}
stoCount('sto-count');
/* «Моя статистика» — только в этом браузере */
function stoStats(r){
  const st = lsGet('sto.stats', { works: 0, fixed: 0, notes: 0, since: Date.now() });
  st.works++; st.fixed += r.report.length; st.notes += r.notes.length; lsSet('sto.stats', st);
  const min = st.works * 25 + st.fixed * 2;   // грубо: ~25 минут ручного оформления на работу и пара минут на каждую правку
  const h = min >= 90 ? Math.round(min / 6) / 10 + ' ч' : min + ' мин';
  $('stoRes').insertAdjacentHTML('beforeend', '<details class="sto-more" style="margin-top:14px"><summary><span>Моя статистика</span><small>с ' + new Date(st.since).toLocaleDateString('ru-RU') + ', хранится только в этом браузере</small></summary>' +
    '<div class="mystats"><div><b>' + st.works + '</b><small>' + plural(st.works, 'работа оформлена', 'работы оформлено', 'работ оформлено') + '</small></div><div><b>' + st.fixed + '</b><small>' + plural(st.fixed, 'правка', 'правки', 'правок') + ' сделано</small></div><div><b>' + h.replace('.', ',') + '</b><small>сэкономлено примерно</small></div></div>' +
    '<div class="mysave">Сравнение с ручным оформлением в Word — оценка, не замер.</div></details>');
}
/* карточка для чата группы: «167 → 0 нарушений · Лабораторная №4» — PNG 1080×1350 */
async function shareCard(d){
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  try { await document.fonts.ready; } catch (e) {}
  // шрифты сайта, а если не загрузились — обычный рубленый: на карточке не должно быть засечек
  const disp = 'Unbounded, Onest, "Segoe UI", Roboto, Arial, sans-serif', body = 'Onest, "Segoe UI", Roboto, Arial, sans-serif';
  let gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#040814'); gr.addColorStop(.55, '#0a1d3d'); gr.addColorStop(.56, '#0b2a55'); gr.addColorStop(1, '#040c1e');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  // северное сияние
  for (const [x, y, r, col] of [[200, 260, 420, 'rgba(94,242,208,.30)'], [620, 200, 460, 'rgba(90,160,255,.28)'], [930, 330, 380, 'rgba(139,123,255,.26)']]) {
    const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(0, 0, W, H); }
  // звёзды — только там, где нет текста: над заголовком и справа
  g.fillStyle = 'rgba(210,235,255,.7)'; for (let i = 0; i < 90; i++) { const x = (i * 197) % W, y = (i * 89) % 700; if (x < 700 && y > 70) continue; g.beginPath(); g.arc(x, y, i % 4 ? 1.4 : 2.4, 0, 7); g.fill(); }
  // вода и айсберг под ней
  const wl = 742; g.fillStyle = 'rgba(10,40,90,.55)'; g.fillRect(0, wl, W, H - wl);
  g.strokeStyle = 'rgba(170,225,255,.7)'; g.lineWidth = 3; g.beginPath(); for (let x = 0; x <= W; x += 60) { g.quadraticCurveTo(x - 30, wl - 8, x, wl); } g.stroke();
  g.fillStyle = 'rgba(110,180,255,.18)'; g.strokeStyle = 'rgba(170,225,255,.45)'; g.lineWidth = 3;
  g.beginPath(); [[860, wl + 30], [930, wl + 110], [1020, wl + 300], [980, H], [760, H], [700, wl + 240], [740, wl + 90]].forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fill(); g.stroke();
  // текст
  g.fillStyle = '#7fb6ff'; g.font = '600 30px ' + body; g.fillText('АЙСБЕРГ · ОФОРМЛЕНИЕ ПО СТО', 80, 130);
  g.fillStyle = '#eaf6ff'; g.font = '600 150px ' + disp; const big = d.before + ' → ' + d.after; g.fillText(big, 80, 380);
  g.fillStyle = '#aab3c7'; g.font = '500 44px ' + body; g.fillText(plural(d.before, 'нарушение', 'нарушения', 'нарушений') + ' СТО', 84, 460); g.fillText(d.after ? 'исправлено автоматически' : 'исправлено — можно сдавать', 84, 518);
  g.fillStyle = '#5ef2d0'; g.font = '600 46px ' + disp; g.fillText(d.kind, 80, 640);
  // сургучная печать
  const sx = 900, sy = 250; const sg = g.createRadialGradient(sx - 30, sy - 30, 10, sx, sy, 110); sg.addColorStop(0, '#ff8a9c'); sg.addColorStop(.6, '#d02848'); sg.addColorStop(1, '#8e1029');
  g.save(); g.translate(sx, sy); g.rotate(-.2); g.fillStyle = sg; g.beginPath(); g.arc(0, 0, 105, 0, 7); g.fill();
  g.strokeStyle = 'rgba(255,240,244,.55)'; g.lineWidth = 4; g.beginPath(); g.arc(0, 0, 82, 0, 7); g.stroke();
  g.fillStyle = '#fff3f5'; g.textAlign = 'center'; g.font = '700 30px ' + disp; g.fillText('СТО', 0, -22); g.fillText('САФУ', 0, 16); g.font = '700 38px ' + disp; g.fillText('✓', 0, 58); g.restore();
  g.textAlign = 'left'; g.fillStyle = '#eaf6ff'; g.font = '600 40px ' + disp; g.fillText('arktika-app.ru', 80, H - 140);
  g.fillStyle = '#aab3c7'; g.font = '500 32px ' + body; g.fillText('бесплатно · файл не уходит с устройства', 80, H - 88);
  return new Promise(r => c.toBlob(r, 'image/png'));
}
async function stoShare(){
  const d = STO.share; if (!d) return;
  const btn = $('stoShare'); if (btn) btn.disabled = true;
  try {
    const blob = await shareCard(d), file = new File([blob], 'Айсберг — ' + d.before + ' → ' + d.after + '.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], text: 'Оформил работу по СТО за минуту: ' + d.before + ' → ' + d.after + ' нарушений. https://arktika-app.ru/antiplagiat/' });
    else saveBlob(blob, file.name);
  } catch (e) {}
  if (btn) btn.disabled = false;
}
document.addEventListener('click', e => { if (e.target.closest('#stoShare')) stoShare(); });
// Let WebKit paint the progress state before starting ZIP/XML work. The
// fallback also releases this wait if the tab becomes hidden between frames.
function stoPaint(){
  if(document.visibilityState!=='visible')return Promise.resolve();
  return new Promise(resolve=>{
    let second=0;
    const finish=()=>{clearTimeout(timer);cancelAnimationFrame(first);cancelAnimationFrame(second);resolve();};
    const first=requestAnimationFrame(()=>{second=requestAnimationFrame(finish);});
    const timer=setTimeout(finish,120);
  });
}
async function stoRun(){
  if(!STO.file || !STO.kindReady || stoLoading || stoRunning) return;
  if(!STO.kindConfirmed){
    $('kPick').classList.remove('hide');
    $('kChange').textContent='Готово';
    const confirm=$('kConfirm');
    confirm.focus({preventScroll:true});
    stoReveal(confirm);
    return;
  }
  stoRunning = true;
  const btn = $('stoGo');
  btn.disabled = true; btn.setAttribute('aria-busy','true'); btn.firstChild.textContent='Оформляю…'; $('stoErr').textContent = '';
  const res=$('stoRes');
  res.innerHTML='<p class="muted sto-processing" role="status"><svg class="sto-motion-icon" viewBox="0 0 42 42" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.5"><circle class="sto-motion-track" cx="21" cy="21" r="16"/><circle class="sto-motion-spin" cx="21" cy="21" r="16" stroke-dasharray="26 75" stroke-linecap="round"/></svg>Оформляю документ…</p>';
  if(document.body.dataset.mode==='sto') stoReveal(res.firstElementChild,'nearest');
  try{
    const spinner=res.querySelector('.sto-motion-spin');
    if(document.visibilityState==='visible' && document.body.dataset.mode==='sto' &&
       !matchMedia('(prefers-reduced-motion: reduce)').matches){
      await new Promise(resolve=>{
        const finish=()=>{clearTimeout(timer);spinner.removeEventListener('animationstart',finish);resolve();};
        const timer=setTimeout(finish,140);
        spinner.addEventListener('animationstart',finish,{once:true});
      });
    }
    await stoPaint();
    const visibleSince=performance.now();
    try{ await STO.titleP; }catch(e){}
    const buf = await STO.file.arrayBuffer();
    const r = await Formatter.formatDocx(buf, { profile: 'safu', binding: $('stoBind').checked, toc: $('stoToc').checked,
      typography: $('stoTypo').checked, unwrap: !StoInput.isPdf(STO.source || STO.file), size: $('stoSmall').checked ? 12 : 14, titleXml: STO.useTitle ? StoTools.titleXml(titleData()) : null,
      dropHeader: !!(STO.useTitle && STO.header && !STO.fileTitle) });
    // Keep fast operations perceptible without extending already slow ones.
    const left=520-(performance.now()-visibleSince);
    if(left>0 && document.visibilityState==='visible' && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      await new Promise(resolve=>setTimeout(resolve,left));
    if(STO.url) URL.revokeObjectURL(STO.url);
    STO.url = URL.createObjectURL(r.blob);
    const name=stoOut(STO.file.name);
    const locked=payLocked('format',STO.source || STO.file);
    const currentKind=WorkKinds.KINDS[STO.kind]?.name || 'Вид не указан';
    $('stoRes').innerHTML='<header class="sto-result-head" id="stoResultHead" tabindex="-1"><div class="sto-result-lead">' +
      '<span class="sto-result-mark" aria-hidden="true"><svg class="sto-motion-icon" viewBox="0 0 42 42" focusable="false" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle class="sto-motion-track" cx="21" cy="21" r="16"/><circle class="sto-motion-ring" cx="21" cy="21" r="16" pathLength="1" transform="rotate(-90 21 21)"/><path class="sto-motion-tick" d="M14.5 21.3l4.3 4.3 9-9.2" pathLength="1"/></svg></span>' +
      '<div><h2>Работа оформлена</h2><p class="muted">'+esc((STO.source||STO.file).name)+' · '+esc(currentKind)+'</p></div></div>' +
      '<div class="sto-result-nav"><button class="link" id="stoEditSetup" type="button" aria-expanded="false">Изменить вид или титул</button>' +
      '<button class="link" id="stoNewFile" type="button">Другой файл</button></div></header>' +
      '<div class="sto-dl"><a class="primary" id="stoDl" href="'+STO.url+'" download="'+esc(name)+'">'+(locked ? 'Скачать DOCX · '+payFrom('fmt') : 'Скачать DOCX')+'</a>' +
      '<button class="btn" id="stoPdf" type="button">PDF / печать</button></div>' +
      (r.stats?.tocRefresh ? '<p class="muted" id="stoTocRefresh">В DOCX: щёлкни по оглавлению в Word и выбери «Обновить таблицу → Только номера страниц». В PDF номера рассчитываются при печати.</p>' : '');
    const result=STO.last={blob:r.blob,report:r.report,notes:r.notes,ins:null};
    const td=titleData(), K=WorkKinds.KINDS[STO.kind], tt=StoTools.TITLE_TYPES[td.type] || {};
    const initialIssues=STO.before?.issues.length || 0;
    STO.share={before:initialIssues,after:0,kind:(tt.name || K?.name || 'Работа') + (tt.numbered && td.num ? ' №' + td.num : '')};
    res.querySelector('.sto-dl').insertAdjacentHTML('afterend',
      '<section class="sto-inline-preview" aria-labelledby="stoInlineTitle">' +
      '<h3 id="stoInlineTitle">Предпросмотр готового документа</h3>' +
      '<p class="muted">Листай страницы и проверяй оформление.</p>' +
      '<div id="stoInline"></div></section><div id="stoReady"><p class="muted" role="status">Проверяю оформление…</p></div>');
    stoResultMode(true);
    stoStep(4);
    if(document.body.dataset.mode==='sto') stoReveal($('stoResultHead'),'start');
    const inline=$('stoInline');
    inline.innerHTML='<p class="muted" role="status">Готовлю предпросмотр…</p>';
    void stoPaint().then(()=>{
      if(STO.last!==result || !inline.isConnected)return;
      try{ StoExport.inline(inline,r.blob,name); }
      catch{ inline.textContent='Предпросмотр не открылся. Готовый DOCX можно скачать выше.'; }
    });
    // A slow or failed check must not stop preview or erase a formatted document.
    const ready=$('stoReady');
    const opts={size:$('stoSmall').checked ? 12 : 14,binding:$('stoBind').checked};
    void (async()=>{
      try{
        const buf=await r.blob.arrayBuffer();
        try{ result.ins=await StoInspect.inspect(buf,opts); }catch{}
        if(STO.last!==result || !ready.isConnected)return;
        if(result.ins) STO.share.after=result.ins.issues.length;
        try{ result.gost=await Iceberg.gostCheck(buf); }catch{}
        if(STO.last!==result || !ready.isConnected)return;
        await stoKindReport();
        if(STO.last!==result || !ready.isConnected)return;
        if(!ready.childElementCount)ready.textContent='Не удалось завершить автопроверку. Готовый DOCX доступен выше.';
        stoStats(r);
        const fixedN=Math.max(0,initialIssues-(result.ins?.issues.length ?? initialIssues))+(r.stats?.unwrap || 0);
        stoCount('sto',{fixed:fixedN,kind:STO.kind || ''});
      }catch{
        if(STO.last===result && ready.isConnected && !ready.querySelector('.sto-summary')){
          ready.textContent='Не удалось завершить автопроверку. Готовый DOCX доступен выше.';
        }
      }
    })();
    if(window.zSync)try{ zSync(); }catch{}
    void ringFromSto(r.blob).then(note=>{
      if(note && STO.last===result && ready.isConnected)ready.insertAdjacentHTML('beforebegin','<p class="muted">'+esc(note)+'</p>');
    }).catch(()=>{});
  }catch(e){
    stoResultMode(false);
    res.replaceChildren();
    const alert=$('stoErr');
    alert.textContent=e.message || 'Не получилось оформить файл.';
    if(document.body.dataset.mode==='sto')stoReveal(alert);
  }finally{
    btn.removeAttribute('aria-busy');
    stoRunning=false;
    syncStoGo();
  }
}
document.addEventListener('click',e=>{
  if(e.target.closest('#stoNewFile')){ $('stoFile').click(); return; }
  const edit=e.target.closest('#stoEditSetup');
  if(!edit || stoRunning || stoLoading) return;
  const open=$('stoFmt').classList.toggle('is-editing');
  edit.setAttribute('aria-expanded',String(open));
  edit.textContent=open ? 'Скрыть настройки' : 'Изменить вид или титул';
  if(open) {
    $('kPick').classList.remove('hide');
    $('kChange').textContent='Готово';
    $('stoKind').scrollIntoView({block:'center',behavior:calm?'auto':'smooth'});
  } else $('stoResultHead').scrollIntoView({block:'start',behavior:'auto'});
});
$('stoDrop').onclick = () => $('stoFile').click();
$('stoDrop').onkeydown = e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); $('stoFile').click(); } };
$('stoFile').onchange = e => { stoPick(e.target.files[0]); e.target.value = ''; };
['dragenter','dragover'].forEach(ev => $('stoDrop').addEventListener(ev, e => { e.preventDefault(); $('stoDrop').classList.add('over'); }));
['dragleave','drop'].forEach(ev => $('stoDrop').addEventListener(ev, e => { e.preventDefault(); $('stoDrop').classList.remove('over'); }));
$('stoDrop').addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if(f) stoPick(f); });
$('stoGo').onclick = stoRun;
document.addEventListener('click', async e => { if(e.target.id === 'btnStoFix' && S.docx){ setMode('sto'); if(await stoPick(S.docx)) { await STO.titleP; $('stoKind').scrollIntoView({block:'center',behavior: calm ? 'auto' : 'smooth'}); } } });
$('kChange').onclick = () => { const k = $('kPick'); k.classList.toggle('hide'); $('kChange').textContent = k.classList.contains('hide') ? 'Изменить' : 'Готово'; };
/* ---------- режим страницы: оформление по СТО или проверка ---------- */
const TOOL = {sto: 'sto', check: 'checkHead', zashita: 'zashita'};
function setModePlain(m){
  document.body.dataset.mode = m;
  document.querySelectorAll('#modes [data-mode]').forEach(b => {const selected=b.dataset.mode===m;b.setAttribute('aria-selected',String(selected));b.tabIndex=selected?0:-1;});
  Object.entries(TOOL).forEach(([k, id]) => { const el = $(id); if(el) el.style.viewTransitionName = k === m ? 'tool' : ''; });
  try{ localStorage.setItem('mode', m); }catch(e){}
  routePill();
}
/** Переключить шаг. animate — с переходом «сквозь воду» (по нажатию), без него — сразу (при загрузке, из кода). */
function setMode(m, scroll, animate){
  if(!['sto', 'check', 'zashita'].includes(m)) m = 'sto';
  const same = document.body.dataset.mode === m;
  if(animate && !same && !calm && document.startViewTransition) document.startViewTransition(() => setModePlain(m));
  else setModePlain(m);
  if(scroll){
    const top = $('modes').getBoundingClientRect().top + scrollY - 10;
    if(scrollY < top - 4) scrollTo({top, behavior: calm ? 'auto' : 'smooth'});
  }
}
/* подсветка выбранного шага переезжает к нему */
function routePill(){
  const pill = $('routePill'), b = document.querySelector('#modes button[aria-selected=true]'); if(!pill || !b) return;
  const r = $('modes').getBoundingClientRect(), q = b.getBoundingClientRect();
  pill.style.width = q.width + 'px'; pill.style.height = q.height + 'px';
  pill.style.transform = `translate(${q.left - r.left - $('modes').clientLeft}px,${q.top - r.top - $('modes').clientTop}px)`;
  $('modes').classList.add('pill-on');
}
let pillT = 0; addEventListener('resize', () => { $('modes').classList.add('resizing'); requestAnimationFrame(routePill); clearTimeout(pillT);
  pillT = setTimeout(() => { routePill(); $('modes').classList.remove('resizing'); }, 250); });   // при смене размера подсветка не «едет», а сразу на месте
if('ResizeObserver' in window) new ResizeObserver(routePill).observe($('modes'));
$('modes').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if(!b) return;
  if(!calm){ const s = document.createElement('i'); s.className = 'sonar'; b.appendChild(s); setTimeout(() => s.remove(), 950); }
  goStep(b.dataset.mode); });
$('modes').addEventListener('keydown', e => {
  const b=e.target.closest('[role=tab]');
  if(!b || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();
  const tabs=[...$('modes').querySelectorAll('[role=tab]')], i=tabs.indexOf(b);
  const next=tabs[e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
  const selected=document.activeElement;
  next.tabIndex=0;
  if(selected && selected!==next)selected.tabIndex=-1;
  next.focus({preventScroll:true});
  // Enter/Space activate the focused tab using its native button behavior.
});

/* ---------- «брось работу в воду»: один файл на все три шага ---------- */
const DOCK = {file: null};
/* моушн броска: файл по дуге летит из точки броска в воду у айсберга, всплеск, круги, айсберг качается */
function splashFly(from){
  if(calm) return;
  const hero = $('hero'), hr = hero.getBoundingClientRect();
  const phone = innerWidth <= 760, water = hr.top + hr.height * (1 - (phone ? .24 : .36));
  if(water < -40 || water > innerHeight + 40) return;
  const berg = document.querySelector('.berg'), br = berg ? berg.getBoundingClientRect() : null;
  /* всё в координатах страницы — прокрутка во время полёта ничего не сдвигает */
  const Y = scrollY, tx = br ? br.left + br.width * (phone ? .2 : .12) : innerWidth * .62, ty = water + Y;
  const sx = from ? from[0] : $('dock').getBoundingClientRect().left + 44, sy = (from ? from[1] : $('dock').getBoundingClientRect().top + 40) + Y;
  const fly = document.createElement('div'); fly.className = 'fly'; fly.textContent = 'DOCX'; $('splashLayer').appendChild(fly);
  const peak = Math.min(sy, ty) - Math.max(120, Math.abs(tx - sx) * .35);
  const pts = [], N = 24;
  for(let i = 0; i <= N; i++){ const t = i / N, x = sx + (tx - sx) * t, y = (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * peak + t * t * ty;
    pts.push({transform: `translate(${x}px,${y}px) rotate(${t * 220 - 20}deg) scale(${1 - t * .45})`, opacity: t > .93 ? 0 : 1}); }
  fly.animate(pts, {duration: 900, easing: 'cubic-bezier(.45,.05,.55,.95)', fill: 'forwards'}).onfinish = () => { fly.remove(); splashAt(tx, ty); };
}
function splashAt(x, top){
  const L = $('splashLayer');
  for(let i = 0; i < 3; i++){ const r = document.createElement('i'); r.className = 'ring'; r.style.left = x + 'px'; r.style.top = top + 'px'; L.appendChild(r); setTimeout(() => r.remove(), 2600); }
  for(let i = 0; i < 9; i++){ const d = document.createElement('i'); d.className = 'spray'; d.style.left = x + 'px'; d.style.top = top + 'px'; L.appendChild(d);
    const a = -Math.PI / 2 + (Math.random() - .5) * 1.6, v = 60 + Math.random() * 70;
    d.animate([{transform: 'translate(0,0)', opacity: 1}, {transform: `translate(${Math.cos(a) * v * .6}px,${Math.sin(a) * v}px)`, opacity: 1, offset: .45}, {transform: `translate(${Math.cos(a) * v}px,${10}px)`, opacity: 0}],
      {duration: 800 + Math.random() * 300, easing: 'cubic-bezier(.2,.6,.4,1)'}).onfinish = () => d.remove(); }
  const berg = document.querySelector('.berg'); if(berg){ berg.classList.remove('bob'); void berg.offsetWidth; berg.classList.add('bob'); setTimeout(() => berg.classList.remove('bob'), 2300); }
}
function dockTake(file, from){
  if(!file) return;
  if(!/\.(docx|pdf|txt|md)$/i.test(file.name)){ $('dockHint').textContent = 'Нужен файл .docx, .pdf или .txt'; return; }
  DOCK.file = file;
  const d = $('dock');
  $('dockName').textContent = file.name;
  $('dockHint').textContent = 'Теперь выбери шаг: проверка, оформление или защита';
  $('dockGo').textContent = 'Другой файл';
  d.classList.add('has'); d.classList.remove('splash'); void d.offsetWidth; d.classList.add('splash');
  splashFly(from);
  const route = $('modes'); route.classList.add('has-file'); route.classList.remove('rise'); void route.offsetWidth; route.classList.add('rise');
  setTimeout(() => { const r = route.getBoundingClientRect();     // сначала всплеск, потом — к шагам
    if(r.top > innerHeight - 120 || r.bottom < 0) scrollTo({top: scrollY + r.top - innerHeight * .45, behavior: calm ? 'auto' : 'smooth'}); }, calm ? 0 : 1500);
}
/** Шаг выбран: если брошен файл — сразу отдаём его этому шагу и запускаем. */
async function goStep(m){
  const f = DOCK.file;
  if(m==='zashita'){
    setMode(m,false,false);
    $('zashita').scrollIntoView({block:'start',behavior:calm?'auto':'smooth'});
  }else setMode(m,!!f,true);
  if(!f) return;
  DOCK.file = null; $('modes').classList.remove('has-file');
  $('dockHint').textContent = 'Передал «' + (m === 'check' ? 'Проверке' : m === 'sto' ? 'Оформлению' : 'Защите') + '». Можно бросить следующий файл';
  if(m === 'check'){ await takeFile(f); if($('text').value.trim()) $('btnCheck').click(); return; }
  if(!StoInput.accepts(f)){ (m === 'sto' ? $('stoErr') : $('stoZOut')).textContent = 'Для этого шага нужен DOCX или PDF.'; return; }
  if(!await stoPick(f)) return;
  if(m === 'sto'){ await STO.titleP; $('stoKind').scrollIntoView({block:'center',behavior:calm?'auto':'smooth'}); }
  else { $('stoZTop').focus({ preventScroll:true }); }
}
$('dock').onclick = () => $('dockFile').click();
$('dockFile').onchange = e => { dockTake(e.target.files[0]); e.target.value = ''; };
/* файл тащат над страницей: круги по воде от курсора; бросили мимо полей — файл ложится в «воду» */
(function(){
  let depth = 0;
  const has = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  addEventListener('dragenter', e => { if(!has(e)) return; depth++; document.body.classList.add('dragging'); });
  const off = () => { depth = 0; document.body.classList.remove('dragging'); $('dock').classList.remove('over'); };
  addEventListener('dragleave', e => { const out = e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth || e.clientY >= innerHeight;
    if(--depth <= 0 || out) off(); });   // ушли за край окна — убираем сразу
  addEventListener('dragend', off); addEventListener('blur', off);
  addEventListener('dragover', e => { if(!has(e)) return; e.preventDefault();
    const f = $('flood'); f.style.setProperty('--fx', e.clientX + 'px'); f.style.setProperty('--fy', e.clientY + 'px'); });
  addEventListener('drop', e => { depth = 0; document.body.classList.remove('dragging');
    if(e.defaultPrevented || !has(e)) return; e.preventDefault(); dockTake(e.dataTransfer.files[0], [e.clientX, e.clientY]); });
  $('dock').addEventListener('dragover', e => { e.preventDefault(); $('dock').classList.add('over'); });
  $('dock').addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); depth = 0; document.body.classList.remove('dragging'); $('dock').classList.remove('over'); dockTake(e.dataTransfer.files[0], [e.clientX, e.clientY]); });
  $('dock').addEventListener('dragleave', () => $('dock').classList.remove('over'));
})();
/* панель шагов прилипла к верху — сжимается */
if('IntersectionObserver' in window) new IntersectionObserver(es => { $('modes').classList.toggle('stuck', !es[0].isIntersecting && es[0].boundingClientRect.top < 0); requestAnimationFrame(routePill); }).observe($('routeSentinel'));
/* «погружение»: чем глубже страница, тем заметнее подводный свет */
(function(){
  if(calm) return;
  let t = false;
  const deep = $('deep');
  const upd = () => { t = false; const h = $('hero').offsetHeight || innerHeight, v = Math.min(1, Math.max(0, (scrollY - h * .35) / (h * .5)));
    deep.classList.toggle('on', v > .35); };   // слой включается целиком с плавным переходом, а не меняется каждый кадр
  addEventListener('scroll', () => { if(!t){ t = true; requestAnimationFrame(upd); } }, {passive: true}); upd();
})();
const MODES = ['#sto', '#check', '#zashita'];
document.addEventListener('click', e => { const a = e.target.closest('a[href="#sto"],a[href="#check"],a[href="#zashita"]'); if(!a) return; e.preventDefault(); setMode(a.getAttribute('href').slice(1), true); });
addEventListener('hashchange', () => { if(MODES.includes(location.hash)) setMode(location.hash.slice(1), true); });
setMode(MODES.includes(location.hash) ? location.hash.slice(1) : (() => { try{ return localStorage.getItem('mode') || 'sto'; }catch(e){ return 'sto'; } })(), MODES.includes(location.hash));
/* шаг 3 «Защита»: тот же файл, что и в оформлении (STO.file) — выбранный там виден здесь, и наоборот */
window.zSync = zSync;
function zSync(){
  $('zName').textContent=STO.source ? 'Заменить файл' : 'Добавить свою работу';
  const note=STO.source && StoInput.isPdf(STO.source) ? StoInput.note(STO.file) : '';
  $('zHint').textContent=STO.source ? [STO.source.name,STO.last?'Используется оформленная версия.':'',note].filter(Boolean).join(' · ') :
    'DOCX или PDF. Можно перетащить файл сюда.';
}
for(const id of ['zSourcePdf','stoSourcePdf']) $(id).onclick=()=>{
  if(STO.source && StoInput.isPdf(STO.source)) saveBlob(STO.source,STO.source.name);
};
$('zDrop').onclick = () => $('stoFile').click();
['dragenter','dragover'].forEach(ev => $('zDrop').addEventListener(ev, e => { e.preventDefault(); $('zDrop').classList.add('over'); }));
['dragleave','drop'].forEach(ev => $('zDrop').addEventListener(ev, e => { e.preventDefault(); $('zDrop').classList.remove('over'); }));
$('zDrop').addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if(f) stoPick(f); });
{ const plain = stoPick; stoPick = async f => { const ok = await plain(f); zSync(); return ok; }; } zSync();

const lsGet = (k, d) => { try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch(e){ return d; } };
const lsSet = (k, v) => { try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} };

/* ---------- титульный лист ---------- */
const T_FIELDS = ['type','num','school','discipline','topic','kind','ptype','place','from','to','student','gender','direction','course','group','teacher','year'];
const tId = f => 't' + f[0].toUpperCase() + f.slice(1);
$('tType').innerHTML = Object.entries(StoTools.TITLE_TYPES).map(([k, v]) => '<option value="' + k + '">' + esc(v.name) + '</option>').join('');
function titleData(){ const d = {}; T_FIELDS.forEach(f => d[f] = $(tId(f)).value.trim()); return d; }
function titleSync(){
  const d = titleData(), pr = d.type === 'praktika';
  document.querySelectorAll('#tForm .tp').forEach(e => e.classList.toggle('hide', !pr));
  document.querySelectorAll('#tForm .tnp').forEach(e => e.classList.toggle('hide', pr));
  document.querySelectorAll('#tForm .tnum').forEach(e => e.classList.toggle('hide', !(StoTools.TITLE_TYPES[d.type] || {}).numbered));
  const ready = !!(d.student && (pr || d.topic));
  const hasTemplate=!STO.kind || Boolean(WorkKinds.TO_TITLE[STO.kind]);
  STO.useTitle = hasTemplate && (ready || !!STO.fileTitle);
  $('tDl').disabled=!hasTemplate;
  $('stoTitleNote').textContent = !hasTemplate ? 'Для этого вида нет шаблона титула. Сохраню титул из исходника, если он есть.' : STO.fileTitle ? 'взят из твоей работы и будет пересобран по форме СТО' : ready ? (STO.header ? 'собран из заголовка работы — заменит шапку в тексте' : 'заполнен — встанет первой страницей') : !d.student ? 'впиши своё ФИО — и титульник по форме СТО встанет первой страницей' : 'впиши тему — и титульник встанет первой страницей';
  const tt = StoTools.TITLE_TYPES[d.type] || {}, card = $('stoTitle');
  $('tSum').innerHTML = '<b>' + esc((tt.name || 'Титульный лист') + (tt.numbered && d.num ? ' №' + d.num : '')) + '</b><small>' +
    esc(pr ? (d.place || 'место практики не указано') : (d.topic ? '«' + d.topic + '»' : STO.file ? 'тема не найдена' : 'тема не указана')) + ' · ' + esc(d.student || 'ФИО не заполнено') + (d.group ? ', гр. ' + esc(d.group) : '') + '</small>';
  card.classList.toggle('ok', STO.useTitle); card.classList.toggle('need', !!STO.file && !STO.useTitle);
  // запоминаем только своё (ФИО, группа, руководитель…); вид, номер, тема и дисциплина — у каждой работы свои
  const keep = Object.assign({}, d); ['type','num','discipline','topic'].forEach(k => delete keep[k]); lsSet('stoTitle', keep);
}
{ const saved = lsGet('stoTitle', {}); T_FIELDS.forEach(f => { if(saved[f] && !['type','num','discipline','topic'].includes(f)) $(tId(f)).value = saved[f]; }); if(!$('tYear').value) $('tYear').value = new Date().getFullYear(); }
$('tForm').addEventListener('input', titleSync); $('tForm').addEventListener('change', titleSync); titleSync();
function saveBlob(blob, name){ const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
/* «Защита под ключ»: речь, слайды .pptx и вопросы комиссии.
   Работает и от оформленного файла (STO.last), и от только что загруженного (STO.file). */
let zBuilding = false;
const defenseTheme = window.ZashitaUI?.themePicker($('zTheme'));
if(defenseTheme) ZashitaUI.examplePreview($('zExample'),defenseTheme,$('zTheme'));
async function stoZashita(){
  const file=STO.file, src=STO.last?.blob || file;
  const out=$('stoZOut');
  if (zBuilding || stoLoading || !src || !file || !window.ZashitaUI) return;
  const buttons=[$('stoZTop'),$('stoZBtn')].filter(Boolean);
  if(document.body.dataset.mode!=='zashita') setMode('zashita',false,false);
  const minutes=Number($('zMinutes').value);
  const gate=$('zBuildGate');
  gate.classList.add('hide');
  zBuilding=true;
  buttons.forEach(b=>b.disabled=true);
  try {
    const unlocked=await payUnlock('defense',file);
    if(file!==STO.file || stoLoading) return;
    if(!unlocked){
      gate.textContent='Для слайдов по своей работе нужен код с «Защитой». После ввода кода нажми «Собрать защиту» ещё раз. Пример можно смотреть без кода.';
      gate.classList.remove('hide');
      return;
    }
    await STO.titleP;
    if(file!==STO.file || stoLoading) return;
    const bringIntoView=()=>{ if(document.body.dataset.mode==='zashita') out.scrollIntoView({block:'start',behavior:calm?'auto':'smooth'}); };
    out.innerHTML='<div class="muted" role="status">Собираю слайды, реплики и вопросы…</div>';
    bringIntoView();
    const r=await Zashita.build(await src.arrayBuffer(),{minutes,theme:defenseTheme.value,title:titleData(),previewOnly:true});
    if (file!==STO.file) return;
    if(STO.source && StoInput.isPdf(STO.source)) r.warnings.unshift(StoInput.note(file));
    const filename=(STO.source || file).name.replace(/\.(?:docx|pdf)$/i,'');
    ZashitaUI.studio(out,r,{filename, save:saveBlob, picker:defenseTheme});
    if(document.body.dataset.mode==='zashita'){
      out.querySelector('.z-preview')?.focus({preventScroll:true});
      requestAnimationFrame(bringIntoView);
    }
  } catch(e) {
    if (file===STO.file) out.innerHTML='<div class="err" role="alert">Не получилось собрать защиту: '+esc(e.message || e)+'</div>';
  } finally {
    zBuilding=false;
    buttons.forEach(b=>b.disabled=!STO.file||stoLoading);
  }
}

document.addEventListener('click', e => { if(e.target.closest('#stoZBtn') || e.target.closest('#stoZTop')) stoZashita(); });
$('tDl').onclick = async () => { const d = titleData(); saveBlob(await StoTools.docxFromBody(StoTools.titleXml(d)), 'Титульный лист' + (d.student ? ' — ' + d.student.split(' ')[0] : '') + '.docx'); };

/* ---------- требование вуза ---------- */
try{ const v = localStorage.getItem('need'); if(v !== null) $('oNeed').value = v; }catch(e){}
$('oNeed').onchange = () => { try{ localStorage.setItem('need', $('oNeed').value); }catch(e){} if(S.result) renderAll(); };
function passHTML(){
  const need = +$('oNeed').value; if(!need || !S.pct) return '';
  const o = S.pct.orig, ok = o >= need;
  return '<br><span class="pass' + (ok ? '' : ' fail') + '">' + (ok ? '✓ Проходит требование вуза — ' + need + '%' : 'Не хватает ' + fmt(need - o) + '% до требования вуза — ' + need + '%') + '</span>';
}

/* ---------- справка для преподавателя ---------- */
$('btnCert').onclick = async () => {
  const R = S.result; if(!R) return;
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(R.text || $('text').value)))].slice(0, 6).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  const need = +$('oNeed').value, o = S.pct.orig;
  const top = R.sources.filter(x => S.enabled.has(x.id)).sort((a, b) => b.percent - a.percent).slice(0, 10).map(srcView);
  const row = (k, v) => '<tr><th>' + k + '</th><td>' + v + '</td></tr>';
  const html = '<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Справка о проверке на заимствования</title><style>' +
    '@page{size:A4;margin:18mm 16mm}body{font:12pt/1.45 "Times New Roman",serif;color:#000;margin:0}h1{font-size:17pt;text-align:center;margin:0 0 4px}' +
    '.sub{text-align:center;color:#444;font-size:10.5pt;margin-bottom:18px}table{width:100%;border-collapse:collapse;margin:10px 0 16px}th,td{border:1px solid #999;padding:6px 8px;text-align:left;vertical-align:top}' +
    'th{width:38%;background:#f3f3f3;font-weight:normal}.big{font-size:22pt;font-weight:bold}.ok{color:#11734b}.bad{color:#b3261e}h2{font-size:13pt;margin:18px 0 6px}' +
    '.foot{margin-top:24px;font-size:9.5pt;color:#555;border-top:1px solid #bbb;padding-top:8px}.sign{margin-top:28px;display:flex;justify-content:space-between}</style></head><body>' +
    '<h1>Справка о проверке работы на заимствования</h1><div class="sub">Сервис «Айсберг» · arktika-app.ru/antiplagiat · № ' + hash + '</div><table>' +
    row('Работа', esc(S.name || 'текст, вставленный вручную')) +
    row('Дата проверки', esc(R.created)) +
    row('Объём', R.area_end.toLocaleString('ru-RU') + ' ' + plural(R.area_end, 'слово', 'слова', 'слов')) +
    row('Оригинальность', '<span class="big">' + fmt(o) + '%</span>') +
    row('Заимствования', fmt(S.pct.exact) + '% дословно, ' + fmt(S.pct.para) + '% перефразировано; цитирования ' + fmt(S.pct.cite) + '%') +
    (need ? row('Требование вуза', need + '% — <b class="' + (o >= need ? 'ok">выполнено' : 'bad">не выполнено') + '</b>') : '') +
    (R.suspicious && R.suspicious.alert ? row('Технические уловки', '<b class="bad">обнаружены</b> — подробности в полном отчёте') : row('Технические уловки', 'не обнаружены')) +
    '</table>' +
    (top.length ? '<h2>Основные источники</h2><table><tr><th style="width:6%">№</th><th style="width:76%">Источник</th><th>Доля</th></tr>' +
      top.map((x, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(x.title) + (x.url ? '<br><small>' + esc(x.url) + '</small>' : '') + '</td><td>' + fmt(x.percent) + '%</td></tr>').join('') + '</table>' : '<h2>Источники</h2><p>Совпадений с открытыми источниками не найдено.</p>') +
    (S.gost ? '<h2>Оформление по ГОСТу</h2><table>' + S.gost.items.map(x => row(esc(x.name), (x.ok ? '<span class="ok">соответствует</span>: ' : '<span class="bad">не соответствует</span>: ') + esc(x.found) + (x.ok ? '' : '; нужно ' + esc(x.need)))).join('') + '</table>' : '') +
    '<div class="sign"><span>Проверил: ____________________</span><span>Подпись: ____________</span></div>' +
    '<div class="foot">Поиск выполнялся по открытым источникам: интернет, Википедия, КиберЛенинка' + (R.stats && R.stats.yandex ? ', Яндекс' : '') + '. Закрытые базы вузов не проверялись, поэтому результат может отличаться от системы вуза. Номер справки — отпечаток текста: по нему можно убедиться, что справка выдана на этот самый текст.</div>' +
    '<script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>';
  const w = window.open('', '_blank');
  if(!w){ alert('Браузер заблокировал новое окно. Разрешите всплывающие окна для этого сайта.'); return; }
  w.document.open(); w.document.write(html); w.document.close();
};

/* ---------- движение ---------- */
(() => {
  const lite = document.documentElement.classList.contains('lite');
  /* счётчики в шапке */
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => {
    if(!e.isIntersecting) return; io.unobserve(e.target);
    const el = e.target, to = +el.dataset.count; if(calm || !to) return;
    const t0 = performance.now(), dur = to > 50 ? 1800 : 1100;
    (function step(t){ const k = Math.min(1, (t - t0) / dur), v = Math.round(to * (1 - Math.pow(1 - k, 4))); el.textContent = v.toLocaleString('ru-RU'); if(k < 1) requestAnimationFrame(step); })(t0);
  }), {threshold: .6}) : null;
  if(io) document.querySelectorAll('[data-count]').forEach(el => { if(!calm && +el.dataset.count) el.textContent = '0'; io.observe(el); });

  /* заголовки секций — по словам, как главный */
  document.querySelectorAll('.sec-h h3').forEach(h => {
    let k = 0; const words = h.textContent.split(/\s+/).filter(Boolean); h.textContent = '';
    words.forEach((t, j) => { const w = document.createElement('span'); w.className = 'w'; const s = document.createElement('span'); s.style.setProperty('--i', k++); s.textContent = t; w.appendChild(s); h.appendChild(w); if(j < words.length - 1) h.appendChild(document.createTextNode(' ')); });
  });
  document.querySelectorAll('#price .plan').forEach((p, k) => { p.classList.add('reveal'); p.style.setProperty('--i', k); });
  /* полоска прогресса сверху и уход шапки — один пересчёт за кадр, только transform/opacity */
  const bar = document.getElementById('progress'), heroIn = document.querySelector('.hero-in'), heroEl = document.getElementById('hero');
  let tick = false, heroH = heroEl.offsetHeight;
  addEventListener('resize', () => { heroH = heroEl.offsetHeight; }, {passive: true});
  const onScroll = () => {
    tick = false;
    const y = scrollY, max = document.documentElement.scrollHeight - innerHeight;
    if(bar) bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, y / max) : 0).toFixed(4) + ')';
    if(!calm && !lite && y < heroH){ const k = y / heroH; heroIn.style.transform = 'translate3d(0,' + (y * .35).toFixed(1) + 'px,0)'; heroIn.style.opacity = (1 - k * 1.1).toFixed(3); }
    else if(!calm && !lite && heroIn.style.opacity !== '0') heroIn.style.opacity = '0';
  };
  let still = 0; const root = document.documentElement;
  addEventListener('scroll', () => { if(!tick){ tick = true; requestAnimationFrame(onScroll); }
    if(!still) root.classList.add('is-scrolling'); clearTimeout(still); still = setTimeout(() => { still = 0; root.classList.remove('is-scrolling'); }, 180); }, {passive: true});
  onScroll();
  /* бегущие строки стоят, когда их не видно */
  if('IntersectionObserver' in window){
    const mo = new IntersectionObserver(es => es.forEach(e => e.target.classList.toggle('off-screen', !e.isIntersecting)));
    document.querySelectorAll('.marquee').forEach(m => mo.observe(m));
  }
  if(calm || lite || !matchMedia('(hover: hover)').matches) return;

  /* 3D-наклон карточек за курсором и свет под пальцем */
  document.querySelectorAll('.step, .feat, #price .plan').forEach(c => {
    let raf = 0, ev = null;
    c.addEventListener('pointerenter', () => { if(c.classList.contains('in') || !c.classList.contains('reveal')) c.classList.add('tilt'); });
    c.addEventListener('pointermove', e => { ev = e; if(raf || !c.classList.contains('tilt')) return; raf = requestAnimationFrame(() => {
      raf = 0; const r = c.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width - .5, y = (ev.clientY - r.top) / r.height - .5;
      c.classList.add('tilting');
      c.style.transform = `perspective(800px) rotateX(${(-y * 9).toFixed(2)}deg) rotateY(${(x * 11).toFixed(2)}deg) translateZ(0) scale(1.02)`;
      c.style.setProperty('--px', (ev.clientX - r.left) + 'px'); c.style.setProperty('--py', (ev.clientY - r.top) + 'px');
    }); });
    c.addEventListener('pointerleave', () => { cancelAnimationFrame(raf); raf = 0; c.classList.remove('tilting'); c.style.transform = ''; });
  });
  /* «магнитные» главные кнопки */
  document.querySelectorAll('.cta .primary, #btnCheck').forEach(b => {
    b.classList.add('mag');
    b.addEventListener('pointermove', e => { const r = b.getBoundingClientRect(); b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * .18}px,${(e.clientY - r.top - r.height / 2) * .28}px)`; });
    b.addEventListener('pointerleave', () => { b.style.transform = ''; });
  });
})();

/* ---------- оплата: полная проверка, «Айсберг», «Защита под ключ» ---------- */
/* Пока оплата не подключена (PAY.on = false), всё работает бесплатно, как раньше. Код AIS-XXXX-XXXX хранит остатки:
   left — полные проверки, fmt — скачивания оформленной работы, def — сборки защиты (999 и больше — без ограничений). */
const PAY = {on: false, plans: [], unlim: 999, paidRun: false};
const FREE_SOURCES = 3;          // в бесплатной проверке видно столько источников, остальные — в полной
const UNLOCK_TTL = 2 * 3600e3;   // оплаченное оформление или защиту одной и той же работы можно пересобирать 2 часа
const store = {get: k => { try{ return localStorage.getItem(k) || ''; }catch(e){ return ''; } },
  set: (k, v) => { try{ v ? localStorage.setItem(k, v) : localStorage.removeItem(k); }catch(e){} }};
async function payCall(body){
  const r = await fetch(PAY_URL, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const d = await r.json().catch(() => ({}));
  if(!r.ok) throw Object.assign(new Error(d.error || 'Оплата сейчас недоступна.'), {status: r.status, data: d});
  return d;
}
const until = t => new Date(t).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'});
const many = (n, a, b, c) => n >= PAY.unlim ? 'без ограничений' : n > 0 ? n + ' ' + plural(n, a, b, c) : 'нет';
/** «от 199 ₽» — самый дешёвый тариф, в который входит услуга (fmt | def | checks). */
function payFrom(field){ const ps = PAY.plans.filter(p => p[field] > 0).map(p => p.price); return ps.length ? 'от\u00a0' + Math.min(...ps) + '\u00a0₽' : ''; }
const unlockKey = (kind, file) => 'pay.unlock.' + kind + '.' + (file ? file.name + ':' + file.size : '');
function payLocked(kind, file){
  if(!PAY.on) return false;
  try{ return !(+sessionStorage.getItem(unlockKey(kind, file)) > Date.now()); }catch(e){ return true; }
}
/** Списать одну услугу с кода (kind: format | defense). Нет кода или услуги — открывается окно тарифов. */
async function payUnlock(kind, file){
  if(!payLocked(kind, file)) return true;
  const code = store.get('pay.code');
  if(!code){ openPay(kind); return false; }
  try{
    const d = await payCall({action: 'ticket', code, kind});
    try{ sessionStorage.setItem(unlockKey(kind, file), String(Date.now() + UNLOCK_TTL)); }catch(e){}
    payShow(d); return true;
  }catch(e){ openPay(kind); $('payErr').textContent = e.message; if(e.data && typeof e.data.left === 'number') payShow(e.data); return false; }
}
function payShow(d){
  const code = store.get('pay.code');
  if(!code){ $('fullNote').textContent = 'находит рефераты и курсовые, которые пропускают бесплатные поисковики'; $('btnPay').textContent = 'Купить или ввести код'; $('payInfo').textContent = ''; return; }
  if(d && typeof d.left === 'number'){
    const live = d.until > Date.now();
    $('fullNote').textContent = !live ? 'срок действия кода закончился' : d.left > 0 ? 'осталось ' + many(d.left, 'проверка', 'проверки', 'проверок') + ' · до ' + until(d.until) : 'проверки по коду закончились';
    $('payInfo').innerHTML = 'Код <b>' + esc(code) + '</b>' + (live ? ' до ' + until(d.until) + ': проверки — ' + esc(many(d.left, 'шт.', 'шт.', 'шт.')) + ', оформление — ' + esc(many(d.fmt || 0, 'раз', 'раза', 'раз')) + ', защита — ' + esc(many(d.def || 0, 'раз', 'раза', 'раз')) : ': срок закончился') + '.';
    if(d.left <= 0 || !live) $('oFull').checked = false;
  }
  $('btnPay').textContent = 'Код ' + code + ' · купить ещё';
}
function planCard(p, button){
  const has = [p.checks ? many(p.checks, 'полная проверка', 'полные проверки', 'полных проверок') : '',
    p.fmt ? 'оформление по СТО' + (p.fmt >= PAY.unlim ? ' без ограничений' : '') : '', p.def ? 'защита: речь, слайды, вопросы' + (p.def >= PAY.unlim ? ' без ограничений' : '') : ''].filter(Boolean);
  const tag = button ? 'button type="button" data-plan="' + p.id + '"' : 'div';
  return '<' + tag + ' class="plan' + (p.best ? ' best' : '') + '" data-has="' + [p.checks ? 'check' : '', p.fmt ? 'format' : '', p.def ? 'defense' : ''].join(' ') + '">' +
    (p.best ? '<em class="plan-best">выгоднее всего</em>' : '') + '<b>' + esc(p.title) + '</b><span class="pr">' + p.price + ' ₽</span>' +
    '<ul>' + has.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul><small>код действует ' + p.days + ' дн.</small></' + (button ? 'button' : 'div') + '>';
}
const PAY_WHY = {
  check: 'К обычной проверке добавляется поиск Яндекса по точным фразам из вашего текста и все найденные источники. Одна проверка списывается при запуске.',
  format: 'Работа уже оформлена — посмотрите, что исправлено. Чтобы скачать готовый .docx, нужен код с оформлением.',
  defense: 'Доклад с выбранным таймингом, презентация .pptx и вопросы собираются по вашей работе. Нужен код с защитой.',
};
function openPay(kind){
  kind = PAY_WHY[kind] ? kind : 'check';
  $('payErr').textContent = ''; $('payWhy').textContent = PAY_WHY[kind];
  $('payPlans').querySelectorAll('.plan').forEach(p => p.classList.toggle('dim', !p.dataset.has.split(' ').includes(kind)));
  $('payModal').classList.add('on');
}
$('btnPay').onclick = () => openPay('check');
document.addEventListener('click', e => { const b = e.target.closest('[data-pay]'); if(b){ e.preventDefault(); openPay(b.dataset.pay); } });
$('payClose').onclick = () => $('payModal').classList.remove('on');
$('payModal').addEventListener('click', e => { if(e.target === $('payModal')) $('payModal').classList.remove('on'); });
document.addEventListener('keydown', e => { if(e.key === 'Escape') $('payModal').classList.remove('on'); });
$('payPlans').addEventListener('click', async e => {
  const b = e.target.closest('[data-plan]'); if(!b) return;
  $('payErr').textContent = ''; $('payPlans').querySelectorAll('button').forEach(x => x.disabled = true);
  try{
    const d = await payCall({action: 'create', plan: b.dataset.plan});
    store.set('pay.order', d.order);
    location.href = d.url;
  }catch(err){ $('payErr').textContent = err.message; $('payPlans').querySelectorAll('button').forEach(x => x.disabled = false); }
});
$('payApply').onclick = async () => {
  $('payErr').textContent = '';
  try{
    const d = await payCall({action: 'balance', code: $('payCode').value});
    store.set('pay.code', d.code); $('payCode').value = ''; $('oFull').checked = d.left > 0; payShow(d);
  }catch(err){ $('payErr').textContent = err.message; }
};
/* Скачивание оформленной работы: без кода — окно тарифов; с кодом — списывается одно оформление и файл скачивается. */
document.addEventListener('click', async e => {
  const action = e.target.closest('#stoDl,#stoPdf'), result = STO.last, file = STO.source || STO.file;
  if(!action || !result) return;
  const pdf = action.id === 'stoPdf', locked = payLocked('format', file);
  if(!pdf && !locked) return;
  e.preventDefault();
  if(action.dataset.unlocking || document.querySelector('.sto-dl [data-unlocking]')) return;
  if(locked){
    action.dataset.unlocking = '1';
    try{ if(!await payUnlock('format', file) || result !== STO.last) return; }
    finally{ delete action.dataset.unlocking; }
    $('stoDl').firstChild.textContent = 'Скачать DOCX';
    document.querySelectorAll('.paynote').forEach(n => n.remove());
  }
  if(pdf) StoExport.show(result.blob, stoOut(file.name));
  else $('stoDl').click();
});
async function payRefresh(){
  const code = store.get('pay.code');
  if(!code) return payShow();
  try{ payShow(await payCall({action: 'balance', code})); }catch(e){ if(e.status === 404){ store.set('pay.code', ''); } payShow(); }
}
async function payCheckOrder(wait){
  const order = store.get('pay.order'); if(!order) return;
  for(let i = 0; i < (wait ? 40 : 1); i++){
    try{
      const d = await payCall({action: 'status', order});
      if(d.paid){
        store.set('pay.order', ''); store.set('pay.code', d.code); $('oFull').checked = d.left > 0;
        $('payCodeShow').textContent = d.code; $('payDone').classList.remove('hide'); openPay(); payShow(d); return;
      }
      if(d.expired){ store.set('pay.order', ''); return; }
    }catch(e){ if(e.status === 404){ store.set('pay.order', ''); return; } }
    if(wait) await new Promise(r => setTimeout(r, 3000));
  }
}
(async () => {
  if(!PAY_URL) return;
  try{
    const [d, ok] = await Promise.all([payCall({action: 'plans'}), Iceberg.pingProxy()]);
    const y = Iceberg.yandexInfo();
    if(!d.ready || !ok || !y.yandex || !y.paid) return;   // без поиска Яндекса продавать нечего
    PAY.on = true; PAY.plans = d.plans; PAY.unlim = d.unlim || 999;
    $('payPlans').innerHTML = d.plans.map(p => planCard(p, true)).join('');
    $('pricePlans').innerHTML = d.plans.map(p => planCard(p, false)).join('');
    $('fullBox').classList.remove('hide'); $('price').classList.remove('hide');
    $('price').querySelectorAll('.reveal').forEach(el => el.classList.add('in'));
    $('navPrice').classList.remove('hide');
    const back = new URLSearchParams(location.search).get('pay');
    if(back) history.replaceState(null, '', location.pathname + location.hash);
    if(back === 'fail'){ store.set('pay.order', ''); openPay(); $('payErr').textContent = 'Оплата не прошла или отменена. Деньги не списаны.'; }
    await payRefresh();
    await payCheckOrder(back === 'ok');
  }catch(e){ /* оплата недоступна — всё бесплатно */ }
})();
/** В бесплатной проверке (когда продаётся полная) названия и ссылки видны у FREE_SOURCES самых крупных источников. */
function srcLocked(s){
  if(!PAY.on || PAY.paidRun || !S.result) return false;
  const top = S.result.sources.slice().sort((a, b) => b.percent - a.percent).slice(0, FREE_SOURCES).map(x => x.id);
  return !top.includes(s.id);
}
const srcView = s => srcLocked(s) ? Object.assign({}, s, {title: 'Источник откроется в полной проверке', url: '', domain: '?', locked: true}) : s;
const runPlain = $('btnCheck').onclick;
$('btnCheck').onclick = async () => {
  Iceberg.setTicket(''); PAY.paidRun = false;
  const text = $('text').value;
  const valid = (text.match(/[\p{L}\p{N}]+/gu) || []).length >= 20 && text.length <= 600000;
  if(PAY.on && $('oFull').checked && valid){
    const code = store.get('pay.code');
    if(!code){ openPay('check'); return; }
    try{ const d = await payCall({action: 'ticket', code}); Iceberg.setTicket(d.ticket); PAY.paidRun = true; payShow(d); }
    catch(e){ $('inputError').textContent = e.message; if(e.status === 402){ if(e.data) payShow(e.data); openPay('check'); } return; }
  }
  try{ await runPlain(); } finally { Iceberg.setTicket(''); }
};
