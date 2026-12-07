/* One fact-checked-by-construction plan for slides, speech and rehearsal. */
(function (global) {
'use strict';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PR = 'http://schemas.openxmlformats.org/package/2006/relationships';
const clean = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
const fold = value => clean(value).toLocaleLowerCase('ru').replace(/ё/g, 'е');
const key = value => fold(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const count = value => clean(value).split(/\s+/).filter(Boolean).length;
const terminal = value => /[.!?…»)]$/.test(value) ? value : value + '.';
const unmark = value => clean(value).replace(/^\d+(?:\.\d+)*[.)]?\s+/u, '');
const clip = (value, limit) => {
  value = clean(value);
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit - 1);
  const boundary = cut.lastIndexOf(' ');
  return (boundary >= limit*.65 ? cut.slice(0, boundary) : cut).replace(/[\s,;:]+$/u, '') + '…';
};
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ru', {granularity:'sentence'}) : null;
const sentenceList = value => {
  const t = clean(value);
  const pieces = segmenter
    ? [...segmenter.segment(t)].map(x => x.segment)
    : t.split(/(?<=[.!?])\s+(?=[А-ЯЁA-Z])/u);
  return pieces.map(clean).filter(Boolean);
};
const unique = list => [...new Map(list.filter(Boolean).map(x => [key(x), x])).values()].filter(Boolean);
const category = value => {
  const t = fold(unmark(value)).replace(/[:.]+$/u, '');
  if (/^(содержание|оглавление|реферат|аннотация|задание|ответы на контрольные вопросы|контрольные вопросы)$/u.test(t)) return 'skip';
  if (/^(список (?:литературы|источников|использованных)|библиография|приложени[ея])(?:\b|\s|$)/u.test(t)) return 'end';
  if (/^(введение|актуальность)(?:\s*[:.]|$)/u.test(t)) return 'intro';
  if (/^(цель(?: работы| исследования)?|задачи(?: работы| исследования)?|цель и задачи)(?:\s*[:.]|$)/u.test(t)) return 'goal';
  if (/^(выводы?|заключение|итоги|общие выводы|полученные результаты|результаты(?: работы| исследования)?)(?:\s*[:.]|$)/u.test(t)) return 'result';
  return 'work';
};
const isCaption = value => /^(?:рисунок|рис\.?|таблица|figure)\s+\d/iu.test(value);
const listMark = /^(?:[-–•]|\d+[.)])\s+/u;
const relSource = 'word/_rels/document.xml.rels';

