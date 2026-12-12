(function () {
'use strict';

const $ = id => document.getElementById(id);
// Tell the parent about the frame before the larger deferred libraries load.
// Wait for their execution before starting a document received by the frame.
const dependencies = document.readyState==='complete'
  ? Promise.resolve()
  : new Promise(resolve=>window.addEventListener('DOMContentLoaded',resolve,{once:true}));
const print = $('print');
const inline = new URLSearchParams(location.search).get('inline') === '1';
print.hidden = inline;
if (inline) document.body.classList.add('inline');
if (!inline) print.onclick = () => window.print();

function enablePager(dest, status) {
  const sheets = [...dest.querySelectorAll('.pagedjs_page')];
  let page = 0, actual = false;
  const pager = $('pager'), prev = $('prev'), next = $('next'), zoom = $('zoom');
  sheets.forEach(sheet => sheet.hidden = true);
  let current;
  const fit = () => {
    if (!current) return;
    current.style.zoom = '';
    if (!actual && current.offsetWidth) {
      current.style.zoom = Math.min(1, Math.max(100, document.documentElement.clientWidth - 16) / current.offsetWidth);
    }
  };
  const show = i => {
    const target = Math.max(0, Math.min(i, sheets.length - 1));
    if (current) current.hidden = true;
    page = target; current = sheets[page]; current.hidden = false; fit();
    $('current').textContent = (page + 1) + ' / ' + sheets.length;
    $('current').setAttribute('aria-label', 'Страница ' + (page + 1) + ' из ' + sheets.length);
    prev.disabled = page === 0;
    next.disabled = page === sheets.length - 1;
    window.scrollTo(0, 0);
  };
  prev.onclick = () => show(page - 1);
  next.onclick = () => show(page + 1);
  zoom.onclick = () => {
    actual = !actual;
    dest.toggleAttribute('data-actual', actual);
    zoom.setAttribute('aria-pressed', String(actual));
    zoom.textContent = actual ? 'По ширине' : 'Увеличить';
    fit(); window.scrollTo(0, 0);
  };
  dest.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || link.getAttribute('href') === '#') return;
    const id = link.getAttribute('href').slice(1);
    const target = dest.querySelector('#' + CSS.escape(id));
    const i = sheets.indexOf(target?.closest('.pagedjs_page'));
    if (i < 0) return;
    event.preventDefault();
    show(i); target.scrollIntoView({block:'nearest'});
  });
  window.addEventListener('resize', fit);
  status.hidden = true;
  pager.hidden = false;
  show(0);
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const wordAttr = (node, key) => node?.getAttributeNS(W, key) || '';
const wordChildren = (node, key) => [...(node?.children || [])].find(el => el.namespaceURI === W && el.localName === key);
const isToc = command => /^\s*TOC(?:\s|$)/i.test(command);
const fragment = link => (link.getAttribute('href') || '').slice(1);
const trimText = text => text.replace(/\s+/gu, ' ').trim();

