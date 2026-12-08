/* PDF -> редактируемый Word: извлечение текста и локальный OCR сканов. */
(function (global) {
'use strict';

const ROOT = new URL('.', document.currentScript.src);
const PDFJS = new URL('vendor/pdfjs-6.5.438/', ROOT);
let reader;
function loadReader() {
  if (!reader) reader = import(new URL('pdf.min.mjs', PDFJS).href).then(lib => {
    lib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', PDFJS).href;
    return lib;
  }).catch(() => {
    reader = null;
    throw new Error('Не удалось загрузить модуль чтения PDF. Проверьте подключение и повторите.');
  });
  return reader;
}

function linesOf(items) {
  const lines = [];
  let line;
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [, , , , x, y] = item.transform;
    const size = Math.max(item.height, Math.abs(item.transform[3]), 1);
    if (!line || Math.abs(y - line.y) > Math.max(line.size, size) * .5 || x < line.x - size) {
      line = { x, y, size, end: x, text: '' };
      lines.push(line);
    }
    const space = line.text && (x - line.end > size * .12 || /\s$/.test(line.text) || /^\s/.test(item.str));
    line.text = line.text.trimEnd() + (space ? ' ' : '') + item.str.trimStart();
    line.end = x + item.width;
    line.size = Math.max(line.size, size);
    if (item.hasEOL) line = null;
  }
  return lines;
}

function paragraphsOf(lines, width, layout) {
  const paragraphs = [];
  let prev, broken = false;
  const short = l => l.end - l.x < width * .62;
  const separate = l => /^(?:\d+(?:\.\d+)*[.)]?\s|[-–•]\s|(?:рисунок|рис\.?|figure|таблица|table)\s+\d)/i.test(l.text);
  for (const l of lines) {
    if(layout?.skip.has(l)) { broken=true; continue; }
    const block=layout?.blocks.get(l);
    if(block?.before) paragraphs.push(block.before);
    const gap = prev ? prev.y - l.y : 0;
    const newParagraph = broken || block || !prev || separate(prev) || gap <= 0 || gap > Math.max(l.size, prev.size) * 1.8 ||
      Math.abs(prev.size - l.size) > 1.5 || l.x - prev.x > l.size || short(prev) || separate(l);
    if (newParagraph) paragraphs.push(l.text.trim());
    else paragraphs[paragraphs.length - 1] += ' ' + l.text.trim();
    if(block?.after) paragraphs.push(block.after);
    broken=!!block;
    prev = l;
  }
  return paragraphs;
}

const xml = s => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const isPdf = file => /\.pdf$/i.test(file.name);
const accepts = file => /\.(docx|pdf)$/i.test(file.name);
const stem = name => name.replace(/\.(docx|pdf)$/i, '');
const pdfNote = 'Сверьте с оригиналом сложные таблицы, формулы, колонки и рисунки. Для точного редактирования лучше загрузить исходный DOCX.';

async function openPdf(buf) {
  const lib = await loadReader();
  const task = lib.getDocument({
    data: new Uint8Array(buf), isEvalSupported: false, enableXfa: false, useWasm: false, isOffscreenCanvasSupported: false,
    cMapUrl: new URL("cmaps/", PDFJS).href, cMapPacked: true,
    standardFontDataUrl: new URL("standard_fonts/", PDFJS).href, wasmUrl: new URL("wasm/", PDFJS).href
  });
  return { lib, task };
}

const OCR_LIMIT = 25;
const PDF_LIMIT = 200;
const PDF_BYTES = 30 * 1024 * 1024;
const info = new WeakMap();
let ocrModule;
function loadOcr() {
  if (!ocrModule) ocrModule = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('sto-ocr.js', ROOT).href;
    script.onload = () => global.StoOcr ? resolve(global.StoOcr) : reject(new Error('Модуль распознавания не загрузился.'));
    script.onerror = () => { script.remove(); reject(new Error('Модуль распознавания не загрузился. Повторите попытку.')); };
    document.head.appendChild(script);
  }).catch(error => { ocrModule = null; throw error; });
  return ocrModule;
}

