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
        ['testing-laboratory',lead.replace('Учебная лаборатория вычислительных систем','Испытательная лаборатория синтетических макетов')+p('Выполнил: Автор',true)+p('Группа: МАКЕТ-07',true)+p('Проверил: Проверяющий',true)+city+hard+intro,true,''],
        ['testing-laboratory-body',lead.replace('Учебная лаборатория вычислительных систем','Испытательная лаборатория синтетических макетов')+p('Выполнил: Автор',true)+p('Проверил: Проверяющий',true)+p('Данные проб не удалять.',true)+city+hard+intro,false,'Данные проб не удалять.'],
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
      assert.equal(/Учебная лаборатория вычислительных систем|Испытательная лаборатория синтетических макетов/.test(text),!replace,name+' original cover');
      assert.equal(covers,replace||name.startsWith('paragraph-signoff')||name.startsWith('testing-laboratory')?0:1,name+' metadata/data table');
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
    const signing=await page.evaluate(()=>{
      const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      return ['Иванов И. И.','Преподаватель Н. Н.','Александровская-Воронцова А. В.'].map(teacher=>{
        const title=StoTools.titleXml({type:'prakt',teacher});
        const xml=new DOMParser().parseFromString('<test xmlns:w="'+W+'">'+title+'</test>','application/xml');
        const nodes=(n,tag)=>[...n.getElementsByTagNameNS(W,tag)];
        const last=nodes(xml,'tbl').at(-1);
        const cols=nodes(last,'gridCol').map(n=>Number(n.getAttributeNS(W,'w')));
        const signature=nodes(nodes(nodes(last,'tr')[0],'tc')[2],'t').map(n=>n.textContent).join('');
        return {cols,signature};
      });
    });
    assert.equal(signing[0].cols[2],2300,'short surname keeps the original signature cell width');
    assert.ok(signing[1].cols[2]>2300,'long surname gets a wider signature cell');
    for(const {cols,signature} of signing){
      assert.ok(cols.every(size=>size>0));
      assert.ok(cols.reduce((a,b)=>a+b,4536)<=9639,'signature table stays inside the page margins');
      assert.match(signature,/^[А-ЯЁ]\.\s[А-ЯЁ]\.\s[А-ЯЁ]/u);
    }
    assert.ok(signing[2].signature.endsWith('Александровская-Воронцова'),'hyphenated name kept intact');

    // Exercise the same failure class as the original 48-row report on every
    // run. Generate it here so CI never needs a private file or a binary asset.
    const expected={topic:'Сравнение времени обработки файлов',group:'ТЕСТ-01',
      student:'Студент Н. Н.',teacher:'Преподаватель Н. Н.'};
    const fixture=await page.evaluate(async data=>{
      const t=text=>'<w:r><w:t>'+text+'</w:t></w:r>';
      const p=(body,props='')=>'<w:p>'+(props?'<w:pPr>'+props+'</w:pPr>':'')+body+'</w:p>';
      const center='<w:jc w:val="center"/>';
      const line=(text,props='')=>p(t(text),props);
      const tc=body=>'<w:tc>'+body+'</w:tc>';
      const tr=(cells,props='')=>'<w:tr>'+(props?'<w:trPr>'+props+'</w:trPr>':'')+
        cells.map(tc).join('')+'</w:tr>';
      const tbl=rows=>'<w:tbl>'+rows+'</w:tbl>';
      const field=type=>'<w:r><w:fldChar w:fldCharType="'+type+'"/></w:r>';
      const instr=code=>'<w:r><w:instrText xml:space="preserve"> '+code+' </w:instrText></w:r>';
      const titles=['Введение','1 Методика','2 Результаты','3 Обсуждение','Заключение','Приложение А'];
      const toc=line('Содержание')+titles.map((title,i)=>p(
        (i===0?field('begin')+instr('TOC \\o "1-3" \\h')+field('separate'):'')+
        '<w:hyperlink w:anchor="sect'+i+'">'+t(title)+field('begin')+instr('PAGEREF sect'+i)+
        field('separate')+t(String(i+3))+field('end')+'</w:hyperlink>'+
        (i===titles.length-1?field('end'):''),'<w:pageBreakBefore/><w:outlineLvl w:val="0"/>')).join('');
      const cover=line('Учебная лаборатория вычислительных систем',center)+
        line('Практическая работа № 7',center)+line(data.topic,center)+
        tbl(tr([line('Выполнил: '+data.student)+line('Группа: '+data.group),line('Проверил: '+data.teacher)]))+
        line('Архангельск 2026',center)+p('<w:r><w:br w:type="page"/></w:r>');
      const table=tbl(tr(Array.from({length:8},(_,i)=>line('Колонка '+(i+1))),'<w:tblHeader/>')+
        Array.from({length:48},(_,i)=>tr([line('CASE-'+String(i+1).padStart(2,'0')),
          ...Array.from({length:7},(_,j)=>line(String((i+1)*100+j+1)))])).join(''));
      const sect=landscape=>p('','<w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="'+
        (landscape?'16838" w:h="11906" w:orient="landscape':'11906" w:h="16838')+'"/></w:sectPr>');
      const body=titles.map((title,i)=>p('<w:bookmarkStart w:id="'+i+'" w:name="sect'+i+'"/>'+
        t(title)+'<w:bookmarkEnd w:id="'+i+'"/>')+line('Проверочный абзац раздела '+(i+1)+'.')+
        (i===2?sect(false)+table+sect(true):'')).join('');
      return [...new Uint8Array(await (await StoTools.docxFromBody(cover+toc+body+line('КОНЕЦ ДОКУМЕНТА'))).arrayBuffer())];
    },expected);

    const format=async (name,buffer)=>{
      await page.locator('#stoFile').setInputFiles({name,mimeType:MIME,buffer});
      await page.locator('#stoKind').waitFor();
      if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
      const open=await page.evaluate(()=>Object.fromEntries(['topic','group','student','teacher'].map(k=>
        [k,document.getElementById('t'+k[0].toUpperCase()+k.slice(1)).value])));
      assert.deepEqual(open,expected,'title metadata populated from upload');
      await page.locator('#stoGo').click();
      await page.locator('#stoReady .sto-summary').waitFor();
      // This test uses the local no-payment path, never a production billing API.
      assert.equal(await page.evaluate(()=>payLocked('format',STO.source||STO.file)),false);
      const pending=page.waitForEvent('download');
      await page.locator('#stoDl').click();
      const download=await pending;
      const file=await download.path();
      return {name:download.suggestedFilename(),buffer:await fs.readFile(file)};
    };

    for(let i=0, input={name:'Практическая работа № 7.docx',buffer:Buffer.from(fixture)};i<2;i++){
      input=await format(input.name,input.buffer);
      assert.match(input.name,/\.docx$/i);
      const checked=await page.evaluate(async bytes=>{
        const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
        const [main]=await Formatter.unzip(new Uint8Array(bytes).buffer,'word/document.xml');
        const doc=new DOMParser().parseFromString(new TextDecoder().decode(main.data),'application/xml');
        const nodes=(n,tag)=>[...n.getElementsByTagNameNS(W,tag)];
        const val=(n,k)=>n.getAttributeNS(W,k);
        const text=n=>nodes(n,'t').map(t=>t.textContent).join('');
        const paras=nodes(doc,'p').map(text);
        const cached=nodes(doc,'p').filter(p=>nodes(p,'hyperlink').some(h=>/^sect\d+$/.test(val(h,'anchor'))));
        const repeaters=nodes(doc,'tr').filter(tr=>nodes(tr,'tblHeader').length);
        const rows=nodes(doc,'tr').map(tr=>nodes(tr,'tc').map(text)).filter(r=>/^CASE-\d{2}$/.test(r[0]));
        const cell=(n,prefix)=>paras.filter(p=>p.includes(prefix+n)).length;
        return {old:paras.includes('Учебная лаборатория вычислительных систем'),
          titles:paras.filter(p=>p.startsWith('МИНИСТЕРСТВО НАУКИ')).length,
          topics:cell('Сравнение времени обработки файлов','«'), ends:paras.filter(p=>p==='КОНЕЦ ДОКУМЕНТА').length,
          toc:paras.filter(p=>/^(?:содержание|оглавление)$/iu.test(p.trim())).length,
          tocFields:nodes(doc,'instrText').filter(n=>/^TOC\b/i.test(n.textContent.trim())).length,cached:cached.length,
          cacheBreaks:cached.filter(p=>nodes(p,'pageBreakBefore').length||nodes(p,'outlineLvl').length).length,
          directions:nodes(doc,'pgSz').map(n=>val(n,'orient')||'portrait'),
          repeats:repeaters.length,anchors:nodes(doc,'bookmarkStart').filter(n=>/^sect\d+$/.test(val(n,'name'))).length,rows};
      },[...input.buffer]);
      const {rows,directions,...structure}=checked;
      assert.deepEqual(structure,{old:false,titles:1,topics:1,ends:1,toc:1,tocFields:1,cached:6,cacheBreaks:0,repeats:1,anchors:6},'structure pass '+(i+1));
      assert.ok(directions.some((o,j)=>o==='landscape'&&directions[j-1]==='portrait'&&directions[j+1]==='portrait'),
        'portrait to landscape to portrait preserved');
      assert.deepEqual(rows,Array.from({length:48},(_,row)=>[
        'CASE-'+String(row+1).padStart(2,'0'),...Array.from({length:7},(_,col)=>String((row+1)*100+col+1))
      ]),'48 ordered rows and all 336 data cells survive pass '+(i+1));
    }
    console.log('48-row report: real browser download, reopen, second format and download; cover, TOC, page orientation and every table cell preserved');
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