async function tocRows(blob) {
  // Determine which links belong to an actual Word TOC. Bookmark names are
  // arbitrary, so an href alone cannot distinguish a TOC from a body reference.
  const archive = await window.JSZip.loadAsync(blob);
  const parse = bytes => new DOMParser().parseFromString(bytes, 'application/xml');
  const main = archive.file('word/document.xml');
  if (!main) return new Map();
  const xml = parse(await main.async('string'));
  const styles = archive.file('word/styles.xml');
  const styleIds = new Set();
  const tocStyle = key => /^(?:toc|table of contents|оглавление|содержание)\s*[1-9]$/i.test(key);
  if (styles) for (const style of parse(await styles.async('string')).getElementsByTagNameNS(W,'style')) {
    if (tocStyle(wordAttr(wordChildren(style,'name'),'val'))) styleIds.add(wordAttr(style,'styleId'));
  }
  const paragraphs = [...xml.getElementsByTagNameNS(W,'p')];
  const ranges = new Int32Array(paragraphs.length+1), fields = [], positions = new Map(), galleries = new WeakMap();
  const walker = xml.createTreeWalker(xml.documentElement, NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => node.namespaceURI === W && ['pPr','txbxContent','del','moveFrom'].includes(node.localName)
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  });
  const putLink = (node, paragraph, i) => {
    const id = wordAttr(node, 'anchor');
    if (!id) return;
    if (!positions.has(id)) positions.set(id, []);
    let label = '';
    for (const el of node.getElementsByTagNameNS(W,'*')) {
      if (el.localName === 'tab') break;
      if (el.localName === 't') label += el.textContent;
    }
    const explicit = wordAttr(wordChildren(wordChildren(paragraph,'pPr'),'pStyle'),'val');
    let gallery = false;
    for (let a = paragraph.parentElement; a; a = a.parentElement) {
      if (a.namespaceURI !== W || a.localName !== 'sdt') continue;
      if (!galleries.has(a)) {
        const part = wordChildren(wordChildren(a,'sdtPr'),'docPartObj');
        galleries.set(a,/^(?:table of contents|оглавление|содержание)$/i.test(wordAttr(wordChildren(part,'docPartGallery'),'val')));
      }
      if (galleries.get(a)) { gallery = true; break; }
    }
    let simpleToc = false;
    for (let a = node.parentElement; a && a !== paragraph; a = a.parentElement) {
      if (a.namespaceURI === W && a.localName === 'fldSimple' && isToc(wordAttr(a,'instr'))) simpleToc = true;
    }
    positions.get(id).push({i,label:trimText(label),explicit:gallery || tocStyle(explicit) || styleIds.has(explicit) || simpleToc});
  };
  const lookup = new Map(paragraphs.map((p,i)=>[p,i]));
  let paragraph = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.namespaceURI !== W) continue;
    if (n.localName === 'p') paragraph = n;
    if (!paragraph || !paragraph.contains(n)) continue;
    const i = lookup.get(paragraph);
    if (n.localName === 'hyperlink') putLink(n,paragraph,i);
    if (n.localName === 'fldChar') {
      const mode = wordAttr(n,'fldCharType');
      if (mode === 'begin') fields.push({command:'',start:i,result:false});
      if (mode === 'separate' && fields.length) fields[fields.length-1].result = true;
      if (mode === 'end' && fields.length) {
        const f = fields.pop();
        if (f.result && isToc(f.command)) { ranges[f.start]++; ranges[i+1]--; }
      }
    } else if (n.localName === 'instrText' && fields.length) {
      const f = fields[fields.length-1];
      if (!f.result && f.command.length<256) f.command += n.textContent.slice(0,256-f.command.length);
    }
  }
  for (let i=1; i<ranges.length; i++) ranges[i]+=ranges[i-1];
  for (const rows of positions.values()) for (const row of rows) row.toc = row.explicit || ranges[row.i]>0;
  return positions;
}

function prepareToc(flow, positions) {
  const targets = new Set([...flow.querySelectorAll('[id]')].map(el=>el.id));
  const links = new Map();
  for (const link of flow.querySelectorAll('article a[href^="#"]')) {
    const id = fragment(link);
    if (!targets.has(id) || !positions.has(id)) continue;
    if (!links.has(id)) links.set(id,[]);
    links.get(id).push(link);
  }
  for (const [id, found] of links) {
    const expected = positions.get(id);
    // Don't guess if the viewer and the XML disagree (e.g. hidden changes).
    if (expected.length !== found.length) continue;
    found.forEach((link,i)=>{
      const row = expected[i];
      if (!row.toc || !row.label) return;
      const p = link.closest('p');
      const tab = link.querySelector('.sto-docx-tab-stop');
      const range = document.createRange();
      range.selectNodeContents(link);
      if (tab) range.setEndBefore(tab);
      if (trimText(range.toString()) !== row.label) return;
      const label = document.createElement('span');
      label.className = 'sto-print-toc-label';
      label.append(range.cloneContents());
      const leader = document.createElement('span');
      leader.className = 'sto-print-toc-leader';
      leader.setAttribute('aria-hidden','true');
      const number = document.createElement('span');
      number.className = 'sto-print-toc-number';
      // Some producers place the cached page after, rather than inside, the
      // link. Remove it only when the rest of the paragraph is a tab + number.
      if (p && p.querySelectorAll('a').length===1) {
        const tail = document.createRange();
        tail.selectNodeContents(p);
        tail.setStartAfter(link);
        const contents = tail.cloneContents();
        if (contents.querySelector('.sto-docx-tab-stop') &&
            !contents.querySelector('img,svg,math,[id]') &&
            /^\s*[0-9]+\s*$/.test(tail.toString())) tail.deleteContents();
      }
      link.classList.add('sto-print-toc');
      link.replaceChildren(label,leader,number);
    });
  }
}

