'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');
const {brotliDecompressSync}=require('node:zlib');
const root=path.resolve(process.env.STO_TEST_SITE || path.join(__dirname,'..','..'));
const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'};
const base=path.join(__dirname,'fixtures','independent-docx');
const resultRoot=process.env.STO_TEST_OUTPUT ? path.resolve(process.env.STO_TEST_OUTPUT) : null;
(async()=>{
  const server=http.createServer(async(req,res)=>{
    try{
      const u=new URL(req.url,'http://127.0.0.1');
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
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME,args:['--no-sandbox']}:{});
    const origin='http://127.0.0.1:'+server.address().port;
    const c=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',acceptDownloads:true});
    await c.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await c.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.stack));
    await p.goto(origin+'/antiplagiat/#sto');
    await p.waitForFunction(()=>!!window.Formatter);
    if(resultRoot) await fs.mkdir(resultRoot,{recursive:true});
    const records=[];
    const fixtures=JSON.parse(brotliDecompressSync(await fs.readFile(path.join(base,'fixtures.json.br'))));
    const expectedKinds=['00','01','02','03'];
    const expectedModes=['captions','table','hierarchy','review','structure','sections','typography'];
    const expectedFiles=expectedKinds.flatMap(k=>expectedModes.map((mode,i)=>'F'+k+'0'+i+'-'+mode+'.docx')).sort();
    assert.deepEqual(Object.keys(fixtures).sort(),expectedFiles,'all 28 independent fixtures must be present in CI');
    for(const [filename,input] of Object.entries(fixtures)){
      const rec=await p.evaluate(async ({input,filename,keepOutput})=>{
        const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
        const parser=new DOMParser(),dec=new TextDecoder();
        const raw=Uint8Array.from(atob(input),c=>c.charCodeAt(0));
        const get=(f,n)=>f.find(e=>e.name===n);
        const each=(e,n)=>e ? [...e.getElementsByTagNameNS(W,n)] : [];
        const attr=(e,n)=>e?.getAttributeNS(W,n);
        const fmt=await Formatter.formatDocx(raw.buffer,{profile:'safu',toc:filename.endsWith('-structure.docx'),pageNumbers:true,est:{debug:true}});
        const bytes=new Uint8Array(await fmt.blob.arrayBuffer());
        const out=await Formatter.unzip(bytes.buffer);
        const xml=parser.parseFromString(dec.decode(get(out,'word/document.xml').data),'application/xml');
        const b=each(xml,'body')[0];
        const str=x=>each(x,'t').map(n=>n.textContent).join('');
        const p=each(b,'p'), allText=p.map(str).join('\n');
        const id=filename.slice(0,5), mode=filename.replace(/^.*-/,'').split('.')[0];
        const checks={
          validXml:!xml.querySelector('parsererror'),
          manuscript:['Начальная контрольная фраза','Конечная контрольная фраза'].every(f=>allText.includes(f+' '+id)),
          margins:each(b,'pgMar').every(e=>[1417,850,1134,1134].every((v,i)=>Math.abs(+attr(e,['left','right','top','bottom'][i])-v)<=1)),
        };
        let details={};
        const block=[...b.children];
        if(['captions','table','sections'].includes(mode)) {
          const table=block.find(x=>x.localName==='tbl'), picture=block.find(x=>each(x,'drawing').length);
          if(table) {
            checks.captionAbove=/^Таблица 1/i.test(str(table.previousElementSibling));
            const tblText=str(table);
            checks.tableCells=[0,5].every(i=>[0,3].every(j=>tblText.includes('Ячейка '+id+'-'+i+'-'+j)));
            const width=each(table,'gridCol').reduce((n,x)=>n+(+attr(x,'w')||0),0);
            details.tableWidthTwips=width;
          }
          if(picture){
            checks.captionBelow=/^Рисунок 1/i.test(str(picture.nextElementSibling));
            const ex=picture.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing','extent')[0];
            const section=each(b,'sectPr').at(-1), sz=each(section,'pgSz')[0], mar=each(section,'pgMar')[0];
            const w=(+attr(sz,'w')-+attr(mar,'left')-+attr(mar,'right'))*635;
            const h=(+attr(sz,'h')-+attr(mar,'top')-+attr(mar,'bottom'))*635;
            checks.pictureFits=+ex.getAttribute('cx')<=w+1 && +ex.getAttribute('cy')<=h+1;
          }
        }
        if(mode==='review'){
          checks.commentsPreserved=String(get(out,'word/comments.xml')&&dec.decode(get(out,'word/comments.xml').data)).includes(id) && each(b,'commentReference').length===1 && each(b,'commentRangeStart').length===1 && each(b,'commentRangeEnd').length===1;
        }
        if(mode==='hierarchy'){
          const ps=p.filter(x=>/^\d+(?:\.\d+)*\.?\s+/.test(str(x)) && /наблюдения|измерения|зависимость|выводы/i.test(str(x)));
          details.heading=ps.map(x=>[str(x),attr(each(x,'outlineLvl')[0],'val'),attr(each(x,'pStyle')[0],'val')]);
          checks.outline=ps.length===4 && ps.every((x,i)=>{
            const level=[1,2,3,1][i];
            return attr(each(x,'outlineLvl')[0],'val')===String(level-1)||attr(each(x,'pStyle')[0],'val')==='Heading'+level;
          });
          checks.headingCapitalized=ps.length===4 && ps.every(x=>/^\d+(?:\.\d+)*\.?\s+[А-ЯЁ]/.test(str(x)));
        }
        if(mode==='structure'){
          checks.unrecognizedTOCContent=allText.includes('Сверить раздел') && allText.includes('Полевые наблюдения');
          checks.noDuplicateIntro=p.filter(x=>str(x).trim().toLowerCase()==='введение').length===1;
        }
        if(mode==='typography'){
          const line=p.find(x=>str(x).startsWith('Дистанция'));
          details.typography=str(line);
          details.runs=each(line,'r').map(r=>[attr(each(r,'rFonts')[0],'ascii'),attr(each(r,'sz')[0],'val')]);
          checks.bodyFont=details.runs.every(([name,size])=>name==='Times New Roman' && size==='28');
          checks.doubleSpace=!/ {2,}/.test(str(line));
          checks.quoteGuillemets=/«условный»/.test(str(line));
        }
        if(mode==='sections'){
          const count=each(b,'br').filter(x=>attr(x,'type')==='page').length;
          details.explicitBreaks=count;
          checks.redundantBreaksPruned=count<=2;
        }
        details.notes=fmt.notes || fmt.warnings || fmt.stats?.notes || [];
        details.stats=fmt.stats;
        const pack=buf=>{let s='';for(let i=0;i<buf.length;i+=16000) s+=String.fromCharCode(...buf.subarray(i,i+16000));return btoa(s);};
        return {checks,details,output:keepOutput?pack(bytes):null};
      },{input,filename,keepOutput:Boolean(resultRoot)}).catch(e=>({checks:{completed:false},details:{error:e.message}}));
      if(rec.output){
        if(resultRoot) await fs.writeFile(path.join(resultRoot,filename),Buffer.from(rec.output,'base64'));
        delete rec.output;
      }
      records.push({filename,...rec});
    }
    const uiResults=[];
    if(process.env.STO_TEST_UI==='1') {
      for(const fixture of ['F0000-captions.docx','F0002-hierarchy.docx','F0004-structure.docx','F0005-sections.docx']) {
        await p.goto(origin+'/antiplagiat/#sto');
        await p.evaluate(()=>{PAY.on=false;});
        await p.locator('#stoFile').setInputFiles({name:fixture,mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from(fixtures[fixture],'base64')});
        await p.locator('#stoKind').waitFor();
        if(await p.locator('#kConfirm').isVisible())await p.locator('#kConfirm').click();
        await p.locator('#stoGo').click();
        await p.locator('#stoDl').waitFor();
        const [download]=await Promise.all([p.waitForEvent('download'),p.locator('#stoDl').click()]);
        const list=(await fs.readFile(await download.path())).toString('base64');
        const initials=await p.evaluate(async ({list,fixture})=>{
          const bytes=Uint8Array.from(atob(list),c=>c.charCodeAt(0));
          const parts=await Formatter.unzip(bytes.buffer);
          const x=new TextDecoder().decode(parts.find(x=>x.name==='word/document.xml').data);
          return {hasManuscript:x.includes(fixture.slice(0,5)),hasOutline:/outlineLvl/.test(x),hasOriginalText:x.includes('Конечная контрольная фраза')};
        },{list,fixture});
        const frame=p.frameLocator('#stoInline iframe');
        await frame.locator('#pager').waitFor({timeout:30000});
        const label=await frame.locator('#current').textContent();
        assert.match(label,/^1 \/ [1-9]\d*$/);
        assert.equal(initials.hasOriginalText,true);
        assert.equal(initials.hasManuscript,true);
        if(fixture.includes('hierarchy'))assert.equal(initials.hasOutline,true);
        if(resultRoot) await fs.writeFile(path.join(resultRoot,'UI-'+fixture),Buffer.from(list,'base64'));
        uiResults.push({fixture,...initials,label});
      }
    }
    const fail=records.flatMap(r=>Object.entries(r.checks).filter(x=>!x[1]).map(([test])=>({filename:r.filename,test})));
    const passed=records.reduce((n,r)=>n+Object.values(r.checks).filter(Boolean).length,0);
    const report={files:records.length,passed,failed:fail.length,fail,errors,uiResults,records};
    if(resultRoot) await fs.writeFile(path.join(resultRoot,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({files:report.files,passed,failed:fail.length,fail,errors,uiResults},null,2));
    process.exitCode=fail.length||errors.length?1:0;
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;});
