/* PDF с текстовым слоем -> редактируемый Word для общего оформителя. */
(function (global) {
'use strict';

const PDFJS = new URL('vendor/pdfjs-5.4.624/', document.currentScript.src);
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

function paragraphsOf(lines, width) {
  const paragraphs = [];
  let prev;
  const short = l => l.end - l.x < width * .62;
  const separate = l => /^(?:\d+(?:\.\d+)*[.)]?\s|[-–•]\s|рисунок\s+\d|таблица\s+\d)/i.test(l.text);
  for (const l of lines) {
    const gap = prev ? prev.y - l.y : 0;
    const newParagraph = !prev || gap <= 0 || gap > Math.max(l.size, prev.size) * 1.8 ||
      Math.abs(prev.size - l.size) > 1.5 || l.x - prev.x > l.size || short(prev) || separate(l);
    if (newParagraph) paragraphs.push(l.text.trim());
    else paragraphs[paragraphs.length - 1] += ' ' + l.text.trim();
    prev = l;
  }
  return paragraphs;
}

const xml = s => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const isPdf = file => /\.pdf$/i.test(file.name);
const accepts = file => /\.(docx|pdf)$/i.test(file.name);
const stem = name => name.replace(/\.(docx|pdf)$/i, '');
const pdfNote = 'PDF преобразован в редактируемый текст. Сверьте его с оригиналом, особенно колонки, таблицы, формулы, рисунки и подписи. Для сохранения этих элементов загрузите исходный DOCX.';

async function openPdf(buf) {
  const lib = await loadReader();
  const task = lib.getDocument({
    data: new Uint8Array(buf), isEvalSupported: false, useWasm: false, isOffscreenCanvasSupported: false
  });
  return { lib, task };
}

async function toDocx(file) {
  if (!isPdf(file)) return file;
  if (file.size > 30 * 1024 * 1024) throw new Error('Для импорта PDF нужен файл до 30 МБ.');
  const { lib, task } = await openPdf(await file.arrayBuffer());
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 200) throw new Error('Импорт поддерживает PDF до 200 страниц. Для более длинной работы загрузите DOCX.');
    const pages = [];
    const needOcr = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const { items } = await page.getTextContent();
      const lines = linesOf(items);
      if (!lines.length) {
        const { fnArray } = await page.getOperatorList();
        if (fnArray.some(op => [lib.OPS.paintImageXObject, lib.OPS.paintInlineImageXObject, lib.OPS.paintImageMaskXObject,
          lib.OPS.paintJpegXObject, lib.OPS.constructPath].includes(op))) needOcr.push(i);
      }
      const height = page.view[3] - page.view[1];
      while (lines.length > 1) {
        const last = lines.at(-1);
        if (!/^\d{1,4}$/.test(last.text.trim()) || last.y - page.view[1] > height * .08) break;
        lines.pop();
      }
      pages.push(paragraphsOf(lines, page.view[2] - page.view[0]));
      page.cleanup();
    }
    if (needOcr.length || !pages.some(p => p.length)) {
      throw new Error((needOcr.length ? 'Без текстового слоя страницы ' + needOcr.slice(0, 10).join(', ') + (needOcr.length > 10 ? ' и другие' : '') + '. ' : '') +
        'Для сканов нужен PDF с распознанным текстом или исходный DOCX.');
    }
    const body = pages.flatMap((lines, index) => lines.map((line, i) =>
      '<w:p>' + (index > 0 && i === 0 ? '<w:pPr><w:pageBreakBefore/></w:pPr>' : '') +
      '<w:r><w:t xml:space="preserve">' + xml(line) + '</w:t></w:r></w:p>')).join('');
    const blob = await global.StoTools.docxFromBody(body);
    return new File([blob], file.name, { type: blob.type, lastModified: file.lastModified });
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('PDF защищён паролем. Откройте его и сохраните копию без пароля или загрузите DOCX.');
    if (error.name === 'InvalidPDFException') throw new Error('Не удалось прочитать PDF. Проверьте, что файл открывается в просмотрщике.');
    throw error;
  } finally {
    await task.destroy().catch(() => {});
  }
}
global.StoInput = { accepts, isPdf, stem, pdfNote, toDocx, openPdf };
})(window);
