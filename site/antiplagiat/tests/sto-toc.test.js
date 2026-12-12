const assert=require('node:assert/strict'),fs=require('node:fs/promises'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright');
const site=process.env.STO_TEST_SITE||path.resolve(__dirname,'..','..');
(async()=>{
 const server=http.createServer(async(req,res)=>{try {const name=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);const p=path.resolve(site,'.'+name,name.endsWith('/')?'index.html':'');if(req.method!=='GET'||!p.startsWith(site+path.sep))throw Error();res.setHeader('content-type',p.endsWith('.html')?'text/html':'text/javascript');res.end(await fs.readFile(p));}catch{res.statusCode=404;res.end();}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try {
  browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
  const base='http://127.0.0.1:'+server.address().port;
  const page=await browser.newPage();
  await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
  await page.goto(base+'/antiplagiat/');
  const fixture=process.env.STO_TOC_DOCX?Array.from(await fs.readFile(process.env.STO_TOC_DOCX)):[];
  const result=await page.evaluate(async fixture=>{
   const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
   const p=m=>'<w:p>'+m+'</w:p>', run=t=>'<w:r><w:t>'+t+'</w:t></w:r>', text=t=>p(run(t));
   const field=t=>'<w:r><w:fldChar w:fldCharType="'+t+'"/></w:r>', code=t=>'<w:r><w:instrText xml:space="preserve">'+t+'</w:instrText></w:r>';
   const before='<w:pPr><w:pageBreakBefore/><w:outlineLvl w:val="0"/></w:pPr>';
   const row=t=>p(before+'<w:hyperlink w:anchor="mark">'+run(t)+'</w:hyperlink>');
   const heading=text('Содержание'), body=text('Введение')+text('This is a body sentence, definitely not a table of contents entry.')+text('Заключение')+text('Done.');
   const labels=['Введение','1 Методика','2 Результаты','Заключение','Приложение А'];
   const rows=labels.map(row).join('');
   const complex=p(field('begin')+code(' TO')+code('C \\o "1-3" ')+field('separate'))+rows+p(field('begin')+code(' PAGEREF mark ')+field('separate')+run('42')+field('end'))+p(field('end'));
   const simple=p(before+'<w:fldSimple w:instr=" toc \\o &quot;1-3&quot; ">'+run('1 Методика')+'</w:fldSimple>');
   const gallery='<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent>'+heading+rows+'</w:sdtContent></w:sdt>';
   const malformed=p(field('begin')+code(' TOC ')+field('separate'))+row('1 Методика')+p(field('begin')+code(' PAGE ')+field('separate')+run('1')+field('end'));
   const recovered=p(field('begin')+code(' TOC ')+field('separate'))+rows+
     p('<w:bookmarkStart w:id="42" w:name="mark"/>'+run('Введение')+'<w:bookmarkEnd w:id="42"/>')+
     text('An ordinary body paragraph immediately after the bookmarked heading.')+text('Заключение')+text('Done.');
   const uncached=p(field('begin')+code(' TOC ')+field('end'));
   const negative=p('<w:fldSimple w:instr=" REF TOC ">'+run('1 Методика')+'</w:fldSimple>');
   const cases={complex:heading+complex+body, simple:heading+simple+body, gallery:gallery+body, malformed:heading+malformed+body,uncached:heading+uncached+body,recovered:heading+recovered,negative:negative+body,untitled:complex+body};
   const items={};
   if(fixture.length)items.fixture=new Uint8Array(fixture).buffer;
   for(const [name,markup] of Object.entries(cases))items[name]=await (await StoTools.docxFromBody(markup)).arrayBuffer();
   const info={};
   for(const [name,buf] of Object.entries(items)){
    const out=await Formatter.formatDocx(buf,{toc:name!=='negative'});
    const bytes=await out.blob.arrayBuffer();
    const [main]=await Formatter.unzip(bytes,'word/document.xml');
    const xml=new DOMParser().parseFromString(new TextDecoder().decode(main.data),'application/xml');
    const attr=(p,n)=>p.getAttributeNS(W,n);
    const paras=[...xml.getElementsByTagNameNS(W,'p')].map(p=>({text:[...p.getElementsByTagNameNS(W,'t')].map(x=>x.textContent).join(''),before:!!p.getElementsByTagNameNS(W,'pageBreakBefore').length, outline:[...p.getElementsByTagNameNS(W,'outlineLvl')].map(x=>attr(x,'val')),links:p.getElementsByTagNameNS(W,'hyperlink').length, fields:[...p.getElementsByTagNameNS(W,'fldChar')].map(x=>attr(x,'fldCharType'))}));
    info[name]={paras,bytes:name==='fixture'?[...new Uint8Array(bytes)]:null,stats:out.stats};
   }
   return info;
  },fixture);
  for(const name of ['complex','simple','gallery','untitled','recovered','fixture']){
   if(!result[name])continue;
   const {paras}=result[name];const method=paras.find(p=>p.text.includes('Методика'));
   assert.ok(method,name+' existing TOC result retained');
   assert.equal(method.before,false,name+' no page break on cached heading');
   assert.deepEqual(method.outline,[],name+' no outline level on cached heading');
   const last=paras.filter(p=>/^Заключение$/i.test(p.text)).at(-1);assert.ok(last.before,name+' real structural heading still starts on new page');
   if(['complex','fixture','gallery','untitled','recovered'].includes(name))assert.ok(method.links,name+' link retained');
   if(['complex','fixture','untitled','recovered'].includes(name)){
    const fields=paras.flatMap(p=>p.fields);
    for(const marker of ['begin','separate','end'])assert.ok(fields.includes(marker),name+' retains '+marker);
   }
   if(name==='recovered'){
    assert.equal(result[name].stats.tocFieldRepaired,1);
    assert.equal(paras.filter(p=>p.links).length,5,'cache not duplicated');
   }
   console.log(name,'passed');
  }
  for(const name of ['malformed','uncached','negative']){
   const {paras}=result[name];
   assert.ok(paras.filter(p=>/^Заключение$/i.test(p.text)).at(-1).before,name+' later heading preserved');
   assert.equal(result[name].stats.tocFieldRepaired,undefined);
   if(name==='uncached')assert.deepEqual(paras.flatMap(p=>p.fields),['begin','end'],'original field only');
   assert.equal(paras.filter(p=>p.links).length,name==='malformed'?1:0,'no duplicate links');
   console.log(name,'passed');
  }
  // Drive the mobile entry point against a document that has no TOC. Check the
  // downloaded Word package rather than a preview DOM or generated filename.
  await page.setViewportSize({width:390,height:844});
  const nativeCases=await page.evaluate(async()=>{
    const p=(s,pr='')=>'<w:p>'+(pr?'<w:pPr>'+pr+'</w:pPr>':'')+'<w:r><w:t>'+s+'</w:t></w:r></w:p>';
    const bm=(title,name,id)=>'<w:p><w:bookmarkStart w:name="'+name+'" w:id="'+id+'"/><w:r><w:t>'+title+'</w:t></w:r><w:bookmarkEnd w:id="'+id+'"/></w:p>';
    const link=(title,name,tail='')=>'<w:p><w:hyperlink w:anchor="'+name+'"><w:r><w:t>'+title+'</w:t></w:r>'+tail+'</w:hyperlink></w:p>';
    const f=t=>'<w:r><w:fldChar w:fldCharType="'+t+'"/></w:r>';
    const i=s=>'<w:r><w:instrText xml:space="preserve"> '+s+' </w:instrText></w:r>';
    const number=(name,value)=>'<w:r><w:tab/></w:r>'+f('begin')+i('PAGEREF '+name+' \\h')+f('separate')+'<w:r><w:t>'+value+'</w:t></w:r>'+f('end');
    const br='<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    const wrap=s=>'<w:p>'+s+'</w:p>';
    const payload='Тело раздела с подробным описанием эксперимента. Последний маркер.';
    const body=bm('Введение','IntroMark',9)+p(payload)+p('1 Методика','<w:outlineLvl w:val="0"/>')+p(payload)+
      p('1.1 Замеры','<w:outlineLvl w:val="1"/>')+p(payload)+p('Заключение')+p(payload);
    const cached=switches=>p('Оглавление')+wrap(f('begin')+i('TOC \\o "1-3" \\h '+switches)+f('separate'))+
      link('Введение','IntroMark')+link('1 Методика','Chapter_1',number('Chapter_1','27'))+
      link('Тест несуществующей закладки','NeverCreated')+wrap(f('end'))+
      bm('Введение','IntroMark',9)+p(payload)+bm('1 Методика','Chapter_1',1)+p(payload)+p('Заключение')+p(payload);
    const fixtures={
      generated:p('Тестовый отчёт')+br+body,
      cached:cached(''),
      simplePage:cached('').replace(number('Chapter_1','27')+'</w:hyperlink>','</w:hyperlink><w:r><w:tab/></w:r><w:fldSimple w:instr=" PAGEREF Chapter_1 \\h "><w:r><w:t>27</w:t></w:r></w:fldSimple>'),
      omitted:cached('\\n "1-1"'),
      custom:cached('\\p " · "'),
      // Two appearances of the same name must not be trusted as one target.
      ambiguous:cached('').replace(p('Заключение'),bm('Заключение','IntroMark',42))
    };
    return Object.fromEntries(await Promise.all(Object.entries(fixtures).map(async([name,xml])=>
      [name,[...new Uint8Array(await (await StoTools.docxFromBody(xml)).arrayBuffer())]])));
  });
  const docInfo=async bytes=>await page.evaluate(async bytes=>{
    const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const zip=await Formatter.unzip(new Uint8Array(bytes).buffer);
    const xml=(n)=>new DOMParser().parseFromString(new TextDecoder().decode(zip.find(z=>z.name===n).data),'application/xml');
    const doc=xml('word/document.xml'), settings=xml('word/settings.xml');
    const ns=(n,tag)=>[...n.getElementsByTagNameNS(W,tag)];
    const attr=(n,k)=>n.getAttributeNS(W,k);
    const plain=n=>ns(n,'t').map(t=>t.textContent).join('');
    return {
      markers:ns(doc,'bookmarkStart').map(b=>({name:attr(b,'name'),id:attr(b,'id'),title:plain(b.parentNode)})),
      endIds:ns(doc,'bookmarkEnd').map(b=>attr(b,'id')),
      toc:ns(doc,'instrText').filter(n=>/^\s*TOC\b/i.test(n.textContent)).map(n=>n.textContent),
      refresh:ns(settings,'updateFields').map(n=>attr(n,'val')),
      simple:ns(doc,'fldSimple').map(n=>({cmd:attr(n,'instr')?.trim(),text:plain(n),dirty:attr(n,'dirty')})),
      links:ns(doc,'hyperlink').map(n=>({
        name:attr(n,'anchor'),text:plain(n),
        cmd:ns(n,'instrText').map(e=>e.textContent.trim()),dirty:ns(n,'fldChar').map(e=>attr(e,'dirty')),
        steps:ns(n,'fldChar').map(e=>attr(e,'fldCharType')),
        tab:ns(n,'tab').length,
        leader:ns(n.parentNode,'tab').find(e=>attr(e,'leader')==='dot')?.getAttributeNS(W,'pos')||null,
        indent:ns(n.parentNode,'ind').map(e=>attr(e,'left'))[0]||null
      }))
    };
  },[...bytes]);
  const download=async(buffer,name)=>{
    await page.locator('#stoFile').setInputFiles({name,buffer,mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
    await page.locator('#stoKind').waitFor();
    if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
    if(!await page.locator('#stoToc').isChecked()){
      const box=page.locator('details.sto-more');
      if(await box.getAttribute('open')===null)await box.locator('summary').click();
      await box.locator('label').filter({has:page.locator('#stoToc')}).click();
    }
    await page.locator('#stoGo').click();
    await page.locator('#stoReady .sto-summary').waitFor();
    const pending=page.waitForEvent('download');
    await page.locator('#stoDl').click();
    const file=await pending;
    return fs.readFile(await file.path());
  };
  const rendered=await download(Buffer.from(nativeCases.generated),'Практическая работа № 8.docx');
  const native=await docInfo(rendered);
  assert.equal(native.toc.length,1);
  assert.match(native.toc[0],/\\h/);
  assert.deepEqual(native.refresh,['true']);
  assert.deepEqual(native.links.map(x=>x.text),['Введение','1 Методика','1.1 Замеры','Заключение']);
  assert.equal(native.links[0].name,'IntroMark','reuse paired existing user bookmark');
  const widths=new Set();
  for(const entry of native.links){
    assert.equal(native.markers.filter(x=>x.name===entry.name&&x.title===entry.text).length,1);
    const {id}=native.markers.find(x=>x.name===entry.name);
    assert.equal(native.endIds.filter(x=>x===id).length,1,'paired bookmark '+entry.name);
    assert.deepEqual(entry.cmd,['PAGEREF '+entry.name+' \\h']);
    assert.deepEqual(entry.steps,['begin','separate','end']);
    assert.deepEqual(entry.dirty,['true',null,null]);
    assert.equal(entry.tab,1);
    widths.add(entry.leader);
  }
  assert.deepEqual([...widths],['9639'],'right tab follows actual A4 margins');
  assert.ok(+native.links[2].indent>+native.links[1].indent);
  const reopened=await docInfo(await download(rendered,'Повторное оформление.docx'));
  assert.deepEqual(reopened,native,'formatting twice preserves the native TOC without duplicate fields or bookmarks');
  if(process.env.STO_NATIVE_TOC_OUTPUT)await fs.writeFile(process.env.STO_NATIVE_TOC_OUTPUT,rendered);
  console.log('native Word TOC: 4 linked headings, 4 refreshable PAGE REF fields, 0 fabricated numbers; browser download and repeat');

  const simpleDoc=await docInfo(await download(Buffer.from(nativeCases.simplePage),'Реферат с готовым оглавлением.docx'));
  assert.deepEqual(simpleDoc.simple,[{cmd:'PAGEREF Chapter_1 \\h',text:'',dirty:'true'}]);
  assert.match(await page.locator('#stoTocRefresh').innerText(),/Только номера страниц/);
  assert.equal(simpleDoc.links[1].name,'Chapter_1');
  for(const name of ['cached','omitted','custom','ambiguous']){
    const bytes=await page.evaluate(async b=>[...new Uint8Array(await (await Formatter.formatDocx(new Uint8Array(b).buffer)).blob.arrayBuffer())],nativeCases[name]);
    const snapshot=await docInfo(bytes);
    assert.equal(snapshot.toc.length,1);
    assert.deepEqual(snapshot.refresh,['true']);
    const [intro,chapter,broken]=snapshot.links;
    if(name==='cached'){
      assert.deepEqual(intro.cmd,['PAGEREF IntroMark \\h'],'adds a dynamic field to an exact existing link');
      assert.equal(intro.leader,'9639');
      assert.deepEqual(intro.steps,['begin','separate','end']);
    }else{
      assert.deepEqual(intro.cmd,[],'no guess for '+name);
      assert.equal(intro.tab,0);
    }
    assert.equal(intro.text,'Введение','never guess a cached page number');
    assert.equal(chapter.text,'1 Методика27','keep existing cached number');
    assert.deepEqual(chapter.cmd,['PAGEREF Chapter_1 \\h']);
    assert.equal(broken.name,'NeverCreated','an unresolved preexisting link is not rewritten to the wrong heading');
    assert.deepEqual(broken.cmd,[]);
    console.log('native TOC source preservation: '+name);
  }
  if(result.fixture && process.env.STO_TOC_OUTPUT)await fs.writeFile(process.env.STO_TOC_OUTPUT,Buffer.from(result.fixture.bytes));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;})