function documentPlan(entries) {
  const map = new Map(entries.map(x => [x.name, x.data]));
  const decode = name => map.has(name) ? new TextDecoder().decode(map.get(name)) : '';
  const src = decode('word/document.xml');
  if (!src) throw new Error('В файле нет текста Word. Выберите DOCX или PDF.');
  const parse = xml => new DOMParser().parseFromString(xml, 'application/xml');
  const doc = parse(src);
  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  if (!body) throw new Error('Не удалось прочитать структуру работы.');
  const styles = new Map();
  if (map.has('word/styles.xml')) {
    for (const style of parse(decode('word/styles.xml')).getElementsByTagNameNS(W, 'style')) {
      const n = style.getElementsByTagNameNS(W, 'name')[0]?.getAttributeNS(W,'val') || '';
      const depth = style.getElementsByTagNameNS(W, 'outlineLvl')[0]?.getAttributeNS(W,'val');
      if (depth != null || /^(heading|заголовок)/iu.test(n))
        styles.set(style.getAttributeNS(W,'styleId'), Number(depth ?? (n.match(/\d+/u)?.[0] ?? 1) - 1));
    }
  }
  const parseParagraph = p => {
    const txt = clean([...p.getElementsByTagNameNS(W,'t')].map(t=>t.textContent).join(''));
    const pr = p.getElementsByTagNameNS(W,'pPr')[0];
    const style = pr?.getElementsByTagNameNS(W,'pStyle')[0]?.getAttributeNS(W,'val') || '';
    const lvl = pr?.getElementsByTagNameNS(W,'outlineLvl')[0]?.getAttributeNS(W,'val');
    const numbered = txt.match(/^(\d+(?:\.\d+)+|\d+)\.?\s+[^\d]/u);
    const mono = /(^|\b)(code|listing|листинг)/iu.test(style) ||
      [...p.getElementsByTagNameNS(W,'rFonts')].some(f => /courier|consolas|mono|menlo/iu.test(f.getAttributeNS(W,'ascii') || ''));
    const type = category(txt);
    const isToc = /toc|оглавление|содержание/iu.test(style) || p.getElementsByTagNameNS(W,'instrText').length > 0;
    const drawing = p.getElementsByTagNameNS(W,'drawing')[0];
    const rid = drawing?.getElementsByTagNameNS(A,'blip')[0]?.getAttributeNS(R,'embed');
    const extent = drawing?.getElementsByTagNameNS(WP,'extent')[0];
    const ratio = extent ? Number(extent.getAttribute('cx')) / Number(extent.getAttribute('cy')) : 1.65;
    let depth = lvl != null ? Number(lvl) : styles.get(style);
    if (depth == null && /^(ход работы|основная часть|материалы и методы|методика(?: исследования)?|экспериментальная часть|теоретическая часть)$/iu.test(unmark(txt))) depth = 0;
    if (depth == null && /^(heading|заголовок)\s*\d+/iu.test(style)) depth = Number(style.match(/\d+/u)[0]) - 1;
    if (depth == null && numbered && txt.length <= 83 && !/[.!?;]$/u.test(txt) && !pr?.getElementsByTagNameNS(W,'numPr').length)
      depth = numbered[1].split('.').length - 1;
    return {txt, mono, type, toc:isToc, rid, ratio, heading: !isToc && !mono && depth != null && txt.length <= 165, depth:depth ?? 0};
  };
  const ps = [...body.getElementsByTagNameNS(W,'p')].slice(0,5000).map(parseParagraph);
  const rels = new Map();
  if (map.has(relSource)) for (const rel of parse(decode(relSource)).getElementsByTagNameNS(PR,'Relationship')) {
    if (rel.getAttribute('TargetMode') === 'External' || !rel.getAttribute('Type')?.endsWith('/image')) continue;
    const url = new URL(rel.getAttribute('Target') || '', 'https://document.invalid/word/document.xml');
    const path = url.pathname.slice(1);
    if (url.origin === 'https://document.invalid' && /^word\/media\/.+\.(png|jpe?g)$/iu.test(path)) rels.set(rel.getAttribute('Id'),path);
  }

  const model = { goal:'', tasks:[], sections:[], results:[], figures:[], limitations:[], intro:[], loose:[] };
  let part = 'cover', active;
  const addFigure = (p, caption) => {
    const file = rels.get(p.rid), data = map.get(file);
    if (!data || !caption || data.byteLength > 4 * 1024 * 1024 || model.figures.some(x=>x.file===file) || model.figures.length >= 5) return;
    const ext = /\.png$/iu.test(file) ? 'png' : 'jpeg';
    const png = data[0] === 137 && data[1] === 80 && data[2] === 78 && data[3] === 71;
    const jpeg = data[0] === 255 && data[1] === 216;
    if ((ext === 'png' && !png) || (ext === 'jpeg' && !jpeg)) return;
    model.figures.push({ file, ext, data, caption:clip(caption,145), ratio:Math.min(5,Math.max(.25,p.ratio || 1.65)) });
  };
  for (let i=0;i<ps.length;i++) {
    const p = ps[i], t = p.txt;
    if (p.toc) continue;
    if (p.type === 'end') break;
    if (p.rid && part !== 'skip') {
      const next = ps.slice(i,i+4).find(x=>x.txt);
      if (next && /^(?:рисунок|рис\.?|figure)\s+\d/iu.test(next.txt)) addFigure(p,next.txt);
    }
    if (!t || p.mono || isCaption(t)) continue;
    const explicit = t.match(/^цель(?: работы| исследования)?\s*[:：–—-]\s*(.+)/iu);
    if (explicit) { model.goal ||= explicit[1]; part = 'goal'; continue; }
    const tasks = t.match(/^задачи(?: работы| исследования)?\s*[:：–—-]\s*(.+)/iu);
    if (tasks) {
      model.tasks.push(...tasks[1].split(/;\s*|\s+(?=\d+[.)]\s+)/u).map(x=>x.replace(listMark,'')));
      part='goal'; continue;
    }
    const outcome=t.match(/^(?:выводы?|заключение|итоги|результаты)\s*[:：–—-]\s*(.+)/iu);
    if (outcome) { model.results.push(...sentenceList(outcome[1])); part='result'; continue; }
    if (p.type !== 'work' && (p.heading || t.length < 65)) {
      part=p.type; active=null;
      continue;
    }
    if (part === 'skip') continue;
    if (p.heading && !(part === 'goal' && listMark.test(t))) {
      part='work';
      active={ title:unmark(t), depth:p.depth, text:[] };
      model.sections.push(active); continue;
    }
    if (part === 'goal') {
      if (listMark.test(t) || ps[i-1]?.txt.match(/^задачи/iu)) model.tasks.push(t.replace(listMark,''));
      else if (!model.goal && t.length > 10) model.goal=t;
      else if (t.length >= 35) model.loose.push(...sentenceList(t));
      continue;
    }
    if (t.length < 25 || /^\d+$/u.test(t)) continue;
    if (part === 'result') model.results.push(...sentenceList(t));
    else if (part === 'intro') model.intro.push(...sentenceList(t));
    else if (active) active.text.push(...sentenceList(t));
    else if (t.length >= 58 && !/(министерство|выполнил|проверил|архангельск\s+20\d\d)/iu.test(t)) model.loose.push(...sentenceList(t));
    if (/(?:ограничени[ея]|погрешност|не учитыва|не позволя|не оценивал|не проверял|допущени[ея])/iu.test(t))
      model.limitations.push(...sentenceList(t).filter(s=>/(ограничени|погрешност|не учитыва|не позволя|не оценивал|не проверял|допущени)/iu.test(s)));
  }
  const evidence = s => /(?:получен|установлен|показал|выявлен|достиг|подтверж|составил|составляет|наблюдал|сократил|вырос|не удалось)/iu.test(s);
  model.evidence = unique([...model.results,...model.sections.flatMap(s=>s.text),...model.loose].filter(evidence)).slice(0,12);
  for (const name of ['intro','results','tasks','limitations','loose']) model[name] = unique(model[name]).slice(0,18);
  return model;
}

