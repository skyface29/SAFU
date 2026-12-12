'use strict';
// Local-only round trip: real STO upload → DOCX download → formatted PDF modal → Chromium print.
// Usage: NODE_PATH=... node sto-quality-pdf.cjs --count 192 --workers 4 --report /tmp/quality.json
// Needs Playwright, Python python-docx, Pillow and pymupdf. Only generated synthetic data.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {parseArgs}=require('node:util');
const {chromium}=require('playwright');
const {values}=parseArgs({options:{
  start:{type:'string',default:'0'},count:{type:'string',default:'192'},
  workers:{type:'string',default:'3'},report:{type:'string',default:'sto-quality-report.json'},
  strict:{type:'boolean',default:false},keep:{type:'boolean',default:false}
}});
const start=Number(values.start),count=Number(values.count),workers=Number(values.workers);
assert.ok([start,count,workers].every(Number.isInteger)&&start>=0&&count>0&&start+count<=192&&workers>=1&&workers<=6);
const py=path.join(__dirname,'sto-quality-fixtures.py');
const root=path.resolve(process.env.STO_TEST_SITE||path.join(__dirname,'../../..'));
const types={'.html':'text/html;charset=UTF-8','.css':'text/css;charset=UTF-8','.js':'text/javascript;charset=UTF-8','.svg':'image/svg+xml'};
const python=(...args)=>JSON.parse(execFileSync(process.env.PYTHON||'python3',[py,...args],{encoding:'utf8',timeout:200000,maxBuffer:40*1024*1024}));
const compact=s=>s.replace(/\s/gu,'');
const resolvePDFLink=l=>Number.isInteger(l.page)&&l.page>=0&&(l.kind===1||l.kind===4);
const occurrences=(s,t)=>s.split(t).length-1;
const sha=b=>createHash('sha256').update(b).digest('hex');
const server=http.createServer(async(req,res)=>{
  try{
    if(req.method!=='GET')throw Error('local GET only');
    const u=new URL(req.url,'http://127.0.0.1');
    const file=path.resolve(root,'.'+decodeURIComponent(u.pathname)+(u.pathname.endsWith('/')?'index.html':''));
    if(!file.startsWith(root+path.sep))throw Error('outside site root');
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});
    res.end(await fs.readFile(file));
  }catch{if(!res.headersSent)res.statusCode=404;res.end();}
});
async function run(browser,base,tmp,spec,result){
  const context=await browser.newContext({viewport:{width:spec.width,height:844},reducedMotion:'reduce',
    isMobile:spec.width===390,hasTouch:spec.width===390});
  const errors=[];
  try{
    await context.route('**/*',async r=>{
      const q=r.request(),url=new URL(q.url());
      if((url.origin===base&&q.method()==='GET')||['about:','blob:','data:'].includes(url.protocol))return r.continue();
      await r.abort();
    });
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(base+'/antiplagiat/#sto');
    const src=path.join(tmp,spec.file);
    result.inputSHA256=sha(await fs.readFile(src));
    // Use real input, formatter and download; no third-party service or payment can run.
    await page.locator('#stoFile').setInputFiles(src);
    await page.locator('#stoKind').waitFor();
    if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
    await page.locator('#stoGo').click();
    await page.locator('#stoReady .sto-summary').waitFor({timeout:18000});
    result.docType=await page.locator('#kFound b').textContent();
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#stoDl').click()]);
    const docx=path.join(tmp,spec.id+'-out.docx');
    await download.saveAs(docx);
    await page.locator('#stoPdf').click();
    const modal=page.getByRole('dialog',{name:'Экспорт PDF'});
    const frame=modal.frameLocator('iframe');
    assert.equal(await modal.locator('iframe').getAttribute('sandbox'),'allow-scripts allow-modals');
    await frame.locator('#print:enabled').waitFor({timeout:18000});
    const markup=await frame.locator('html').evaluate(node=>{
      const clone=node.cloneNode(true);
      for(const s of clone.querySelectorAll('script'))s.remove();
      return '<!doctype html>'+clone.outerHTML;
    });
    const print=await context.newPage();
    await print.setContent(markup);
    const pdf=path.join(tmp,spec.id+'.pdf');
    await print.pdf({path:pdf,preferCSSPageSize:true,printBackground:true});
    const data=python('--inspect',docx,pdf);
    const pages=data.pages;
    const docxText=compact(data.word),pdfText=compact(pages.map(p=>p.text).join(''));
    result.pages=pages.length;
    result.dimensions=pages.map(p=>p.size);
    result.pdfSHA256=sha(await fs.readFile(pdf));
    result.markerCount=spec.markers.length;
    result.docxTocLinks=data.tocLinks;
    result.pdfInternalLinkRects=pages.reduce((n,p)=>n+p.links.filter(resolvePDFLink).length,0);
    result.retainedOriginalCover=docxText.includes('Испытательнаялабораториясинтетическихмакетов');
    const missing=(text,markers)=>markers.filter(m=>occurrences(text,m)!==1);
    const check=(kind,ok,details)=>{if(!ok)result.failures.push({kind,details});};
    const expectedType=spec.type==='Лабораторная работа'?'Лабораторная':spec.type;
    check('type',result.docType.toLowerCase().includes(expectedType.toLowerCase()),result.docType);
    for(const [kind,text] of [['docx-text',docxText],['pdf-text',pdfText]]){
      const lost=missing(text,spec.markers);
      check(kind,!lost.length,{count:lost.length,examples:lost.slice(0,5)});
    }
    const absentMath=spec.math.filter(m=>!data.formula.includes(m+'7'));
    const absentPdfMath=spec.math.filter(m=>!pdfText.includes(m+'7'));
    check('docx-formula',!absentMath.length,absentMath);
    check('pdf-formula',!absentPdfMath.length,absentPdfMath);
    const absentNotes=missing(compact(data.notes),spec.notes),absentPdfNotes=missing(pdfText,spec.notes);
    check('docx-footnotes',!absentNotes.length,absentNotes);
    check('pdf-footnotes',!absentPdfNotes.length,absentPdfNotes);
    if(spec.raster){
      check('docx-image',data.mediaParts>=1,data.mediaParts);
      check('pdf-image',pages.some(p=>p.images),pages.map(p=>p.images));
    }
    check('pdf-blank',pages.every(p=>p.text.trim()||p.images),pages.map(p=>p.text.length));
    if(spec.landscape){
      const orientations=pages.map(p=>p.size[0]>p.size[1]);
      check('pdf-orientation',orientations[0]===false&&orientations.includes(true)&&orientations.at(-1)===false,orientations);
    }
    if(spec.rows){
      const rowPrefix=spec.id+'R';
      const absentHeaders=pages.flatMap((p,i)=>{
        const text=compact(p.text);
        return text.includes(rowPrefix)&&!text.includes('Шапкаизмерений')?[i+1]:[];
      });
      check('pdf-table-headers',!absentHeaders.length,absentHeaders);
    }
    if(spec.requireToc){
      check('docx-toc',data.tocLinks===3&&[1,2,3].every(i=>data.bookmarks.includes('target'+i)),{links:data.tocLinks,bookmarks:data.bookmarks});
      const targets=spec.targets.map(({token})=>pages.findIndex(p=>compact(p.text).includes(token)));
      const tocPage=pages.find(p=>/оглавление|содержание/iu.test(p.text));
      const ordered=tocPage?.links.filter(resolvePDFLink).sort((a,b)=>a.rect[1]-b.rect[1])||[];
      // Chromium can emit multiple annotation rectangles for label, leader and number.
      const links=ordered.filter((l,i)=>ordered.findIndex(k=>k.page===l.page&&k.destination===l.destination)===i);
      check('pdf-toc-links',links.length===3&&targets.every((i,j)=>i>=0&&i===links[j].page),{expected:targets,actual:links.map(l=>l.page)});
      const lines=tocPage?.text.split('\n').map(s=>s.trim())||[];
      const numbers=lines.flatMap((line,i)=>{
        if(!spec.targets.some(t=>line.includes(t.label)))return [];
        const n=line.match(/(\d+)$/)?.[1]||lines[i+1]?.match(/^\d+$/)?.[0];
        return n?[Number(n)]:[];
      });
      check('pdf-toc-numbers',numbers.length===3&&targets.every((i,j)=>i>=0&&i+1===numbers[j]),{expected:targets.map(i=>i+1),actual:numbers});
    }
    check('page-errors',!errors.length,errors);
  }finally{await context.close();}
}
(async()=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'sto-quality-corpus-'));
  const report={start,count,workers,cases:[],passed:0,failed:0,checks:{},pages:0};
  let browser;
  try{
    const cases=python('--start',String(start),'--count',String(count),'--output',tmp);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    report.browser=browser.version();
    let at=0;
    await Promise.all(Array.from({length:workers},async()=>{
      while(at<cases.length){
        const spec=cases[at++],result={id:spec.id,width:spec.width,type:spec.type,mode:spec.mode,rows:spec.rows,failures:[]};
        try{await run(browser,base,tmp,spec,result);}catch(e){result.failures.push({kind:'runner',details:e.message.slice(0,1200)});}
        report.cases.push(result);
        console.log(spec.id,spec.mode,result.pages||'-',result.failures.map(f=>f.kind).join(',')||'PASS');
      }
    }));
    report.cases.sort((a,b)=>a.id.localeCompare(b.id));
    report.uniqueInputs=new Set(report.cases.map(c=>c.inputSHA256).filter(Boolean)).size;
    report.failed=report.cases.filter(c=>c.failures.length).length;
    report.passed=count-report.failed;
    report.pages=report.cases.reduce((n,c)=>n+(c.pages||0),0);
    for(const c of report.cases)for(const e of c.failures)report.checks[e.kind]=(report.checks[e.kind]||0)+1;
    assert.equal(report.uniqueInputs,count,'Expected unique fixture bytes');
  }catch(e){report.infrastructureError=e.message;process.exitCode=1;console.error(e);}
  finally{
    await browser?.close();
    if(server.listening)await new Promise(r=>server.close(r));
    if(values.keep)report.outputDirectory=tmp;
    else await fs.rm(tmp,{recursive:true,force:true});
    await fs.writeFile(values.report,JSON.stringify(report,null,2)+'\n');
  }
  console.log(JSON.stringify({uniqueInputs:report.uniqueInputs,pages:report.pages,passed:report.passed,failed:report.failed,checks:report.checks}));
  if(values.strict&&report.failed)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
