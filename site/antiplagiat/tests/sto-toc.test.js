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
  if(result.fixture && process.env.STO_TOC_OUTPUT)await fs.writeFile(process.env.STO_TOC_OUTPUT,Buffer.from(result.fixture.bytes));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;})