function speechFromSlides(slides, minutes) {
  const target = Math.round(minutes * 120);
  const counts = slides.map(s=>count(s.note));
  const words = counts.reduce((a,b)=>a+b,0);
  const estimate = Math.max(10, Math.round(words / 120 * 60) + slides.length*3);
  const segments = [];
  let elapsed=0;
  slides.forEach((s,i) => {
    const seconds = Math.max(5,Math.round(counts[i]/120*60)+3);
    segments.push({slide:i+1, title:s.title, cue:s.cue, text:s.note, start:elapsed, seconds});
    elapsed += seconds;
  });
  return {text:slides.map(s=>s.note).join('\n\n'), words, minutes, target, estimate:Math.max(estimate,elapsed), segments};
}

function assemble(meta, o, minutes) {
  const dense = minutes >= 7;
  const maxWork = {3:2,5:4,7:6,10:8}[minutes] || 6;
  let sections = o.sections.filter(s=>s.text.length);
  const mostSpecific = sections.filter(s=>s.depth>0);
  if (mostSpecific.length>=2) {
    // Drop a parent only if its own text merely announces the specific steps.
    sections=sections.filter(s=>s.depth>0 || s.text.join(' ').length>150);
  }
  if (!sections.length && o.loose.length) sections=[{title:'Что разбирается в работе',text:o.loose,depth:0}];
  const cards = sections.slice(0,maxWork);
  const slides = [];
  const topic=clip(meta.topic || 'Тема работы',170);
  const add = (kind,title,body,note,cue,other={}) => slides.push({
    kind,title:clip(title,kind==='title'?170:84),
    body:body.filter(Boolean).slice(0,4).map(x=>clip(x,kind==='title'?100:140)),
    note:clean(note),cue:clean(cue), ...other
  });
  add('title',topic,[meta.student,[meta.group,meta.discipline].filter(Boolean).join(' · '),[meta.city,meta.year].filter(Boolean).join(' ')],
    meta.topic ? 'Здравствуйте. Тема работы: «'+clip(meta.topic,200)+'».' : 'Здравствуйте. Начните с точной темы своей работы.', 'Назови тему и не зачитывай титульный лист.');
  if (o.goal || o.tasks.length || o.intro.length) {
    const g=clip(o.goal || o.intro[0] || '',195);
    const taskLines=o.tasks.slice(0,3).map(t=>clip(t,99));
    add('goal','Цель и задачи',[g,...taskLines],
      [g?'Цель работы формулируется так: '+terminal(g):'',...o.intro.slice(0,dense?2:1).filter(t=>key(t)!==key(g)).map(terminal),
        taskLines.length?'Следующие задачи помогают понять ход работы: '+terminal(taskLines.join('; ')):'' ].filter(Boolean).join(' '),
      'Свяжи цель с конкретной задачей, не читай весь список.');
  }
  if (cards.length>=3 && dense) add('process','Как устроена работа',cards.slice(0,4).map(s=>clip(s.title,70)),
    'Сначала обозначу порядок. '+cards.slice(0,4).map((s,i)=> (i+1)+') '+s.title).join('; ')+'. Затем остановлюсь на ключевых деталях.',
    'Покажи порядок действий.', {steps:cards.slice(0,4).map(s=>clip(s.title,70))});
  const used = new Set([key(o.goal),...o.results.map(key)]);
  const figures = o.figures.slice(0,minutes>=7?2:1);
  const workTake = dense ? 4 : 2;
  for (let i=0;i<cards.length;i++) {
    const s=cards[i];
    const facts=unique(s.text).filter(x=>!used.has(key(x))).slice(0,workTake);
    facts.forEach(x=>used.add(key(x)));
    if (!facts.length) continue;
    add('section',s.title,facts.slice(0,3),facts.map(t=>terminal(clip(t,340))).join(' '),
      'Объясни, что здесь сделано и зачем. Если спросят о деталях, открой этот раздел.');
    // Insert at most two real illustrations between content slides; captions are kept verbatim.
    if (i===Math.floor(cards.length/2)-1 || (cards.length===1 && i===0)) {
      for (const f of figures) add('figure','Иллюстрация к работе',[f.caption],
        'На этом слайде изображение из исходной работы. '+terminal(f.caption), 'Покажи одну существенную деталь и объясни, что она подтверждает.',{figure:f});
    }
  }
  if (!cards.length && figures.length)
    for (const f of figures) add('figure','Иллюстрация к работе',[f.caption],terminal(f.caption),'Поясни, что видно на изображении.',{figure:f});
  const findings = unique(o.results.length ? o.results : o.evidence).slice(0,dense?4:2);
  if (findings.length) add('result','Что получилось',findings,
    findings.map(t=>terminal(clip(t,330))).join(' '),'Назови главный результат и что именно его подтверждает.');
  add('end','Спасибо за внимание',['Вопросы и обсуждение'],'Спасибо за внимание. Могу ответить на вопросы.','Сделай паузу и дождись вопросов.');
  const speech=speechFromSlides(slides,minutes);
  const pairs=[];
  const ask=(q,a,source)=>pairs.push({q,a,source});
  if (o.goal) ask('Какую задачу решает работа?',terminal(clip(o.goal,280)),'Цель работы');
  for (const s of cards.filter(s=>s.text.length).slice(0,minutes>=7?4:2))
    ask('Что именно сделано на этапе «'+clip(s.title,70)+'»?',s.text.slice(0,2).map(t=>terminal(clip(t,220))).join(' '),s.title);
  if (findings.length) ask('Какой результат вы считаете главным?',terminal(clip(findings[0],320)),o.results.length?'Выводы':'Основная часть');
  if (o.limitations.length) ask('Что ограничивает результат?',terminal(clip(o.limitations[0],280)),'Ограничение в исходном тексте');
  else ask('Как бы вы проверили надёжность результата дополнительно?','Назови конкретную проверку и что сравнил бы. Не выдавай её за уже выполненную.','Вопрос для репетиции');
  const warnings = [];
  if (!meta.topic) warnings.push('Тема не найдена. Укажи её, прежде чем показывать титульный слайд.');
  if (!o.results.length) warnings.push('Отдельные выводы в исходнике не найдены. Проверь итоговый слайд или добавь свой вывод.');
  if (speech.estimate < minutes*60*.75) warnings.push('Готовый текст короче выбранного времени. Добавь устные пояснения по подсказкам, если нужно выступать дольше.');
  if (speech.estimate > minutes*60*1.1) warnings.push('Текст может не уложиться в выбранное время. Сократи детали на слайдах с основной частью.');
  return {slides,speech,questions:pairs,warnings};
}
global.ZashitaPlan={documentPlan,assemble,clean,clip};
})(window);
