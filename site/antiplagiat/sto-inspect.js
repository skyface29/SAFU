/* =====================================================================
   Айсберг — строгий инспектор СТО САФУ.
   Проверяет готовый .docx абзац за абзацем: вычисляет итоговые свойства (стиль → наследование →
   прямое форматирование), определяет роль абзаца и сверяет её с нормами профиля СТО (те же, по
   которым оформляет format.js). Нужен, чтобы оформление проверял не тот же код, что его делал.
   Работает в браузере, файл никуда не отправляется.
   ===================================================================== */
(function (global) {
'use strict';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const serif = f => /times new roman|pt astra serif|tempora|liberation serif|tinos/i.test(f || '');
const kids = (el, n) => el ? [...el.childNodes].filter(c => c.nodeType === 1 && c.namespaceURI === W && (!n || c.localName === n)) : [];
const kid = (el, n) => kids(el, n)[0] || null;
const at = (el, n) => el ? el.getAttributeNS(W, n) : null;
const on = el => !!el && !['0', 'false', 'off'].includes(at(el, 'val'));
const mono = f => /courier|consolas|mono|lucida console|jetbrains/i.test(f || '');

const STRUCT = /^(задание(?: на курсовую работу| на курсовой проект| на выпускную квалификационную работу)?|лист для замечаний|реферат|аннотация|abstract|оглавление|содержание|нормативные ссылки|определения|обозначения и сокращения|определения, обозначения и сокращения|термины и определения|перечень сокращений( и обозначений)?|список сокращений|введение|заключение|выводы|список (использованных источников|использованной литературы|литературы|источников|использованных источников и литературы)|библиографический список|литература|приложения|информация об использовании технологий искусственного интеллекта( \(ии\))?)$/i;

/** Итоговые свойства абзаца и прогона по цепочке стилей. */
function styleTable(stylesXml) {
  const S = new Map(); let defP = null, defR = null, defPara = null;
  if (!stylesXml) return { S, defP, defR, defPara };
  const d = new DOMParser().parseFromString(stylesXml, 'application/xml');
  const dd = d.getElementsByTagNameNS(W, 'docDefaults')[0];
  if (dd) { defP = kid(kid(dd, 'pPrDefault'), 'pPr'); defR = kid(kid(dd, 'rPrDefault'), 'rPr'); }
  for (const st of d.getElementsByTagNameNS(W, 'style')) {
    const id = at(st, 'styleId');
    S.set(id, { id, type: at(st, 'type'), name: (at(kid(st, 'name'), 'val') || '').toLowerCase(), based: at(kid(st, 'basedOn'), 'val'), pPr: kid(st, 'pPr'), rPr: kid(st, 'rPr') });
    if (at(st, 'type') === 'paragraph' && ['1', 'true'].includes(at(st, 'default'))) defPara = id;
  }
  return { S, defP, defR, defPara };
}
function chain(T, id) { const out = []; for (let i = 0; id && i < 15 && T.S.has(id); i++) { out.push(T.S.get(id)); id = T.S.get(id).based; } return out; }
const first = (list, f) => { for (const x of list) { if (!x) continue; const v = f(x); if (v != null) return v; } return null; };

function paraProps(T, p) {
  const pPr = kid(p, 'pPr'), sid = at(kid(pPr, 'pStyle'), 'val') || T.defPara, sts = chain(T, sid);
  const pp = [pPr, ...sts.map(s => s.pPr), T.defP];
  const sp = first(pp, x => { const s = kid(x, 'spacing'); return s && at(s, 'line') != null ? s : null; });
  const before = first(pp, x => { const s = kid(x, 'spacing'); return s && at(s, 'before') != null ? +at(s, 'before') : null; }) || 0;
  const after = first(pp, x => { const s = kid(x, 'spacing'); return s && at(s, 'after') != null ? +at(s, 'after') : null; }) || 0;
  const ind = first(pp, x => { const i = kid(x, 'ind'); return i && (at(i, 'firstLine') != null || at(i, 'hanging') != null) ? i : null; });
  const left = first(pp, x => { const i = kid(x, 'ind'); const v = i && (at(i, 'left') ?? at(i, 'start')); return v != null ? +v : null; }) || 0;
  return {
    style: sts.map(s => s.name).join(' < '), styleId: sid,
    line: sp ? ((at(sp, 'lineRule') || 'auto') === 'auto' ? +at(sp, 'line') / 240 : 'exact') : 1,
    before, after, left,
    firstLine: ind ? (+at(ind, 'firstLine') || 0) - (+at(ind, 'hanging') || 0) : 0,
    jc: first(pp, x => at(kid(x, 'jc'), 'val')) || 'left',
    keepNext: on(first(pp, x => kid(x, 'keepNext'))),
    keepLines: on(first(pp, x => kid(x, 'keepLines'))),
    level: first(pp, x => at(kid(x, 'outlineLvl'), 'val')),
    pageBreakBefore: on(first(pp, x => kid(x, 'pageBreakBefore'))),
    numbered: !!first(pp, x => at(kid(kid(x, 'numPr'), 'numId'), 'val') ?? (kid(x, 'numPr') ? '1' : null)) &&
      first(pp, x => at(kid(kid(x, 'numPr'), 'numId'), 'val')) !== '0',
    sts, pPr
  };
}
function runProps(T, r, P, theme) {
  const rPr = kid(r, 'rPr'), rs = chain(T, at(kid(rPr, 'rStyle'), 'val'));
  const rr = [rPr, ...rs.map(s => s.rPr), ...P.sts.map(s => s.rPr), T.defR];
  let font = first(rr, x => { const f = kid(x, 'rFonts'); if (!f) return null; const th = at(f, 'asciiTheme') || at(f, 'hAnsiTheme');
    if (th) return theme[/major/i.test(th) ? 'major' : 'minor'] || null; return at(f, 'ascii') || at(f, 'hAnsi') || at(f, 'cs') || null; }) || theme.minor || 'Calibri';
  const sz = +(first(rr, x => at(kid(x, 'sz'), 'val')) || 20) / 2;
  const va = first(rr, x => at(kid(x, 'vertAlign'), 'val'));
  const color = first(rr, x => kid(x, 'color'));
  return { font, sz, color: at(color, 'val'), underline: first(rr, x => at(kid(x, 'u'), 'val')), bold: on(first(rr, x => kid(x, 'b'))), italic: on(first(rr, x => kid(x, 'i'))), sup: va === 'superscript' || va === 'subscript' };
}
function textOf(p) {
  let s = '';
  for (const e of p.getElementsByTagNameNS(W, '*')) {
    let own = true; for (let a = e.parentNode; a && a !== p; a = a.parentNode) if (a.localName === 'txbxContent' || a.localName === 'p') { own = false; break; }
    if (!own) continue;
    if (e.localName === 't') s += e.textContent; else if (e.localName === 'tab') s += '\t'; else if (e.localName === 'noBreakHyphen') s += '‑';
  }
  return s;
}
const ownRuns = p => [...p.getElementsByTagNameNS(W, 'r')].filter(r => { for (let a = r.parentNode; a; a = a.parentNode) { if (a === p) return true; if (a.localName === 'p' || a.localName === 'txbxContent') return false; } return false; });
const inside = (el, stop, names) => { for (let a = el.parentNode; a && a !== stop; a = a.parentNode) if (names.includes(a.localName)) return true; return false; };
function isTocParagraph(p, pr, body) {
  const tocStyle = /(?:^| < )(?:toc|оглавление|содержание)\s*\d/i;
  const instructions = [...p.getElementsByTagNameNS(W, 'instrText')].map(x => x.textContent).join('');
  if (tocStyle.test(pr.style) || tocStyle.test(pr.styleId || '') || /\bTOC\b/.test(instructions)) return true;
  for (let a = p.parentNode; a && a !== body; a = a.parentNode) {
    if (a.localName !== 'sdt') continue;
    const gallery = kid(kid(kid(a, 'sdtPr'), 'docPartObj'), 'docPartGallery');
    if (/table of contents|оглавление/i.test(at(gallery, 'val') || '')) return true;
  }
  return false;
}

const cm = tw => Math.round(tw / 566.929 * 100) / 100;
const mm = tw => Math.round(tw / 56.6929 * 10) / 10;
const closeTo = (actual, expected) => Number.isFinite(actual) && Math.abs(actual - expected) <= .15;
const reduced = (actual, main) => actual >= main - 2 && actual <= main - 1;
const caption = /^(рисунок|таблица)\s+((?:[а-яёa-z]\.\s*)?\d+(?:\.\d+)*)(?=\s*(?:\.(?!\d)|[–—:-]|$))/i;


/* Пункт СТО и подсказка для каждого правила — «умная» проверка с пояснениями. */
const RULE_META = {
  'Формат A4': ['4.1.2', 'Лист A4: 210 × 297 мм (книжная) или 297 × 210 (альбомная).'],
  'Формат приложения или иллюстрации': ['4.1.2, 4.16.5', 'Проверьте назначение листа и формат по соответствующему пункту СТО.'],
  'Цвет основного текста': ['4.1.8', 'Для основного текста используйте чёрный цвет шрифта.'],
  'Заголовок: с новой страницы': ['4.2.1, 4.2.9', 'Начинайте структурный элемент и каждую главу с новой страницы.'],
  'Заголовок: без пустых строк': ['4.2.8', 'Удалите пустые абзацы рядом с заголовком и задайте интервалы в его свойствах.'],
  'Заголовок: без подчёркивания': ['4.2.1, 4.2.5', 'Уберите подчёркивание заголовка.'],
  'Заголовок: интервал 1,5': ['4.2.7', 'Установите полуторный межстрочный интервал.'],
  'Приложение: оформление заголовка': ['4.16.4', 'Для строки названия после обозначения и вида приложения: по центру, одинарный интервал, 12 пт после, без отступа.'],
  'Ссылка на отсутствующий источник': ['4.14.5', 'Сверьте номер в квадратных скобках с нумерацией списка источников.'],
  'Приложение: с новой страницы': ['4.16.3', 'Начинайте каждое приложение с новой страницы.'],
  'Название таблицы: оформление': ['4.9.4, 4.9.6', 'Используйте кегль основного текста, одинарный интервал и по 6 пт до и после.'],
  'Сноска: оформление': ['4.10.9, 4.10.11', 'Для текста сноски: 10 пт, одинарный интервал, выравнивание по ширине; начинайте с абзацного отступа.'],
  'Поля': ['4.1.3', 'Левое 25 мм (30 под переплёт), правое не менее 10, верхнее 20, нижнее не менее 20 мм.'],
  'Шрифт Times New Roman': ['4.1.5', 'Times New Roman (или PT Astra Serif / Tempora LGS); листинги — моноширинный.'],
  'Кегль основного текста': ['4.1.5', 'Единый кегль основного текста: 12–14 пт.'],
  'Межстрочный интервал 1,5': ['4.1.5', 'Полуторный интервал во всём тексте.'],
  'Выравнивание по ширине': ['4.1.5', 'Основной текст — по ширине.'],
  'Абзацный отступ 1,25 см': ['4.1.5', 'Красная строка 1,25 см; интервалы до и после абзаца — 0 пт.'],
  'Без лишних интервалов между абзацами': ['4.1.5', 'Не добавляйте пустые строки: интервал между абзацами 0 пт.'],
  'Список источников: абзацный отступ 1,25 см': ['4.13.3', 'Записи списка — с абзацного отступа 1,25 см.'],
  'Номера страниц': ['4.3', 'Номер страницы — внизу по центру, без точки.'],
  'Номер страницы: кегль 12–14': ['4.3.3', 'Кегль номера страницы — 12–14 пт.'],
  'Заголовок раздела: по центру': ['4.2.1', 'Структурные элементы (Введение, Заключение, Список источников) — по центру.'],
  'Заголовок раздела: без точки': ['4.2.1', 'В конце заголовка точка не ставится.'],
  'Заголовок раздела: полужирный': ['4.2.1', 'Заголовок структурного элемента — полужирный.'],
  'Заголовок раздела: без отступа': ['4.2.1', 'Заголовок структурного элемента — без абзацного отступа.'],
  'Заголовок раздела: интервал 12 пт после': ['4.2.1', 'После заголовка — интервал 12 пт.'],
  'Заголовок: кегль текста': ['4.1.5', 'Кегль заголовка — как у основного текста.'],
  'Заголовок: не отрывается от текста': ['4.2.7', 'Включите «не отрывать от следующего».'],
  'Заголовок: без точки': ['4.2.5', 'В конце заголовка точка не ставится.'],
  'Заголовок: полужирный': ['4.2.5', 'Заголовок раздела и подраздела — полужирный.'],
  'Заголовок: по левому краю': ['4.2.5', 'Заголовки разделов — по левому краю.'],
  'Заголовок: абзацный отступ 1,25 см': ['4.2.5', 'Заголовок — с абзацным отступом 1,25 см.'],
  'Заголовок: интервал 12 пт после': ['4.2.7', 'После заголовка — интервал 12 пт.'],
  'Подзаголовок: интервал 12 пт до': ['4.2.7', 'Перед подзаголовком — интервал 12 пт.'],
  'Подпись рисунка: под рисунком': ['4.5.6', 'Если рисунок стоит ниже подписи, перенесите подпись под него.'],
  'Подпись рисунка: по центру': ['4.5.6', 'Подпись — под рисунком, по центру, без отступа.'],
  'Подпись рисунка: без точки': ['4.5.7', 'В конце подписи рисунка точка не ставится.'],
  'Подпись рисунка: кегль меньше основного': ['4.5.7', 'Кегль подписи — на 1–2 пт меньше основного.'],
  'Подпись рисунка: без отступа': ['4.5.7', 'Подпись — без абзацного отступа.'],
  'Название таблицы: над таблицей': ['4.9.4', 'Название таблицы — над таблицей.'],
  'Название таблицы: не отрывается': ['4.9.6', 'Включите «не отрывать от следующего».'],
  'Таблица: по центру': ['4.9.10', 'Таблица — по центру страницы, без абзацного отступа.'],
  'Текст таблицы: одинарный интервал': ['4.9.7', 'В таблице — одинарный интервал.'],
  'Текст таблицы: кегль на 1–2 пт меньше': ['4.9.7', 'Кегль в таблице — на 1–2 пт меньше, но не менее 10 пт.'],
  'Текст таблицы: без абзацного отступа': ['4.9.7', 'В таблице — без абзацного отступа.'],
  'Типографика: двойные пробелы': ['4.1.13', 'Уберите двойные пробелы.'],
  'Типографика: кавычки «ёлочки»': ['4.1.12', 'Используйте кавычки «ёлочки».'],
  'Типографика: тире': ['4.1.10', 'Тире «–» — с пробелами.'],
  'Типографика: без пробела после скобки': ['4.1.13', 'Уберите пробел после «(» и ««».'],
  'Типографика: без пробела перед знаком': ['4.1.13', 'Уберите пробел перед «.,;:!?».'],
  'Листинг: кегль 10–11': ['6.1.1', 'Листинг — моноширинный, 10–11 пт.'],
  'Листинг: одинарный интервал': ['6.1.1', 'В листинге — одинарный интервал.'],
  'Листинг: по левому краю': ['6.1.1', 'Листинг — по левому краю.'],
  'Единицы: пробел между числом и единицей': ['4.7', 'Между числом и единицей — неразрывный пробел: «5 кг».'],
  'Сокращения: «и т. д.»': ['4.11.2', 'Пишется «и т. д.» (с пробелами).'],
  'Сокращения: «и т. п.»': ['4.11.2', 'Пишется «и т. п.» (с пробелами).'],
  'Сокращения: недопустимые сокращения': ['4.11.3', 'Запрещены: т. н., вм., т. о., напр., т. ч., п. ч.'],
  'Формула: номер в круглых скобках': ['4.6.1.6', 'Номер формулы — у правого поля в скобках: (1).'],
  'Повтор номера рисунка или таблицы': ['4.5.5, 4.9.4', 'Проверьте повтор и ссылки в тексте. Автоматически номера не меняются.'],
  'Ссылка на рисунок в тексте': ['4.14.10', 'На каждый рисунок нужна ссылка в тексте: «в соответствии с рисунком 1».'],
  'Ссылка на таблицу в тексте': ['4.14.10', 'На каждую таблицу нужна ссылка в тексте: «в таблице 1».'],
  'Приложение: допустимое обозначение': ['4.16.4', 'Буквы приложений: кроме Е, З, Й, О, Ч, Ь, Ы, Ъ.'],
};

/** Строгая проверка. opts: { size: 14|12, binding: bool }. */
async function inspect(buf, opts) {
  opts = opts || {};
  const prof = global.Formatter.PROFILES.safu;
  const files = await global.Formatter.unzip(buf), dec = new TextDecoder();
  const get = n => { const e = files.find(x => x.name === n); return e ? dec.decode(e.data) : null; };
  const doc = new DOMParser().parseFromString(get('word/document.xml'), 'application/xml');
  const T = styleTable(get('word/styles.xml'));
  const theme = {}; const th = get('word/theme/theme1.xml');
  if (th) { const t = new DOMParser().parseFromString(th, 'application/xml');
    for (const [k, tag] of [['minor', 'minorFont'], ['major', 'majorFont']]) { const f = t.getElementsByTagNameNS('*', tag)[0], l = f && f.getElementsByTagNameNS('*', 'latin')[0]; if (l) theme[k] = l.getAttribute('typeface'); } }
  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  if (!body) throw new Error('В файле не найден текст документа Word.');
  const issues = [], warnings = [], rules = new Set();
  let checked = 0, checks = 0;
  const bad = (rule, where, need, found, p) => { const m = RULE_META[rule] || []; issues.push({ rule, where, need, found, clause: m[0] || '', hint: m[1] || '', idx: p ? bodyIndex.get(p) ?? -1 : -1, gi: p ? previewIndex.get(p) ?? -1 : -1, text: p ? textOf(p).replace(/\s+/g, ' ').trim().slice(0, 80) : '' }); };
  const ok = rule => { rules.add(rule); checks++; };
  const warn = (rule, where, need, found) => { const m = RULE_META[rule] || []; warnings.push({ rule, where, need, found, clause: m[0] || '', hint: m[1] || '', severity: 'warn' }); };

  /* 1. листы: формат, поля — у каждого раздела (альбомные листы с широкими таблицами — свои поля) */
  const sects = [...body.getElementsByTagNameNS(W, 'sectPr')].filter(s => !inside(s, body, ['tbl', 'sectPrChange']));
  if (!sects.length) {
    ok('Формат A4');
    bad('Формат A4', 'документ', 'параметры листа A4', 'не заданы');
    ok('Поля');
    bad('Поля', 'документ', 'поля по п. 4.1.3', 'не заданы');
  }
  sects.forEach((s, i) => {
    const z = kid(s, 'pgSz'), m = kid(s, 'pgMar'), where = 'раздел ' + (i + 1);
    const w = mm(+at(z, 'w')), h = mm(+at(z, 'h'));
    const [small, large] = [w, h].sort((a, b) => a - b);
    ok('Формат A4');
    if (!closeTo(small, 210) || !closeTo(large, 297)) {
      if ([[297, 420], [420, 594], [594, 841], [297, 630], [297, 841]].some(([x, y]) => closeTo(small, x) && closeTo(large, y))) {
        warn('Формат приложения или иллюстрации', where, 'формат допустим в отдельных случаях', w + ' × ' + h + ' мм');
      } else bad('Формат A4', where, '210 × 297 мм', z ? w + ' × ' + h + ' мм' : 'не задан');
    }
    const l = mm(+at(m, 'left') + +at(m, 'gutter')), r = mm(+at(m, 'right'));
    const top = mm(+at(m, 'top')), bottom = mm(+at(m, 'bottom'));
    ok('Поля');
    if ((!closeTo(l, 25) && !closeTo(l, 30)) || r < 9.9 || !closeTo(top, 20) || bottom < 19.9) {
      bad('Поля', where, 'левое или внутреннее 25 (30 под переплёт), правое или внешнее ≥ 10, верхнее 20, нижнее ≥ 20 мм',
        m ? 'левое ' + l + ', правое ' + r + ', верхнее ' + top + ', нижнее ' + bottom + ' мм' : 'не заданы');
    }
  });

  /* 2. абзацы основной части: от первого структурного заголовка (титульник не проверяем — у него своя форма) */
  const ALL = [...body.getElementsByTagNameNS(W, 'p')];   // все абзацы по порядку — для привязки к предпросмотру
  const P = ALL.filter(p => !inside(p, body, ['tbl', 'txbxContent']));
  const bodyIndex = new Map(P.map((p, index) => [p, index]));
  const previewIndex = new Map(ALL.map((p, index) => [p, index]));
  const texts = P.map(p => textOf(p).replace(/ /g, ' ').trim());
  const props = P.map(p => paraProps(T, p));
  const nativeContents = global.Formatter.contentsParagraphs(body);
  const inContents = i => nativeContents.has(P[i]) || isTocParagraph(P[i], props[i], body);
  const explicitHead = pr => pr.level !== null && +pr.level < 9 || /(?:^| < )(?:heading|заголовок)\s*\d/i.test(pr.style) || /^(?:heading|заголовок)\d/i.test(pr.styleId || '');
  const prevBreak = p => {
    if (!p) return false;
    const sect = kid(kid(p, 'pPr'), 'sectPr');
    return !!sect && at(kid(sect, 'type'), 'val') !== 'continuous' ||
      [...p.getElementsByTagNameNS(W, 'br')].some(b => at(b, 'type') === 'page');
  };
  const blank = p => p?.localName === 'p' && !textOf(p).trim() &&
    !['drawing', 'pict', 'fldChar', 'instrText'].some(name => p.getElementsByTagNameNS(W, name).length);
  const startsPage = i => {
    if (i === 0 || props[i].pageBreakBefore) return true;
    const p = P[i];
    let prev = p.previousElementSibling;
    if (!prev && prevBreak(P[i - 1])) return true;
    while (prev) {
      if (prevBreak(prev)) return true;
      if (!blank(prev)) return false;
      prev = prev.previousElementSibling;
    }
    return false;
  };
  // титульный лист — первая страница, у него своя форма (приложение Б): начинаем после первого разрыва страницы,
  // если перед ним есть титульные строки; иначе — с первого структурного заголовка
  const brk = i => { const p = P[i], pr = kid(p, 'pPr'); return [...p.getElementsByTagNameNS(W, 'br')].some(b => at(b, 'type') === 'page') || on(kid(pr, 'pageBreakBefore')) || !!kid(pr, 'sectPr'); };
  const titleish = texts.slice(0, 40).some(t => /министерств|федеральн|университет|высшая школа|выполнил|руководитель|архангельск/i.test(t));
  let start = -1;
  if (titleish) for (let i = 0; i < Math.min(P.length, 80); i++) if (brk(i)) { start = on(kid(kid(P[i], 'pPr'), 'pageBreakBefore')) ? i : i + 1; break; }
  if (start < 0) start = texts.findIndex((t, i) => STRUCT.test(t.replace(/[.:\s]+$/, '')) || /^(глава\s+)?1\s+\S/i.test(t) && paraProps(T, P[i]).keepNext);
  if (start < 0 || !titleish) start = 0;
  let size = opts.size;
  if (!size) {
    const frequencies = new Map();
    for (let i = start; i < P.length; i++) {
      const t = texts[i], pr = props[i];
      if (!t || STRUCT.test(t.replace(/[.:\s]+$/, '')) || caption.test(t) || explicitHead(pr) ||
          inContents(i) || /\t\s*\d+$/.test(textOf(P[i]))) continue;
      for (const r of ownRuns(P[i])) {
        const run = runProps(T, r, pr, theme);
        for (const value of r.getElementsByTagNameNS(W, 't')) {
          if (!run.sup && !mono(run.font)) frequencies.set(run.sz, (frequencies.get(run.sz) || 0) + value.textContent.length);
        }
      }
    }
    const mainSize = [...frequencies].sort((a, b) => b[1] - a[1])[0]?.[0];
    size = mainSize >= 12 && mainSize <= 14 ? mainSize : prof.size;
  }
  // исходный файл: на титульнике проверяем только шрифт (у титульника своя форма — приложение Б)
  if (opts.all) for (let i = 0; i < start; i++) {
    const p = P[i], t = texts[i]; if (!t) continue;
    const pr = paraProps(T, p), runs = ownRuns(p).filter(r => r.getElementsByTagNameNS(W, 't').length); if (!runs.length) continue;
    const R = runs.map(r => runProps(T, r, pr, theme)); checked++; ok('Шрифт Times New Roman');
    if (R.some(x => !/times new roman|pt astra serif|tempora|courier|consolas|mono/i.test(x.font))) bad('Шрифт Times New Roman', '«' + (t.length > 60 ? t.slice(0, 57) + '…' : t) + '»', 'Times New Roman / PT Astra Serif / Tempora LGS', [...new Set(R.map(x => x.font))].join(', '), p);
  }
  let inBib = false, inApp = false;
  const citationParas = [];
  for (let i = start; i < P.length; i++) {
    const p = P[i], t = texts[i]; if (!t) continue;
    const pr = props[i], low = t.toLowerCase().replace(/[.:\s]+$/, '');
    if (inContents(i)) continue;
    if (/\t\s*\d+\s*$/.test(textOf(p)) && t.length < 150) continue;   // строка оглавления «Название …… 12»
    const struct = STRUCT.test(low), app = /^приложение(\s+[а-яa-z0-9]{1,2}(?![а-яa-z0-9])|$)/i.test(low) && t.length < 120;
    if (struct || app) { inBib = /список|библиограф|^литература$/.test(low); inApp = app || inApp && !struct; }
    if (inApp && !app) continue;
    const runs = ownRuns(p).filter(r => r.getElementsByTagNameNS(W, 't').length);
    if (!runs.length) continue;
    const R = runs.map(r => runProps(T, r, pr, theme));
    const where = '«' + (t.length > 60 ? t.slice(0, 57) + '…' : t) + '»';
    checked++;
    /* шрифт везде, кроме формул и кода */
    const isCode = R.every(x => mono(x.font)) || /(?:^| < )(?:листинг|code|source code)(?:$| < )/i.test(pr.style);
    ok('Шрифт Times New Roman');   // п. 4.1.5: Times New Roman / PT Astra Serif / Tempora LGS
    if (!isCode && R.some(x => !serif(x.font))) bad('Шрифт Times New Roman', where, 'Times New Roman / PT Astra Serif / Tempora LGS', [...new Set(R.map(x => x.font))].join(', '), p);
    // заголовок: по номеру или по оформлению (держится со следующим, короткий, по центру или с интервалом после)
    const looksHead = pr.keepNext && t.length < 160 && !/[;:,]$/.test(t) && (pr.jc === 'center' || pr.after >= 200 || R.every(x => x.bold));
    const head = (struct || app || explicitHead(pr) || /^(\d+(\.\d+)*)\s+\S/.test(t) && pr.keepNext && t.length < 200 && !/[.;:,]$/.test(t) || looksHead) && !/^(рисунок|таблица)\s/i.test(t);
    const role = t.match(caption)?.[1]?.toLowerCase();
    const fig = role === 'рисунок', tab = role === 'таблица';
    const listItem = /^(–|-|•|\d+\)|[а-я]\))\s/.test(t) || pr.numbered;
    if (head) {
      ok('Заголовок: без подчёркивания');
      if (R.some(x => x.underline && x.underline !== 'none')) bad('Заголовок: без подчёркивания', where, 'без подчёркивания', 'подчёркнут', p);
      if (!app) {
        ok('Заголовок: интервал 1,5');
        if (pr.line !== 1.5) bad('Заголовок: интервал 1,5', where, 'полуторный', String(pr.line), p);
      }
      const mainHeading = struct || /^(?:(?:глава|раздел)\s+)?\d+\s+\S/i.test(t) || pr.level === '0';
      if (mainHeading && !app) {
        ok('Заголовок: с новой страницы');
        if (!startsPage(i)) bad('Заголовок: с новой страницы', where, 'с новой страницы', 'разрыв страницы не задан', p);
      }
      const adjacent = [p.previousElementSibling, p.nextElementSibling].find(q => blank(q) &&
        !prevBreak(q) && !on(kid(kid(q, 'pPr'), 'pageBreakBefore')));
      ok('Заголовок: без пустых строк');
      if (adjacent) bad('Заголовок: без пустых строк', where, 'интервал вместо пустого абзаца', 'рядом пустой абзац', p);
    }
    if (struct || app) {
      ok('Заголовок раздела: по центру'); if (pr.jc !== 'center') bad('Заголовок раздела: по центру', where, 'по центру', pr.jc, p);
      ok('Заголовок раздела: без точки'); if (/\.$/.test(t) && !/(?<![а-яёa-z0-9])[а-я]\.$/i.test(t)) bad('Заголовок раздела: без точки', where, 'без точки в конце', 'точка в конце', p);
      ok('Заголовок: кегль текста'); if (R.some(x => Math.abs(x.sz - size) > .25)) bad('Заголовок: кегль текста', where, size + ' пт', [...new Set(R.map(x => x.sz))].join(', ') + ' пт', p);
      ok('Заголовок: не отрывается от текста'); if (!pr.keepNext) bad('Заголовок: не отрывается от текста', where, 'вместе со следующим абзацем', 'может остаться внизу страницы один', p);
      /* п. 4.2.1: полужирный, без абзацного отступа, интервал после 12 пт */
      ok('Заголовок раздела: полужирный'); if (!R.every(x => x.bold)) bad('Заголовок раздела: полужирный', where, 'полужирный', 'обычное начертание', p);
      ok('Заголовок раздела: без отступа'); if (Math.abs(cm(pr.firstLine + pr.left)) > .06) bad('Заголовок раздела: без отступа', where, 'без абзацного отступа', cm(pr.firstLine) + ' см', p);
      if (!app) {
        ok('Заголовок раздела: интервал 12 пт после');
        if (Math.abs(pr.after - 240) > 20) bad('Заголовок раздела: интервал 12 пт после', where, '12 пт', (pr.after / 20) + ' пт', p);
      } else {
        // §4.16.4 applies to the actual heading after "(справочное)" etc.,
        // not to the separate designation line "Приложение А".
        const n = texts.findIndex((value, j) => j > i && !!value);
        const title = /^\((?:обязательное|рекомендуемое|справочное)\)$/i.test(texts[n] || '') ?
          texts.findIndex((value, j) => j > n && !!value) : -1;
        if (title >= 0 && !STRUCT.test(texts[title]) && !/^приложение\s/i.test(texts[title])) {
          const pp = props[title];
          ok('Приложение: оформление заголовка');
          if (pp.jc !== 'center' || pp.line !== 1 || Math.abs(pp.after - 240) > 20 || Math.abs(pp.firstLine + pp.left) > 5)
            bad('Приложение: оформление заголовка', '«' + texts[title].slice(0, 60) + '»', 'центр, одинарный, 12 пт после, без отступа',
              pp.jc + ', ' + pp.line + ', ' + (pp.after / 20) + ' пт после', P[title]);
        }
      }
      if (app) { ok('Приложение: с новой страницы'); if (!startsPage(i)) bad('Приложение: с новой страницы', where, 'с новой страницы', 'не с новой страницы', p);
        const am = t.match(/^приложение\s+([А-ЯA-Z])/i); if (am && /[ЕЗЙОЧЬЫЪ]/.test(am[1].toUpperCase())) warn('Приложение: допустимое обозначение', where, 'кроме Е, З, Й, О, Ч, Ь, Ы, Ъ', 'буква ' + am[1]); }
      continue;
    }
    if (head) {
      ok('Заголовок: без точки'); if (/\.$/.test(t)) bad('Заголовок: без точки', where, 'без точки в конце', 'точка в конце', p);
      ok('Заголовок: кегль текста'); if (R.some(x => Math.abs(x.sz - size) > .25)) bad('Заголовок: кегль текста', where, size + ' пт', [...new Set(R.map(x => x.sz))].join(', ') + ' пт', p);
      /* п. 4.2.5, 4.2.7: полужирный, по левому краю, с абзацным отступом, интервал после 12 пт */
      ok('Заголовок: полужирный'); if (!R.every(x => x.bold)) bad('Заголовок: полужирный', where, 'полужирный', 'обычное начертание', p);
      ok('Заголовок: по левому краю'); if (!['left', 'start'].includes(pr.jc)) bad('Заголовок: по левому краю', where, 'по левому краю', pr.jc, p);
      ok('Заголовок: абзацный отступ 1,25 см'); if (Math.abs(cm(pr.firstLine + pr.left) - prof.indent) > .06) bad('Заголовок: абзацный отступ 1,25 см', where, '1,25 см', cm(pr.firstLine) + ' см', p);
      ok('Заголовок: интервал 12 пт после'); if (Math.abs(pr.after - 240) > 20) bad('Заголовок: интервал 12 пт после', where, '12 пт', (pr.after / 20) + ' пт', p);
      if (/^\d+\.\d+/.test(t)) { ok('Подзаголовок: интервал 12 пт до'); if (Math.abs(pr.before - 240) > 20) bad('Подзаголовок: интервал 12 пт до', where, '12 пт', (pr.before / 20) + ' пт', p); }
      continue;
    }
    if (fig) {
      const drawing=q=>q?.localName==='p' && (q.getElementsByTagNameNS(W,'drawing').length || q.getElementsByTagNameNS(W,'pict').length);
      let before=p.previousElementSibling, after=p.nextElementSibling;
      if(blank(before)) before=before.previousElementSibling;
      if(blank(after)) after=after.nextElementSibling;
      ok('Подпись рисунка: под рисунком');
      if(drawing(after) && !drawing(before)) bad('Подпись рисунка: под рисунком',where,'под рисунком','рисунок ниже подписи',p);
      ok('Подпись рисунка: по центру'); if (pr.jc !== 'center') bad('Подпись рисунка: по центру', where, 'по центру', pr.jc, p);
      ok('Подпись рисунка: без точки'); if (/\.$/.test(t) && !/(?<![а-яёa-z0-9])(др|т\.\s?д|т\.\s?п|г|гг|в|вв)\.$/i.test(t)) bad('Подпись рисунка: без точки', where, 'без точки в конце', 'точка в конце', p);
      /* п. 4.5.7: кегль на 1–2 пт меньше основного, без абзацного отступа */
      ok('Подпись рисунка: кегль меньше основного'); if (R.some(x => !reduced(x.sz, size))) bad('Подпись рисунка: кегль меньше основного', where, 'на 1–2 пт меньше (' + (size - 2) + '–' + (size - 1) + ' пт)', [...new Set(R.map(x => x.sz))].join(', ') + ' пт', p);
      ok('Подпись рисунка: без отступа'); if (Math.abs(cm(pr.firstLine + pr.left)) > .06) bad('Подпись рисунка: без отступа', where, 'без абзацного отступа', cm(pr.firstLine) + ' см', p);
      continue;
    }
    if (tab) {
      ok('Название таблицы: над таблицей'); const nx = p.nextSibling && p.nextElementSibling;
      const numberedOnly = /^таблица\s+(?:[а-яёa-z]\.\s*)?\d+(?:\.\d+)*\s*$/i.test(t);
      const target = numberedOnly && ['right', 'end'].includes(pr.jc) && nx?.localName === 'p' ? nx.nextElementSibling : nx;
      if (target?.localName !== 'tbl') bad('Название таблицы: над таблицей', where, 'сразу над таблицей', 'таблицы под названием нет', p);
      ok('Название таблицы: оформление');
      if (pr.before !== 120 || pr.after !== 120 || pr.line !== 1 || R.some(x => x.sz !== size) ||
          (!['right', 'end'].includes(pr.jc) && !['left', 'start'].includes(pr.jc)) || Math.abs(pr.firstLine + pr.left) > 5)
        bad('Название таблицы: оформление', where, 'одинарный интервал, 6 пт до и после, кегль ' + size + ' пт, без отступа', 'проверьте свойства абзаца и кегль', p);
      ok('Название таблицы: не отрывается'); if (!pr.keepNext) bad('Название таблицы: не отрывается', where, 'вместе с таблицей', 'может остаться на другой странице', p);
      continue;
    }
    if (p.getElementsByTagNameNS(W, 'drawing').length || p.getElementsByTagNameNS(W, 'pict').length || p.getElementsByTagNameNS('*', 'oMath').length) continue;
    if (isCode) {
      if (!R.every(x => mono(x.font))) {
        warn('Листинг: кегль 10–11', where, 'моноширинный шрифт, 10–11 пт', 'смешанные шрифты или пропорциональный шрифт');
      } else {
        /* п. 6.1.1: моноширинный, 10–11 пт, одинарный интервал, по левому краю */
        ok('Листинг: кегль 10–11'); if (R.some(x => x.sz < 9.5 || x.sz > 11.5)) bad('Листинг: кегль 10–11', where, '10–11 пт', [...new Set(R.map(x => x.sz))].join(', ') + ' пт', p);
        ok('Листинг: одинарный интервал'); if (pr.line !== 1) bad('Листинг: одинарный интервал', where, 'одинарный', typeof pr.line === 'number' ? String(pr.line).replace('.', ',') : 'точный', p);
        ok('Листинг: по левому краю'); if (!['left', 'start'].includes(pr.jc)) bad('Листинг: по левому краю', where, 'по левому краю', pr.jc, p);
      }
      continue;
    }
    if (/^листинг\s+\d/i.test(t) && t.length < 120) continue;
    /* основной текст, списки, источники */
    const main = R.filter(x => !x.sup);
    if (!inBib && !listItem && !R.some(x => mono(x.font)) && t.length >= 24) citationParas.push({t,where});
    ok('Цвет основного текста');
    if (main.some(x => x.color && !/^(?:auto|000000)$/i.test(x.color))) bad('Цвет основного текста', where, 'чёрный', 'задан другой цвет', p);
    ok('Кегль основного текста');
    if (main.some(x => Math.abs(x.sz - size) > .25)) bad('Кегль основного текста', where, size + ' пт', [...new Set(main.map(x => x.sz))].join(', ') + ' пт', p);
    ok('Межстрочный интервал 1,5');
    if (pr.line !== prof.line) bad('Межстрочный интервал 1,5', where, 'полуторный', typeof pr.line === 'number' ? String(pr.line).replace('.', ',') : 'точный', p);
    ok('Выравнивание по ширине');
    if (pr.jc !== 'both' && !listItem) bad('Выравнивание по ширине', where, 'по ширине', pr.jc, p);
    if (!listItem && !inBib) {
      ok('Абзацный отступ 1,25 см');
      if (Math.abs(cm(pr.firstLine) + cm(pr.left) - prof.indent) > .06) bad('Абзацный отступ 1,25 см', where, '1,25 см', cm(pr.firstLine) + ' см', p);
    }
    if (inBib) {
      ok('Список источников: абзацный отступ 1,25 см');
      if (Math.abs(cm(pr.firstLine) + cm(pr.left) - prof.indent) > .06) bad('Список источников: абзацный отступ 1,25 см', where, '1,25 см', cm(pr.firstLine) + ' см', p);
    }
    ok('Без лишних интервалов между абзацами');
    if (pr.before > 0 || pr.after > 0) { const nx = p.nextElementSibling; if (!(nx && nx.localName === 'tbl') && !(p.previousElementSibling && p.previousElementSibling.localName === 'tbl')) bad('Без лишних интервалов между абзацами', where, '0 пт до и после', `${pr.before / 20} / ${pr.after / 20} пт`, p); }
    /* типографика */
    ok('Типографика: двойные пробелы'); if (/\S {2,}\S/.test(t.replace(/\t/g, ' '))) bad('Типографика: двойные пробелы', where, 'один пробел', 'два и больше подряд', p);
    ok('Типографика: кавычки «ёлочки»'); if (/"/.test(t) && !/https?:\/\//.test(t)) bad('Типографика: кавычки «ёлочки»', where, '«…»', '"…"', p);
    ok('Типографика: тире'); if (/[а-яё] - [а-яё]/i.test(t)) bad('Типографика: тире', where, '«–» с пробелами', 'дефис между словами', p);
    ok('Типографика: без пробела после скобки'); if (/[(\u00ab\u201c] /.test(t)) bad('Типографика: без пробела после скобки', where, 'без пробела после «(» и ««»', 'пробел после скобки/кавычки', p);
    ok('Типографика: без пробела перед знаком'); if (/ [.,;:!?]/.test(t)) bad('Типографика: без пробела перед знаком', where, 'без пробела перед «.,;:!?»', 'пробел перед знаком', p);
    ok('Единицы: пробел между числом и единицей'); if (/\d(?:кг|мм|см|км|мин|Вт|кВт|Гц)(?![а-яёa-z])/i.test(t)) warn('Единицы: пробел между числом и единицей', where, '5 кг (с пробелом)', 'число и единица слитно');
    ok('Сокращения: «и т. д.»'); if (/и\s+т\.д\./i.test(t)) warn('Сокращения: «и т. д.»', where, 'и т. д.', 'и т.д.');
    ok('Сокращения: «и т. п.»'); if (/и\s+т\.п\./i.test(t)) warn('Сокращения: «и т. п.»', where, 'и т. п.', 'и т.п.');
    ok('Сокращения: недопустимые сокращения'); { const m = t.match(/(?:^|[^а-яёa-z])(т\.\s?н\.|вм\.|т\.\s?о\.|напр\.|т\.\s?ч\.|п\.\s?ч\.)/i); if (m) warn('Сокращения: недопустимые сокращения', where, 'без «' + m[1] + '»', 'недопустимое сокращение'); }
  }

  // Warn only if a recognizable bibliography is filled and all entries make up
  // a unique visible sequence. Skip author-date, list fields, ranges and ambiguous blocks.
  const bibHead = texts.findIndex((t,i) => i >= start && /^(?:список использованных источников|список литературы|библиографический список)$/i.test(t)
    && !inContents(i));
  if (bibHead >= 0) {
    const section = [];
    for (let i=bibHead+1; i < P.length; i++) {
      if (STRUCT.test(texts[i]) || /^приложение\s+[а-яa-z0-9]{1,2}(?:\s|$)/i.test(texts[i])) break;
      if (texts[i]) section.push(texts[i]);
    }
    const ids = section.map(t => t.match(/^(\d{1,4})[.)]?\s+(?=[А-ЯЁA-Z])(?=.*(?:18|19|20)\d{2}\b)/u)?.[1]);
    if (ids.length && ids.every((id,i) => Number(id) === i+1)) {
      ok('Ссылки на номера источников');
      const known = new Set(ids), reported = new Set();
      for (const {t,where} of citationParas) {
        for (const m of t.matchAll(/(?<=[а-яё»)]\s)\[(\d{1,4})(?:,\s*с\.\s*\d{1,5})?\](?=[.;,!?]|$)/giu)) {
          if (known.has(m[1]) || reported.has(m[1])) continue;
          reported.add(m[1]);
          warn('Ссылка на отсутствующий источник',where,'номер из списка использованных источников',m[0]+' — номера нет в списке');
        }
      }
    }
  }

  /* 3. таблицы: положение и текст в ячейках (п. 4.9.7, 4.9.10). Титульный лист пропускаем — у него своя форма. */
  const startEl = P[start] || null;
  for (const tbl of body.getElementsByTagNameNS(W, 'tbl')) {
    if (startEl && (tbl.compareDocumentPosition(startEl) & 4)) continue;   // DOCUMENT_POSITION_FOLLOWING: таблица до начала основной части
    const tblPr = kid(tbl, 'tblPr');
    ok('Таблица: по центру');
    if (at(kid(tblPr, 'jc'), 'val') !== 'center') bad('Таблица: по центру', 'таблица', 'по центру', at(kid(tblPr, 'jc'), 'val') || 'слева', tbl);
    for (const cp of tbl.getElementsByTagNameNS(W, 'p')) {
      const txt = textOf(cp).replace(/\s+/g, ' ').trim(); if (!txt) continue;
      const cpr = paraProps(T, cp), cruns = ownRuns(cp).filter(r => r.getElementsByTagNameNS(W, 't').length);
      if (!cruns.length) continue;
      const CR = cruns.map(r => runProps(T, r, cpr, theme));
      const cwhere = '«' + (txt.length > 40 ? txt.slice(0, 37) + '…' : txt) + '»';
      ok('Текст таблицы: одинарный интервал'); if (cpr.line !== 1) bad('Текст таблицы: одинарный интервал', cwhere, 'одинарный', typeof cpr.line === 'number' ? String(cpr.line).replace('.', ',') : 'точный', cp);
      ok('Текст таблицы: кегль на 1–2 пт меньше'); if (CR.some(x => !reduced(x.sz, size))) bad('Текст таблицы: кегль на 1–2 пт меньше', cwhere, (size - 2) + '–' + (size - 1) + ' пт', [...new Set(CR.map(x => x.sz))].join(', ') + ' пт', cp);
      ok('Текст таблицы: без абзацного отступа'); if (Math.abs(cm(cpr.firstLine + cpr.left)) > .06) bad('Текст таблицы: без абзацного отступа', cwhere, 'без абзацного отступа', cm(cpr.firstLine) + ' см', cp);
    }
  }

  /* 5. ссылки на рисунки и таблицы и сноски — рекомендации (п. 4.14.10, 4.10) */
  const plain = texts.slice(start).filter(t => !caption.test(t)).join(' ').toLowerCase();
  const rx = s2 => s2.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const seen = new Map([['рисунок', new Set()], ['таблица', new Set()]]);
  for (const t of texts.slice(start)) {
    const m = t.match(caption);
    if(m){
      const kind=m[1].toLowerCase(), num=m[2].toLowerCase().replace(/\s/g,''), labels=seen.get(kind);
      if(labels.has(num)) warn('Повтор номера рисунка или таблицы',kind+' '+num,'уникальный номер','номер повторяется');
      labels.add(num);
    }
  }
  for (const [kind, stem, rule, sample] of [
    ['рисунок', 'рисун', 'Ссылка на рисунок в тексте', 'в соответствии с рисунком N'],
    ['таблица', 'таблиц', 'Ссылка на таблицу в тексте', 'в таблице N']
  ]) {
    ok(kind === 'рисунок' ? 'Ссылки на рисунки в тексте' : 'Ссылки на таблицы в тексте');
    for (const num of seen.get(kind)) {
      const pattern = rx(num).replace(/^([а-яёa-z]\\\.)/, '$1\\s*');
      if (!new RegExp('(?:^|[^а-яё])' + stem + '[а-яё]*\\s+' + pattern + '(?=$|[^\\d.]|\\.(?!\\d))').test(plain)) {
        warn(rule, kind + ' ' + num, 'ссылка «' + sample + '»', 'в тексте ссылки нет');
      }
    }
  }
  ok('Формулы: номер в круглых скобках');
  for (let i = start; i < P.length; i++) {
    const p = P[i]; if (!p.getElementsByTagNameNS('*', 'oMath').length) continue;
    const txt = texts[i].trim(), letters = (txt.match(/[A-Za-zА-Яа-яЁё]/g) || []).length;
    if (letters <= 3 && !/\(\d+(\.\d+)*\)\s*$/.test(txt)) warn('Формула: номер в круглых скобках', txt.slice(0, 40) || 'формула', 'номер у правого поля: (1)', 'номера нет');
  }
  const fns = get('word/footnotes.xml');
  if (fns) {
    ok('Сноска: оформление');
    const fd = new DOMParser().parseFromString(fns, 'application/xml');
    for (const fn of fd.getElementsByTagNameNS(W, 'footnote')) {
      const type = at(fn, 'type');
      if (type && type !== 'normal') continue;
      for (const p of fn.getElementsByTagNameNS(W, 'p')) {
        const t = textOf(p).trim(); if (!t) continue;
        const pr = paraProps(T, p);
        const runs = ownRuns(p).filter(r => r.getElementsByTagNameNS(W, 't').length).map(r => runProps(T, r, pr, theme));
        if (pr.line !== 1 || pr.jc !== 'both' || Math.abs(cm(pr.firstLine) - prof.indent) > .06 ||
            /\.$/.test(t) || runs.some(r => !r.sup && (r.sz !== 10 || !serif(r.font)))) {
          bad('Сноска: оформление', 'сноска ' + at(fn, 'id'), '10 пт, одинарный интервал, по ширине, с отступом и без точки', t.slice(0, 60), p);
        }
      }
    }
  }

  /* 4. номера страниц */
  const relsXml = get('word/_rels/document.xml.rels');
  const footerPaths = new Map();
  if (relsXml) {
    const rels = new DOMParser().parseFromString(relsXml, 'application/xml');
    for (const rel of rels.getElementsByTagNameNS('*', 'Relationship')) {
      if (!rel.getAttribute('Type')?.endsWith('/footer') || rel.getAttribute('TargetMode') === 'External') continue;
      const url = new URL(rel.getAttribute('Target'), 'https://docx.invalid/word/document.xml');
      if (url.origin === 'https://docx.invalid') footerPaths.set(rel.getAttribute('Id'), url.pathname.slice(1));
    }
  }
  const footerIds = new Set(sects.flatMap(s => kids(s, 'footerReference').map(ref => ref.getAttributeNS(R_NS, 'id'))));
  const pageFields = [];
  for (const id of footerIds) {
    const xml = get(footerPaths.get(id));
    if (!xml) continue;
    const fd = new DOMParser().parseFromString(xml, 'application/xml');
    for (const p of fd.getElementsByTagNameNS(W, 'p')) {
      const pageInstruction = /^\s*PAGE(?:\s|$)/i;
      const runs = ownRuns(p);
      const fieldRuns = [...p.getElementsByTagNameNS(W, 'fldSimple')]
        .filter(e => pageInstruction.test(at(e, 'instr') || '')).flatMap(e => kids(e, 'r'));
      const stack = [];
      for (const r of runs) {
        const mark = at(kid(r, 'fldChar'), 'fldCharType');
        if (mark === 'begin') stack.push({ instr: '', runs: [] });
        const field = stack[stack.length - 1];
        if (!field) continue;
        field.instr += kids(r, 'instrText').map(e => e.textContent).join('');
        if (kid(r, 't') || kid(r, 'instrText')) field.runs.push(r);
        if (mark === 'end' && pageInstruction.test(stack.pop().instr)) fieldRuns.push(...field.runs);
      }
      if (!fieldRuns.length) continue;
      const pr = paraProps(T, p);
      pageFields.push({ pr, sizes: fieldRuns.map(r => runProps(T, r, pr, theme).sz), text: textOf(p).trim() });
    }
  }
  ok('Номера страниц');
  if (!pageFields.length || pageFields.some(x => x.pr.jc !== 'center' || Math.abs(x.pr.firstLine + x.pr.left) > 5 || /\.$/.test(x.text))) {
    bad('Номера страниц', 'колонтитулы', 'поле PAGE внизу по центру, без отступа и точки',
      pageFields.length ? 'проверьте выравнивание и текст номера' : 'поле PAGE не подключено к документу');
  }
  ok('Номер страницы: кегль 12–14');
  const sizes = [...new Set(pageFields.flatMap(x => x.sizes).filter(sz => sz < 12 || sz > 14))];
  if (sizes.length) bad('Номер страницы: кегль 12–14', 'колонтитулы', '12–14 пт', sizes.join(', ') + ' пт');

  const byRule = {};
  for (const x of issues) (byRule[x.rule] = byRule[x.rule] || []).push(x);
  const failed = Object.keys(byRule).length, total = rules.size;
  const score = total ? Math.min(failed ? 99 : 100, Math.round(100 * (total - failed) / total)) : 0;
  const grade = failed ? 'Есть нарушения' : warnings.length ? 'Есть рекомендации' : 'Проверенные правила соблюдены';
  return { checked, checks, rules: [...rules], issues, byRule, warnings, ok: !issues.length, failed, total, score, grade };
}

global.StoInspect = { inspect };
})(typeof window !== 'undefined' ? window : globalThis);
