// Тесты строгого инспектора СТО (sto-inspect.js): оформленный файл должен проходить проверку
// без единого замечания, а испорченный — ловиться по конкретным правилам.
// Запуск: node site/antiplagiat/tests/sto-inspect.test.js   (нужен playwright)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const SITE = path.resolve(__dirname, '..', '..');
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css', png: 'image/png', json: 'application/json' };

let fail = 0, n = 0;
const results = [];
async function T(name, fn) { n++; try { await fn(); results.push('✓ ' + name); } catch (e) { fail++; results.push('✗ ' + name + '\n   ' + (e && e.message || e)); } }
const assert = (c, msg) => { if (!c) throw new Error(msg || 'условие не выполнено'); };
const eq = (got, want, msg) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error((msg ? msg + ': ' : '') + 'получили ' + JSON.stringify(got) + ', ожидали ' + JSON.stringify(want)); };

(async () => {
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let f = path.join(SITE, decodeURIComponent(u.pathname)); if (f.endsWith('/')) f += 'index.html';
    if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[f.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://localhost:' + server.address().port;
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/antiplagiat/', { waitUntil: 'load' });
  await page.addScriptTag({ path: path.join(__dirname, 'fixtures.js') });
  await page.evaluate(() => {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const text = p => { let s = ''; for (const t of p.getElementsByTagNameNS(W, 't')) s += t.textContent; return s; };
    window.__fmt = async key => {
      const buf = await StoFixtures.docx(StoFixtures[key]);
      const t = await Formatter.readTitle(buf.slice(0));
      const titleXml = t && t.found ? StoTools.titleXml(Object.assign({ type: 'referat' }, t)) : null;
      const r = await Formatter.formatDocx(buf.slice(0), { profile: 'safu', toc: true, typography: true, pageNumbers: true, size: 14, titleXml });
      return await r.blob.arrayBuffer();
    };
    window.__src = async key => await StoFixtures.docx(StoFixtures[key]);
    window.__inspect = async buf => { const r = await StoInspect.inspect(buf, { size: 14, binding: false }); return { ok: r.ok, issues: r.issues.map(x => x.rule), checked: r.checked }; };
    window.__mutate = async (buf, kind) => {
      const z = await Formatter.unzip(buf);
      const ent = z.find(e => e.name === 'word/document.xml');
      const doc = new DOMParser().parseFromString(new TextDecoder().decode(ent.data), 'application/xml');
      const body = doc.getElementsByTagNameNS(W, 'body')[0];
      const contents = Formatter.contentsParagraphs(body);
      const paras = [...body.getElementsByTagNameNS(W, 'p')].filter(p => !contents.has(p));
      const pPr = p => [...p.childNodes].find(c => c.localName === 'pPr');
      const set = (p, name, attrs) => { let e = [...(pPr(p) || {}).childNodes || []].find(c => c.localName === name); if (!e) { e = doc.createElementNS(W, 'w:' + name); pPr(p).appendChild(e); } for (const k in attrs) e.setAttributeNS(W, 'w:' + k, attrs[k]); };
      if (kind === 'heading') {
        const p = paras.find(p => text(p).trim() === '1 Первые экспедиции');
        if (!p) throw new Error('заголовок «1 Первые экспедиции» не найден');
        for (const b of [...p.getElementsByTagNameNS(W, 'b')]) b.parentNode.removeChild(b);
        for (const b of [...p.getElementsByTagNameNS(W, 'bCs')]) b.parentNode.removeChild(b);
        set(p, 'jc', { val: 'center' }); set(p, 'ind', { firstLine: '0' }); set(p, 'spacing', { after: '0' });
      } else if (kind === 'body') {
        const p = paras.find(p => { const s = text(p); return s.trim().length > 120 && !/^(рисунок|таблица)/i.test(s.trim()); });
        if (!p) throw new Error('абзац основного текста не найден');
        for (const r of p.getElementsByTagNameNS(W, 'r')) {
          const rPr = [...r.childNodes].find(c => c.localName === 'rPr'); if (!rPr) continue;
          let f = [...rPr.childNodes].find(c => c.localName === 'rFonts');
          if (!f) { f = doc.createElementNS(W, 'w:rFonts'); rPr.appendChild(f); }
          f.setAttributeNS(W, 'w:ascii', 'Calibri'); f.setAttributeNS(W, 'w:hAnsi', 'Calibri');
          let sz = [...rPr.childNodes].find(c => c.localName === 'sz');
          if (!sz) { sz = doc.createElementNS(W, 'w:sz'); rPr.appendChild(sz); }
          sz.setAttributeNS(W, 'w:val', '20');
        }
        set(p, 'spacing', { line: '240', lineRule: 'auto' });
      } else if (kind === 'table') {
        const tbls = [...body.getElementsByTagNameNS(W, 'tbl')];
        const tbl = tbls[tbls.length - 1]; if (!tbl) throw new Error('таблица не найдена');
        const tblPr = [...tbl.childNodes].find(c => c.localName === 'tblPr');
        let jc = [...tblPr.childNodes].find(c => c.localName === 'jc');
        if (!jc) { jc = doc.createElementNS(W, 'w:jc'); tblPr.appendChild(jc); }
        jc.setAttributeNS(W, 'w:val', 'left');
        const cp = tbl.getElementsByTagNameNS(W, 'p')[0];
        for (const r of cp.getElementsByTagNameNS(W, 'r')) {
          const rPr = [...r.childNodes].find(c => c.localName === 'rPr'); if (!rPr) continue;
          let sz = [...rPr.childNodes].find(c => c.localName === 'sz');
          if (!sz) { sz = doc.createElementNS(W, 'w:sz'); rPr.appendChild(sz); }
          sz.setAttributeNS(W, 'w:val', '28');
        }
      } else if (kind === 'tabref') {
        const p = paras.find(p => /^Таблица\s+\d/i.test(text(p).trim()));
        if (!p) throw new Error('подпись таблицы не найдена');
        for (const t of p.getElementsByTagNameNS(W, 't')) { if (/^\d/.test(t.textContent)) { t.textContent = t.textContent.replace(/^\d+/, '99'); break; } }
      } else if (kind === 'listing') {
        const vp = paras.findIndex(p => text(p).trim() === 'Введение');
        const p = paras.slice(vp + 1).find(p => text(p).trim().length > 60);
        if (!p) throw new Error('абзац не найден');
        for (const r of p.getElementsByTagNameNS(W, 'r')) {
          const rPr = [...r.childNodes].find(c => c.localName === 'rPr'); if (!rPr) continue;
          let f = [...rPr.childNodes].find(c => c.localName === 'rFonts');
          if (!f) { f = doc.createElementNS(W, 'w:rFonts'); rPr.appendChild(f); }
          f.setAttributeNS(W, 'w:ascii', 'Courier New'); f.setAttributeNS(W, 'w:hAnsi', 'Courier New');
          let sz = [...rPr.childNodes].find(c => c.localName === 'sz');
          if (!sz) { sz = doc.createElementNS(W, 'w:sz'); rPr.appendChild(sz); }
          sz.setAttributeNS(W, 'w:val', '28');
        }
        set(p, 'spacing', { line: '360', lineRule: 'auto' });
      } else if (kind === 'units' || kind === 'abbr') {
        const vp = paras.findIndex(p => text(p).trim() === 'Введение');
        const p = paras.slice(vp + 1).find(p => text(p).trim().length > 60);
        if (!p) throw new Error('абзац не найден');
        const t0 = p.getElementsByTagNameNS(W, 't')[0];
        t0.textContent = kind === 'units' ? 'Нагрузка 10м и 5кг.' : 'Текст и т.д. и т.п. напр.';
      } else if (['footer', 'footer-align', 'footer-unlinked'].includes(kind)) {
        const ref = [...doc.getElementsByTagNameNS(W, 'footerReference')].at(-1);
        const id = ref?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        const rel = z.find(e => e.name === 'word/_rels/document.xml.rels');
        const rd = new DOMParser().parseFromString(new TextDecoder().decode(rel.data), 'application/xml');
        const target = [...rd.getElementsByTagNameNS('*', 'Relationship')].find(e => e.getAttribute('Id') === id)?.getAttribute('Target');
        const fe = z.find(e => e.name === 'word/' + target);
        if (!fe) throw new Error('активный колонтитул не найден');
        if (kind === 'footer-unlinked') {
          for (const footerRef of [...doc.getElementsByTagNameNS(W, 'footerReference')]) footerRef.remove();
        } else {
          const value = new TextDecoder().decode(fe.data);
          fe.data = new TextEncoder().encode(kind === 'footer'
            ? value.replace(/(<w:sz w:val=")\d+(")/g, (_, pre, post) => pre + '20' + post)
            : value.replace('w:val="center"', 'w:val="right"'));
        }
      } else if (kind === 'layout') {
        const last = [...doc.getElementsByTagNameNS(W, 'sectPr')].at(-1);
        const pg = last.getElementsByTagNameNS(W, 'pgSz')[0];
        const margins = last.getElementsByTagNameNS(W, 'pgMar')[0];
        pg.setAttributeNS(W, 'w:orient', 'landscape');
        pg.setAttributeNS(W, 'w:w', '16838');
        pg.setAttributeNS(W, 'w:h', '11906');
        margins.setAttributeNS(W, 'w:left', '1500');
        margins.setAttributeNS(W, 'w:bottom', '1077');
      } else if (kind === 'short-body' || kind === 'heading-break') {
        const from = paras.findIndex(p => text(p).trim() === 'Введение');
        if (kind === 'short-body') {
          const p = paras.slice(from + 1).find(p => text(p).trim().length > 120);
          const ts = [...p.getElementsByTagNameNS(W, 't')];
          ts[0].textContent = 'Короткий абзац.';
          ts.slice(1).forEach(t => { t.textContent = ''; });
          set(p, 'jc', { val: 'left' }); set(p, 'ind', { firstLine: '0' });
        } else {
          const p = paras.find(p => text(p).trim() === '1 Первые экспедиции');
          set(p, 'pageBreakBefore', { val: '0' });
          set(p, 'jc', { val: 'both' });
          set(p, 'keepNext', { val: '0' });
        }
      } else if (kind === 'typo') {
        const p = paras.find(p => { const t = text(p); return t.trim().length > 90 && !/^(рисунок|таблица)/i.test(t.trim()); });
        if (!p) throw new Error('абзац не найден');
        const t0 = p.getElementsByTagNameNS(W, 't')[0];
        t0.textContent = 'Пример текста ( скобка и точка .';
      }
      const xml = new XMLSerializer().serializeToString(doc), enc = new TextEncoder();
      const entries = z.map(e => e.name === 'word/document.xml' ? { name: e.name, data: enc.encode(xml) } : { name: e.name, data: e.data });
      return await (await Formatter.zipFiles(entries)).arrayBuffer();
    };
  });

  for (const key of ['REFERAT', 'METOD_PDF', 'REPORT_WORD']) {
    await T('оформленный ' + key + ' проходит инспектор без замечаний', async () => {
      const r = await page.evaluate(async k => await __inspect(await __fmt(k)), key);
      assert(r.ok, 'замечания: ' + r.issues.join(' | '));
      assert(r.checked > 0, 'ни одного абзаца не проверено');
    });
  }
  await T('исходный (неоформленный) файл даёт замечания', async () => {
    const r = await page.evaluate(async () => await __inspect(await __src('REFERAT')));
    assert(!r.ok && r.issues.length > 0, 'инспектор не увидел нарушений в исходнике');
  });
  await T('заголовок: ловится выравнивание по центру', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'heading')));
    assert(r.issues.includes('Заголовок: по левому краю'), r.issues.join('; '));
  });
  await T('заголовок: ловится пропавший абзацный отступ', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'heading')));
    assert(r.issues.includes('Заголовок: абзацный отступ 1,25 см'), r.issues.join('; '));
  });
  await T('заголовок: ловится интервал после не 12 пт', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'heading')));
    assert(r.issues.includes('Заголовок: интервал 12 пт после'), r.issues.join('; '));
  });
  await T('основной текст: ловится чужой шрифт', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'body')));
    assert(r.issues.includes('Шрифт Times New Roman'), r.issues.join('; '));
  });
  await T('основной текст: ловится кегль не 14 пт', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'body')));
    assert(r.issues.includes('Кегль основного текста'), r.issues.join('; '));
  });
  await T('основной текст: ловится одинарный интервал', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'body')));
    assert(r.issues.includes('Межстрочный интервал 1,5'), r.issues.join('; '));
  });
  await T('таблица: ловится отсутствие центрирования', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('METOD_PDF'), 'table')));
    assert(r.issues.includes('Таблица: по центру'), r.issues.join('; '));
  });
  await T('таблица: ловится кегль текста в ячейке', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('METOD_PDF'), 'table')));
    assert(r.issues.includes('Текст таблицы: кегль на 1–2 пт меньше'), r.issues.join('; '));
  });
  await T('номер страницы: ловится недопустимый кегль', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'footer')));
    assert(r.issues.includes('Номер страницы: кегль 12–14'), r.issues.join('; '));
  });
  for (const [kind, expected] of [
    ['footer-align', ['Номера страниц']], ['footer-unlinked', ['Номера страниц']],
    ['layout', ['Поля']], ['heading-break', ['Заголовок: с новой страницы', 'Заголовок: по левому краю']],
    ['short-body', ['Выравнивание по ширине', 'Абзацный отступ 1,25 см']]
  ]) {
    await T('инспектор проверяет ' + kind, async () => {
      const r = await page.evaluate(async k => await __inspect(await __mutate(await __fmt('REFERAT'), k)), kind);
      for (const rule of expected) assert(r.issues.includes(rule), rule + ': ' + r.issues.join('; '));
    });
  }
  await T('инспектор принимает единый кегль 12 пт исходного документа', async () => {
    const r = await page.evaluate(async () => {
      const src = await __src('REFERAT');
      const result = await Formatter.formatDocx(src, { profile: 'safu', toc: true, typography: true, pageNumbers: true, size: 12 });
      const ins = await StoInspect.inspect(await result.blob.arrayBuffer());
      return ins.issues.map(x => x.rule);
    });
    assert(!r.includes('Кегль основного текста'), r.join('; '));
    assert(!r.includes('Заголовок: кегль текста'), r.join('; '));
  });
  await T('нумерация начинается с оглавления после задания и реферата', async () => {
    const r = await page.evaluate(async () => {
      const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const buf = await __fmt('REFERAT');
      const files = await Formatter.unzip(buf);
      const entry = files.find(e => e.name === 'word/document.xml');
      const xml = new DOMParser().parseFromString(new TextDecoder().decode(entry.data), 'application/xml');
      const body = xml.getElementsByTagNameNS(W, 'body')[0];
      const text = p => [...p.getElementsByTagNameNS(W, 't')].map(t => t.textContent).join('').trim();
      const toc = [...body.getElementsByTagNameNS(W, 'p')].find(p => /^(оглавление|содержание)$/i.test(text(p)));
      if (!toc) throw new Error('оглавление отсутствует');
      const enc = new TextEncoder();
      const create = (name, value) => {
        const node = xml.createElementNS(W, 'w:' + name);
        if (value) node.textContent = value;
        return node;
      };
      for (const value of ['Задание', 'Описание задания', 'Реферат', 'Текст реферата']) {
        const p = create('p');
        p.appendChild(create('r')).appendChild(create('t', value));
        toc.parentNode.insertBefore(p, toc);
      }
      entry.data = enc.encode(new XMLSerializer().serializeToString(xml));
      const out = await Formatter.formatDocx(await (await Formatter.zipFiles(files)).arrayBuffer(),
        { profile: 'safu', toc: true, pageNumbers: true, size: 14 });
      const parts = await Formatter.unzip(await out.blob.arrayBuffer());
      const formatted = new DOMParser().parseFromString(new TextDecoder().decode(parts.find(e => e.name === entry.name).data), 'application/xml');
      const all = [...formatted.getElementsByTagNameNS(W, 'p')];
      const s = all.filter(p => p.getElementsByTagNameNS(W, 'sectPr').length);
      const before = all.findIndex(p => /^(оглавление|содержание)$/i.test(text(p)));
      return { starts: s.map(p => ({ text: text(p), at: all.indexOf(p), footer: !!p.getElementsByTagNameNS(W, 'footerReference').length })), before };
    });
    const front = r.starts.filter(section => section.at < r.before);
    assert(front.length >= 2 && front.some(section => section.text === 'Текст реферата'), JSON.stringify(r));
    assert(front.every(section => !section.footer), JSON.stringify(r));
  });
  await T('после автоматического оглавления проверяется текст без структурного заголовка', async () => {
    const r = await page.evaluate(async () => {
      const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const buf = await __fmt('REFERAT');
      const files = await Formatter.unzip(buf);
      const entry = files.find(item => item.name === 'word/document.xml');
      const doc = new DOMParser().parseFromString(new TextDecoder().decode(entry.data), 'application/xml');
      const body = doc.getElementsByTagNameNS(W, 'body')[0];
      const tocField = [...body.getElementsByTagNameNS(W, 'instrText')].find(x => /\bTOC\b/.test(x.textContent));
      if (!tocField) throw new Error('поле оглавления отсутствует');
      const contents = Formatter.contentsParagraphs(body);
      const anchor = [...body.children].filter(node => contents.has(node)).at(-1);
      if (!anchor) throw new Error('закрывающий абзац оглавления отсутствует');
      const p = doc.createElementNS(W, 'w:p');
      const setting = p.appendChild(doc.createElementNS(W, 'w:pPr')).appendChild(doc.createElementNS(W, 'w:jc'));
      setting.setAttributeNS(W, 'w:val', 'left');
      p.appendChild(doc.createElementNS(W, 'w:r')).appendChild(doc.createElementNS(W, 'w:t')).textContent = 'Проверяемый абзац после оглавления.';
      anchor.after(p);
      entry.data = new TextEncoder().encode(new XMLSerializer().serializeToString(doc));
      const ins = await StoInspect.inspect(await (await Formatter.zipFiles(files)).arrayBuffer(), { size: 14 });
      return ins.issues.some(x => x.rule === 'Выравнивание по ширине' && x.text.includes('Проверяемый абзац'));
    });
    assert(r, 'абзац после оглавления пропущен');
  });
  await T('СТО исправляет порядок однозначных подписей и не меняет номера ссылок', async () => {
    const r=await page.evaluate(async ()=>{
      const P=t=>'<w:p><w:r><w:t>'+t+'</w:t></w:r></w:p>';
      const draw='<w:p><w:r><w:drawing/></w:r></w:p>';
      const table='<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:tc>'+P('Образцы')+'</w:tc></w:tr></w:tbl>';
      const text='Согласно рисунку 7 и таблице 4 измерения повторяются.';
      const doc=await StoTools.docxFromBody(P('Введение')+P(text)+P('Рис. № 7: данные опыта.')+'<w:p/>'+draw+
        P('Текст между объектами.')+table+P('Табл. №4 — контрольная серия.')+P('Заключение')+P('Сравнены исходные измерения.'));
      const opts={profile:'safu',size:14,toc:false};
      const first=await Formatter.formatDocx(await doc.arrayBuffer(),opts);
      const next=await Formatter.formatDocx(await first.blob.arrayBuffer(),opts);
      const xml=new TextDecoder().decode((await Formatter.unzip(await next.blob.arrayBuffer())).find(x=>x.name==='word/document.xml').data);
      const inspect=await StoInspect.inspect(await first.blob.arrayBuffer());
      return {first:first.stats,next:next.stats,xml,text,issues:inspect.issues.map(x=>x.rule)};
    });
    assert(r.first.figMoved===1&&r.first.tabMoved===1,JSON.stringify(r.first));
    assert(!r.next.figMoved&&!r.next.tabMoved,JSON.stringify(r.next));
    assert(r.xml.indexOf('<w:drawing')<r.xml.indexOf('Рисунок 7. Данные опыта'),r.xml);
    assert(r.xml.includes('Таблица 4. Контрольная серия')&&r.xml.indexOf('Таблица 4. Контрольная серия')<r.xml.indexOf('<w:tbl>'),r.xml);
    assert(r.xml.includes(r.text),'Ссылки на старые номера изменились');
    assert(!r.issues.includes('Подпись рисунка: под рисунком')&&!r.issues.includes('Название таблицы: над таблицей'),r.issues.join('; '));
  });
  await T('СТО не перемещает подписи через границу страницы и указывает повтор номера', async () => {
    const r=await page.evaluate(async()=>{
      const P=t=>'<w:p><w:r><w:t>'+t+'</w:t></w:r></w:p>';
      const draw='<w:p><w:r><w:drawing/></w:r></w:p>';
      const doc=await StoTools.docxFromBody(P('Введение')+P('Рисунок 2. Схема')+'<w:p><w:r><w:br w:type="page"/></w:r></w:p>'+draw+
        P('Сверка исходных данных выполнена.')+draw+P('Рисунок 2. Повторный запуск')+P('Заключение')+P('Данные записаны.'));
      const out=await Formatter.formatDocx(await doc.arrayBuffer(),{toc:false,profile:'safu'});
      const check=await StoInspect.inspect(await out.blob.arrayBuffer());
      return {moves:out.stats.figMoved,warn:check.warnings.some(x=>x.rule==='Повтор номера рисунка или таблицы')};
    });
    assert(r.moves===0&&r.warn,JSON.stringify(r));
  });
  await T('новый титул не удаляет первые абзацы документа без исходного титула', async () => {
    const r=await page.evaluate(async()=>{
      const P=t=>'<w:p><w:r><w:t>'+t+'</w:t></w:r></w:p>';
      const before='Исходные измерения получены на пяти образцах.';
      const doc=await StoTools.docxFromBody(P(before)+P('Диапазон измерения 15–25 мм.')+P('Введение')+P('Ниже приведена процедура проверки.')+
        P('Материалы и методы')+P('Датчик калибровали перед каждым измерением.')+P('Заключение')+P('Исходные значения сохранены.'));
      const titleXml=StoTools.titleXml({type:'laba',student:'Иванов Иван Иванович',topic:'Контрольный образец'});
      const out=await Formatter.formatDocx(await doc.arrayBuffer(),{titleXml,profile:'safu'});
      const xml=new TextDecoder().decode((await Formatter.unzip(await out.blob.arrayBuffer())).find(x=>x.name==='word/document.xml').data);
      return {stats:out.stats,before,xml,notes:out.notes};
    });
    assert(r.stats.title==='added',JSON.stringify(r.stats));
    assert(r.xml.replace(/\s/g,' ').includes(r.before)&&r.xml.includes('Диапазон измерения'),'авторский текст не найден в выходном документе');
    assert(r.stats.recoveredHeads===1,JSON.stringify(r.stats));
    assert(r.notes.some(n=>n.includes('вводный текст сохранён')));
  });
  await T('СТО создаёт настоящие стили Word, если экспортёр их не сохранил', async () => {
    const r=await page.evaluate(async()=>{
      const doc=await StoTools.docxFromBody(['Введение','В этом разделе приведены контрольные измерения.','Материалы и методы',
        'Сравнили три серии данных.','Заключение','Подтверждена повторяемость.'].map(t=>'<w:p><w:r><w:t>'+t+'</w:t></w:r></w:p>').join(''));
      const original=(await Formatter.unzip(await doc.arrayBuffer())).filter(f=>f.name!=='word/styles.xml'&&f.name!=='word/settings.xml');
      const buf=await (await Formatter.zipFiles(original)).arrayBuffer();
      const out=await Formatter.formatDocx(buf,{profile:'safu'});
      const files=await Formatter.unzip(await out.blob.arrayBuffer());
      const text=name=>new TextDecoder().decode(files.find(x=>x.name===name).data);
      return {style:text('word/styles.xml'),main:text('word/document.xml'),types:text('[Content_Types].xml'),
        settings:text('word/settings.xml'),refs:text('word/_rels/document.xml.rels')};
    });
    assert(r.style.includes('w:styleId="Heading1"')&&r.main.includes('<w:pStyle w:val="Heading1"'),JSON.stringify(r));
    assert(r.settings.includes('updateFields'),'Word должен обновить оглавление');
    assert(r.types.split('PartName="/word/styles.xml"').length===2&&r.refs.split('Target="styles.xml"').length===2,'дублируется стиль');
  });
  await T('типографика: ловится пробел после скобки', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'typo')));
    assert(r.issues.includes('Типографика: без пробела после скобки'), r.issues.join('; '));
  });
  await T('типографика: ловится пробел перед знаком', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'typo')));
    assert(r.issues.includes('Типографика: без пробела перед знаком'), r.issues.join('; '));
  });
  await T('оценка готовности: 100 у оформленного, меньше у испорченного', async () => {
    const good = await page.evaluate(async () => (await StoInspect.inspect(await __fmt('REFERAT'), { size: 14, binding: false })).score);
    const bad = await page.evaluate(async () => (await StoInspect.inspect(await __mutate(await __fmt('REFERAT'), 'body'), { size: 14, binding: false })).score);
    assert(good === 100, 'оформленный: ' + good); assert(bad < 100, 'испорченный: ' + bad);
  });
  await T('у замечаний есть пункт СТО и подсказка «как исправить»', async () => {
    const r = await page.evaluate(async () => {
      const ins = await StoInspect.inspect(await __src('REFERAT'), { all: true, size: 14, binding: false });
      const x = ins.issues.find(i => i.clause) || ins.issues[0] || {};
      return { clause: x.clause, hint: x.hint, grade: ins.grade, score: ins.score };
    });
    assert(r.clause, 'нет пункта СТО'); assert(r.hint, 'нет подсказки'); assert(r.grade, 'нет оценки готовности');
  });
  await T('проверки ссылок и механизм рекомендаций работают', async () => {
    const r = await page.evaluate(async () => {
      const ins = await StoInspect.inspect(await __fmt('METOD_PDF'), { size: 14, binding: false });
      return { ok: ins.ok, hasWarnings: Array.isArray(ins.warnings), rules: ins.rules.filter(x => /Ссылк/i.test(x)) };
    });
    assert(r.ok, 'оформленный файл не должен давать ошибок');
    assert(r.hasWarnings, 'нет массива warnings');
    assert(r.rules.includes('Ссылки на таблицы в тексте'), r.rules.join('; '));
  });
  await T('листинг: ловится кегль больше 11 пт', async () => {
    const r = await page.evaluate(async () => await __inspect(await __mutate(await __fmt('REFERAT'), 'listing')));
    assert(r.issues.includes('Листинг: кегль 10–11'), r.issues.join('; '));
  });
  await T('единицы: ловится «10м» слитно', async () => {
    const r = await page.evaluate(async () => (await StoInspect.inspect(await __mutate(await __fmt('REFERAT'), 'units'), { size: 14, binding: false })).warnings.map(x => x.rule));
    assert(r.includes('Единицы: пробел между числом и единицей'), r.join('; '));
  });
  await T('сокращения: ловится «и т.д.» / «напр.»', async () => {
    const r = await page.evaluate(async () => (await StoInspect.inspect(await __mutate(await __fmt('REFERAT'), 'abbr'), { size: 14, binding: false })).warnings.map(x => x.rule));
    assert(r.includes('Сокращения: «и т. д.»'), r.join('; '));
    assert(r.includes('Сокращения: «и т. п.»'), r.join('; '));
    assert(r.includes('Сокращения: недопустимые сокращения'), r.join('; '));
  });
  await T('отчёт проверки: валидный .docx с пунктами СТО', async () => {
    const r = await page.evaluate(async () => {
      const ins = await StoInspect.inspect(await __src('REFERAT'), { all: true, size: 14, binding: false });
      const blob = await StoReport.docx(ins, { name: 'test.docx' });
      const z = await Formatter.unzip(await blob.arrayBuffer());
      const xml = new TextDecoder().decode(z.find(e => e.name === 'word/document.xml').data);
      return { len: xml.length, clause: /п\.\s*\d/.test(xml), grade: /Готовность/.test(xml), hint: /как исправить/.test(xml) };
    });
    assert(r.len > 800, 'нет наполнения отчёта');
    assert(r.clause, 'нет пунктов СТО');
    assert(r.grade, 'нет готовности');
    assert(r.hint, 'нет подсказок');
  });
  await T('на странице нет ошибок JavaScript', async () => assert(!errors.length, errors.join(' | ')));

  await T('PDF: титул без номера, главы на отдельных листах, оглавление ссылается на страницы', async () => {
    const bytes = await page.evaluate(async () => Array.from(new Uint8Array(await __fmt('REFERAT'))));
    const printPage = await browser.newPage();
    try {
      await printPage.goto(base + '/antiplagiat/sto-print.html');
      const result = await printPage.evaluate(async bytes => {
        await StoPrint.render(new Blob([new Uint8Array(bytes)]), 'Реферат.docx');
        const sheets = [...document.querySelectorAll('.pagedjs_page')];
        const shown = sheet => getComputedStyle(sheet.querySelector('.pagedjs_margin-bottom-center')).visibility !== 'hidden';
        const toc = [...sheets[1].querySelectorAll('a.sto-print-toc')];
        const intro = toc.find(a => a.querySelector('.sto-print-toc-label')?.textContent.trim() === 'Введение');
        const destination = intro && document.getElementById(intro.hash.slice(1));
        return {
          count: sheets.length,
          titleUnnumbered: !shown(sheets[0]),
          contentsNumbered: shown(sheets[1]),
          toLaterSheet: !!destination && sheets.indexOf(destination.closest('.pagedjs_page')) > 1,
          pageSize: Math.round(sheets[0].querySelector('.pagedjs_sheet').getBoundingClientRect().width),
          printReady: !document.getElementById('print').disabled,
        };
      }, bytes);
      assert(result.count > 3 && result.printReady, 'PDF не разбит на страницы');
      assert(result.titleUnnumbered && result.contentsNumbered, 'неверная область нумерации');
      assert(result.toLaterSheet, 'ссылка на введение должна вести на отдельную страницу');
      assert(Math.abs(result.pageSize - 794) <= 1, 'страница не A4');
      const pdf = await printPage.pdf({ preferCSSPageSize: true });
      assert(pdf.subarray(0, 5).toString() === '%PDF-', 'браузер не создал PDF');
    } finally { await printPage.close(); }
  });

  await T('PDF с текстом можно оформить или передать в проверку', async () => {
    const source = await browser.newPage();
    try {
      await source.setContent('<h1>Введение</h1><p>Проверяем импорт студенческой работы в Айсберг.</p>');
      const pdf = await source.pdf({ format: 'A4' });
      const result = await page.evaluate(async bytes => {
        const input = new File([new Uint8Array(bytes)], 'Реферат.pdf', { type: 'application/pdf' });
        const plain = await Iceberg.readFile(input);
        const docx = await StoInput.toDocx(input);
        const output = await Formatter.formatDocx(await docx.arrayBuffer(), { unwrap: false });
        const formatted = await Iceberg.docxToText(await output.blob.arrayBuffer());
        return [plain.text, formatted.text];
      }, Array.from(pdf));
      assert(result.every(t => t.includes('Проверяем импорт студенческой работы')), 'текст PDF потерян');
    } finally { await source.close(); }
  });

  console.log(results.join('\n'));
  console.log((n - fail) + ' из ' + n + ' проверок пройдено' + (fail ? ', провалено ' + fail : ''));
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