function finalizeToc(dest) {
  const pages = new Map();
  [...dest.querySelectorAll('.pagedjs_page')].forEach((sheet,i)=>{
    for (const el of sheet.querySelectorAll('article [id]'))
      if (!pages.has(el.id)) pages.set(el.id,i+1);
  });
  for (const link of dest.querySelectorAll('a.sto-print-toc[href]')) {
    const page = pages.get(fragment(link));
    if (page) link.querySelector('.sto-print-toc-number').textContent = String(page);
  }
}

function rule(name, section, landscape) {
  const size = landscape ? '297mm 210mm' : '210mm 297mm';
  const {paddingTop, paddingRight, paddingBottom, paddingLeft} = section.style;
  const footer = section.querySelector(':scope > footer');
  const numbered = !!footer?.textContent.trim();
  const fontSize = footer?.querySelector('[style*="font-size"]')?.style.fontSize || '14pt';
  return '@page ' + name + ' { size:' + size + '; margin:' +
    [paddingTop || '20mm', paddingRight || '15mm', paddingBottom || '20mm', paddingLeft || '25mm'].join(' ') +
    '; @bottom-center { content:' + (numbered ? 'counter(page)' : 'none') + '; font:' + fontSize + ' "Times New Roman", "Liberation Serif", serif; } }';
}

const px = value => {
  const match = /^(\d+(?:\.\d+)?)(pt|mm|px|in)$/.exec(value);
  return match ? Number(match[1]) * {pt:4/3, mm:96/25.4, px:1, in:96}[match[2]] : 0;
};

function markPageStart(section) {
  section.style.breakBefore = 'page';
  section.dataset.breakBefore = 'page';
  if (section.previousElementSibling) {
    section.previousElementSibling.style.breakAfter = 'page';
    section.previousElementSibling.dataset.breakAfter = 'page';
  }
}

function repeatNode(node) {
  const copy = node.cloneNode(true);
  for (const id of [copy,...copy.querySelectorAll('[id]')]) id.removeAttribute('id');
  return copy;
}

