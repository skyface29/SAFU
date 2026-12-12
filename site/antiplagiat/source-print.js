(function () {
'use strict';

const origin = location.origin;
const pages = document.getElementById('pages');
const status = document.getElementById('status');
const print = document.getElementById('print');
print.onclick = () => window.print();

const wordNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const pageInstruction = text => /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES)(?=\s|\\|$)/i.test(text);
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
    document.getElementById('tip').append(' Автоматические номера страниц могут не отобразиться. Если нужны точные номера и разбивка на страницы, сохрани PDF в Word или LibreOffice.');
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
  // Preview fit changes only screen zoom (not page size, text flow, or printed scale).
  const fit = () => {
    const available = Math.max(1,pages.clientWidth - 16);
    for (const sheet of sheets) {
      const width = sheet.offsetWidth;
      if (width > 0) sheet.style.setProperty('--source-fit', Math.min(1,available/width));
    }
  };
  window.addEventListener('resize',fit);
  fit();

  for (const link of pages.querySelectorAll('a,area')) {
    for (const attr of ['target','ping','download','xlink:href']) link.removeAttribute(attr);
    link.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
    if (!(link.getAttribute('href') || '').startsWith('#')) link.removeAttribute('href');
  }
  await Promise.all([...pages.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
  await document.fonts.ready;
  document.title = name.replace(/\.docx$/i, '') || 'Документ';
  status.textContent = 'Готово. В окне печати выбери сохранение в PDF.';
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
