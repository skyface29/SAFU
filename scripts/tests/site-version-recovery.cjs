'use strict';
// CHROME=/path/to/chromium node scripts/tests/site-version-recovery.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME });
  const fixtures = { versions: [
    { platform: 'Android', version: '2.1', status: 'work', items: ['Тестовый Android'] },
    { platform: 'Windows', version: '1.8', status: 'public', items: ['Тестовый Windows'] },
    { platform: 'macOS', version: '1.5', status: 'public', items: ['Тестовый macOS'] },
  ] };
  try {
    for (const width of [390, 1280]) {
      const p = await b.newPage({ viewport: { width, height: 900 } });
      await p.clock.install();
      let versionRequests = 0;
      const errors = [];
      p.on('pageerror', err => errors.push(err.message));
      await p.route('**/*', async r => {
        const u = new URL(r.request().url());
        if (u.origin !== 'http://site.test') return r.abort();
        if (u.pathname === '/') return r.fulfill({ path: path.join(__dirname, '../../site/index.html'), contentType: 'text/html' });
        if (u.pathname !== '/versions.json') return r.abort();
        versionRequests += 1;
        switch (versionRequests) {
          case 1: return; // Hold the first request until the client aborts it.
          case 2: return r.fulfill({ status: 502 });
          case 3: return r.fulfill({ json: { versions: [] } });
          case 4: return r.fulfill({ json: { versions: [null] } });
          default: return r.fulfill({ json: fixtures });
        }
      });
      const firstRequest = p.waitForRequest('**/versions.json');
      await p.goto('http://site.test/#android', { waitUntil: 'domcontentloaded' });
      await firstRequest;
      await p.getByText('Загружаю версии…').waitFor();
      await p.clock.fastForward(15001);
      const retry = p.getByRole('button', { name: 'Повторить' });
      await retry.waitFor();
      await retry.click();
      await retry.waitFor();
      assert.equal(await retry.evaluate(e => e === document.activeElement), true);
      await retry.press('Enter');
      await retry.waitFor();
      await retry.press('Enter');
      await retry.waitFor();
      await retry.press('Enter');
      const android = p.locator('#t-android');
      await android.waitFor();
      assert.equal(await android.getAttribute('aria-selected'), 'true');
      assert.equal(await android.evaluate(e => e === document.activeElement), true);
      assert.equal(await p.getByRole('link', { name: /^Скачать/ }).count(), 0);
      assert.equal(new URL(p.url()).hash, '#android');
      await android.press('ArrowRight');
      assert.equal(await p.locator('#t-windows').getAttribute('aria-selected'), 'true');
      assert.equal(versionRequests, 5);
      assert.deepEqual(errors, []);
      console.log('PASS', width, 'timeout, HTTP failure, empty and malformed feeds, retry, Android preview and keyboard selection');
      await p.close();
    }
  } finally { await b.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
