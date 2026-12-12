'use strict';
// Actual formatter pipeline in Chromium, local assets only. Each synthetic input is processed twice.
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
const {parseArgs}=require('node:util');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');

const TYPES={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'};
const site=path.resolve(__dirname,'../../..');
const sha=data=>createHash('sha256').update(data).digest('hex');
const sort=(a,b)=>a.localeCompare(b);

async function localServer(){
  const s=http.createServer(async(req,res)=>{
    try{
      const u=new URL(req.url,'http://127.0.0.1');
      let file=path.resolve(site,'.'+decodeURIComponent(u.pathname));
      if(req.method!=='GET'||!file.startsWith(site+path.sep))throw new Error('Rejected');
      if((await fs.stat(file)).isDirectory())file=path.join(file,'index.html');
      res.setHeader('content-type',TYPES[path.extname(file)]||'application/octet-stream');
      res.end(await fs.readFile(file));
    } catch {res.statusCode=404;res.end();}
  });
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  return s;
}

async function browserCase({test,base64}){
  const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const M='http://schemas.openxmlformats.org/officeDocument/2006/math';
  const WP='http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
  const P='http://schemas.openxmlformats.org/package/2006/relationships';
  const R='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const A='http://schemas.openxmlformats.org/drawingml/2006/main';
  const parser=new DOMParser(), dec=new TextDecoder();
  const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');
  const get=(el,ns,n)=>Array.from(el?.getElementsByTagNameNS(ns,n)||[]);
  const wt=el=>get(el,W,'t').map(n=>n.textContent).join('');
  const intval=(e,ns,k)=>Number(e?.getAttributeNS(ns,k));
  const attr=(e,ns,k)=>e?.getAttributeNS(ns,k)||'';

  const details=async buf=>{
    const files=await Formatter.unzip(buf);
    const byName=new Map(files.map(f=>[f.name,f.data]));
    const parse=name=>{
      const part=byName.get(name);
      return part?parser.parseFromString(dec.decode(part),'application/xml'):null;
    };
    const d=parse('word/document.xml'), rel=parse('word/_rels/document.xml.rels');
    if(!d||d.getElementsByTagName('parsererror').length)throw new Error('Malformed/missing word/document.xml');
    if(!rel||rel.getElementsByTagName('parsererror').length)throw new Error('Malformed/missing document.xml.rels');
    const body=get(d,W,'body')[0], targets=new Map(get(rel,P,'Relationship').map(n=>[n.getAttribute('Id'),n.getAttribute('Target')]));
    const documentText=get(body,W,'p').map(wt).join('\n');
    const formulas=get(d,M,'oMath').map(f=>get(f,M,'t').map(x=>x.textContent).join('|'));
    const marks=get(d,W,'bookmarkStart').map(b=>attr(b,W,'name'));
    const links=get(d,W,'hyperlink').map(b=>attr(b,W,'anchor')).filter(Boolean);
    const refs=get(d,W,'footerReference').map(n=>targets.get(attr(n,R,'id')));
    const media=[];
    for(const blip of get(d,A,'blip')){
      const target=targets.get(attr(blip,R,'embed'));
      if(target){
        const full=new URL(target,'https://test.invalid/word/').pathname.slice(1);
        const part=byName.get(full);
        if(!part)throw new Error('Broken image relationship');
        media.push(await sha(part));
      }
    }
    const sections=get(d,W,'sectPr').map(s=>{
      const mar=get(s,W,'pgMar')[0], size=get(s,W,'pgSz')[0];
      return {margin:['left','right','top','bottom'].map(k=>intval(mar,W,k)),width:intval(size,W,'w'),height:intval(size,W,'h')};
    });
    const text=body?Array.from(body.children).map(wt):[];
    const city=get(d,W,'p').find(p=>wt(p)==='Архангельск 2026');
    const framed=get(city,W,'framePr').some(n=>attr(n,W,'yAlign')==='bottom');
    return {
      documentText, formulas, marks, links, refs, media:media.sort(), sections,
      blocks:text.length, tableCount:get(d,W,'tbl').length, rowCount:get(d,W,'tr').length, colMerge:get(d,W,'gridSpan').length,
      rowMerge:get(d,W,'vMerge').length, preservedNonSplittingRows:get(d,W,'cantSplit').length, drawings:get(d,W,'drawing').length,
      bookmarks:get(d,W,'bookmarkStart').length, comments:get(d,W,'commentRangeStart').length,
      commentPart:!!byName.get('word/comments.xml'), containsTOC:get(d,W,'instrText').some(i=>/\bTOC\b/u.test(i.textContent)),
      cityFramed:framed, widthExtents:get(d,WP,'inline').map(e=>Number(get(e,WP,'extent')[0]?.getAttribute('cx'))).filter(Number.isFinite),
      validFooters:refs.every(t=>t&&byName.has(new URL(t,'https://test.invalid/word/').pathname.slice(1))),
    };
  };

  const input=Uint8Array.from(atob(base64),c=>c.charCodeAt(0)).buffer;
  const before=await details(input);
  const titleOpts={type:test.kind,topic:test.topic,discipline:'Синтетическое измерение',student:'Макетов Аркадий Гипотетикович',
    teacher:'Примеров Пётр Примерович',year:'2026',num:'4'};
  const opts={profile:'safu',toc:true,typography:true};
  const coverXml=test.generateCover?StoTools.titleXml(titleOpts):null;
  const first=await Formatter.formatDocx(input,{...opts,titleXml:coverXml});
  const firstBuf=await first.blob.arrayBuffer();
  const second=await Formatter.formatDocx(firstBuf,opts);
  const secondBuf=await second.blob.arrayBuffer();
  const reports=[];
  for(const [name,out,buf] of [['first',first,firstBuf],['second',second,secondBuf]]){
    const d=await details(buf);
    const failed=[];
    const count=text=>(d.documentText.match(new RegExp(text,'g'))||[]).length;
    const matched=test.expectedMarkers.filter(t=>count(t)===1).length;
    if(matched!==test.expectedMarkers.length)failed.push(...test.expectedMarkers.filter(t=>count(t)!==1).slice(0,8).map(t=>'marker '+t+' ×'+count(t)));
    if(count(test.themeWord)!==1)failed.push('title count '+count(test.themeWord));
    if(test.math&&!d.formulas.some(t=>t.includes(test.math)))failed.push('lost equation '+test.math);
    if(test.imageSha256&&!d.media.includes(test.imageSha256))failed.push('image bytes/reference changed');
    if(test.bookmark&&(!d.marks.includes(test.bookmark)||!d.links.includes(test.bookmark)))failed.push('lost bookmark/link');
    if(test.landscape&&!d.sections.some(s=>s.width>s.height && s.width>16000))failed.push('lost landscape section');
    if(d.colMerge!==before.colMerge||d.rowMerge!==before.rowMerge||d.preservedNonSplittingRows!==before.preservedNonSplittingRows)failed.push('table merged/no-split geometry changed');
    if(d.drawings!==before.drawings)failed.push('drawing count changed');
    if(before.commentPart&&(!d.commentPart||d.comments!==before.comments))failed.push('comment part/anchor changed');
    if(!d.sections.length||d.sections.some(s=>s.margin.some((m,i)=>Math.abs(m-[1417,850,1134,1134][i])>1)))failed.push('STO margins');
    if(!d.validFooters)failed.push('unresolved footer reference');
    if(test.cover==='framed-source'&&!d.cityFramed)failed.push('lost source city frame');
    if(test.expectPreservedCover&&name==='first'&&out.stats.title)failed.push('ambiguous cover replaced');
    if(test.cover!=='framed-source'&&!test.expectPreservedCover&&name==='first'&&!out.stats.title)failed.push('cover not generated/replaced');
    reports.push({name,passed:failed.length===0,failed,markersMatched:matched,markersExpected:test.expectedMarkers.length,
      bytes:buf.byteLength,sections:d.sections.length,tableRows:d.rowCount,formulas:d.formulas.length,images:d.drawings,
      coverCount:count(test.themeWord),toc:d.containsTOC});
  }
  return reports;
}

async function main(){
  const {values}=parseArgs({options:{fixtures:{type:'string'},out:{type:'string'}},strict:true});
  if(!values.fixtures||!values.out)throw new Error('Usage: sto-run.cjs --fixtures DIR --out PATH');
  const root=path.resolve(values.fixtures);
  const manifest=JSON.parse(await fs.readFile(path.join(root,'manifest.json'),'utf8'));
  const {start,count,cases}=manifest;
  assert.ok(Number.isInteger(start)&&Number.isInteger(count)&&start>=0&&count>0&&start+count<=800);
  assert.equal(cases.length,count);
  assert.deepEqual(cases.map(c=>c.id),Array.from({length:count},(_,i)=>'CASE'+String(start+i).padStart(4,'0')));
  assert.equal(new Set(cases.map(c=>c.inputSha256)).size,count);
  const report={start,count,passed:0,failed:count,runs:0,cases:[]};
  const dest=path.resolve(values.out);
  await fs.mkdir(path.dirname(dest),{recursive:true});
  let s,b,ctx;
  try{
    s=await localServer();
    b=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    const origin='http://127.0.0.1:'+s.address().port;
    ctx=await b.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    let p;
    const open=async()=>{
      await p?.close();
      p=await ctx.newPage();
      await p.goto(origin+'/antiplagiat/#sto');
      await p.waitForFunction(()=>window.Formatter&&window.StoTools);
    };
    for(const [i,t] of cases.entries()){
      const ms=Date.now();
      const entry={id:t.id,inputSha256:t.inputSha256,shape:t.shape,cover:t.cover,passed:false,stages:[]};
      try{
        if(!p||i%20===0||p.isClosed())await open();
        assert.equal(t.file,t.id+'.docx');
        const buf=await fs.readFile(path.join(root,t.file));
        assert.equal(sha(buf),t.inputSha256,'fixture hash');
        entry.stages=await p.evaluate(browserCase,{test:t,base64:buf.toString('base64')});
        report.runs+=entry.stages.length;
        entry.passed=entry.stages.length===2&&entry.stages.every(v=>v.passed);
      } catch(e) {entry.error=String(e);try{await p?.close();}catch{}p=null;}
      entry.ms=Date.now()-ms;
      report.cases.push(entry);
      if(!entry.passed)console.error(t.id,t.shape,t.cover,entry.error||entry.stages.map(x=>[x.name,x.failed]));
      if((i+1)%10===0||i+1===count)console.log('STO progress '+(i+1)+'/'+count);
    }
  } catch(e) {
    report.setupError=String(e);
    const done=new Set(report.cases.map(v=>v.id));
    for(const t of cases)if(!done.has(t.id))report.cases.push({
      id:t.id,inputSha256:t.inputSha256,shape:t.shape,cover:t.cover,passed:false,error:'not run: '+report.setupError,stages:[]
    });
  } finally{
    await ctx?.close().catch(()=>{});
    await b?.close().catch(()=>{});
    if(s)await new Promise(r=>s.close(r));
    report.passed=report.cases.filter(c=>c.passed).length;
    report.failed=count-report.passed;
    await fs.writeFile(dest,JSON.stringify(report,null,2)+'\n');
  }
  assert.equal(report.cases.length,count);
  assert.equal(report.failed,0,report.passed+'/'+count+' STO cases ('+report.runs+' formatter passes)');
  console.log(report.passed+'/'+count+' distinct STO cases; '+report.runs+' formatter passes.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
