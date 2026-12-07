'use strict';
// Run with Playwright available on NODE_PATH and, optionally, CHROME set.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const script = await fs.readFile(path.join(__dirname, '../engine.js'));
  const server = http.createServer((req, res) => {
    if (req.url === '/engine.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(script);
    } else {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><meta charset="utf-8"><script src="/engine.js"></script>');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
    const page = await browser.newPage();
    const images = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/logo.png') { images.push(url.pathname); return route.abort(); }
      return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
    });
    await page.goto('http://127.0.0.1:' + server.address().port);
    const result = await page.evaluate(async () => {
      const article = Iceberg.htmlToText('<!doctype html><html><head><title>Статья</title></head><body><main><p>Первый &amp; второй</p><p><img src="/logo.png" alt="Логотип">Вывод</p></main><footer>Меню</footer></body></html>');
      let sizeError;
      try {
        await Iceberg.readFile({ name: 'large.txt', size: 5 * 1024 * 1024, arrayBuffer() { throw new Error('read already called'); } });
      } catch (e) { sizeError = e.message; }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { article, sizeError };
    });
    assert.deepEqual(result.article, ['Статья', 'Первый & второй\nВывод']);
    assert.match(result.sizeError, /больше 4 МБ/);
    assert.deepEqual(images, []);
    console.log('✓ Imported source text stays inert; oversized text refused before reading.');
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(err => { console.error(err); process.exitCode = 1; });
