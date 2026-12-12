(function () {
'use strict';

const origin = location.origin;
const pages = document.getElementById('pages');
const status = document.getElementById('status');
const print = document.getElementById('print');
print.onclick = () => window.print();

const wordNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const pageInstruction = text => /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES|PAGEREF|TOC)(?=\s|\\|$)/i.test(text);
function hasPageField(doc) {
  const running = [];
  for (const node of doc.getElementsByTagNameNS(wordNS, '*')) {
    if (node.localName === 'fldSimple' && pageInstruction(node.getAttributeNS(wordNS, 'instr') || '')) return true;
    if (node.localName === 'fldChar') {
      const mode = node.getAttributeNS(wordNS,'fldCharType');
      if (mode === 'begin') running.push('');
      else if (running.length && (mode === 'end' || mode === 'separate')) {
        if (pageInstruction(running[running.length - 1])) return true;
        if (mode === 'end') running.pop();
        else running[running.length - 1] = ' ';
      }
    } else if (node.localName === 'instrText' && running.length) {
      running[running.length - 1] += node.textContent;
    }
  }
  return false;
}


async function render(bytes, name) {
  // Validate actual deflated byte counts/CRC before letting the viewer consume the archive.
  // Never run Formatter.formatDocx, STO counters, paywall or reporting in this path.
  const entries = await Formatter.unzip(bytes);
  const main = entries.find(entry => entry.name === 'word/document.xml');
  if (!main || !entries.some(entry => entry.name === '[Content_Types].xml')) throw Error('Это не DOCX.');
  const documentXml = new DOMParser().parseFromString(new TextDecoder().decode(main.data), 'application/xml');
  if (documentXml.documentElement.localName !== 'document' ||
      documentXml.documentElement.namespaceURI !== wordNS) {
    throw Error('Не удалось прочитать DOCX.');
  }

  const pageFields = hasPageField(documentXml) || entries.some(entry =>
    /^word\/(?:header|footer)[^/]*\.xml$/i.test(entry.name) &&
    hasPageField(new DOMParser().parseFromString(new TextDecoder().decode(entry.data), 'application/xml'))
  );
  if (pageFields) {
    document.getElementById('tip').append(' Автоматические номера страниц могут не отобразиться. Номера в оглавлении остаются из исходного файла и могут не совпасть с PDF. Для точных номеров обнови поля и сохрани PDF в Word или LibreOffice.');
  }

  const styles = document.createElement('div');
  document.head.append(styles);
  await window.docx.renderAsync(bytes, pages, styles, {
    className: 'source-docx', inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: true,
    renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true,
    renderAltChunks: false, useBase64URL: true, experimental: true
  });
  const sheets = [...pages.querySelectorAll(':scope > section.source-docx')];
  if (!sheets.length || (!pages.textContent.trim() && !pages.querySelector('img,svg,math,table'))) {
    throw Error('В DOCX нет содержимого для печати.');
  }

  // DOCX preview expresses page sizes in points. Preserve source paper size and padding
  // instead of applying the STO export's fixed-A4 margins/footer/TOC rules.
  const pointSize = value => /^\d+(?:\.\d+)?pt$/.test(value) && parseFloat(value) > 0;
  const paper = new Map(), css = [];
  let first = 'auto';
  for (const sheet of sheets) {
    const {width, minHeight} = sheet.style;
    if (!pointSize(width) || !pointSize(minHeight)) continue;
    const size = width + ' ' + minHeight;
    if (!paper.has(size)) {
      const cls = 'origin-sheet-' + paper.size;
      const isDefault = !paper.size;
      if (isDefault) first = size;
      else css.push('@page '+cls+'{size:'+size+';margin:0}');
      paper.set(size, cls);
      css.push('#pages .'+cls+'{'+(isDefault ? '' : 'page:'+cls+';')+
        'min-height:calc('+minHeight+' - .35pt)!important}');
    }
    sheet.classList.add(paper.get(size));
  }
  const printStyle = document.createElement('style');
  printStyle.textContent = '@media print{@page{size:'+first+';margin:0}'+css.join('\n')+'}';
  document.head.append(printStyle);
  // CSS zoom distorts fixed Word line heights on iOS. The visual transform
  // is screen-only and the wrapper carries its real scroll footprint.
  const wraps = sheets.map(sheet => {
    const wrap = document.createElement('div');
    wrap.className = 'source-sheet';
    const width = sheet.offsetWidth;
    if (width > 0) wrap.style.setProperty('--source-native-width', width+'px');
    sheet.replaceWith(wrap);
    wrap.append(sheet);
    return wrap;
  });
  pages.toggleAttribute('data-source-flow',sheets.length===1);
  const prev = document.getElementById('sourcePrev');
  const next = document.getElementById('sourceNext');
  const position = document.getElementById('sourcePosition');
  const controls = document.getElementById('sourceNavigation');
  const maxScroll = () => Math.max(0,pages.scrollHeight-pages.clientHeight);
  const offsets = () => {
    const viewport = pages.getBoundingClientRect();
    return wraps.map(wrap => Math.max(0,wrap.getBoundingClientRect().top-viewport.top+pages.scrollTop-8));
  };
  const updatePosition = () => {
    const end = maxScroll(), current = pages.scrollTop;
    prev.disabled = current < 2;
    next.disabled = end-current < 2;
    if (wraps.length > 1) {
      const starts = offsets();
      let active = 0;
      for(let i=1;i<starts.length;i++) if(starts[i]<=current+Math.min(32,pages.clientHeight*.15)) active=i;
      if(end>2 && end-current<2) active=wraps.length-1;
      position.textContent = end>2 ? 'Лист '+(active+1)+' из '+wraps.length : 'Листов: '+wraps.length;
    } else {
      position.textContent = end>2 ? Math.round(100*current/end)+'%' : 'Предпросмотр';
    }
  };
  const move = direction => {
    const current=pages.scrollTop, end=maxScroll(), step=Math.max(80,pages.clientHeight-36);
    const points=offsets();
    // Go to the next visible break; long flowing sections still scroll a viewport.
    const before=points.filter(k=>k<current-4).at(-1);
    const after=points.find(k=>k>current+4);
    const top=direction>0?Math.min(end,current+step,after??end):Math.max(0,current-step,before??0);
    pages.scrollTo({top,behavior:'auto'});
    updatePosition();
  };
  next.onclick=()=>move(1);
  prev.onclick=()=>move(-1);
  pages.addEventListener('scroll',updatePosition,{passive:true});
  const fit = () => {
    const available=Math.max(1,pages.clientWidth-16);
    for(let i=0;i<sheets.length;i++){
      const sheet=sheets[i],wrap=wraps[i], width=sheet.offsetWidth;
      if(width<1)continue;
      const scale=Math.min(1,available/width);
      wrap.style.setProperty('--source-fit',scale);
      wrap.style.setProperty('--source-width',Math.ceil(width*scale)+'px');
      wrap.style.setProperty('--source-height',Math.ceil(sheet.offsetHeight*scale)+'px');
    }
    updatePosition();
  };
  window.addEventListener('resize',fit);
  const resize = new ResizeObserver(fit);
  resize.observe(pages);
  sheets.forEach(sheet=>resize.observe(sheet));
  controls.hidden=false;
  fit();

  for (const link of pages.querySelectorAll('a,area')) {
    for (const attr of ['target','ping','download','xlink:href']) link.removeAttribute(attr);
    link.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
    if (!(link.getAttribute('href') || '').startsWith('#')) link.removeAttribute('href');
  }
  await Promise.all([...pages.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
  await document.fonts.ready;
  document.title = name.replace(/\.docx$/i, '') || 'Документ';
  status.hidden = true;
  fit();
  print.disabled = false;
}

if (window.parent !== window) {
  const reply = (type,id) => window.parent.postMessage({type,id},origin);
  const receive = event => {
    const data = event.data;
    if (event.source !== window.parent || event.origin !== origin || data?.type !== 'sto-render' ||
        typeof data.id !== 'string' || typeof data.name !== 'string' || !(data.bytes instanceof ArrayBuffer)) return;
    window.removeEventListener('message',receive);
    render(data.bytes,data.name).then(
      () => reply('sto-preview-ready',data.id),
      () => reply('sto-preview-error',data.id)
    );
  };
  window.addEventListener('message',receive);
  reply('sto-preview-hello');
}
})();