// A named landscape section may appear complete to Paged.js even when it
// dropped the remainder of an overflowing table before the next named page.
// Keep whole rows in measured, independently paginated fragments instead.
function paginateTables(flow, geometry) {
  const measurer = document.createElement('div');
  measurer.style.cssText = 'position:absolute;left:-20000px;top:0;visibility:hidden;pointer-events:none';
  const measureCss = document.createElement('style');
  measureCss.textContent = TABLE_LAYOUT + '.sto-section{display:block!important;font-family:"Times New Roman","Liberation Serif",serif}.sto-section>article{min-height:0!important}';
  document.head.append(measureCss);
  document.body.append(measurer);
  measurer.append(flow);
  const empty=[];
  try {
    for (let section = flow.firstElementChild; section; section = section.nextElementSibling) {
      const area = geometry.get(section);
      const article = section.querySelector(':scope > article');
      if (!area || !article || area.width <= 0 || area.height <= 0) continue;
      section.style.width = area.width+'px';
      for (const table of article.querySelectorAll(':scope > table')) {
        const rows = [...table.rows];
        if (rows.length < 2 || rows.some(row=>row.parentElement!==table)) continue;
        const tableBox = table.getBoundingClientRect();
        const height = area.height - 20; // reserve one short line for screen/print rounding
        const occupied = Math.max(0, tableBox.top-section.getBoundingClientRect().top);
        if (tableBox.height+occupied <= height) continue;
        const heights = rows.map(row=>row.getBoundingClientRect().height);
        const extra = Math.max(0,tableBox.height-heights.reduce((sum,h)=>sum+h,0));
        let header = 0;
        while (header < rows.length && rows[header].hasAttribute('data-docx-repeat-header')) header++;
        if (header >= rows.length) continue;
        const headerHeight = heights.slice(0,header).reduce((sum,h)=>sum+h,extra);
        let coveredUntil = 0;
        const safeBoundary = rows.map((row,index)=>{
          for (const c of row.cells) coveredUntil=Math.max(coveredUntil,index+(c.rowSpan||rows.length));
          return coveredUntil<=index+1;
        });
        if (header && !safeBoundary[header-1]) continue;
        const chunks = [];
        let start=header;
        let capacity = height - occupied;
        let failed=false;
        while (start < rows.length) {
          let end=start, used=headerHeight;
          for (let i=start;i<rows.length;i++) {
            used+=heights[i];
            if (used>capacity) break;
            if (safeBoundary[i]) end=i+1;
          }
          if (end===start && chunks.length) { failed=true; break; }
          chunks.push(rows.slice(start,end));
          start=end;
          capacity=height;
        }
        // An oversized row or a rowspan crossing every cut cannot be safely
        // split here. The integrity check below will not let a clipped PDF out.
        if (failed || chunks.length<2) continue;
        const after=[...article.children].slice([...article.children].indexOf(table)+1);
        const following=[...section.children].slice([...section.children].indexOf(article)+1);
        const runningHead=section.querySelector(':scope > header');
        const colgroups=[...table.querySelectorAll(':scope > colgroup')];
        const articleFor = () => {
          const next=section.cloneNode(false);
          next.removeAttribute('id');
          const inner=article.cloneNode(false);
          inner.removeAttribute('id');
          if (runningHead) next.append(repeatNode(runningHead));
          next.append(inner);
          return [next,inner];
        };
        let cursor=section, tail=article;
        for(let i=1;i<chunks.length;i++){
          const [next,inner]=articleFor();
          const continued=i===1 && !chunks[0].length ? table : table.cloneNode(false);
          if (continued!==table){
            continued.removeAttribute('id');
            continued.append(...colgroups.map(repeatNode),...rows.slice(0,header).map(repeatNode),...chunks[i]);
          } else {
            // Moving the first fragment moves all original rows, but later
            // fragments transfer their rows out before layout.
            table.remove();
          }
          inner.append(continued);
          cursor.after(next);
          geometry.set(next,area);
          markPageStart(next);
          cursor=next; tail=inner;
        }
        tail.append(...after);
        cursor.append(...following);
        // Original or continuation may already have the author's next break.
        if (cursor.nextElementSibling) markPageStart(cursor.nextElementSibling);
        if (!article.textContent.trim() && !article.querySelector('[id],img,svg,math,table')) empty.push(section);
        break; // any following tables are handled on the new continuation
      }
    }
  } finally {
    empty.forEach(section=>section.remove());
    for (const section of flow.children) section.style.removeProperty('width');
    flow.remove(); measurer.remove(); measureCss.remove();
  }
}

const TABLE_LAYOUT = '.sto-section table{max-width:100%}.sto-section td,.sto-section th{overflow-wrap:anywhere}.sto-section tr{break-inside:avoid}';

