'use strict';
// E2E: synthetic native Word equation and footnote bodies in both PDF paths.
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
      res.setHeader('content-type',{'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'}[path.extname(file)]||'application/octet-stream');
      res.end(await fs.readFile(file));
    }catch{res.statusCode=404;res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    const base='http://127.0.0.1:'+server.address().port;
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
    await context.route('**/*',route=>route.request().url().startsWith(base+'/')&&route.request().method()==='GET'?route.continue():route.abort());
    const page=await context.newPage();
    await page.goto(base+'/antiplagiat/#sto');
    const buffer=Buffer.from(await page.evaluate(async()=>{
      const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const M='http://schemas.openxmlformats.org/officeDocument/2006/math';
      const R='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
      const p=markup=>'<w:p>'+markup+'</w:p>';
      const t=str=>'<w:r><w:t>'+str+'</w:t></w:r>';
      const mt=str=>'<m:r><m:t>'+str+'</m:t></m:r>';
      const ref=id=>'<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="'+id+'"/></w:r>';
      const math='<m:oMath xmlns:m="'+M+'"><m:sSub><m:e>'+mt('T')+'</m:e><m:sub>'+mt('p')+'</m:sub></m:sSub>'+mt(' + ')+
        '<m:sSubSup><m:e>'+mt('Z')+'</m:e><m:sub>'+mt('q')+mt('r')+'</m:sub><m:sup>'+mt('2')+'</m:sup></m:sSubSup></m:oMath>';
      const body=p(t('Введение'))+p(t('Первый маркер')+ref(10))+p(math)+p('<w:r><w:br w:type="page"/></w:r>')+
        p(t('Заключение'))+p(t('Второй маркер')+ref(14));
      const data=await (await StoTools.docxFromBody(body)).arrayBuffer();
      const zip=await Formatter.unzip(data);
      const enc=new TextEncoder(),dec=new TextDecoder();
      const change=(name,fn)=>{const entry=zip.find(e=>e.name===name);entry.data=enc.encode(fn(dec.decode(entry.data)));};
      change('word/_rels/document.xml.rels',x=>x.replace('</Relationships>','<Relationship Id="rIdFidelity" Type="'+R+'/footnotes" Target="footnotes.xml"/></Relationships>'));
      change('[Content_Types].xml',x=>x.replace('</Types>','<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>'));
      change('word/settings.xml',x=>x.replace('</w:settings>','<w:footnotePr><w:numStart w:val="3"/></w:footnotePr></w:settings>'));
      zip.push({name:'word/footnotes.xml',data:enc.encode('<w:footnotes xmlns:w="'+W+'">'+
        '<w:footnote w:id="10">'+p('<w:r><w:footnoteRef/></w:r>'+t('Первая сноска целиком.'))+'</w:footnote>'+
        '<w:footnote w:id="14">'+p('<w:r><w:footnoteRef/></w:r>'+t('Вторая сноска целиком.'))+'</w:footnote>'+
        '</w:footnotes>')});
      return [...new Uint8Array(await (await Formatter.zipFiles(zip)).arrayBuffer())];
    }));
    const upload={name:'Математика и сноски.docx',mimeType:MIME,buffer};
    for(const mode of ['source','formatted']){
      if(mode==='source'){
        const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'DOCX → PDF',exact:true}).click()]);
        await picker.setFiles(upload);
      }else{
        await page.locator('#stoFile').setInputFiles(upload);
        await page.locator('#stoKind').waitFor();
        if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
        await page.locator('#stoGo').click();
        await page.locator('#stoReady .sto-summary').waitFor();
        await page.locator('#stoPdf').click();
      }
      const modal=page.getByRole('dialog',{name:mode==='source'?'DOCX → PDF без правок':'Экспорт PDF'});
      const frame=modal.frameLocator('iframe');
      await frame.locator('#print:enabled').waitFor();
      const rendered=await frame.locator('#pages').evaluate(n=>({
        sub:[...n.querySelectorAll('math msub')].map(e=>[...e.children].map(c=>c.textContent)),
        subsup:[...n.querySelectorAll('math msubsup')].map(e=>[...e.children].map(c=>c.textContent)),
        refs:[...n.querySelectorAll('article sup:not(:empty)')].map(el=>el.textContent),
        notes:[...n.querySelectorAll('section > ol > li')].map(el=>[el.value,el.textContent.trim().replace(/\.$/,'')]),
      }));
      assert.deepEqual(rendered,{sub:[['T','p']],subsup:[['Z','qr','2']],refs:['3','4'],
        notes:[[3,'Первая сноска целиком'],[4,'Вторая сноска целиком']]},mode);
      if(process.env.PDF_TEST_OUTPUT){
        const markup=await frame.locator('html').evaluate(root=>{
          const copy=root.cloneNode(true);for(const script of copy.querySelectorAll('script'))script.remove();
          return '<!doctype html>'+copy.outerHTML;
        });
        const printPage=await context.newPage();
        await printPage.setContent(markup);
        await printPage.pdf({path:path.join(process.env.PDF_TEST_OUTPUT,'fidelity-'+mode+'.pdf'),preferCSSPageSize:true,printBackground:true});
        await printPage.close();
      }
      await modal.getByRole('button',{name:'Закрыть PDF'}).click();
      console.log(mode+': two complete footnotes with matching markers, structural subscript and simultaneous sub/superscript');
    }
    await context.close();
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;});
