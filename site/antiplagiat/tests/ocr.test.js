'use strict';

const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const types = { '.js':'text/javascript', '.mjs':'text/javascript', '.html':'text/html', '.css':'text/css' };

function pdf(pages) {
  const objs = [null, '<< /Type /Catalog /Pages 2 0 R >>', null];
  const add = data => objs.push(data) - 1;
  const stream = (dict, data) => Buffer.concat([
    Buffer.from('<< ' + dict + ' /Length ' + data.length + ' >>\nstream\n'), Buffer.from(data), Buffer.from('\nendstream')
  ]);
  const refs = pages.map(page => {
    const { jpeg, width = 595, height = 842 } = page;
    let c, resources;
    if (jpeg) {
      const im = add(stream('/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Width ' + width + ' /Height ' + height, jpeg));
      c = 'q ' + (width/2) + ' 0 0 ' + (height/2) + ' 0 0 cm /Im0 Do Q';
      resources = '/XObject << /Im0 ' + im + ' 0 R >>';
    } else {
      c = page.text ? 'BT /F1 14 Tf 40 400 Td (' + page.text + ') Tj ET' : '';
      resources = '/Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>';
    }
    const content = add(stream('', Buffer.from(c)));
    return add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + (width/2) + ' ' + (height/2) + '] /Contents ' +
      content + ' 0 R /Resources << ' + resources + ' >> >>');
  });
  objs[2] = '<< /Type /Pages /Kids [ ' + refs.map(ref => ref + ' 0 R').join(' ') + ' ] /Count ' + refs.length + ' >>';
  let cursor = 9;
  const offsets = [0];
  const chunks = [Buffer.from('%PDF-1.4\n')];
  for (let i=1; i<objs.length; i++) {
    offsets.push(cursor);
    const chunk = Buffer.concat([Buffer.from(i + ' 0 obj\n'), Buffer.from(objs[i]), Buffer.from('\nendobj\n')]);
    cursor += chunk.length; chunks.push(chunk);
  }
  chunks.push(Buffer.from('xref\n0 ' + objs.length + '\n0000000000 65535 f \n' +
    offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + objs.length + ' /Root 1 0 R >>\nstartxref\n' + cursor + '\n%%EOF\n'));
  return Buffer.concat(chunks);
}

(async () => {
  const server = http.createServer(async (req, res) => {
    try {
      let filename = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
      if (!filename.startsWith(root + path.sep)) throw new Error('Bad path');
      if (filename.endsWith(path.sep) || (await fs.stat(filename)).isDirectory()) filename = path.join(filename, 'index.html');
      const data = await fs.readFile(filename);
      res.setHeader('content-type', types[path.extname(filename)] || 'application/octet-stream');
      res.end(data);
    } catch { res.statusCode = 404; res.end('Not found'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
    const context = await browser.newContext({ viewport: { width:390, height:844 } });
    const unexpected = [], ocrRequests = [];
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === local) return route.continue();
      unexpected.push(route.request().url());
      return route.abort();
    });
    context.on('request', req => { if (/tesseract-7\.0\.0|sto-ocr\.js/.test(req.url())) ocrRequests.push(req.url()); });
    const page = await context.newPage();
    await page.goto(local + '/antiplagiat/');
    const nativeText = 'Digital source text stays unchanged.';
    const native = pdf([{ text: nativeText }]);
    const read = async bytes => page.evaluate(async data => {
      const input = new File([new Uint8Array(data)], 'works.pdf', { type:'application/pdf' });
      const result = await Iceberg.readFile(input);
      return { text: result.text, note: result.pdfNote };
    }, Array.from(bytes));
    assert.deepEqual(await read(native), { text:nativeText, note:'' });
    assert.equal(ocrRequests.length, 0, 'Text PDF must not load OCR');
    console.log('✓ Text-layer PDF keeps its text and does not download OCR');

    const makeScan = async (angle, faded = false) => {
      const { jpeg, width, height } = await page.evaluate(({ angle, faded }) => {
        const c = document.createElement('canvas'), sideways = angle % 180 !== 0;
        c.width = sideways ? 1400 : 1040; c.height = sideways ? 1040 : 1400;
        const g = c.getContext('2d');
        g.fillStyle = faded ? '#dedede' : '#fff';
        g.fillRect(0, 0, c.width, c.height);
        g.translate(c.width/2, c.height/2);
        g.rotate(angle * Math.PI/180);
        g.fillStyle = faded ? '#969696' : '#18202a'; g.font = '39px Arial';
        const rows = ['Арктика и учебные работы', 'Проверяем распознавание текста.', 'Printed Arctic research report.', 'English words and numbers 2026.'];
        rows.forEach((line, i) => g.fillText(line, -440, -560 + i * 58));
        return { jpeg:c.toDataURL('image/jpeg', 0.83).split(',')[1], width:c.width, height:c.height };
      }, { angle, faded });
      return { jpeg:Buffer.from(jpeg,'base64'), width, height };
    };
    const upright = await makeScan(0), rotated = await makeScan(90), faded = await makeScan(0, true);
    const scanPdf = pdf([upright]);
    const mixed = pdf([{ text: nativeText }, upright, rotated, faded, {}]);
    const result = await read(mixed);
    assert.ok(result.text.includes(nativeText), result.text);
    assert.equal((result.text.match(/Арктика и учебные работы/g) || []).length, 3, result.text);
    assert.equal((result.text.match(/Printed Arctic research report/g) || []).length, 3, result.text);
    assert.match(result.note, /OCR: 3 стр/);
    assert(ocrRequests.some(url => /rus\.traineddata\.gz$/.test(url)), 'Russian language data was not served locally');
    assert(ocrRequests.some(url => /eng\.traineddata\.gz$/.test(url)), 'English language data was not served locally');
    assert(ocrRequests.some(url => /worker\.min\.js$/.test(url)), 'OCR did not use a local worker');
    assert(!unexpected.some(url => /tesseract|traineddata|wasm/.test(url)), 'OCR must not use a third-party host');
    console.log('✓ Mixed PDF preserves native text, recognizes Russian and English, handles sideways and faded scans');

    const upload = { name:'Скан.pdf', mimeType:'application/pdf', buffer:scanPdf };
    await page.locator('#stoFile').setInputFiles(upload);
    await page.waitForFunction(() => /OCR: 1 стр/.test(document.querySelector('#stoHint').textContent), null, { timeout:120000 });
    await page.locator('#stoGo').waitFor();
    assert.equal(await page.locator('#stoGo').isEnabled(), true);
    console.log('✓ СТО accepts the scan via its upload control and displays OCR status');

    const batch = await context.newPage();
    await batch.goto(local + '/antiplagiat/batch.html');
    await batch.locator('#file').setInputFiles(upload);
    await batch.locator('[data-pdf]').waitFor({ timeout:120000 });
    assert.match(await batch.locator('tbody').innerText(), /OCR: 1 стр/);
    await batch.locator('[data-pdf]').click();
    const printFrame = batch.frameLocator('dialog iframe');
    await printFrame.locator('.pagedjs_page').first().waitFor({ timeout:30000 });
    assert.match(await printFrame.locator('.pagedjs_page').first().innerText(), /Арктика и учебные работы/);
    console.log('✓ Batch scan produces a real paginated PDF preview with the recognized text');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