function trackPrintRows(flow) {
  const fingerprint = row => JSON.stringify([...row.cells].map(cell=>[
    cell.textContent.replace(/\s|\u00ad/g,''),
    cell.querySelectorAll('img,svg,math').length
  ]));
  const keys=new Map();
  for(const row of flow.querySelectorAll('tr')){
    if(row.hasAttribute('data-docx-repeat-header')) continue;
    const id=String(keys.size);
    keys.set(id,fingerprint(row));
    row.dataset.stoPrintRow=id;
  }
  return dest => {
    const seen=new Set();
    for(const row of dest.querySelectorAll('[data-sto-print-row]')){
      const id=row.dataset.stoPrintRow, box=row.getBoundingClientRect();
      const bounds=row.closest('.pagedjs_page_content')?.getBoundingClientRect();
      if(seen.has(id)||keys.get(id)!==fingerprint(row)||!bounds||box.bottom>bounds.bottom+2||box.right>bounds.right+2) {
        throw new Error('В таблице не все строки помещаются при экспорте PDF.');
      }
      seen.add(id);
    }
    if(seen.size!==keys.size)throw new Error('Не удалось перенести все строки таблицы в PDF.');
  };
}

async function render(blob, name) {
  const status = $('status'), dest = $('pages');
  try {
    await dependencies;
    if(!window.docx || !window.PagedModule?.Previewer)throw new Error('Не загрузились библиотеки просмотра.');
    document.title = name.replace(/\.docx$/i, '');
    const host = document.createElement('div'), styles = document.createElement('div'), flow = document.createElement('div');
    document.head.appendChild(styles);
    await window.docx.renderAsync(blob, host, styles, {
      className: 'sto-docx', inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: true,
      renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true,
      renderAltChunks: false, experimental: true, useBase64URL: true
    });
    const rules = new Map();
    const geometry = new WeakMap();
    for (const section of host.querySelectorAll('section.sto-docx')) {
      const article = section.querySelector(':scope > article');
      if (article && !article.textContent.trim() && !article.querySelector('img,svg,math,table')) continue;
      const landscape = parseFloat(section.style.width) > parseFloat(section.style.minHeight);
      const signature = rule('SHEET', section, landscape);
      const {paddingTop,paddingRight,paddingBottom,paddingLeft} = section.style;
      geometry.set(section,{
        width:px(landscape?'297mm':'210mm') - px(paddingRight||'15mm') - px(paddingLeft||'25mm'),
        height:px(landscape?'210mm':'297mm') - px(paddingTop||'20mm') - px(paddingBottom||'20mm')
      });
      if (!rules.has(signature)) rules.set(signature, 'sto' + rules.size);
      section.dataset.paper = landscape ? 'landscape' : 'portrait';
      const page = rules.get(signature);
      section.style.cssText = '';
      section.removeAttribute('class');
      section.className = 'sto-docx sto-section ' + page;
      const footer = section.querySelector(':scope > footer');
      section.dataset.numbered = footer?.textContent.trim() ? '1' : '0';
      footer?.remove();
      if (flow.children.length) {
        section.style.breakBefore = 'page';
        section.dataset.breakBefore = 'page';
        flow.lastElementChild.style.breakAfter = 'page';
        flow.lastElementChild.dataset.breakAfter = 'page';
      }
      flow.appendChild(section);
    }
    if (!flow.children.length) throw new Error('В документе нет страниц для экспорта.');
    prepareToc(flow, await tocRows(blob));
    for (const link of flow.querySelectorAll('a,area')) {
      for (const attr of ['target','ping','download','xlink:href']) link.removeAttribute(attr);
      link.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (!(link.getAttribute('href') || '').startsWith('#')) link.removeAttribute('href');
    }
    await Promise.all([...flow.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
    await document.fonts.ready;
    paginateTables(flow,geometry);
    const verifyRows=trackPrintRows(flow);

    const css = '@page { size: A4; margin: 20mm 15mm 20mm 25mm; }\n' + [...rules].map(([signature, page]) => signature.replace('SHEET', page) + '\n.' + page + ' { page:' + page + '; }').join('\n') + `
      .sto-section { display: block !important; color: black; font-family: "Times New Roman", "Liberation Serif", serif; }
      .pagedjs_named_page {
        --pagedjs-width: var(--pagedjs-pagebox-width);
        --pagedjs-height: var(--pagedjs-pagebox-height);
        --pagedjs-width-right: var(--pagedjs-pagebox-width);
        --pagedjs-height-right: var(--pagedjs-pagebox-height);
        --pagedjs-width-left: var(--pagedjs-pagebox-width);
        --pagedjs-height-left: var(--pagedjs-pagebox-height);
      }
      .sto-section > article { min-height: 0 !important; }
      .sto-section img { max-width: 100%; object-fit: contain; }
      ${TABLE_LAYOUT}
      .sto-section p { orphans: 2; widows: 2; }
      .sto-section a { color: inherit; }
      .sto-print-toc { display: flex; align-items: baseline; gap: .3em; text-decoration: none; break-inside: avoid; }
      .sto-print-toc-label { min-width: 0; overflow-wrap: anywhere; }
      .sto-print-toc-leader { flex: 1 0 .8em; border-bottom: 1px dotted; }
      .sto-print-toc-number { flex: 0 0 3ch; text-align: right; font-variant-numeric: tabular-nums; }
    `;
    const preview = new window.PagedModule.Previewer();
    const result = await preview.preview(flow, [{ [location.href]: css }], dest);
    if (!(result.total > 0)) throw new Error('Не удалось разбить документ на страницы.');
    finalizeToc(dest);
    verifyRows(dest);
    const paper = document.createElement('style');
    paper.textContent = `@media print {
      @page { size: A4; margin: 0; }
      @page sto-paper-landscape { size: A4 landscape; margin: 0; }
      #pages, #pages .pagedjs_pages { min-height: 0; height: auto !important; max-height: none; }
      #pages .pagedjs_page { min-height: 0; max-height: none; height: 296.8mm !important; }
      #pages .pagedjs_page[data-paper="landscape"] { page: sto-paper-landscape; height: 209.8mm !important; }
      #pages .pagedjs_sheet { min-height: 0; max-height: none; height: 100% !important; }
      #pages .pagedjs_page:last-child { break-after: auto; }
    }`;
    document.head.appendChild(paper);
    for (const sheet of dest.querySelectorAll('.pagedjs_page')) {
      const firstSection = sheet.querySelector('.sto-section');
      if (firstSection?.dataset.paper === 'landscape') sheet.dataset.paper = 'landscape';
      if (firstSection?.dataset.numbered === '0') sheet.querySelector('.pagedjs_margin-bottom-center').style.visibility = 'hidden';
    }
    if (inline) {
      // The laid-out sheets are fixed. Hide/zoom must not trigger Paged.js to paginate them again.
      for (const page of preview.chunker?.pages || []) page.removeListeners?.();
      enablePager(dest, status);
    }
    else {
      print.disabled = false;
      status.textContent = 'Страниц: ' + result.total + '. В окне печати выберите «Сохранить как PDF».';
    }
  } catch (e) {
    status.textContent = (e.message || 'Не удалось подготовить PDF.') + ' Сохраните DOCX и экспортируйте его из Word.';
    throw e;
  }
}
window.StoPrint = { render };
const embedded = window.parent !== window;
if (embedded) {
  const parentOrigin=new URL(location.href).origin;
  const reply=(type,id)=>window.parent.postMessage({type,id},parentOrigin);
  const receive = event => {
    const data=event.data;
    if(event.source!==window.parent || event.origin!==parentOrigin || data?.type!=='sto-render' ||
      typeof data.id!=='string' || !(data.bytes instanceof ArrayBuffer) || typeof data.name!=='string') return;
    window.removeEventListener('message',receive);
    const blob=new Blob([data.bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
    render(blob,data.name).then(
      ()=>reply('sto-preview-ready',data.id),
      ()=>reply('sto-preview-error',data.id)
    );
  };
  window.addEventListener('message',receive);
  reply('sto-preview-hello');
}
})();