function useful(text) {
  return (text.match(/[\p{L}\p{N}]/gu) || []).length;
}
function asParagraphs(text) {
  return text.replace(/\r/g, '').replace(/\u00ad\n/g, '').split(/\n[\t ]*\n+/)
    .map(p => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function label(progress) {
  const { phase, page, total, fraction } = progress;
  if (phase === 'load') return 'Загружаю модуль распознавания…';
  if (phase === 'text') return 'Читаю PDF: страница ' + page + ' из ' + total;
  if (phase === 'layout') return 'Восстанавливаю рисунки и таблицы: страница ' + page + ' из ' + total;
  if (phase === 'contrast') return 'Улучшаю контраст страницы ' + page + ' из ' + total + '…';
  if (phase === 'rotate') return 'Проверяю поворот страницы ' + page + ' из ' + total + '…';
  return 'Распознаю страницу ' + page + ' из ' + total +
    (Number.isFinite(fraction) ? ' · ' + Math.min(100, Math.max(0, Math.round(fraction * 20) * 5)) + '%' : '…');
}
function summary(result) {
  if (!result) return '';
  const out = [];
  if (result.ocr.length) out.push('OCR: ' + result.ocr.length + ' стр., русский и английский.');
  if (result.review.length) {
    const numbers = result.review.slice(0, 10).join(', ') + (result.review.length > 10 ? ' и другие' : '');
    out.push('Сверьте с оригиналом страницы ' + numbers + ': на них часть текста могла не распознаться.');
  }
  if(result.figures || result.tables) out.push('Из PDF: рисунков ' + result.figures + ', таблиц ' + result.tables + '.');
  if(result.layoutReview?.length) out.push('Сверьте структуру и иллюстрации на стр. ' +
    result.layoutReview.slice(0,10).join(', ') + (result.layoutReview.length>10?' и других.':'.'));
  return out.join(' ');
}

async function readUserPdf(file, { onProgress, signal, layout = false } = {}) {
  if (file.size > PDF_BYTES) throw new Error('Для импорта PDF нужен файл до 30 МБ.');
  const guard = () => { if (signal?.aborted) throw new DOMException('Импорт отменён.', 'AbortError'); };
  guard();
  let ocr;
  const buf = await file.arrayBuffer();
  guard();
  const { lib, task } = await openPdf(buf);
  // Abort and normal cleanup can overlap. PDF.js must be destroyed only once.
  let pdfClosing;
  const closePdf = () => pdfClosing ||= task.destroy().catch(() => {});
  const stop = () => {
    void closePdf();
    if (ocr) void ocr.destroy();
  };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    guard();
    const pdf = await task.promise;
    if (pdf.numPages > PDF_LIMIT) throw new Error('Импорт поддерживает PDF до ' + PDF_LIMIT + ' страниц. Разделите файл или загрузите DOCX.');
    const pages = [];
    const result = { pages, structured: [], ocr: [], review: [], layoutReview: [], figures:0, tables:0 };
    const emit = (phase, page, fraction) => { if (!signal?.aborted) onProgress?.({ phase, page, total: pdf.numPages, fraction }); };
    let scanned = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      guard();
      emit('text', i);
      const page = await pdf.getPage(i);
      try {
        const { items } = await page.getTextContent();
        const lines = linesOf(items);
        const height = page.view[3] - page.view[1];
        while (lines.length) {
          const last = lines.at(-1);
          if (!/^\d{1,4}$/.test(last.text.trim()) || last.y - page.view[1] > height * .08) break;
          lines.pop();
        }
        let paragraphs = paragraphsOf(lines, page.view[2] - page.view[0]);
        const nativeCount = useful(paragraphs.join(' '));
        if (nativeCount < 18) {
          const { fnArray } = await page.getOperatorList();
          const visual = [lib.OPS.paintImageXObject, lib.OPS.paintInlineImageXObject, lib.OPS.paintImageMaskXObject,
            lib.OPS.paintImageXObjectRepeat, lib.OPS.paintInlineImageXObjectGroup, lib.OPS.constructPath]
            .filter(Number.isInteger);
          if (fnArray.some(op => visual.includes(op))) {
            if (++scanned > OCR_LIMIT) throw new Error('За раз можно распознать до ' + OCR_LIMIT + ' страниц без текста. Разделите PDF на части.');
            if (!ocr) {
              emit('load', i);
              const module = await loadOcr();
              guard();
              ocr = await module.create({ signal });
            }
            guard();
            emit('ocr', i, 0);
            const rec = await ocr.recognize(page, (phase, progress) => emit(phase, i, progress));
            guard();
            const recovered = asParagraphs(rec.text);
            if (useful(recovered.join(' ')) > nativeCount) {
              paragraphs = recovered;
              result.ocr.push(i);
              if (rec.confidence < 72) result.review.push(i);
            } else if (nativeCount === 0 || rec.confidence < 60) result.review.push(i);
          }
        }
        pages.push(paragraphs);
        let structured=paragraphs;
        if(layout && nativeCount>=18 && lines.some(l=>/^(?:рисунок|рис\.?|figure|таблица|table)\s+\d/iu.test(l.text))) {
          emit('layout',i);
          try{
            const rec=await global.StoPdfLayout.recover(page,lib,items,lines,Math.max(0,16-result.figures),guard);
            structured=paragraphsOf(lines,page.view[2]-page.view[0],rec);
            result.figures+=rec.figures;
            result.tables+=rec.tables;
            if(rec.review) result.layoutReview.push(i);
          }catch{guard();result.layoutReview.push(i);}
        } else if(layout && paragraphs.some(p=>/^(?:рисунок|рис\.?|figure|таблица|table)\s+\d/iu.test(p))) {
          result.layoutReview.push(i);
        }
        if(layout) result.structured.push(structured);
      } finally { page.cleanup(); }
    }
    if (!pages.some(p => p.length)) throw new Error('Не удалось распознать текст. Попробуйте более чёткий скан без размытия, теней и сильного перекоса.');
    return result;
  } catch (error) {
    guard();
    if (error.name === 'PasswordException') throw new Error('PDF защищён паролем. Откройте его и сохраните копию без пароля или загрузите DOCX.');
    if (error.name === 'InvalidPDFException') throw new Error('Не удалось прочитать PDF. Проверьте, что файл открывается в просмотрщике.');
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
    if (ocr) await ocr.destroy();
    await closePdf();
  }
}

