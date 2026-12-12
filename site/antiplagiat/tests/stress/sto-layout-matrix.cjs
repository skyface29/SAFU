'use strict';
// Local single-page test matrix for cover and TOC layout. No production traffic.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const {parseArgs}=require('node:util');
const {chromium}=require('playwright');
const {values}=parseArgs({options:{site:{type:'string'},out:{type:'string'},start:{type:'string'},count:{type:'string'},jobs:{type:'string'},fixture:{type:'string'},export:{type:'string'}}});
const site=path.resolve(values.site||path.join(__dirname,'../../..'));
const total=1200;
const start=Number(values.start||0), count=Number(values.count||total-start), jobs=Number(values.jobs||4);
assert.ok(Number.isInteger(start)&&Number.isInteger(count)&&start>=0&&count>0&&start+count<=total);
assert.ok(Number.isInteger(jobs)&&jobs>=1&&jobs<=12);
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'};
const plan=Array.from({length:count},(_,i)=>{
 const index=i+start,v=index%5, feature=Math.floor(index/5)%5,toc=Math.floor(index/25)%8,cover=Math.floor(index/200);
 return {index,v,feature,toc,cover};
});
async function check({test,fixture,exportDoc}){
 const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main', M='http://schemas.openxmlformats.org/officeDocument/2006/math';
 const D='http://schemas.openxmlformats.org/drawingml/2006/main';
 const WP='http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
 const P='http://schemas.openxmlformats.org/drawingml/2006/picture';
 const get=(el,ns,n)=>Array.from(el?.getElementsByTagNameNS(ns,n)||[]);
 const a=(el,n)=>el?.getAttributeNS(W,n);
 const children=(el,n)=>Array.from(el?.children||[]).filter(e=>e.namespaceURI===W&&e.localName===n);
 const one=(el,n)=>children(el,n)[0];
 const tnode=txt=>'<w:t xml:space="preserve">'+txt+'</w:t>';
 const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
 const run=(txt,style='')=>'<w:r>'+style+tnode(esc(txt))+'</w:r>';
 const p=(s='',props='',render=run)=>'<w:p>'+(props?'<w:pPr>'+props+'</w:pPr>':'')+render(s)+'</w:p>';
 const c=s=>p(s,'<w:jc w:val="center"/>');
 const id='LM'+String(test.index).padStart(4,'0');
 const O='OLD'+id, M1='MAIN'+id, M2='END'+id;
 const coverType=['new','safu','generic-table','generic-paras','prose-before-heading','academic-excerpt'][test.cover];
 const tocType=['none','complex','complex-split-instruction','complex-inner-field','complex-bookmarked','sdt','simple','complex-pageref'][test.toc];
 const featType=['paragraphs','tall-table','landscape','native-math','inline-photo'][test.feature];
 const variant=['practical-report','abstract-lab','essay','project','research'][test.v];
 const k=['prakt','laba','esse','kproekt','nir'][test.v];
 const work=['ПРАКТИЧЕСКАЯ РАБОТА № 7','ЛАБОРАТОРНАЯ РАБОТА № 4','ЭССЕ','КУРСОВОЙ ПРОЕКТ','ОТЧЁТ О НАУЧНО-ИССЛЕДОВАТЕЛЬСКОЙ РАБОТЕ'][test.v];
 const introHeading=['Введение','Введение','Введение','Введение','Введение'][test.v];
 const chapters=['1 Методика эксперимента','1 Теоретическая часть','1 Исходные данные','1 Техническое задание','1 Анализ наблюдений'];
 const chapter=chapters[test.v];
 const table=(rows,merge=false)=>'<w:tbl><w:tblPr/><w:tblGrid>'+rows[0].map(()=>'<w:gridCol w:w="1700"/>').join('')+'</w:tblGrid>'+
 rows.map((row,i)=>'<w:tr><w:trPr>'+(i?'':'<w:tblHeader/>')+'<w:cantSplit/></w:trPr>'+row.map((v,j)=>'<w:tc><w:tcPr>'+(merge&&i===0&&j===0?'<w:gridSpan w:val="2"/>':'')+'</w:tcPr>'+p(v)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
 const br='<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
 const ftype=t=>'<w:r><w:fldChar w:fldCharType="'+t+'"/></w:r>';
 const instr=t=>'<w:r><w:instrText xml:space="preserve">'+esc(t)+'</w:instrText></w:r>';
 const breakBefore='<w:pageBreakBefore/>';
 const bm=(text,i)=>'<w:bookmarkStart w:id="'+i+'" w:name="L'+i+'"/>'+run(text)+'<w:bookmarkEnd w:id="'+i+'"/>';
 const link=(text,i)=>'<w:hyperlink w:anchor="L'+i+'">'+run(text)+'</w:hyperlink>';
 const pp=(markup,prop='')=>p('',prop,()=>markup);
 const labs=[introHeading,chapter,'Заключение','Приложение А'];
 const tocEntries=labs.map((text,i)=>{
   let r=test.toc===4?('<w:bookmarkStart w:id="'+(i+20)+'" w:name="CACHE'+i+'"/>'+link(text,i+1)+'<w:bookmarkEnd w:id="'+(i+20)+'"/>'):link(text,i+1);
   if(test.toc===3||test.toc===7){const code=test.toc===3?' PAGE ':' PAGEREF L'+(i+1)+' \\h ';r+=ftype('begin')+instr(code)+ftype('separate')+ftype('end');}
   return r;
 });
 let toc='';
 if(test.toc){
   toc+=c('Содержание');
   if(test.toc===5)toc+='<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent>'+tocEntries.map(x=>pp(x)).join('')+'</w:sdtContent></w:sdt>';
   else if(test.toc===6)toc+=tocEntries.map(x=>pp('<w:fldSimple w:instr="TOC">'+x+'</w:fldSimple>')).join('');
   else {
    const code=test.toc===2?instr(' TO')+instr('C \\o "1-3" \\h '):instr(' TOC \\o "1-3" \\h ');
    toc+=pp(ftype('begin')+code+ftype('separate'))+tocEntries.map((x,i)=>pp(x+(i===tocEntries.length-1?ftype('end'):''))).join('');
   }
   toc+=br;
 }
 let cover='';
 const frame='<w:framePr w:w="9638" w:wrap="around" w:vAnchor="margin" w:hAnchor="margin" w:xAlign="center" w:yAlign="bottom"/>';
 if(test.cover===1) cover=c('Северный Арктический университет')+c(work)+c('На тему: '+O)+c('Выполнил: Тестов Иван Иванович')+c('Руководитель: Проверяющий П. П.')+c('Архангельск 2026')+br;
 if(test.cover===2) cover=c('Учебная лаборатория вычислительных систем')+c('Практикум по обработке данных')+c(work)+c('Сравнение времени обработки файлов '+O)+table([['','Выполнил: Тестов Иван Иванович'],['','Проверил: Проверяющий П. П.']])+p('Архангельск 2026',test.v%2?frame:'<w:jc w:val="center"/>')+br;
 if(test.cover===3) cover=c('Учебная лаборатория вычислительных систем')+c(work)+c('Сравнение измерений на модельной установке '+O)+p('Выполнил: Тестов Иван Иванович')+p('Проверил: Проверяющий П. П.')+c('Архангельск 2026')+br;
 if(test.cover===4) cover=p('Этот развернутый авторский комментарий '+O+' поясняет, что первый абзац относится к исследованию, и содержит конкретный результат, без которого поставленная задача теряет смысл. Приведены условия вычислений, их погрешность и границы применимости метода. '+('Наблюдения зафиксированы полностью. ').repeat(test.v+2))+br;
 if(test.cover===5) cover=p('Университет рассмотрел данные по теме наблюдений '+O+'.')+p('В предисловии обсуждается метод автора, а также отмечается, что дату выполнения и ФИО в этой выдержке не указывали.')+br;
 let body=pp(bm(introHeading,1))+p('Исходные данные '+M1+'. Контрольный образец сравнивается с показанием прибора: '+(test.v+5)+'мм.');
 body+=pp(bm(chapter,2));
 const dataMarkers=[];const rows=4+test.v*3+(test.feature===1?10:0);
 if(test.feature===1||test.feature===2){
  if(test.feature===2)body+=pp('<w:r/>','<w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1417"/></w:sectPr>');
  body+=p('Таблица 1 – Сведения об испытаниях');
  const ar=Array.from({length:rows},(_,i)=>Array.from({length:i?4:3},(_,j)=>{
   const m=id+'R'+i+'C'+j+'Q';dataMarkers.push(m);return 'Данные '+m+' значение '+(i*9+j)+'.';
  }));
  body+=table(ar,true);
 }
 const mm='MATH'+id;
 if(test.feature===3)body+=pp('<m:oMath xmlns:m="'+M+'"><m:f><m:num><m:r><m:t>'+mm+'</m:t></m:r></m:num><m:den><m:r><m:t>17</m:t></m:r></m:den></m:f></m:oMath>');
 const images=[];
 if(test.feature===4){
  const cv=document.createElement('canvas');cv.width=90+test.v;cv.height=37;let ctx=cv.getContext('2d');ctx.fillStyle='#184477';ctx.fillRect(0,0,90,37);ctx.fillStyle='white';ctx.fillText(id,10,19);
  images.push(Uint8Array.from(atob(cv.toDataURL('image/png').split(',')[1]),x=>x.charCodeAt(0)));
  body+=pp('<w:r><w:drawing><wp:inline xmlns:wp="'+WP+'"><wp:extent cx="1000000" cy="500000"/><wp:docPr id="1" name="Synthetic photo"/><a:graphic xmlns:a="'+D+'"><a:graphicData uri="'+P+'"><pic:pic xmlns:pic="'+P+'"><pic:nvPicPr><pic:cNvPr id="1" name="Photo"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdPdfFig1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="500000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>');
  body+=p('Рисунок 1 – Макет');
 }
 body+=p('Промежуточный текст завершается до заключения, чтобы проверить разрывы границ страницы.');
 body+=pp(bm('Заключение',3))+p('Выводы основаны на измерении и остаются в документе.')+pp(bm('Приложение А',4))+p('Последняя строка документа '+M2+'.');
 const input=fixture?Uint8Array.from(atob(fixture),x=>x.charCodeAt(0)).buffer:await (await StoTools.docxFromBody(cover+toc+body,images)).arrayBuffer();
 const opts={profile:'safu',size:test.v%2===0?14:12,binding:test.v>=3,typography:test.v!==1,toc:true,
   titleXml:StoTools.titleXml({type:k,topic:'Тестовый титульный лист '+id,discipline:'Работа с файлами',student:'Тестов Иван Иванович',teacher:'Проверяющий П. П.',year:'2026',num:'7'})};
 const failed=[];
 const expect=(cond,message)=>{if(!cond)failed.push(message);};
 const nsText=q=>get(q,W,'t').map(x=>x.textContent).join('');
 const formatted=await Formatter.formatDocx(input,opts),buf=await formatted.blob.arrayBuffer();
 const decode=new TextDecoder();
 const zip=async buffer=>new Map((await Formatter.unzip(buffer)).map(v=>[v.name,v.data]));
 const pkg=await zip(buf), d=new DOMParser().parseFromString(decode.decode(pkg.get('word/document.xml')),'application/xml');
 expect(!d.getElementsByTagName('parsererror').length,'invalid generated XML');
 const words=nsText(d), nodes=get(d,W,'p'), count=needle=>words.split(needle).length-1;
 const cached=nodes.filter(p=>get(p,W,'hyperlink').some(h=>/^L[1-4]$/.test(a(h,'anchor')||'')));
 const fieldTOC=get(d,W,'instrText').map(t=>t.textContent).join('').match(/\bTOC\b/g)?.length||0;
 const simpleTOC=get(d,W,'fldSimple').filter(el=>/\bTOC\b/.test(a(el,'instr')||'')).length;
 if(fixture){
  const old=await zip(input), oldD=new DOMParser().parseFromString(decode.decode(old.get('word/document.xml')),'application/xml');
  expect(count('Учебная лаборатория вычислительных систем')===0,'old cover duplicated');
  expect(/КОНЕЦ ДОКУМЕНТА/.test(words),'final marker lost');
  const rows=words.match(/(?:004|016|064|128)-\d{2}/g)||[];
  expect(rows.length===48&&new Set(rows).size===48,'expected 48 unique dataset rows');
  const links=nodes.filter(p=>get(p,W,'hyperlink').some(el=>a(el,'anchor')));
  expect(links.length===11,'lost cached index links');
  expect(!links.some(p=>one(one(p,'pPr'),'pageBreakBefore')),'page breaks in cached TOC');
  for(const [ns,n] of [[M,'oMath'],[W,'footnoteReference'],[W,'drawing'],[W,'bookmarkStart'],[W,'hyperlink']])expect(get(oldD,ns,n).length===get(d,ns,n).length,'lost '+n);
 } else {
  for(const mark of [M1,M2,...dataMarkers])expect(count(mark)===1,'body/table sentinel changed '+mark);
  if(test.cover>=4)expect(count(O)===1,'unsafe front-matter deletion');
  if(test.cover>0&&test.cover<=3)expect(count(O)===0,'old cover duplicated');
  if(test.toc){
   expect(cached.length===4,'lost/duplicated cached entries');
   expect(cached.every(p=>!one(one(p,'pPr'),'pageBreakBefore')),'page breaks in cached TOC');
   expect(cached.every(p=>!one(one(p,'pPr'),'outlineLvl')),'outline levels in cached TOC');
   expect(get(d,W,'bookmarkStart').filter(e=>/^L[1-4]$/.test(a(e,'name')||'')).length===4,'lost bookmark targets');
   if(test.toc===5)expect(get(d,W,'docPartGallery').length===1,'lost or duplicated SDT TOC');
   else if(test.toc===6)expect(simpleTOC===4&&fieldTOC===0,'simple TOC lost or duplicated');
   else expect(fieldTOC===1,'complex TOC lost or duplicated');
  }
  if(test.feature===3)expect(get(d,M,'t').some(t=>t.textContent===mm),'native math lost');
  if(test.feature===4){
   expect(get(d,W,'drawing').length===1,'image lost or duplicated');
   expect(pkg.get('word/media/pdf-figure-1.png')?.every((x,i)=>x===images[0][i]),'image bytes changed');
  }
  if(test.feature===2)expect(get(d,W,'pgSz').some(s=>Number(a(s,'w'))>Number(a(s,'h'))),'landscape section dropped');
  if(test.feature===1||test.feature===2)expect(get(d,W,'gridSpan').length===1,'merged table cells changed');
 }
 const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',v))).map(x=>x.toString(16).padStart(2,'0')).join('');
 return {id:fixture?'exact-user-fixture':id,coverType,tocType,featType,variant,ok:!failed.length,failed,generatedTitle:!!formatted.stats.title,inputSha256:await digest(input),
    ...(exportDoc?{returnedBase64:btoa(Array.from(new Uint8Array(buf),b=>String.fromCharCode(b)).join(''))}:{})};
}

async function main(){
 const s=http.createServer(async(req,res)=>{
  try{
   const u=new URL(req.url,'http://127.0.0.1');
   let f=path.resolve(site,'.'+decodeURIComponent(u.pathname));
   assert.ok(f.startsWith(site+path.sep)&&req.method==='GET');
   if((await fs.stat(f)).isDirectory())f=path.join(f,'index.html');
   res.setHeader('content-type',mime[path.extname(f)]||'application/octet-stream');res.end(await fs.readFile(f));
  }catch{res.statusCode=404;res.end();}
 });
 await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+s.address().port;
 const fixture=values.fixture?(await fs.readFile(values.fixture)).toString('base64'):null;
 if(fixture)plan.splice(0,plan.length,{index:0,v:0,feature:0,toc:0,cover:0});
 let b,ctx,j=0,done=0;const report=[];
 try{
  b=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
  ctx=await b.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin&&r.request().method()==='GET'?r.continue():r.abort());
  await Promise.all(Array.from({length:Math.min(jobs,plan.length)},async()=>{
   let page;
   const open=async()=>{await page?.close();page=await ctx.newPage();await page.goto(origin+'/antiplagiat/#sto');await page.waitForFunction(()=>window.Formatter&&window.StoTools);};
   for(let index,seen=0;(index=j++)<plan.length;seen++){
    const test=plan[index];
    try{
     if(!page||page.isClosed()||seen%50===0)await open();
     report[index]=await page.evaluate(check,{test,fixture,exportDoc:!!values.export&&!!fixture});
     if(report[index].returnedBase64){await fs.writeFile(values.export,Buffer.from(report[index].returnedBase64,'base64'));delete report[index].returnedBase64;}
    }catch(e){report[index]={id:'LM'+String(test.index).padStart(4,'0'),failed:[String(e)],ok:false};try{await page?.close();}catch{}page=null;}
    if(++done%100===0||done===plan.length)console.log('Completed '+done+'/'+plan.length);
   }
   await page?.close();
  }));
 }finally{await ctx?.close();await b?.close();await new Promise(r=>s.close(r));}
 const ok=report.filter(r=>r.ok).length, unique=new Set(report.map(r=>r.inputSha256).filter(Boolean)).size;
 const failures={};
 for(const r of report)for(const err of new Set(r.failed)){
   const key=err.replace(/LM\d+\w*/g,'(sample)').replace(/\n.*/s,''); (failures[key]??=[]).push(r.id);
 }
 const summary={start,count:plan.length,ok,failed:plan.length-ok,unique,failures};
 if(values.out)await fs.writeFile(values.out,JSON.stringify({summary,cases:report},null,2)+'\n');
 console.log(JSON.stringify({...summary,failures:Object.fromEntries(Object.entries(failures).map(([k,v])=>[k,v.length]))}));
 assert.equal(unique,plan.length,'all input documents were generated and distinct');
 if(ok!==plan.length)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1;});
