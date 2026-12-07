'use strict';
// Run with Playwright available on NODE_PATH and, optionally, CHROME set.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const root = path.resolve(__dirname, '../..');
  const contentType = { '.js': 'application/javascript', '.html': 'text/html;charset=utf-8', '.css': 'text/css' };
  const writes = [], reads = [];
  let count = 17, supported = false, retry = false;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/pulse' && req.method === 'POST') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (body.ev === 'check') {
          writes.push(body);
          if (retry && writes.length === 1) { res.writeHead(503).end(); return; }
          count++;
          return res.setHeader('content-type', 'application/json').end(JSON.stringify({ n: count, recorded: true }));
        }
        if (body.ev === 'check-count') {
          reads.push(body);
          return res.setHeader('content-type', 'application/json').end(JSON.stringify(supported ? { n: count } : { ok: true }));
        }
        // Unrelated STO counter intentionally responds with a different value.
        return res.setHeader('content-type', 'application/json').end(JSON.stringify(body.ev === 'sto-count' ? { n: 54321, fixed: 42, today: { n: 21 } } : { ok: true }));
      }
      if (url.pathname === '/proxy' || url.pathname === '/ring') return res.setHeader('content-type', 'application/json').end('{"ok":true}');
      let filePath = path.resolve(root, '.' + url.pathname);
      if (req.method !== 'GET' || !filePath.startsWith(root + path.sep)) return res.writeHead(404).end();
      if ((await fs.stat(filePath)).isDirectory()) filePath = path.join(filePath, 'index.html');
      res.setHeader('content-type', contentType[path.extname(filePath)] || 'application/octet-stream');
      res.end(await fs.readFile(filePath));
    } catch (e) { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
    const page = await browser.newPage({ viewport: { width: 360, height: 800 }, reducedMotion: 'reduce' });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.addInitScript(() => localStorage.setItem('arktika.pid', 'existing_browser_id_17'));
    await page.goto(origin + '/antiplagiat/#sto');
    assert.equal(await page.locator('#checkCount').isVisible(), false);
    assert.deepEqual(reads, []);
    assert.deepEqual(writes, []);

    const showCheck = async () => {
      await page.locator('[data-mode=check]').click();
      await page.locator('#checkCount').scrollIntoViewIfNeeded();
    };
    await showCheck();
    const num = page.locator('[data-check-number]');
    await page.getByText('Счётчик пока недоступен').waitFor();
    assert.equal(await num.isVisible(), false);
    assert.equal(reads.length, 1);
    assert.deepEqual(reads[0], { ev: 'check-count' });

    supported = true;
    await page.locator('[data-mode=sto]').click();
    await showCheck();
    await page.waitForFunction(() => document.querySelector('[data-check-number]').textContent === '17');
    assert.equal(await num.isVisible(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // The form's normal validation rejects short input without a completion.
    await page.locator('#text').fill('Слишком короткий текст');
    await page.locator('#btnCheck').click();
    await page.getByText('Нужно хотя бы 20 слов.').waitFor();
    assert.deepEqual(writes, []);

    // A canceled engine run, and then a genuine generated report.
    const paragraph = 'Научная работа изучает организацию учебного процесса, развитие критического мышления и практическое применение письменных отчётов. ';
    await page.locator('#text').fill(paragraph.repeat(5));
    await page.evaluate(() => {
      for (const id of ['oWeb','oSci','oWiki','oRing','oLib']) document.getElementById(id).checked = false;
      window.originalRunCheck = Iceberg.runCheck;
      Iceberg.runCheck = (_text, _opts, ui) => new Promise((resolve, reject) => {
        const t = setInterval(() => { if (ui.cancelled()) { clearInterval(t); reject(new Error('Проверка отменена.')); } }, 20);
      });
    });
    await page.locator('#btnCheck').click();
    await page.locator('#btnCancel').click();
    await page.getByText('Проверка отменена.').waitFor();
    assert.deepEqual(writes, []);
    await page.evaluate(() => { Iceberg.runCheck = window.originalRunCheck; });
    retry = true;
    await page.locator('#btnCheck').click();
    await page.locator('#report').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-check-number]').textContent === '18');
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1], writes[0]);
    assert.deepEqual(Object.keys(writes[0]).sort(), ['ev', 'id', 's']);
    assert.equal(writes[0].s, 'existing_browser_id_17');
    assert.match(writes[0].id, /^\d{13}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    await page.locator('#btnNew').click();
    assert.equal(writes.length, 2); // Navigating out of the report does not count again.

    await page.goto(origin + '/antiplagiat/batch.html');
    assert.equal(await page.locator('#checkCount').count(), 0);
    assert.equal(writes.length, 2);
    const polling = await browser.newPage({ viewport: { width: 900, height: 900 }, reducedMotion: 'reduce' });
    await polling.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await polling.clock.install();
    await polling.goto(origin + '/antiplagiat/#check');
    await polling.locator('#checkCount').scrollIntoViewIfNeeded();
    await polling.waitForFunction(() => document.querySelector('[data-check-number]').textContent === '18');
    count = 19; // Another tab's completed check.
    await polling.clock.fastForward(31000);
    await polling.waitForFunction(() => document.querySelector('[data-check-number]').textContent === '19');
    await polling.locator('[data-mode=sto]').click();
    const before = reads.length;
    await polling.clock.fastForward(62000);
    assert.equal(reads.length, before);
    console.log('✓ Responsive counter refreshed only in view; independent of СТО and no fabricated number on old API; success-only event and same-id retry.');
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(err => { console.error(err); process.exitCode = 1; });