function checkDocxSize(file) {
  if(file.size > global.Formatter.zipInputBytes) throw new Error('DOCX больше 48 МБ. Уменьшите изображения или разделите документ.');
}

async function checkDocx(file) {
  const hint = 'Не удалось прочитать DOCX. Откройте файл в Word и сохраните его заново как .docx.';
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  checkDocxSize(file);
  let doc;
  try {
    const [main] = await global.Formatter.unzip(await file.arrayBuffer(), 'word/document.xml');
    if (!main) throw new Error(hint);
    doc = new DOMParser().parseFromString(new TextDecoder().decode(main.data), 'application/xml');
  } catch (error) {
    if(error.code === 'STO_ZIP_LIMIT') throw error;
    throw new Error(hint);
  }
  const main = doc.documentElement;
  const body = main.getElementsByTagNameNS(W, 'body')[0];
  if (main.namespaceURI !== W || main.localName !== 'document' || !body || doc.querySelector('parsererror')) throw new Error(hint);
  const hasText = [...body.getElementsByTagNameNS(W, 't')].some(node => node.textContent.trim());
  const hasOtherContent = ['drawing', 'pict', 'object', 'altChunk'].some(tag => body.getElementsByTagNameNS(W, tag).length) ||
    body.getElementsByTagNameNS('http://schemas.openxmlformats.org/officeDocument/2006/math', 'oMath').length;
  if (!hasText && !hasOtherContent) throw new Error('В DOCX нет содержимого. Добавьте текст работы или загрузите другой файл.');
}

async function toDocx(file, options) {
  if (!isPdf(file)) return file;
  const result = await readUserPdf(file, {...options,layout:true});
  const images=[];
  function paragraph(text,props=''){
    return '<w:p>'+(props?'<w:pPr>'+props+'</w:pPr>':'')+
      '<w:r><w:t xml:space="preserve">'+xml(text)+'</w:t></w:r></w:p>';
  }
  function table(rows){
    const w=Math.floor(9600/rows[0].length);
    return '<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/></w:tblPr><w:tblGrid>'+
      rows[0].map(()=>'<w:gridCol w:w="'+w+'"/>').join('')+'</w:tblGrid>'+
      rows.map((row,k)=>'<w:tr>'+(k===0?'<w:trPr><w:tblHeader/></w:trPr>':'')+
        row.map(text=>'<w:tc><w:tcPr><w:tcW w:w="'+w+'" w:type="dxa"/></w:tcPr>'+paragraph(text)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
  }
  function drawing({picture,caption},props){
    const {w,h,data}=picture, scale=Math.min(12700,5976000/w,3657600/h);
    const x=Math.round(w*scale),y=Math.round(h*scale);
    const id=images.push(data), ext='<wp:extent cx="'+x+'" cy="'+y+'"/>';
    const label=xml(caption).replace(/"/g,'&quot;');
    return '<w:p><w:pPr><w:keepNext/>'+props+'<w:jc w:val="center"/></w:pPr><w:r><w:drawing>'+
      '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'+
      ext+'<wp:docPr id="'+id+'" name="PDF figure '+id+'" descr="'+label+'"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'+
      '<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="PDF figure"/><pic:cNvPicPr/></pic:nvPicPr>'+
      '<pic:blipFill><a:blip r:embed="rIdPdfFig'+id+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'+
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+x+'" cy="'+y+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'+
      '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  }
  const body = result.structured.flatMap((lines, index) => lines.map((entry, i) => {
    const props=index>0 && i===0 ? '<w:pageBreakBefore/>' : '';
    if(typeof entry==='string') return paragraph(entry,props+(lines[i+1]?.table?'<w:keepNext/>':''));
    return entry.picture?drawing(entry,props):table(entry.table);
  })).join('');
  const blob = await global.StoTools.docxFromBody(body,images);
  const output = new File([blob], file.name, { type: blob.type, lastModified: file.lastModified });
  info.set(output, summary(result));
  return output;
}
const note = file => [info.get(file), pdfNote].filter(Boolean).join(' ');
global.StoInput = { accepts, isPdf, stem, pdfNote, toDocx, checkDocx, checkDocxSize, openPdf, readUserPdf, label, note, summary };
})(window);
