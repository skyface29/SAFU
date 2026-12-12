'use strict';
// Local-only source PDF stress lane. Real Chromium printing from actual preview HTML.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { parseArgs } = require('node:util');
const { chromium } = require('playwright');

const { values } = parseArgs({options:{
  start:{type:'string',default:'0'}, count:{type:'string',default:'25'},
  report:{type:'string',default:'source-stress.json'}
}});
const start = Number(values.start), count = Number(values.count);
if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 ||
    start >= 200 || count < 1 || start + count > 200) throw Error('Expected 0 ≤ start < 200 and 1 ≤ count ≤ 200 - start');
const reportPath = path.resolve(values.report);
const site = path.resolve(__dirname, '../../..');
const types = {'.html':'text/html;charset=UTF-8','.css':'text/css;charset=UTF-8',
  '.js':'text/javascript;charset=UTF-8','.mjs':'text/javascript;charset=UTF-8',
  '.json':'application/json','.svg':'image/svg+xml'};
const cmd = (name, args) => execFileSync(name,args,{encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024});
function makeServer() {
  return http.createServer(async (req,res) => {
    try {
      if (req.method !== 'GET') throw Error('Not GET');
      const u = new URL(req.url,'http://127.0.0.1');
      const name = decodeURIComponent(u.pathname) + (u.pathname.endsWith('/') ? 'index.html' : '');
      const f = path.resolve(site,'.'+name);
      if (!f.startsWith(site+path.sep)) throw Error('Bad path');
      const bytes = await fs.readFile(f);
      res.writeHead(200,{'Content-Type':types[path.extname(f)] || 'application/octet-stream'});
      res.end(bytes);
    } catch { if (!res.headersSent) res.statusCode=404; res.end(); }
  });
}
function inspect(pdf) {
  const info = cmd('pdfinfo',['-f','1','-l','100',pdf]);
  const pages = Number(info.match(/^Pages:\s*(\d+)/m)?.[1]);
  assert.ok(pages > 0,'No pages reported by Poppler');
  const media = [...info.matchAll(/^Page\s+\d+ size:\s*(\d+(?:\.\d+)?) x (\d+(?:\.\d+)?)/gm)]
    .map(m => m.slice(1).map(Number));
  assert.equal(media.length,pages,'Missing PDF page dimensions');
  const textPages = cmd('pdftotext',['-raw',pdf,'-']).split('\f').slice(0,pages);
  const imageSizes = [...cmd('pdfimages',['-list',pdf]).matchAll(/^\s*\d+\s+\d+\s+image\s+(\d+)\s+(\d+)\b/gm)]
    .map(m => m.slice(1).map(Number));
  return {pages,media,textPages,imageSizes};
}
const sameSize = (media,want) => media.every((value,i) => Math.abs(value-want[i]) <= 1.5);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function runCase(browser,base,tmp,spec,result) {
  const context = await browser.newContext({viewport:{width:spec.width,height:844},reducedMotion:'reduce'});
  const blocked = [], errors = [];
  let checking = false;
  try {
    await context.route('**/*',route => {
      const q = route.request(), url = new URL(q.url());
      const local = url.origin === base && q.method() === 'GET';
      if (local) return route.continue();
      // The independent homepage counter/payment checker can wake on focus.
      // Block it too, and still disallow any body with document content or upload endpoints.
      if (checking) {
        const payload = q.postData() || '';
        let generic = false;
        if (url.origin === base && payload.length < 150) {
          try {
            const data = JSON.parse(payload);
            const keys = Object.keys(data).sort().join(',');
            const browserId = x => typeof x === 'string' && (x === '' || /^[a-z0-9_-]{8,40}$/i.test(x));
            if (url.pathname === '/pulse') generic =
              (keys === 'm,p,s' && data.p === 'antiplagiat' && [0,1].includes(data.m) && browserId(data.s)) ||
              (keys === 'ev,s' && data.ev === 'sto-count' && browserId(data.s)) ||
              (keys === 'ev' && data.ev === 'check-count');
            else if (url.pathname === '/pay') generic = keys === 'action' && data.action === 'plans';
          } catch {}
        }
        if (!generic) blocked.push({path:url.pathname,method:q.method(),bytes:Buffer.byteLength(payload)});
      }
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror',error => errors.push(error.message));
    await page.goto(base+'/antiplagiat/',{waitUntil:'load'});
    await page.evaluate(() => {
      Formatter.formatDocx = () => { throw Error('Source export invoked STO formatter'); };
    });
    checking = true;
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'DOCX → PDF',exact:true}).click()]);
    await chooser.setFiles(path.join(tmp,spec.document));
    const modal = page.getByRole('dialog',{name:'DOCX → PDF без правок'});
    const frame = modal.frameLocator('iframe');
    await frame.locator('#print:enabled').waitFor({timeout:18000});
    assert.equal(await modal.locator('iframe').getAttribute('sandbox'),'allow-scripts allow-modals');
    assert.equal(await modal.locator('iframe').evaluate(x=>x.contentDocument),null);
    const warning = (await frame.locator('#tip').textContent()).includes('Автоматические номера страниц могут не отобразиться');
    assert.equal(warning,spec.field,'Wrong automatic page-field warning');
    assert.equal(await frame.locator('section.source-docx').evaluateAll(sheets => sheets.some(
      x => x.getBoundingClientRect().right > innerWidth+2)),false,'Horizontal preview overflow');

    // Chromium's PDF API is top-level; print the exact isolated preview DOM/CSS, without scripts.
    const html = await frame.locator('html').evaluate(node => {
      const clone = node.cloneNode(true);
      for (const script of clone.querySelectorAll('script')) script.remove();
      return '<!doctype html>' + clone.outerHTML;
    });
    const print = await context.newPage();
    await print.setContent(html);
    const destination = path.join(tmp,spec.id+'.pdf');
    await print.pdf({path:destination,preferCSSPageSize:true,printBackground:true});
    const pdf = await fs.readFile(destination);
    assert.ok(pdf.subarray(0,5).equals(Buffer.from('%PDF-')),'Invalid PDF file signature');
    result.pdfSha256 = sha(pdf);
    const {pages,media,textPages,imageSizes} = inspect(destination);
    result.pages = pages;
    result.dimensions = media;
    assert.equal(textPages.length,pages);
    assert.ok(textPages.every(text => text.trim()),'Blank output page');
    if (spec.explicit) assert.equal(pages,spec.paper.length,'Unexpected page count for explicit layout');
    else assert.ok(pages >= 2 && pages <= 20,'Unreasonable pagination for flowing fixture');
    media.forEach((size,i) => assert.ok(sameSize(size,spec.paper[spec.explicit ? i : 0]),'Input page dimensions were not preserved'));
    const output = textPages.join(' ').replace(/\s/g,'');
    for (const marker of spec.markers) {
      const hits = output.split(marker).length - 1;
      assert.equal(hits,1,'Missing or duplicated marker: '+marker);
    }
    result.checkedMarkers = spec.markers.length;
    spec.perPage.forEach((marker,i) => assert.ok(textPages[i].replace(/\s/g,'').includes(marker),'Explicit page order changed'));
    for (const needed of spec.images)
      assert.ok(imageSizes.some(pair => pair.every((d,i)=>d===needed[i])),'Original raster not present in the PDF');
    if (spec.running) {
      assert.ok(textPages[0].includes(spec.stamp+'TOPFIRST') && textPages[0].includes(spec.stamp+'BOTTOMFIRST'),'First-page header/footer disappeared');
      for (const text of textPages.slice(1))
        assert.ok(text.includes(spec.stamp+'TOPNEXT') && text.includes(spec.stamp+'BOTTOMNEXT'),'Running header/footer disappeared on explicit page');
    }
    assert.deepEqual(blocked,[],'Unexpected outbound request during source export');
    assert.deepEqual(errors,[],'JavaScript error during source export');
    await modal.getByRole('button',{name:'Закрыть PDF'}).click();
    await modal.waitFor({state:'detached'});
  } finally { await context.close(); }
}

