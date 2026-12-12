'use strict';
// E2E: route through the actual home-page file picker using only synthetic data.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const types = {'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'};
const sample = async (page, landscape = false) => Buffer.from(await page.evaluate(async landscape => {
  const title = '<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="2400"/></w:pPr>' +
    '<w:r><w:rPr><w:b/><w:color w:val="005AFF"/><w:sz w:val="44"/></w:rPr><w:t>Оригинальный титульный лист</w:t></w:r></w:p>';
  const br = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const fixed = '<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:line="360" w:lineRule="exact"/></w:pPr>' +
    '<w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t>МИНИСТЕРСТВО НАУКИ И ВЫСШЕГО ОБРАЗОВАНИЯ</w:t>' +
    '<w:br/><w:t>Северный Арктический федеральный университет</w:t></w:r></w:p>';

  const para = text => '<w:p><w:r><w:t>'+text+'</w:t></w:r></w:p>';
  const table = '<w:tbl><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:tc>'+para('Не менять таблицу.')+'</w:tc></w:tr></w:tbl>';
  const dynamicPage = '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
    '<w:r><w:instrText> NU</w:instrText></w:r><w:r><w:instrText>MPAGES </w:instrText></w:r>' +
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>2</w:t></w:r>' +
    '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
  const original = await StoTools.docxFromBody(title+fixed+br+para('Табл.1.1.Текст нельзя переписывать.')+table+(landscape?dynamicPage:''));
  const entries = await Formatter.unzip(await original.arrayBuffer());
  const main = entries.find(entry => entry.name === 'word/document.xml');
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(main.data),'application/xml');
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const size = xml.getElementsByTagNameNS(ns,'pgSz')[0];
  size.setAttributeNS(ns,'w:w',landscape ? '15840' : '12240');
  size.setAttributeNS(ns,'w:h',landscape ? '12240' : '15840');
  if (landscape) size.setAttributeNS(ns,'w:orient','landscape');
  main.data = new TextEncoder().encode(new XMLSerializer().serializeToString(xml));
  const result = await Formatter.zipFiles(entries);
  return [...new Uint8Array(await result.arrayBuffer())];
},landscape));
(async () => {
  const server = http.createServer(async (req,res) => {
    try {
      const url = new URL(req.url,'http://127.0.0.1');
      let file = path.resolve(root,'.'+decodeURIComponent(url.pathname));
      if (req.method !== 'GET' || !file.startsWith(root+path.sep)) throw Error('Rejected');
      if ((await fs.stat(file)).isDirectory()) file = path.join(file,'index.html');
      res.setHeader('content-type',types[path.extname(file)] || 'application/octet-stream');
      res.end(await fs.readFile(file));
    } catch { res.statusCode=404; res.end(); }
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch(process.env.CHROME ? {executablePath:process.env.CHROME} : {});
    const origin = 'http://127.0.0.1:'+server.address().port;
    for (const [width,landscape] of [[390,false],[1280,true]]) {
      const context = await browser.newContext({viewport:{width,height:844},reducedMotion:'reduce',isMobile:width===390,hasTouch:width===390});
      let localOnly = false;
      const maybeUpload = [];
      await context.route('**/*',route => {
        const request = route.request();
        const url = new URL(request.url());
        if (localOnly && (request.method() !== 'GET' || url.origin !== origin)) maybeUpload.push(request.url());
        return request.method() !== 'GET' || url.origin !== origin ? route.abort() : route.continue();
      });
      const page = await context.newPage();
      const pageErrors=[];
      page.on('pageerror',err=>pageErrors.push(err.message));
      await page.goto(origin+'/antiplagiat/');
      const file = await sample(page,landscape);
      await page.evaluate(() => {
        Formatter.formatDocx = () => { throw Error('Unexpected STO mutation'); };
      });
      localOnly = true;
      const [picker] = await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'DOCX → PDF',exact:true}).click()]);
      await picker.setFiles({name:'Исходный.docx',mimeType:MIME,buffer:file});
      const modal = page.getByRole('dialog',{name:'DOCX → PDF без правок'});
      const frame = modal.frameLocator('iframe');
      await frame.locator('#print:enabled').waitFor();
      assert.equal((await frame.locator('#tip').textContent()).includes('Автоматические номера страниц могут не отобразиться'),landscape);
      assert.equal(await modal.locator('iframe').getAttribute('sandbox'),'allow-scripts allow-modals');
      assert.equal(await modal.locator('iframe').evaluate(iframe => iframe.contentDocument),null);
      assert.equal(await frame.getByText('Оригинальный титульный лист').evaluate(node => getComputedStyle(node).color),'rgb(0, 90, 255)');
      await frame.getByText('Табл.1.1.Текст нельзя переписывать.',{exact:true}).waitFor();
      await frame.locator('td').getByText('Не менять таблицу.').waitFor();
      assert.equal(await frame.locator('section.source-docx').count(),2);
      assert.equal(await frame.locator('#pages').evaluate(pages => {
        const surface = pages.getBoundingClientRect();
        return [...pages.querySelectorAll('section.source-docx')].every(sheet => {
          const box = sheet.getBoundingClientRect();
          return box.left >= surface.left && box.right <= surface.right;
        });
      }),true);
      const tools=frame.locator('#sourceNavigation');
      await tools.waitFor();
      assert.equal(await frame.locator('#help').getAttribute('open'),null);
      const geometry=await frame.getByText('МИНИСТЕРСТВО',{exact:false}).evaluate(node=>{
        const lines=[...node.childNodes].filter(n=>n.nodeType===3&&n.textContent.trim());
        const rect=n=>{const r=document.createRange();r.selectNodeContents(n);return r.getBoundingClientRect();};
        const box=lines.map(rect);
        const sheet=node.closest('.source-docx');
        const style=getComputedStyle(node),transform=getComputedStyle(sheet).transform;
        return {size:parseFloat(style.fontSize),adjust:getComputedStyle(sheet).getPropertyValue('-webkit-text-size-adjust'),gap:box.length===2?box[1].top-box[0].bottom:null,transform};
      });
      assert.ok(Math.abs(geometry.size-14*4/3)<0.2,JSON.stringify(geometry));
      assert.match(geometry.adjust,/^(none|100%)$/);
      assert.ok(geometry.gap!==null&&geometry.gap>=-1,JSON.stringify(geometry));
      if(width===390) {
        const nav=frame.locator('#sourcePosition'),pages=frame.locator('#pages');
        assert.equal(await nav.textContent(),'Лист 1 из 2');
        assert.match(geometry.transform,/^matrix/);
        assert.equal(await frame.locator('#sourcePrev').isEnabled(),false);
        const down=frame.getByRole('button',{name:'Листать вниз'});
        const up=frame.getByRole('button',{name:'Листать вверх'});
        await down.tap();
        assert.ok(await pages.evaluate(el=>el.scrollTop)>0);
        assert.equal(await nav.textContent(),'Лист 2 из 2');
        await up.tap();
        assert.equal(await pages.evaluate(el=>el.scrollTop),0);
        const area=await pages.boundingBox();
        await page.mouse.move(area.x+area.width/2,area.y+area.height/2);
        await page.mouse.wheel(0,190);
        await frame.locator('#sourcePrev:enabled').waitFor();
        assert.ok(await pages.evaluate(el=>el.scrollTop)>0);
        await up.tap();
        const before=await pages.evaluate(el=>el.clientHeight);
        await frame.getByText('Как сохранить?',{exact:true}).tap();
        assert.ok(await pages.evaluate(el=>el.clientHeight)<before);
        await frame.getByText('Как сохранить?',{exact:true}).tap();
        assert.equal(await pages.evaluate(el=>el.clientHeight),before);
      }
      assert.equal(await page.locator('#stoFile').evaluate(input=>input.files.length),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),true);
      await frame.locator('#print').evaluate(btn=>{window.print=()=>btn.dataset.printed='yes';});
      await frame.getByRole('button',{name:'Печать / Сохранить как PDF'}).click();
      assert.equal(await frame.locator('#print').getAttribute('data-printed'),'yes');

      // Playwright's PDF API prints top-level pages only. Print exactly the rendered
      // iframe HTML/CSS (no scripts) at top level to exercise Chromium layout and paper sizes.
      const printMarkup = await frame.locator('html').evaluate(root => {
        const copy = root.cloneNode(true);
        for (const script of copy.querySelectorAll('script')) script.remove();
        return '<!doctype html>'+copy.outerHTML;
      });
      const printPage = await context.newPage();
      await printPage.setContent(printMarkup);
      const pdf = await printPage.pdf({preferCSSPageSize:true,printBackground:true});
      const pdfText = pdf.toString('latin1');
      assert.equal((pdfText.match(/\/Type\s*\/Page\b/g) || []).length,2);
      assert.equal((pdfText.match(landscape ? /\/MediaBox \[0 0 792 612\]/g : /\/MediaBox \[0 0 612 792\]/g) || []).length,2);
      if (process.env.PDF_TEST_OUTPUT) await fs.writeFile(path.join(process.env.PDF_TEST_OUTPUT,'source-'+width+'.pdf'),pdf);
      await printPage.close();
      await modal.getByRole('button',{name:'Закрыть PDF'}).click();
      await modal.waitFor({state:'detached'});

      const input = page.locator('#sourcePdfFile');
      await input.setInputFiles({name:'неверный.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.6')});
      await page.getByText('Выбери документ Word в формате .docx.').waitFor();
      await input.setInputFiles({name:'пустой.docx',mimeType:MIME,buffer:Buffer.alloc(0)});
      await page.getByText('DOCX пустой. Выбери другой файл.').waitFor();
      await input.setInputFiles({name:'битый.docx',mimeType:MIME,buffer:Buffer.from('failed')});
      await modal.getByText('Не удалось подготовить PDF.',{exact:false}).waitFor();
      await modal.getByRole('button',{name:'Закрыть PDF'}).click();
      await modal.waitFor({state:'detached'});
      await input.setInputFiles({name:'Исходный.docx',mimeType:MIME,buffer:file});
      await modal.frameLocator('iframe').locator('#print:enabled').waitFor();
      assert.deepEqual(maybeUpload,[]);
      assert.deepEqual(pageErrors,[]);
      console.log('✓ '+width+' px: visible picker, two '+(landscape?'landscape':'portrait')+' Letter pages, unchanged title/text/table, print button, recoverable validation, no upload or STO');
      await context.close();
    }
  } finally { await browser?.close(); await new Promise(resolve=>server.close(resolve)); }
})().catch(err=>{console.error(err);process.exitCode=1;});
