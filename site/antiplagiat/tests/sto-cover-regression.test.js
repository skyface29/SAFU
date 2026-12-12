'use strict';
// Regression for a real stand-alone educational cover with sign-off fields
// inside a table. Only remove this exact sort of safely bounded title block.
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
      res.setHeader('content-type',{'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html'}[path.extname(file)]||'application/octet-stream');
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
    const findings=await page.evaluate(async()=>{
      const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const p=(s='',isCenter=false)=>'<w:p>'+(isCenter?'<w:pPr><w:jc w:val="center"/></w:pPr>':'')+'<w:r><w:t>'+s+'</w:t></w:r></w:p>';
      const lead=p('Учебная лаборатория вычислительных систем',true)+p('Практическая работа № 7',true)+p('Сравнение времени обработки файлов',true);
      const sign=(author,reviewer,tail='')=>'<w:tbl><w:tr><w:tc>'+p('Выполнил: '+author)+'</w:tc><w:tc>'+p('Проверил: '+reviewer)+tail+'</w:tc></w:tr></w:tbl>';
      const city=p('Архангельск 2026',true);
      const hard='<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      const soft='<w:p><w:r><w:lastRenderedPageBreak/></w:r></w:p>';
      const intro=p('Введение')+p('НЕ УДАЛЯТЬ: первая строка текста.')+p('Продолжение главы.');
      const cases=[
        ['hard',lead+sign('Автор','Проверяющий')+city+hard+intro,true,''],
        ['paragraph-signoff',lead+p('Выполнил: Автор')+p('Руководитель: Проверяющий')+city+hard+intro,true,''],
        ['framed-city',lead+sign('Автор','Проверяющий')+city.replace('<w:jc w:val="center"/>','<w:framePr w:xAlign="center" w:yAlign="bottom"/>')+hard+intro,true,''],
        ['paragraph-signoff-with-data',lead+p('Выполнил: Автор')+p('Руководитель: Проверяющий')+p('НЕ УБИРАТЬ результаты измерения.')+city+hard+intro,false,'результаты измерения'],

        ['direct-page-before',lead+sign('Автор','Проверяющий')+city+'<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>Введение</w:t></w:r></w:p>'+p('НЕ УДАЛЯТЬ: первая строка текста.'),true,''],
        ['no-break',lead+sign('Автор','Проверяющий')+city+intro,false,''],
        ['soft-break',lead+sign('Автор','Проверяющий')+city+soft+intro,false,''],
        ['data-table',lead+sign('Автор','Проверяющий',p('Число экспериментов: 48'))+city+hard+intro,false,'Число экспериментов: 48'],
        ['body-at-bottom',lead+sign('Автор','Проверяющий')+p('Это короткий абзац с частью работы.',true)+city+hard+intro,false,'короткий абзац'],
        ['body-after-break',lead+sign('Автор','Проверяющий')+city+hard+p('Строка между разрывом и первым заголовком.')+intro,true,'Строка между разрывом'],
        ['no-reviewer',lead+sign('Автор','').replace('Проверил: ','')+city+hard+intro,false,''],
        ['picture-equation',lead+sign('Автор','Проверяющий','<w:p><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x</m:t></m:r></m:oMath></w:p>')+city+hard+intro,false,'']
      ];
      const result=[];
      for(const [name,xml,replace,preserve] of cases){
        const src=await StoTools.docxFromBody(xml);
        const f=await Formatter.formatDocx(await src.arrayBuffer(),{titleXml:p('НОВЫЙ ТИТУЛ')});
        const [main]=await Formatter.unzip(await f.blob.arrayBuffer(),'word/document.xml');
        const doc=new DOMParser().parseFromString(new TextDecoder().decode(main.data),'application/xml');
        const text=[...doc.getElementsByTagNameNS(W,'t')].map(n=>n.textContent).join(' ');
        result.push({name,replace,preserve,text,title:f.stats.title,covers:doc.getElementsByTagNameNS(W,'tbl').length});
      }
      return result;
    });
    for(const {name,replace,preserve,text,title,covers} of findings){
      assert.ok(text.includes('НЕ УДАЛЯТЬ: первая строка текста.'),name+' body present');
      assert.equal(text.includes('Учебная лаборатория вычислительных систем'),!replace,name+' original cover');
      assert.equal(covers,replace||name.startsWith('paragraph-signoff')?0:1,name+' metadata/data table');
      if(replace)assert.equal(title,'replaced',name);
      if(preserve)assert.ok(text.replace(/\s+/g, " ").toLowerCase().includes(preserve.toLowerCase()),name+' ambiguous contents retained: '+text);
    }
    const reopened=await page.evaluate(async()=>{
      const title=StoTools.titleXml({type:'prakt',num:'7',topic:'Сравнение времени обработки файлов',group:'ТЕСТ-01',
        student:'Студент Н. Н.',teacher:'Преподаватель Н. Н.',year:'2026'});
      return Formatter.readTitle(await (await StoTools.docxFromBody(title)).arrayBuffer());
    });
    assert.equal(reopened.group,'ТЕСТ-01','group survives reopening a generated title');
    assert.equal(reopened.teacher,'Преподаватель Н. Н.','a surname equal to a role is not discarded or duplicated');
    assert.equal(reopened.student,'Студент Н. Н.','an author name equal to a role is not discarded');
    assert.equal(reopened.topic,'Сравнение времени обработки файлов');
    console.log(findings.length+' cover boundary regressions plus generated-title metadata round-trip');
    if(process.env.STO_COVER_DOCX){
      const file=await fs.readFile(process.env.STO_COVER_DOCX);
      await page.locator('#stoFile').setInputFiles({name:'СТО_сложная_работа_исходник.docx',mimeType:MIME,buffer:file});
      await page.locator('#stoKind').waitFor();
      if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
      await page.locator('#stoGo').click();
      await page.locator('#stoReady .sto-summary').waitFor();
      const out=await page.evaluate(async()=>Array.from(new Uint8Array(await STO.last.blob.arrayBuffer())));
      if(process.env.STO_COVER_OUTPUT)await fs.writeFile(process.env.STO_COVER_OUTPUT,Buffer.from(out));
      const checked=await page.evaluate(async()=>{
        const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
        const [main]=await Formatter.unzip(await STO.last.blob.arrayBuffer(),'word/document.xml');
        const doc=new DOMParser().parseFromString(new TextDecoder().decode(main.data),'application/xml');
        const texts=[...doc.getElementsByTagNameNS(W,'t')].map(n=>n.textContent);
        return {old:texts.includes('Учебная лаборатория вычислительных систем'),topic:document.getElementById('tTopic').value,group:document.getElementById('tGroup').value,rows:texts.filter(s=>/^(004|016|064|128)-\d{2}$/.test(s)).length,end:texts.includes('КОНЕЦ ДОКУМЕНТА')};
      });
      assert.deepEqual(checked,{old:false,topic:'Сравнение времени обработки файлов',group:'ТЕСТ-01',rows:48,end:true});
      console.log('Exact 48-row DOCX, real mobile UI: one cover and all data preserved');
    }
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;});
