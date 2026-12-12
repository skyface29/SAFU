'use strict';
// Synthetic integration checks for three specific standard clauses; no external traffic.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..','..');
const MIME='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
(async()=>{
  const server=http.createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://127.0.0.1');
      let file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
      if(req.method!=='GET'||!file.startsWith(root+path.sep))throw Error();
      if((await fs.stat(file)).isDirectory())file=path.join(file,'index.html');
      res.setHeader('content-type',{'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'}[path.extname(file)]||'application/octet-stream');
      res.end(await fs.readFile(file));
    }catch{res.statusCode=404;res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch(process.env.CHROME ? {executablePath:process.env.CHROME} : {});
    const base='http://127.0.0.1:'+server.address().port;
    const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
    await context.route('**/*',route=>route.request().url().startsWith(base+'/')&&route.request().method()==='GET'?route.continue():route.abort());
    const page=await context.newPage();
    await page.goto(base+'/antiplagiat/#sto');
    const raw=Buffer.from(await page.evaluate(async()=>{
      const run=(txt,monospace=false)=>'<w:r>'+(monospace?'<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/></w:rPr>':'')+'<w:t xml:space="preserve">'+txt+'</w:t></w:r>';
      const p=markup=>'<w:p>'+markup+'</w:p>';
      const text=txt=>p(run(txt));
      const first=text('Введение')+
        p(run('Размер детали ')+run('5')+run('мм, а допуск −2,5кг. По другому описанию подтверждён результат [99].'))+
        text('Нормальная ссылка остаётся на месте и подтверждает результат [1, с. 17].')+
        text('Ссылка https://example.test/x/5мм должна остаться прежней.')+
        text('Файл 5мм.docx и артикул Б5мм нужно сохранить.')+
        text('Идентификатор под именем `5мм` должен остаться прежним.')+
        p(run('Код проверки содержит ')+run('5мм',true)+run(' и не меняется.'))+
        p(run('Формула использует запись 5мм в учебном примере. ')+
          '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x</m:t></m:r></m:oMath>')+
        text('Заключение')+text('Проверено.')+
        text('Список использованных источников')+text('1. Иванов, А. А. Пример книги / А. А. Иванов. – Архангельск: Университет, 2025. – 150 с.')+
        text('Приложение А')+text('(справочное)')+text('Измерительный стенд')+text('Это описание стенда.');
      return [...new Uint8Array(await (await StoTools.docxFromBody(first)).arrayBuffer())];
    }));
    await page.locator('#stoFile').setInputFiles({name:'Реферат синтетический.docx',mimeType:MIME,buffer:raw});
    await page.locator('#stoKind').waitFor();
    if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
    await page.locator('#stoGo').click();
    await page.locator('#stoReady .sto-summary').waitFor();
    const seen=await page.evaluate(async()=>{
      const NS='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const parse=async bytes=>{
        const entries=await Formatter.unzip(bytes);
        const main=entries.find(x=>x.name==='word/document.xml');
        const xml=new DOMParser().parseFromString(new TextDecoder().decode(main.data),'application/xml');
        return {entries,main,xml};
      };
      const paras=xml=>[...xml.getElementsByTagNameNS(NS,'p')];
      const txt=p=>[...p.getElementsByTagNameNS(NS,'t')].map(t=>t.textContent).join('');
      const set=(e,attr,value)=>e.setAttributeNS(NS,'w:'+attr,value);
      const full=await STO.last.blob.arrayBuffer();
      const {entries,main,xml}=await parse(full);
      const start=paras(xml).find(p=>txt(p).startsWith('Размер детали'));
      const appendix=paras(xml).find(p=>txt(p)==='Приложение А');
      const heading=paras(xml).find(p=>txt(p)==='Измерительный стенд');
      const clean=STO.last.ins;
      const lines=paras(xml).map(txt);
      const optional=await parse(await (await Formatter.formatDocx(await STO.file.arrayBuffer(),{typography:false})).blob.arrayBuffer());
      const runSummary=p=>[...p.getElementsByTagNameNS(NS,'t')].map(t=>t.textContent);
      const counts=p=>[...p.getElementsByTagNameNS(NS,'spacing')].map(m=>m.getAttributeNS(NS,'after'));
      const actual=counts(heading), label=counts(appendix);
      set(heading.getElementsByTagNameNS(NS,'spacing')[0],'after','100');
      main.data=new TextEncoder().encode(new XMLSerializer().serializeToString(xml));
      const bad=await StoInspect.inspect(await (await Formatter.zipFiles(entries)).arrayBuffer(),{size:14});
      // Make lists indecipherable to the strict reference matcher and ensure it abstains.
      const bib=paras(xml).find(p=>txt(p).startsWith('1 Иванов'));
      bib.getElementsByTagNameNS(NS,'t')[0].textContent='Ivanov example; numbering and year unavailable';
      main.data=new TextEncoder().encode(new XMLSerializer().serializeToString(xml));
      const ambiguous=await StoInspect.inspect(await (await Formatter.zipFiles(entries)).arrayBuffer(),{size:14});
      return {measure:runSummary(start),lines,actual,label,clean:clean.issues.map(x=>[x.rule,x.where]),warnings:clean.warnings.filter(x=>x.rule==='Ссылка на отсутствующий источник'),
        bad:bad.issues.map(x=>x.rule),ambiguous:ambiguous.warnings.filter(x=>x.rule==='Ссылка на отсутствующий источник'),
        disabled:paras(optional.xml).map(txt).find(t=>t.startsWith('Размер детали'))};
    });
    const normalized=t=>t.replace(/\u00a0/g,' ');
    const line=prefix=>seen.lines.find(t=>normalized(t).startsWith(prefix));
    assert.match(seen.measure.join(''),/5\u00a0мм.*2,5\u00a0кг/);
    assert.ok(seen.measure.length>=3,'inline run boundaries remain');
    assert.match(line('Ссылка'),/https:\/\/example\.test\/x\/5мм/);
    assert.match(line('Файл'),/5мм\.docx.*Б5мм/);
    assert.match(line('Идентификатор'),/`5мм`/);
    assert.match(line('Код'),/5мм/);
    assert.match(line('Формула'),/5мм/);
    assert.match(seen.disabled,/5мм/);
    assert.equal(seen.warnings.length,1);
    assert.match(seen.warnings[0].found,/\[99\]/);
    assert.match(seen.measure.join(''),/\[99\]/);
    assert.match(normalized(line('Нормальная ссылка')),/\[1, с\. 17\]/);
    assert.deepEqual(seen.ambiguous,[]);
    assert.deepEqual(seen.actual,['240']);
    assert.deepEqual(seen.label,['0']);
    assert.ok(!seen.clean.some(item=>item[0]==='Заголовок раздела: интервал 12 пт после'&&item[1].includes('Приложение')));
    assert.ok(seen.bad.includes('Приложение: оформление заголовка'));
    await page.locator('#stoReview summary').click();
    await page.getByText('Ссылка на отсутствующий источник',{exact:false}).first().waitFor();
    console.log('✓ 390 px: compact physical units split safely, code/formula/URL/file/literal and off switch preserved, orphan reference warned without rewriting, appendix heading checked separately');
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().then(()=>{
  const {execFileSync}=require('node:child_process');
  for(const name of ['sto-cover-regression.test.js','sto-toc.test.js','sto-render-fidelity.test.js','sto-landscape-table.test.js'])
    execFileSync(process.execPath,[path.join(__dirname,name)],{stdio:'inherit'});
}).catch(err=>{console.error(err);process.exitCode=1;});
