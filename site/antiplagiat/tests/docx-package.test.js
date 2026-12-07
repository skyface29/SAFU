'use strict';
// Standard ZIP interoperability and an import size-policy regression.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'};
(async()=>{
  const server=http.createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://127.0.0.1');
      let f=path.resolve(root,'.'+decodeURIComponent(url.pathname));
      if(req.method!=='GET'||!f.startsWith(root+path.sep))throw new Error('Rejected');
      if((await fs.stat(f)).isDirectory())f=path.join(f,'index.html');
      res.setHeader('content-type',types[path.extname(f)]||'application/octet-stream');
      res.end(await fs.readFile(f));
    }catch{res.statusCode=404;res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    const origin='http://127.0.0.1:'+server.address().port;
    const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();
    await page.goto(origin+'/antiplagiat/#sto');
    await page.addScriptTag({url:origin+'/antiplagiat/vendor/jszip.min.js'});
    const bytes=await page.evaluate(async()=>{
      const doc=await StoTools.docxFromBody('<w:p><w:r><w:t>Эссе</w:t></w:r></w:p><w:p><w:r><w:t>Проверка обычного Word-документа.</w:t></w:r></w:p>');
      const archive=await JSZip.loadAsync(await doc.arrayBuffer());
      archive.comment='Обычный комментарий к архиву';
      archive.folder('word').file('extra-note.txt','Часть для проверки каталога');
      return Array.from(await archive.generateAsync({type:'uint8array',streamFiles:true,compression:'DEFLATE'}));
    });
    await page.locator('#stoFile').setInputFiles({name:'Проверка.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from(bytes)});
    await page.locator('#stoKind').waitFor();
    assert.match(await page.locator('#kFound').innerText(),/Эссе/i);
    assert.equal(await page.locator('#stoGo').isEnabled(),true);
    assert.equal(await page.locator('#stoErr').innerText(),'');
    const plain=await page.evaluate(bytes=>Iceberg.readFile(new File([Uint8Array.from(bytes)],'Проверка.docx')),bytes);
    assert.match(plain.text,/Проверка обычного Word-документа/);
    const guards=await page.evaluate(async()=>{
      const file={ name:'large.docx',size: Formatter.zipInputBytes+1,
        arrayBuffer(){throw new Error('The source should not be read');} };
      const results=await Promise.allSettled([StoInput.checkDocx(file),Iceberg.readFile(file)]);
      return results.map(x=>x.reason?.message);
    });
    assert.equal(guards.length,2);
    guards.forEach(message=>assert.match(message,/DOCX больше 48 МБ/));
    console.log('✓ Standard Word archive with folders, streaming ZIP descriptors and a comment imports; oversize documents are rejected before reading.');
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;});
