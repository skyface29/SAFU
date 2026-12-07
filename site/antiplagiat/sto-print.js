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
    if (!link) return;
    const id = link.getAttribute('href').slice(1);
    const target = document.getElementById(id);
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

function prepareToc(flow) {
  // Word keeps cached TOC numbers. Paged.js resolves their links against the PDF layout.
  for (const link of flow.querySelectorAll('a[href^="#"]')) {
    const target = link.getAttribute('href').slice(1);
    if (!/^_StoToc\d+$/.test(target) && !/^_Toc\d+$/.test(target)) continue;
    if (!flow.querySelector('#' + target)) continue;
    const tab = link.querySelector('.sto-docx-tab-stop');
    if (!tab) continue;
    const range = document.createRange();
    range.setStartBefore(tab);
    range.setEnd(link, link.childNodes.length);
    range.deleteContents();
    const label = document.createElement('span');
    label.append(...link.childNodes);
    link.append(label);
    link.classList.add('sto-print-toc');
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
    for (const section of host.querySelectorAll('section.sto-docx')) {
      const article = section.querySelector(':scope > article');
      if (article && !article.textContent.trim() && !article.querySelector('img,svg,math,table')) continue;
      const landscape = parseFloat(section.style.width) > parseFloat(section.style.minHeight);
      const signature = rule('SHEET', section, landscape);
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
    prepareToc(flow);
    for (const link of flow.querySelectorAll('a,area')) {
      for (const attr of ['target','ping','download','xlink:href']) link.removeAttribute(attr);
      link.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (!(link.getAttribute('href') || '').startsWith('#')) link.removeAttribute('href');
    }
    await Promise.all([...flow.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
    await document.fonts.ready;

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
      .sto-section table { max-width: 100%; }
      .sto-section tr { break-inside: avoid; }
      .sto-section p { orphans: 2; widows: 2; }
      .sto-section a { color: inherit; }
      .sto-print-toc { display: flex; align-items: baseline; gap: .3em; text-decoration: none; }
      .sto-print-toc::before { content: ''; order: 1; flex: 1 0 .8em; border-bottom: 1px dotted; }
      .sto-print-toc::after { content: target-counter(attr(href), page); order: 2; }
    `;
    const preview = new window.PagedModule.Previewer();
    const result = await preview.preview(flow, [{ [location.href]: css }], dest);
    if (!(result.total > 0)) throw new Error('Не удалось разбить документ на страницы.');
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
