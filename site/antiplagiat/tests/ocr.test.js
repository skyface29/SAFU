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
    const font='/Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>';
    let c, resources=font;
    if (jpeg) {
      const im = add(stream('/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Width ' + (page.imgWidth||width) + ' /Height ' + (page.imgHeight||height), jpeg));
      c = page.ops || ('q ' + (width/2) + ' 0 0 ' + (height/2) + ' 0 0 cm /Im0 Do Q');
      resources += ' /XObject << /Im0 ' + im + ' 0 R >>';
    } else c = page.ops || (page.text ? 'BT /F1 14 Tf 40 400 Td (' + page.text + ') Tj ET' : '');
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
    const mobileCdp = await context.newCDPSession(page);
    await mobileCdp.send('Emulation.setCPUThrottlingRate', { rate:4 });
    try {
      const pages = Array.from({ length:180 }, (_, i) => ({
        text:'Measured output, page ' + (i + 1) + '.'
      }));
      await page.locator('#file').setInputFiles({
        name:'large-coursework.pdf', mimeType:'application/pdf', buffer:pdf(pages)
      });
      await page.waitForFunction(() => document.querySelector('#fileNote').textContent.includes('large-coursework.pdf'));
      assert.equal((await page.locator('#text').inputValue()).match(/Measured output/g)?.length, 180);
      assert.match(await page.locator('#text').inputValue(), /page 180\.$/);
      assert.equal(ocrRequests.length, 0, 'Long text-layer PDF must not load OCR');
      await page.addScriptTag({ url:local+'/antiplagiat/tests/fixtures.js' });
      const bytes = await page.evaluate(async () => Array.from(new Uint8Array(await StoFixtures.docx(
        Array.from({ length:3600 }, (_, i) => ({
          t:'Абзац ' + (i + 1) + '. В учебной работе приведены результаты наблюдений.', words:true
        }))
      ))));
      await page.locator('#file').setInputFiles({
        name:'large-coursework.docx', mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer:Buffer.from(bytes)
      });
      await page.waitForFunction(() => document.querySelector('#fileNote').textContent.includes('large-coursework.docx'));
      const coursework = await page.locator('#text').inputValue();
      assert.equal(coursework.split('\n').length, 3600);
      assert.match(coursework, /Абзац 3600\./);
      assert.equal(await page.locator('#inputError').textContent(), '');
      console.log('✓ 4× CPU throttling: mobile upload reads all 180 text PDF pages and 3600 DOCX paragraphs');
    } finally { await mobileCdp.send('Emulation.setCPUThrottlingRate', { rate:1 }); }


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

    const drawing=await page.evaluate(()=>{
      const c=document.createElement('canvas');c.width=440;c.height=230;
      const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,440,230);
      ctx.fillStyle='#007388';ctx.fillRect(10,30,190,40);ctx.fillRect(10,105,360,40);
      return c.toDataURL('image/jpeg').split(',')[1];
    });
    const textAt=(x,y,text)=>'BT /F1 12 Tf '+x+' '+y+' Td ('+text+') Tj ET';
    const chartPdf=pdf([{jpeg:Buffer.from(drawing,'base64'),width:1190,height:1684,imgWidth:440,imgHeight:230,ops:[
      textAt(52,790,'Study of processing times in a repeatable experiment'),
      'q 220 0 0 115 55 605 cm /Im0 Do Q',
      textAt(55,586,'Figure 1. Measurements of processing time'),
      textAt(55,525,'Table 1. Results'),
      textAt(55,504,'Scenario'),textAt(240,504,'Seconds'),
      textAt(55,484,'Cold run'),textAt(240,484,'34'),
      textAt(55,464,'Warm run'),textAt(240,464,'12'),
      textAt(55,405,'Source measurements were checked against the experimental log.'),
      textAt(55,300,'Figure 2. Diagram that needs manual review')
    ].join('\n')}]);
    const conversion=await page.evaluate(async data=>{
      const pdf=new File([new Uint8Array(data)],'Study.pdf',{type:'application/pdf'});
      const doc=await StoInput.toDocx(pdf);
      const entries=await Formatter.unzip(await doc.arrayBuffer()), dec=new TextDecoder();
      const xml=dec.decode(entries.find(e=>e.name==='word/document.xml').data);
      const formatted=await Formatter.formatDocx(await doc.arrayBuffer(),{profile:'safu',unwrap:false,size:14,pageNumbers:true});
      const finalParts=await Formatter.unzip(await formatted.blob.arrayBuffer());
      const finalXml=dec.decode(finalParts.find(e=>e.name==='word/document.xml').data);
      const plan=await Zashita.build(await formatted.blob.arrayBuffer(),{title:{topic:'Study of processing times'},previewOnly:true});
      const image=entries.find(e=>e.name==='word/media/pdf-figure-1.png');
      const bitmap=image && await createImageBitmap(new Blob([image.data],{type:'image/png'}));
      const c=document.createElement('canvas');c.width=bitmap?.width||1;c.height=bitmap?.height||1;
      const ctx=c.getContext('2d');
      if(bitmap) ctx.drawImage(bitmap,0,0);
      const pixel=Array.from(ctx.getImageData(25,60,1,1).data);
      bitmap?.close();
      return {xml,pixel,kept:finalParts.some(e=>e.name==='word/media/pdf-figure-1.png')&&finalXml.includes('rIdPdfFig1')&&finalXml.includes('<w:tbl>')&&finalXml.includes('Warm run'),note:StoInput.note(doc),figures:plan.outline.figures.map(x=>x.caption)};
    },Array.from(chartPdf));
    assert.match(conversion.note,/рисунков 1, таблиц 1/);
    assert.match(conversion.note,/Сверьте структуру и иллюстрации на стр\. 1/);
    assert.match(conversion.xml,/<w:tbl>.*Scenario.*Seconds.*Cold run.*34.*Warm run.*12.*<\/w:tbl>/s);
    assert.equal((conversion.xml.match(/Cold run/g)||[]).length,1);
    assert.match(conversion.xml,/Source measurements were checked/);
    assert.ok(conversion.pixel[0]<50 && conversion.pixel[2]>85,'The crop must contain original figure pixels');
    assert.equal(conversion.kept,true,'СТО must preserve the recovered figure and table.');
    assert.deepEqual(conversion.figures,['Figure 1. Measurements of processing time']);
    assert.equal(ocrRequests.filter(u=>/traineddata/.test(u)).length>=2,true);
    console.log('✓ Native PDF restores an editable grid and an actual figure; warns when a caption has no safe match');

    // The scan paper is gray and does not fill the white PDF sheet. The
    // rotated version occupies a bit over half of it. Blindly scaling to the
    // white PDF background can make Tesseract return an empty first page.
    for (const sideways of [false, true]) {
      const fixture=await page.evaluate(sideways=>{
        const src=document.createElement('canvas');
        src.width=1120; src.height=1540;
        const g=src.getContext('2d');
        g.fillStyle=sideways?'rgb(220,220,220)':'rgb(192,192,192)';
        g.fillRect(0,0,src.width,src.height);
        g.fillStyle=sideways?'rgb(140,140,140)':'rgb(112,112,112)';
        g.font='39px "DejaVu Sans", Arial';
        g.fillText('Тестовый научный отчёт',100,138);
        const rows=['ELEMENT ZEBRA','MEASURE ALPHA','SCIENCE BETA','WINTER GAMMA','REPORT DELTA','TABLE SIGMA','ARCTIC OMEGA'];
        rows.forEach((value,i)=>g.fillText(value,100,219+i*56));
        const frame=document.createElement('canvas');
        frame.width=sideways?src.height:src.width;
        frame.height=sideways?src.width:src.height;
        const c=frame.getContext('2d');
        if(sideways){ c.translate(frame.width,0); c.rotate(Math.PI/2); }
        c.drawImage(src,0,0);
        return {jpg:frame.toDataURL('image/jpeg',.78).split(',')[1],w:frame.width,h:frame.height,rows};
      },sideways);
      const scaling=Math.min(595/fixture.w,842/fixture.h);
      const raster=pdf([{jpeg:Buffer.from(fixture.jpg,'base64'),width:1190,height:1684,
        imgWidth:fixture.w,imgHeight:fixture.h,ops:'q '+(fixture.w*scaling)+' 0 0 '+(fixture.h*scaling)+' 0 0 cm /Im0 Do Q'
      }, {text:'Independent native content is present.'}]);
      const gray=await read(raster);
      for(const row of fixture.rows) assert.ok(gray.text.toUpperCase().replace(/\s+/g,' ').includes(row), (sideways?'sideways':'upright')+' lost '+row);
      assert.match(gray.text,/Independent native content is present/);
    }
    console.log('✓ Gray embedded scans (upright and rotated) retain all control text alongside native PDF text');

    const defense=await context.newPage();
    await defense.goto(local+'/antiplagiat/#zashita');
    await defense.locator('#stoFile').setInputFiles({name:'Study.pdf',mimeType:'application/pdf',buffer:chartPdf});
    await defense.waitForFunction(()=>document.querySelector('#stoZTop').disabled===false);
    assert.match(await defense.locator('#zHint').innerText(),/рисунков 1, таблиц 1/);
    assert.equal(await defense.locator('#zSourcePdf').isVisible(),true);
    assert.equal(await defense.locator('.z-studio').count(),0);
    await defense.evaluate(()=>{ PAY.on=true; });
    await defense.locator('#stoZTop').click();
    await defense.locator('#payModal.on').waitFor();
    assert.equal(await defense.locator('.z-studio').count(),0);
    await defense.evaluate(()=>{PAY.on=false;document.querySelector('#payModal').classList.remove('on');});
    await defense.locator('#stoZTop').click();
    await defense.locator('.z-studio').waitFor();
    await defense.locator('.z-studio summary').filter({hasText:'Что сверить'}).click();
    assert.match(await defense.locator('.z-studio-warnings').innerText(),/рисунков 1, таблиц 1/);
    const before=await defense.locator('#zName').innerText();
    // Hold the byte read so the cancel control is observable even with a warm OCR worker.
    await defense.evaluate(()=>{
      const read=File.prototype.arrayBuffer;
      File.prototype.arrayBuffer=async function(){
        if(this.name==='cancel-me.pdf') await new Promise(resolve=>setTimeout(resolve,300));
        return read.call(this);
      };
    });
    await defense.locator('#stoFile').setInputFiles({name:'cancel-me.pdf',mimeType:'application/pdf',buffer:chartPdf});
    await defense.locator('#zCancelPdf').click();
    await defense.waitForFunction(()=>document.querySelector('#zImportErr').textContent.includes('отменён'));
    assert.equal(await defense.locator('#zName').innerText(),before);
    assert.equal(await defense.locator('#zImport').isHidden(),true);
    assert.equal(await defense.locator('#stoZTop').isEnabled(),true);
    console.log('✓ Mobile Defense accepts PDF, exposes original and import notes, and keeps its unlock flow');

    const upload = { name:'Скан.pdf', mimeType:'application/pdf', buffer:scanPdf };
    await page.locator('#stoFile').setInputFiles(upload);
    await page.waitForFunction(() => /OCR: 1 стр/.test(document.querySelector('#stoHint').textContent), null, { timeout:120000 });
    await page.locator('#stoGo').waitFor();
    if(await page.locator('#kConfirm').isVisible()){
      const action=page.locator('#stoGo');
      assert.equal(await action.isEnabled(),true);
      assert.match(await action.innerText(),/Выбрать вид работы/);
      await action.click();
      assert.equal(await page.locator('#kConfirm').evaluate(node=>document.activeElement===node),true);
      assert.equal(await page.locator('#stoDl').count(),0);
      await page.locator('#kConfirm').click();
    }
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