(async()=>{
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'source-pdf-stress-'));
  const server = makeServer();
  const report = {start,count,passed:0,failed:0,cases:[]};
  let browser;
  try {
    const specs = JSON.parse(cmd(process.env.PYTHON || 'python3',[
      path.join(__dirname,'source-docx-fixtures.py'),'--start',String(start),'--count',String(count),'--output',tmp
    ]));
    assert.equal(specs.length,count);
    assert.equal(new Set(specs.map(s=>s.id)).size,count);
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    const base = 'http://127.0.0.1:'+server.address().port;
    browser = await chromium.launch(process.env.CHROME ? {executablePath:process.env.CHROME} : {});
    report.browser = browser.version();
    for (const spec of specs) {
      const result = {id:spec.id,profile:spec.mode,width:spec.width,inputSha256:sha(await fs.readFile(path.join(tmp,spec.document))),passed:false};
      try {
        await runCase(browser,base,tmp,spec,result);
        result.passed = true;
        report.passed++;
      } catch(error) {
        result.error = error.message.slice(0,1400);
        report.failed++;
      }
      report.cases.push(result);
      console.log((result.passed ? '✓ ' : '✗ ')+spec.id+' '+spec.mode+' '+(result.error || result.pages+' pages; '+result.checkedMarkers+' markers'));
    }
    assert.equal(new Set(report.cases.map(c=>c.inputSha256)).size,count,'Duplicate fixture bytes');
  } catch(error) {
    report.infrastructureError = error.message.slice(0,3000);
    console.error(error);
  } finally {
    await browser?.close();
    if (server.listening) await new Promise(resolve=>server.close(resolve));
    await fs.rm(tmp,{recursive:true,force:true});
    await fs.mkdir(path.dirname(reportPath),{recursive:true});
    await fs.writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
  }
  console.log('source-pdf:',report.passed+'/'+count,'passed;',report.failed,'failed');
  if (report.passed !== count) process.exitCode = 1;
})().catch(error=>{console.error(error);process.exitCode=1;});
