'use strict';
// Deterministic corpus: different work types, useful/ambiguous clues, and messy Word layout.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');
const root=process.env.STO_TEST_SITE || path.resolve(__dirname,'../..');
const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'};
const named=[
  ['kursovaya','Курсовая работа','Курсовая'],
  ['kproekt','Курсовой проект','Курсовой проект'],
  ['laba','Лабораторная работа № 4','ЛР4'],
  ['prakt','Практическая работа № 8','ПР8'],
  ['referat','Реферат','Реферат'],
  ['esse','Эссе','Эссе'],
  ['kontrol','Контрольная работа № 2','КР2'],
  ['rgr','Расчётно-графическая работа','РГР'],
  ['doklad','Доклад','Доклад'],
  ['praktika','Отчёт о прохождении практики','Отчёт о практике'],
  ['nir','Отчёт о научно-исследовательской работе','НИР'],
  ['vkr','Выпускная квалификационная работа','ВКР'],
  ['specialist','Дипломный проект','Дипломный проект'],
  ['magistr','Магистерская диссертация','Магистерская диссертация'],
  ['tezisy','Тезисы','Тезисы'],
];
const layouts=['no-styles','wrong-font','table-caption','math','split-runs','many-headings'];
(async()=>{
  const server=http.createServer(async(req,res)=>{
    try{
      const u=new URL(req.url,'http://127.0.0.1');
      if(req.method!=='GET') throw new Error('not a read');
      let f=path.resolve(root,'.'+decodeURIComponent(u.pathname));
      if(!f.startsWith(root+path.sep))throw new Error('outside site');
      if((await fs.stat(f)).isDirectory())f=path.join(f,'index.html');
      res.setHeader('content-type',types[path.extname(f)]||'application/octet-stream');
      res.end(await fs.readFile(f));
    } catch {res.statusCode=404;res.end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    const origin='http://127.0.0.1:'+server.address().port;
    const c=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',acceptDownloads:true});
    await c.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await c.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto(origin+'/antiplagiat/#sto');
    const result=await p.evaluate(async ({named,layouts})=>{
      const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const parser=new DOMParser(),dec=new TextDecoder(),bad=[],report={cases:0,types:0,valid:0,manuscript:0,tables:0,math:0,pagination:0,styles:0};
      const e=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
      const para=(s,opt='')=>'<w:p>'+opt+'<w:r><w:t>'+e(s)+'</w:t></w:r></w:p>';
      const build=async body=>(await StoTools.docxFromBody(body)).arrayBuffer();
      const guess=async(buf,name)=>{
        const title=await Formatter.readTitle(buf);
        return byFileName(await WorkKinds.guessDetailed(buf,title?.found&&(title.type||title.workKind)),name);
      };
      for(const [kind,title,filename] of named) for(const [i,layout] of layouts.entries()){
        const id='CONTROL'+kind.toUpperCase()+i;
        const table='<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid><w:tr>'+
          '<w:tc>'+para('Ячейка '+id)+'</w:tc><w:tc>'+para('Сравнение')+'</w:tc></w:tr></w:tbl>';
        const formula='<w:p><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x+7=12</m:t></m:r></m:oMath></w:p>';
        const split='<w:p><w:r><w:t>Строка'+id.slice(0,7)+'</w:t></w:r><w:r><w:t>'+id.slice(7)+'</w:t></w:r></w:p>';
        const odd='<w:pPr><w:spacing w:line="180" w:after="800"/><w:jc w:val="right"/></w:pPr>';
        const plain=para('Авторский абзац '+id+' сохраняется при оформлении.');
        const body=(i===1 || i===3 ? '' : para(title))+para('Введение')+(i===1?para(id,odd):plain)+
          (i===2?table+para('Таблица 1 - Контрольные параметры'):i===3?formula:i===4?split:i===5?para('1 Основная часть')+para('1.1 Первый подраздел')+para('1.2 Второй подраздел'):'')+
          para('Заключение')+para('Результаты измерения приведены без изменения значений.');
        let buf=await build(body);
        if(i===0){
          const files=await Formatter.unzip(buf);
          buf=await (await Formatter.zipFiles(files.filter(x=>x.name!=='word/styles.xml'))).arrayBuffer();
        }
        report.cases++;
        try{
          const g=await guess(buf, (i===1 || i===3 ? filename : 'документ')+(i===3?'.PDF':'.docx'));
          if(g.kind===kind)report.types++;else bad.push([kind,layout,'kind',g.kind,g.why]);
          const formatted=await Formatter.formatDocx(buf,{profile:'safu',toc:WorkKinds.KINDS[kind].toc});
          const files=await Formatter.unzip(await formatted.blob.arrayBuffer());
          const get=name=>dec.decode(files.find(x=>x.name===name)?.data);
          const doc=parser.parseFromString(get('word/document.xml'),'application/xml');
          if(!doc.querySelector('parsererror')) report.valid++; else bad.push([kind,layout,'XML']);
          const body=doc.getElementsByTagNameNS(W,'body')[0];
          if(body?.textContent.includes(id))report.manuscript++;else bad.push([kind,layout,'lost original text']);
          if(files.some(x=>x.name==='word/styles.xml'))report.styles++;else bad.push([kind,layout,'missing styles']);
          const mar=[...doc.getElementsByTagNameNS(W,'pgMar')].pop(), expected=[1417,850,1134,1134];
          if(mar&&['left','right','top','bottom'].every((k,j)=>Math.abs(+mar.getAttributeNS(W,k)-expected[j])<=1))report.pagination++;
          else bad.push([kind,layout,'wrong margins']);
          if(i===2){
            const tab=doc.getElementsByTagNameNS(W,'tbl')[0];
            if(tab?.textContent.includes('Ячейка '+id)&&tab.previousElementSibling?.textContent.includes('Таблица 1'))report.tables++;
            else bad.push([kind,layout,'lost table or wrong caption']);
          }
          if(i===3){
            const math=doc.getElementsByTagNameNS('http://schemas.openxmlformats.org/officeDocument/2006/math','oMath')[0];
            if(math?.textContent==='x+7=12')report.math++;else bad.push([kind,layout,'lost formula']);
          }
        }catch(e){ bad.push([kind,layout,e.message]); }
      }
      // Corrupt-looking, valid documents: do not confuse a section title with a task,
      // and do not move text out of a hyperlink or delete reference-only paragraphs.
      const dirty=para('Введение')+para('Здесь описан порядок обработки документов.')+
        para('1. ход работы')+para('Испытания прошли в одинаковых условиях.')+
        para('2. результаты')+para('Замеренное значение составило 11 секунд.')+
        para('Пункты для обсуждения:')+para('3. обсуждение')+
        para('4. сверить параметры')+
        '<w:p><w:r><w:footnoteReference w:id="3"/></w:r></w:p>'+
        '<w:p><w:commentRangeStart w:id="4"/><w:commentRangeEnd w:id="4"/><w:r><w:commentReference w:id="4"/></w:r></w:p>'+
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>5. Документация </w:t></w:r>'+
        '<w:hyperlink w:anchor="LinkTarget"><w:r><w:t>проекта</w:t></w:r></w:hyperlink></w:p>'+
        '<w:p><w:bookmarkStart w:id="7" w:name="LinkTarget"/><w:r><w:t>Описание проекта.</w:t></w:r><w:bookmarkEnd w:id="7"/></w:p>'+
        '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'.repeat(2)+
        para('Этот текст начинается после одного намеренного переноса.');
      const dirtyPackage=await Formatter.unzip(await build(dirty));
      const setPart=(name,xml)=>{
        let existing=dirtyPackage.find(x=>x.name===name);
        const data=new TextEncoder().encode(xml);
        if(existing) existing.data=data;
        else dirtyPackage.push({name,data});
      };
      for(const [name,id,xml] of [
        ['footnotes',3,`<w:footnotes xmlns:w="${W}"><w:footnote w:id="3">${para('Текст сноски.')}</w:footnote></w:footnotes>`],
        ['comments',4,`<w:comments xmlns:w="${W}"><w:comment w:id="4" w:author="Тест">${para('Текст комментария.')}</w:comment></w:comments>`],
      ]){
        const p='word/'+name+'.xml';
        setPart(p,xml);
        const ct='[Content_Types].xml', rel='word/_rels/document.xml.rels';
        setPart(ct,dec.decode(dirtyPackage.find(x=>x.name===ct).data).replace('</Types>',
          `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${name}+xml"/></Types>`));
        setPart(rel,dec.decode(dirtyPackage.find(x=>x.name===rel).data).replace('</Relationships>',
          `<Relationship Id="Test${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${name}" Target="${name}.xml"/></Relationships>`));
      }
      const dirtyResult=await Formatter.formatDocx(await (await Formatter.zipFiles(dirtyPackage)).arrayBuffer(),{profile:'safu',toc:false});
      const dirtyFiles=await Formatter.unzip(await dirtyResult.blob.arrayBuffer());
      const dirtyDoc=parser.parseFromString(dec.decode(dirtyFiles.find(x=>x.name==='word/document.xml').data),'application/xml');
      const dirtyParas=[...dirtyDoc.getElementsByTagNameNS(W,'p')];
      const lookup=t=>dirtyParas.find(x=>x.textContent===t), style=p=>p?.getElementsByTagNameNS(W,'pStyle')[0]?.getAttributeNS(W,'val')||'';
      if(!['1 Ход работы','2 Результаты'].every(t=>/^Heading/i.test(style(lookup(t)))))bad.push(['lowercase headings','not recovered']);
      if(!['3. обсуждение','4. сверить параметры'].every(t=>lookup(t)&&!/^Heading/i.test(style(lookup(t)))))bad.push(['numbered prose','reclassified or changed']);
      if(dirtyDoc.getElementsByTagNameNS(W,'hyperlink')[0]?.textContent!=='проекта')bad.push(['heading hyperlink','anchor span lost']);
      if(dirtyDoc.getElementsByTagNameNS(W,'footnoteReference').length!==1 ||
         dirtyDoc.getElementsByTagNameNS(W,'commentReference').length!==1 ||
         !dirtyFiles.some(x=>x.name==='word/comments.xml' && dec.decode(x.data).includes('Текст комментария.')))
         bad.push(['footnotes/comments','reference or text lost']);
      if([...dirtyDoc.getElementsByTagNameNS(W,'br')].filter(x=>x.getAttributeNS(W,'type')==='page').length!==1)
         bad.push(['duplicate page breaks','one manual break should survive']);
      const titled=await Formatter.formatDocx(await build(para('Курсовая работа')+
        para('Тема: Измерение длины условной волны')+para('Введение')+
        para('Первое содержательное предложение остаётся в документе.')),{
        profile:'safu',toc:true,titleXml:StoTools.titleXml({
          type:'kursovaya',topic:'Измерение длины условной волны',student:'Иванов Иван Иванович',year:'2026',
        }),
      });
      const titledFiles=await Formatter.unzip(await titled.blob.arrayBuffer());
      const titledDoc=parser.parseFromString(dec.decode(titledFiles.find(x=>x.name==='word/document.xml').data),'application/xml');
      const titledP=[...titledDoc.getElementsByTagNameNS(W,'p')].map(p=>p.textContent);
      if(titledP.some(s=>/^Тема: Измерение|^Курсовая работа$/u.test(s)) ||
         !titledP.some(s=>s.includes('Первое содержательное предложение')))
         bad.push(['labelled topic and generated cover','duplicate header or lost content']);
      const ambiguous=[];
      for(const [name,body] of [
        ['работа.docx',para('Инженерный анализ данных без признаков вида.')],
        ['Реферат-Эссе.docx',para('Инженерный анализ данных без признаков вида.')],
        ['работа.docx',para('Цель работы')+para('Ход работы')+para('Результаты измерений')+para('Контрольные вопросы')],
        ['работа.docx',para('Введение')+para('Цель исследования: разобрать материалы.')+para('Лабораторная работа')+para('Этот раздел описывает только один пример.')],
        ['мегаэссеизация.docx',para('Инженерный анализ данных без признаков вида.')]
      ]){
        const g=await guess(await build(body),name);
        ambiguous.push([name,g.kind,g.conf,g.why]);
      }
      const plainReport=await Formatter.readTitle(await build(para('ОТЧЁТ')+para('Тема: Измерение времени')+para('Выполнил: Иванов Иван Иванович')));
      const practiceReport=await Formatter.readTitle(await build(para('ОТЧЁТ')+para('о прохождении производственной практики')+para('Выполнил: Иванов Иван Иванович')));
      if(plainReport?.type==='praktika'||practiceReport?.type!=='praktika')bad.push(['generic reports','incorrect practice inference']);
      const content='<w:p><w:r><w:t>Арктический анализ без очевидного вида работы. Данные не должны пропасть после оформления.</w:t></w:r></w:p>';
      const file=Array.from(new Uint8Array(await build(content)));
      const cover=Array.from(new Uint8Array(await build(para('Министерство науки и высшего образования Российской Федерации')+
        para('Северный (Арктический) федеральный университет')+para('КУРСОВАЯ РАБОТА')+para('На тему: Свойства арктических данных')+
        para('Выполнил: Иванов Иван Иванович')+para('Архангельск 2026')+para('Введение')+content)));
      const coverType={type:'referat',topic:'Сверка границ страниц',student:'Иванов Иван Иванович',year:'2026'};
      const unknownToc=para('Оглавление с пометками проверяющего')+para('Введение.......... 3 (сверить)')+
        para('Введение')+para('Авторское введение должно сохраниться отдельно от титула.')+para('Заключение')+para('Данные проверены.');
      const splitCover=await Formatter.formatDocx(await build(unknownToc),{profile:'safu',toc:false,titleXml:StoTools.titleXml(coverType)});
      const parts2=await Formatter.unzip(await splitCover.blob.arrayBuffer());
      const doc2=parser.parseFromString(dec.decode(parts2.find(e=>e.name==='word/document.xml').data),'application/xml');
      const paras=[...doc2.getElementsByTagNameNS(W,'p')];
      const normalized=x=>x.replace(/\s+/gu,' ').toLowerCase();
      const first=paras.find(x=>normalized(x.textContent).includes('оглавление с пометками'));
      const prev=first?.previousElementSibling;
      const separated=first?.getElementsByTagNameNS(W,'pageBreakBefore').length ||
        prev?.getElementsByTagNameNS(W,'sectPr').length ||
        [...(prev?.getElementsByTagNameNS(W,'br')||[])].some(e=>e.getAttributeNS(W,'type')==='page');
      if(!separated || !normalized(doc2.documentElement.textContent).includes('авторское введение должно сохраниться'))
        bad.push(['Отдельный титул с нестандартным оглавлением','потерян разрыв или исходный текст']);
      return {report,bad,ambiguous,file,cover};
    },{named,layouts});
    console.log(JSON.stringify({report:result.report,bad:result.bad,ambiguity:result.ambiguous},null,2));
    const formatButton=p.locator('#stoGo');
    const load=async(selector,name,data)=>p.locator(selector).setInputFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from(data)});
    const issues=[];
    const ui=async(name,fn)=>{try {await fn();console.log('✓ '+name);}catch(e){console.error('✗ '+name+': '+e.message);issues.push(name);}};
    await ui('upload dock offers a kind without starting formatting',async()=>{
      await load('#dockFile','Неясный документ.docx',result.file);
      await p.locator('#modes [data-mode="sto"]').click();
      await p.locator('#stoKind').waitFor();
      assert.equal(await p.locator('#kConfirm').isVisible(),true);
      assert.equal(await formatButton.isDisabled(),true);
      assert.equal(await p.locator('#stoDl').count(),0);
    });
    await ui('select a different type, then format; a later change invalidates stale export',async()=>{
      await p.locator('#kChips [data-kind=esse]').click();
      assert.match(await p.locator('#kFound').innerText(),/выбрано вручную/);
      assert.equal(await formatButton.isEnabled(),true);
      await p.evaluate(()=>{PAY.on=false;});
      await formatButton.click();
      await p.locator('#stoDl').waitFor();
      await p.waitForFunction(()=>!document.querySelector('#stoGo').disabled);
      assert.equal(await p.locator('#stoSetup').isHidden(),true);
      await p.locator('#stoEditSetup').click();
      await p.locator('#kChips [data-kind=referat]').click();
      assert.equal(await p.locator('#stoDl').count(),0);
    });
    await ui('a manual correction controls the generated cover, not the old cover type',async()=>{
      await load('#stoFile','Неверное имя эссе.docx',result.cover);
      await p.waitForFunction(()=>/Курсовая работа/i.test(document.querySelector('#kFound').textContent));
      await p.locator('#kChange').click();
      await p.locator('#kChips [data-kind=esse]').click();
      assert.equal(await p.locator('#tType').inputValue(),'esse');
      await formatButton.click();
      await p.locator('#stoDl').waitFor();
      const [dl]=await Promise.all([p.waitForEvent('download'),p.locator('#stoDl').click()]);
      const data=Array.from(await fs.readFile(await dl.path()));
      const doc=await p.evaluate(async bytes=>{
        const parts=await Formatter.unzip(new Uint8Array(bytes).buffer);
        return new TextDecoder().decode(parts.find(x=>x.name==='word/document.xml').data);
      },data);
      assert.match(doc,/ЭССЕ/);
      assert.match(doc,/Данные не должны пропасть/);
    });
    assert.deepEqual(errors,[]);
    const wrong=result.ambiguous.filter(([, ,confidence])=>confidence>=.85);
    assert.deepEqual({corpus:result.bad,wrong,ui:issues},{corpus:[],wrong:[],ui:[]});
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;});
