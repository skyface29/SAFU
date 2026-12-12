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
const key = value => fold(value)
  // Keep the sign, decimal point and units of numerical readings through deduplication.
  .replace(/[−-](?=\s*\d)/gu, '−').replace(/([+−])\s+(?=\d)/gu,'$1')
  .replace(/(?<=\d)[,.](?=\d)/gu,'.')
  .replace(/[^\p{L}\p{N}+−°%‰.]|(?<!\d)\.|\.(?!\d)/gu,' ')
  .replace(/ +/gu,' ').trim();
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
  if (/^(содержание|оглавление|реферат|аннотация|задание|ответы на контрольные вопросы|контрольные вопросы|информация об использовании технологий искусственного интеллекта)(?:\s*\(ии\))?$/u.test(t)) return 'skip';
  if (/^(список (?:литературы|источников|использованных(?: источников| материалов| трудов| литературы)?)(?: и литературы)?|библиография|библиографический список|литература|приложения|приложение(?: [а-яa-z0-9]{1,3}(?:[. :–—-].*)?)?)$/u.test(t)) return 'end';
  if (/^(?:введение|актуальность)$/u.test(t)) return 'intro';
  if (/^(?:цель|задачи)(?: работы| исследования| проекта)?$|^цель и задачи(?: работы| исследования)?$/u.test(t)) return 'goal';
  if (/^(?:общие )?выводы?$|^(?:заключение|итоги)(?: работы| исследования)?$/u.test(t)) return 'conclusion';
  if (/^(?:полученные результаты|результаты(?: работы| исследования| эксперимента| испытаний| измерений)?|оценка результатов|результаты и обсуждение)$/u.test(t)) return 'result';
  if (/^(?:ограничения(?: работы| исследования)?|погрешность измерений)$/u.test(t)) return 'limit';
  return 'work';
};
const isCaption = value => /^(?:рисунок|рис\.?|таблица|table|figure)\s+(?:[а-яa-z]\.\s*)?\d/iu.test(value);
const isImageCaption = value => /^(?:рисунок|рис\.?|figure)\s+(?:[а-яa-z]\.\s*)?\d/iu.test(value);
const decorativeCaption = value => /(?:логотип|эмблема|обложка|\blogo\b|\bemblem\b|\bcover page\b)/iu.test(value);
const isTableCaption = value => /^(?:таблица|table)\s+(?:[а-яa-z]\.\s*)?\d/iu.test(value);
const frontMatter = /^(?:министерство|федеральное государственное|северный арктический федеральный|университет(?: имени| им\.)|кафедра |высшая школа|институт |выполнил[аи]?(?:\s|:)|проверил[аи]?(?:\s|:)|руководител[ья](?:\s|:)|обучающ|студент\b|группа\s|дисциплина\s*:|архангельск\s*[,–—-]?\s*20\d{2}|титульный лист|лист для замечаний|(?:лабораторная|контрольная|практическая|курсовая) работа(?:\s*№?\s*\d+)?$)/iu;
const listMark = /^(?:[-–•]|\d+[.)]|[а-я][)])\s+/iu;
const numerical = /(?:\d+[,.]\d+|\d+\s*(?:%|мс|сек(?:унд[а-я]*)?|минут[а-я]*|событи[йя]|запуск[а-я]*|запис[а-я]*|строк[а-я]*|балл[а-я]*|пункт[а-я]*|шт\.|ГБ|МБ|Гц|мкм|мм|см|кг)|\d+\s+(?:против|из)\s+\d+)/iu;
const finding = /(?:получен|установлен|показал|выявлен|достиг|подтверж|составил|составляет|наблюдал|сократил|вырос|не удалось|проверка пройдена|ошибок не обнаружено|сохранил[ао]?сь|восстановил[ао]?сь|выполнен)/iu;
const limitation = /(?:ограничени[ея]|погрешност|не учитыва|не позволя|не оценивал|не проверял|допущени[ея]|только для|без учета|без учёта|не сравнивал)/iu;
const compactResult = t => t.length >= 10 && (numerical.test(t) || finding.test(t) || /^(?:ошибок|сбоев|отказов|пропусков)\s*[:–—-]?\s*\d+\b/iu.test(t));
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
  const direct = (el, name) => [...(el?.children || [])].filter(e => e.namespaceURI === W && e.localName === name);
  const ownTokens = p => [...p.getElementsByTagNameNS(W,'*')].filter(t => {
    if (!['t','br','cr','tab','ptab','noBreakHyphen'].includes(t.localName)) return false;
    for (let e = t.parentElement; e && e !== p; e = e.parentElement)
      if (e.namespaceURI === W && ['p','txbxContent','del','moveFrom'].includes(e.localName)) return false;
    return true;
  });
  const ownText = p => clean(ownTokens(p).map(t=>t.localName==='t'?t.textContent:
    t.localName==='noBreakHyphen'?'‑':' ').join(''));
  const parseParagraph = p => {
    const txt = ownText(p);
    const pr = direct(p,'pPr')[0];
    const style = direct(pr,'pStyle')[0]?.getAttributeNS(W,'val') || '';
    const lvl = direct(pr,'outlineLvl')[0]?.getAttributeNS(W,'val');
    const numbered = txt.match(/^(\d+(?:\.\d+)+|\d+)\.?\s+[^\d]/u);
    const mono = /(?:code|listing|листинг)/iu.test(style) ||
      [...p.getElementsByTagNameNS(W,'rFonts')].some(f => /courier|consolas|mono|menlo/iu.test(f.getAttributeNS(W,'ascii') || ''));
    const type = category(txt);
    const isToc = /toc|оглавление|содержание/iu.test(style) ||
      [...p.getElementsByTagNameNS(W,'instrText')].some(e=>/\b(?:TOC|PAGEREF)\b/u.test(e.textContent)) ||
      (/[.·…]{3,}\s*\d+$/u.test(txt) || (p.getElementsByTagNameNS(W,'tab').length > 0 && /\D\d{1,4}$/u.test(txt)));
    const drawing = p.getElementsByTagNameNS(W,'drawing')[0];
    const rid = drawing?.getElementsByTagNameNS(A,'blip')[0]?.getAttributeNS(R,'embed');
    const extent = drawing?.getElementsByTagNameNS(WP,'extent')[0];
    const ratio = extent ? Number(extent.getAttribute('cx')) / Number(extent.getAttribute('cy')) : 1.65;
    let depth = lvl != null ? Number(lvl) : styles.get(style);
    if (depth == null && /^(ход работы|основная часть|материалы и методы|методика(?: исследования)?|экспериментальная часть|теоретическая часть|практическая часть)$/iu.test(unmark(txt))) depth = 0;
    if (depth == null && /^(heading|заголовок)\s*\d+/iu.test(style)) depth = Number(style.match(/\d+/u)[0]) - 1;
    if (depth == null && numbered && txt.length <= 83 && !/[.!?;]$/u.test(txt) && !direct(pr,'numPr').length)
      depth = numbered[1].split('.').length - 1;
    return {txt, mono, type, toc:isToc, rid, ratio, heading: !isToc && !mono && depth != null && depth < 9 && txt.length <= 165, depth:depth ?? 0};
  };
  const parseTable = tbl => {
    // Merged, nested or multi-line cells cannot safely form label/value observations.
    if ([...tbl.getElementsByTagNameNS(W,'tbl')].length || ['gridSpan','vMerge','hMerge'].some(tag=>tbl.getElementsByTagNameNS(W,tag).length)) return [];
    return direct(tbl,'tr').slice(0,40).map(row=>direct(row,'tc').map(cell=>{
      const block=direct(cell,'p');
      if (block.length !== 1 || ownTokens(block[0]).some(t=>['br','cr','tab','ptab'].includes(t.localName))) return '';
      const paragraphs=block.map(ownText).filter(Boolean);
      return paragraphs.length===1 ? paragraphs[0] : '';
    }));
  };
  const ps = [];
  const walk = (el, depth=0) => {
    if (depth > 8) return;
    for (const child of el.children) {
      if (ps.length >= 5000) return;
      if (child.namespaceURI !== W) continue;
      if (child.localName === 'p') ps.push(parseParagraph(child));
      if (child.localName === 'tbl') ps.push({txt:'', table:parseTable(child)});
      if (child.localName === 'sdt') {
        const gallery=direct(direct(direct(child,'sdtPr')[0],'docPartObj')[0],'docPartGallery')[0]?.getAttributeNS(W,'val') || '';
        if (!/table of contents|содержание|оглавление/iu.test(gallery)) {
          for (const content of direct(child,'sdtContent')) walk(content,depth+1);
        }
      }
      if (child.localName === 'customXml') walk(child,depth+1);
    }
  };
  walk(body);
  const rels = new Map();
  if (map.has(relSource)) for (const rel of parse(decode(relSource)).getElementsByTagNameNS(PR,'Relationship')) {
    if (rel.getAttribute('TargetMode') === 'External' || !rel.getAttribute('Type')?.endsWith('/image')) continue;
    const url = new URL(rel.getAttribute('Target') || '', 'https://document.invalid/word/document.xml');
    const path = url.pathname.slice(1);
    if (url.origin === 'https://document.invalid' && /^word\/media\/.+\.(png|jpe?g)$/iu.test(path)) rels.set(rel.getAttribute('Id'),path);
  }

  const model = { goal:'', tasks:[], sections:[], results:[], figures:[], limitations:[], intro:[], loose:[], tables:[], sources:[] };
  const addFigure = (p, caption, context, index) => {
    const file = rels.get(p.rid), data = map.get(file);
    if (!data || !caption || decorativeCaption(caption) || data.byteLength > 4 * 1024 * 1024 || model.figures.some(x=>x.file===file) || model.figures.length >= 24) return;
    const ext = /\.png$/iu.test(file) ? 'png' : 'jpeg';
    const png = data[0] === 137 && data[1] === 80 && data[2] === 78 && data[3] === 71;
    const jpeg = data[0] === 255 && data[1] === 216;
    if ((ext === 'png' && !png) || (ext === 'jpeg' && !jpeg)) return;
    model.figures.push({ file, ext, data, caption:clean(caption), ratio:Math.min(5,Math.max(.25,p.ratio || 1.65)), context, index });
  };
  const tableValue = /^[+-−]?\d+(?:[.,]\d+)?(?:\s*(?:%|‰|[а-яёa-z][а-яёa-z.\/²³-]{0,15}))?$/iu;
  const makeTable = (rows, caption, context, index) => {
    if (!rows.length || !caption) return;
    const width=rows[0].length;
    if (width<2 || width>4 || rows.some(r=>r.length!==width)) return;
    const label = cell => cell && cell.length <= 55 && /\p{L}/u.test(cell) && !/[.!?]$/u.test(cell);
    const header=rows[0].every(label) && !rows[0].slice(1).some(v=>tableValue.test(v)) ? rows[0] : null;
    if (width>2 && !header) return;
    const vals=(header?rows.slice(1):rows).filter(r=>label(r[0])&&r.slice(1).every(v=>tableValue.test(v)));
    if (!vals.length) return;
    const data=vals.slice(0,4).map(row=>row[0]+': '+row.slice(1).map((value,j)=>
      header && !/^(?:показатель|значение|результат)$/iu.test(header[j+1]) ? header[j+1]+' '+value : value).join('; '));
    model.tables.push({caption,context,index,rows:data});
  };
  const candidate = p => p && !p.toc && !p.mono && !frontMatter.test(p.txt) && !isCaption(p.txt) &&
    (['intro','goal','conclusion','result','limit'].includes(p.type) ||
      (p.type === 'work' && p.heading && /^(?:ход работы|основная часть|материалы|методик|постановка|результат|экспериментальная|теоретическая|практическая)/iu.test(unmark(p.txt))));
  const semanticStart=ps.findIndex(candidate);
  let start=semanticStart;
  const lastFront=ps.reduce((index,p,i)=>!p.toc && p.type==='skip'?i:index,-1);
  if (start<0 && lastFront<0) start=ps.findIndex(p=>!p.toc && /^цель(?: работы| исследования| проекта)?\s*[:：–—-]/iu.test(p.txt));
  if (start<0) start=ps.findIndex((p,i)=>i>lastFront && p.txt && !p.toc && !p.mono && p.type==='work' && !frontMatter.test(p.txt) &&
    !isCaption(p.txt) && (!p.heading && lastFront<0 && (p.txt.length>=58 && /[.!?]$/u.test(p.txt) || compactResult(p.txt)) ||
      p.heading && !/^тема(?: работы)?\s*[:：]/iu.test(p.txt)));
  if (semanticStart<0 && lastFront<0 && !ps.slice(0,start<0?ps.length:start).some(p=>frontMatter.test(p.txt))) {
    // A native PDF often starts with a short title then a real diagram or table,
    // before its first qualifying prose. Keep only explicitly captioned artifacts.
    const beginning=ps.slice(0,start<0?ps.length:start);
    const artifact=beginning.findIndex((p,i)=>{
      const before=ps.slice(Math.max(0,i-2),i).reverse().find(x=>x.txt || x.rid);
      if (p.table?.length && before && isTableCaption(before.txt)) return true;
      if (!p.rid || !rels.has(p.rid) || !map.has(rels.get(p.rid))) return false;
      const after=ps.slice(i+1,i+4).find(x=>x.txt || x.rid);
      return [before,after].some(x=>x && !x.toc && isImageCaption(x.txt) &&
        !decorativeCaption(x.txt));
    });
    if (artifact>=0) start=artifact;
  }
  if (start<0) start=ps.length;
  let part='body', active=null, goalMode='';
  const usedCaptions=new Set();
  const activeSource = () => active?.title || (part==='result'?'Результаты':part==='conclusion'?'Заключение':part==='intro'?'Введение':'Основная часть');
  const remember = (txt, source, role, index) => {
    const list=sentenceList(txt).filter(s=>s.length>=14 || compactResult(s));
    for (const value of list) {
      model.sources.push({value,source,role,index});
      if (limitation.test(value)) model.limitations.push(value);
    }
    return list;
  };
  for (let i=start;i<ps.length;i++) {
    const p = ps[i], t = p.txt;
    if (p.toc) continue;
    if (p.type === 'end') break;
    if (p.type === 'skip') { part='skip'; active=null; continue; }
    if (p.table && part!=='skip') {
      const prev=ps.slice(Math.max(0,i-2),i).reverse().find(x=>x.txt);
      const caption=prev && isTableCaption(prev.txt) ? prev.txt : part==='result' ? activeSource() : '';
      if (caption) makeTable(p.table,caption,activeSource(),i);
      continue;
    }
    if (p.rid && part !== 'skip') {
      const prev = ps.slice(Math.max(0,i-2),i).reverse().find(x=>x.txt || x.rid);
      const next = ps.slice(i+1,i+4).find(x=>x.txt || x.rid);
      const cap = [prev,next].find(x=>x && isImageCaption(x.txt) && !usedCaptions.has(x));
      if (cap) {
        const before=model.figures.length;
        addFigure(p,cap.txt,activeSource(),i);
        if (model.figures.length>before) usedCaptions.add(cap);
      }
    }
    if (!t || p.mono || isCaption(t) || frontMatter.test(t)) continue;
    if (part === 'skip' && !p.heading && p.type==='work') continue;
    const explicit = t.match(/^цель(?: работы| исследования| проекта)?\s*[:：–—-]\s*(.+)/iu);
    if (explicit) { model.goal ||= explicit[1]; part = 'goal'; goalMode='goal'; active=null; continue; }
    const tasks = t.match(/^задачи(?: работы| исследования| проекта)?\s*[:：–—-]\s*(.+)/iu);
    if (tasks) {
      model.tasks.push(...tasks[1].split(/;\s*|\s+(?=\d+[.)]\s+)/u).map(x=>x.replace(listMark,'')));
      part='goal'; goalMode='tasks'; active=null; continue;
    }
    const outcome=t.match(/^(выводы?|заключение|итоги|результаты(?: работы| исследования| измерений)?)\s*[:：–—-]\s*(.+)/iu);
    if (outcome) {
      part=/^результаты/iu.test(outcome[1])?'result':'conclusion'; active=null;
      model.results.push(...remember(outcome[2],outcome[1],part,i)); continue;
    }
    if (p.type !== 'work' && (p.heading || t.length < 65)) {
      part=p.type; active=null;
      if (part==='goal') goalMode=/^задачи/iu.test(unmark(t))?'tasks':'goal';
      if (part==='result' || part==='limit') {
        active={title:unmark(t),depth:p.depth,text:[],role:part,index:i};
        model.sections.push(active);
      }
      continue;
    }
    if (part === 'skip' && !p.heading) continue;
    if (p.heading && !(part === 'goal' && listMark.test(t))) {
      const role=part==='result' && p.depth>0?'result':part==='limit' && p.depth>0?'limit':'body';
      part=role;
      active={title:unmark(t),depth:p.depth,text:[],role,index:i};
      model.sections.push(active); continue;
    }
    if (part === 'goal') {
      if (goalMode==='tasks' || listMark.test(t)) model.tasks.push(t.replace(listMark,''));
      else if (!model.goal && t.length > 10) model.goal=t;
      else if (t.length >= 35) model.loose.push(...remember(t,activeSource(),'body',i));
      continue;
    }
    if (t.length < 23 && !compactResult(t) || /^\d+$/u.test(t)) continue;
    const bits=remember(t,activeSource(),part,i);
    if (part === 'result' || part === 'conclusion') model.results.push(...bits);
    if (part === 'limit') model.limitations.push(...bits);
    if (part==='intro') model.intro.push(...bits);
    else if (active) active.text.push(...bits);
    else if (part==='body') model.loose.push(...bits);
  }
  model.evidence = unique(model.sources.filter(x=>['body','result','conclusion'].includes(x.role) && !limitation.test(x.value) && (finding.test(x.value) || numerical.test(x.value)))
    .map(x=>x.value)).slice(0,32);
  for (const name of ['intro','results','tasks','limitations','loose']) model[name] = unique(model[name]).slice(0,name==='results'?32:18);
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
  const sourceFor = value => o.sources?.find(x=>key(x.value)===key(value))?.source || 'Основная часть';
  const methodology = /(?:метод|метрик|выборк|параметр|измерен|стенд|услови|провер|сравн|выполня|эксперимент|расчет|расчёт|настро)/iu;
  const score = value => (numerical.test(value)?5:0) + (finding.test(value)?3:0) + (methodology.test(value)?2:0)
    + (value.length >= 24 && value.length <= 235?1:0) - (value.length>430?2:0);
  const rank = (items, ranking=score) => items.map((value,i)=>({value,i,score:ranking(value)}))
    .sort((a,b)=>b.score-a.score || a.i-b.i).map(x=>x.value);
  const readable = t => clean(t).length <= 900;
  const noteText = t => terminal(clean(t));
  let sections = o.sections.filter(s=>s.text.length && !['result','limit'].includes(s.role));
  if (sections.filter(s=>s.depth>0).length>=2)
    sections=sections.filter(s=>s.depth>0 || s.text.join(' ').length>150);
  if (!sections.length && o.loose.length) sections=[{title:'Что разбирается в работе',text:o.loose,depth:0,index:-1}];
  const cards = rank(sections,s=>Math.max(0,...s.text.map(score))+(methodology.test(s.title)?2:0))
    .slice(0,maxWork).sort((a,b)=>a.index-b.index);
  const slides = [];
  const workReserves=[];
  const topic=clip(meta.topic || 'Тема работы',170);
  const add = (kind,title,body,note,cue,other={}) => slides.push({
    kind,title:clip(title,kind==='title'?170:84),
    body:body.filter(Boolean).slice(0,4).map(x=>clip(x,kind==='title'?100:140)),
    note:clean(note),cue:clean(cue), ...other
  });
  const resultBits=unique(o.results.length ? o.results : o.evidence).filter(readable);
  const findings=rank(resultBits,value=>score(value)+(compactResult(value)?2:0)-(limitation.test(value)&&!numerical.test(value)?3:0))
    .slice(0,dense?4:2);
  const sourceFact = value => noteText(value);
  const shortFacts = facts => {
    const short = facts.filter(t=>clean(t).length<=140);
    return short.length===facts.length ? short : [...short.slice(0,3),'Полная формулировка в заметках'];
  };

  add('title',topic,[meta.student,[meta.group,meta.discipline].filter(Boolean).join(' · '),[meta.city,meta.year].filter(Boolean).join(' ')],
    meta.topic ? 'Здравствуйте. Тема работы: «'+clip(meta.topic,200)+'».' : 'Здравствуйте.',
    meta.topic ? 'Назови тему, не зачитывай титульный лист.' : 'Перед выступлением укажи точную тему работы.');
  if (o.goal || o.tasks.length || o.intro.length) {
    const goal=readable(o.goal)?o.goal:'';
    const intro=rank(o.intro.filter(t=>readable(t)&&key(t)!==key(goal))).slice(0,dense?2:1);
    const tasks=o.tasks.filter(readable).slice(0,dense?3:2);
    const context=o.goal||o.tasks.length?'Цель и задачи':'Контекст работы';
    const notes=[
      ...intro.map(sourceFact),
      goal?'Цель работы: '+sourceFact(goal):'',
      tasks.length?'В работе поставлены задачи: '+noteText(tasks.join('; ')):''
    ].filter(Boolean);
    if (notes.length) add('goal',context,[goal || intro[0],...tasks,...intro.slice(goal?0:1)],
      notes.join(' '),
      goal?'Свяжи сформулированную цель с задачей, которую раскрываешь дальше.':'Поясни контекст. Не называй его целью, если она не сформулирована.');
  }
  if (cards.length>=3 && dense) add('process','Как устроена работа',cards.slice(0,4).map(s=>clip(s.title,70)),
    'Дальше о главном в основной части.', 'Покажи опорные разделы. Это не обязательно порядок действий.',
    {steps:cards.slice(0,4).map(s=>clip(s.title,70))});
  const used = new Set([key(o.goal),...findings.map(key),...o.intro.slice(0,2).map(key)]);
  const workTake = dense ? 4 : 2;
  for (const section of cards) {
    const selected=rank(unique(section.text).filter(x=>readable(x)&&!used.has(key(x))));
    const facts=selected.slice(0,workTake);
    facts.forEach(x=>used.add(key(x)));
    if (!facts.length) continue;
    const sourcePrefix=section.title==='Что разбирается в работе'?'В работе описано следующее.':'';
    add('section',section.title,shortFacts(facts.slice(0,3)),
      [sourcePrefix,...facts.map(sourceFact)].filter(Boolean).join(' '),
      methodology.test(section.title)?'Поясни, что сравнивали и в каких условиях.':'Выдели один факт; опирайся на соответствующий раздел.', {source:section.title});
    workReserves.push({slide:slides.at(-1),facts:selected.slice(workTake)});
  }
  // Prefer informative results visuals over decorative/cover figures; captions are evidence of description,
  // not proof of a trend or effect. Do not infer values from the picture.
  const figures=rank(o.figures, f=>(numerical.test(f.caption)?4:0)+(/(?:сравнен|результат|график|диаграм|измерен|зависимост|эксперимент|схема)/iu.test(f.caption)?3:0)+
    (/результат|заключение|вывод/iu.test(f.context || '')?2:0)-(/логотип|эмблема|обложка/iu.test(f.caption)?10:0))
    .filter(f=>!/(?:логотип|эмблема|обложка)/iu.test(f.caption)).slice(0,dense?2:1).sort((a,b)=>a.index-b.index);
  for (const f of figures) add('figure','Иллюстрация к работе',[f.caption],
    'На рисунке из работы: '+sourceFact(f.caption.replace(/^(?:рисунок|рис\.?|figure)\s+(?:[а-яa-z]\.\s*)?\d+(?:\.\d+)*(?:\s*[. :–—-]\s*)?/iu,'') || f.caption),
    'Покажи фрагмент, который относится к рассказу. Значения из картинки не додумывай.',{figure:f,source:f.context});
  const foundKeys=new Set(findings.map(key));
  const otherCaveats=rank(unique(o.limitations).filter(t=>readable(t)&&!foundKeys.has(key(t))),
    t=>score(t)+(o.sources?.some(x=>key(x.value)===key(t)&&['conclusion','result','limit'].includes(x.role))?6:0));
  const integratedCaveats=findings.length && !dense ? otherCaveats.slice(0,2) : [];
  if (findings.length) {
    const lead=o.results.length?'В выводах и результатах работы выделено следующее.':'В основной части зафиксировано следующее.';
    add('result','Что получилось',shortFacts(findings),[lead,...findings.map(sourceFact),
      integratedCaveats.length?'Отдельно в работе указано ограничение.':'',...integratedCaveats.map(sourceFact)].filter(Boolean).join(' '),
      'Сохрани единицы измерения и ограничения. Не добавляй выводы, которых нет в работе.', {source:sourceFor(findings[0])});
  }
  const tables=rank(o.tables||[],t=>t.rows.length+(/результат|сравнен|измерен|эксперимент/iu.test(t.caption)?4:0)).slice(0,1);
  for (const table of tables) add('result',table.caption,table.rows,
    ['Данные из таблицы.',...table.rows.map(sourceFact)].join(' '), 'Назови строку и её значение; не выводи причинную связь из сравнения.',{source:table.caption});
  const limit=otherCaveats[0];
  if (limit && dense) add('section','Ограничение работы',shortFacts([limit]),sourceFact(limit),
    'Скажи, при каких условиях вывод остаётся применимым.', {source:sourceFor(limit)});
  add('end','Спасибо за внимание',['Вопросы и обсуждение'],'Спасибо за внимание. Могу ответить на вопросы.','Сделай паузу и дождись вопросов.');
  // Fill notes with full, non-duplicate source sentences when available. Budget includes
  // a pause per slide; an underfilled source is reported rather than padded.
  let room=Math.floor(minutes*120 - slides.length*6 - slides.reduce((n,slide)=>n+count(slide.note),0));
  const perSlide = minutes<=3?115:minutes<=5?150:185;
  for (const spoken of [...tables.flatMap(t=>t.rows),...integratedCaveats,limit].filter(Boolean)) used.add(key(spoken));
  let madeProgress = true;
  while (madeProgress && room >= 6) {
    madeProgress=false;
    for (const reserve of workReserves) {
      const current=count(reserve.slide.note);
      while (reserve.facts.length) {
        const fact=reserve.facts.shift(), k=key(fact), n=count(fact);
        if (!k || used.has(k) || n<6 || n>room || current+n>perSlide) continue;
        reserve.slide.note+=' '+sourceFact(fact);
        used.add(k); room-=n; madeProgress=true; break;
      }
    }
  }
  const speech=speechFromSlides(slides,minutes);
  const pairs=[];
  const ask=(q,a,source)=>pairs.push({q,a,source});
  if (o.goal && readable(o.goal)) ask('Какую задачу решает работа?',sourceFact(o.goal),'Цель работы');
  for (const section of cards.slice(0,dense?4:2)) {
    const support=rank(section.text.filter(readable)).slice(0,2);
    if (support.length) ask('Что описано в разделе «'+clip(section.title,70)+'»?',support.map(sourceFact).join(' '),section.title);
  }
  if (findings.length) ask('Какой результат указан в работе?',sourceFact(findings[0]),sourceFor(findings[0]));
  if (tables.length) ask('Какие конкретные значения приведены?',tables[0].rows.slice(0,2).map(sourceFact).join(' '),tables[0].caption);
  if (o.limitations.some(readable)) {
    const l=o.limitations.find(readable);
    ask('Что ограничивает результат?',sourceFact(l),sourceFor(l));
  } else ask('Как бы вы проверили надёжность результата дополнительно?',
    'Назови конкретную проверку и что сравнил бы. Не выдавай её за уже выполненную.', 'Вопрос для репетиции');
  const warnings = [];
  if (!meta.topic) warnings.push('Тема не найдена. Укажи её, прежде чем показывать титульный слайд.');
  if (!o.goal && o.intro.length) warnings.push('Отдельная цель не найдена. Контекст не подставлен вместо цели.');
  if (otherCaveats.length > (dense ? 1 : integratedCaveats.length)) warnings.push('В исходнике есть дополнительные оговорки. Проверь их перед выступлением.');
  if (!o.results.length) warnings.push('Отдельные выводы в исходнике не найдены. Проверь итоговый слайд или добавь свой вывод.');
  if (speech.estimate < minutes*60*.75) warnings.push('Готовый текст короче выбранного времени. Добавь устные пояснения по подсказкам, если нужно выступать дольше.');
  if (speech.estimate > minutes*60*1.1) warnings.push('Текст может не уложиться в выбранное время. Сократи детали на слайдах с основной частью.');
  return {slides,speech,questions:pairs,warnings};
}
global.ZashitaPlan={documentPlan,assemble,clean,clip};
})(window);
