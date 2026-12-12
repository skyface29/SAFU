'use strict';
// Reproduce Paged.js losing continuation rows when the next section changes paper.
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
      res.setHeader('content-type',{'.js':'text/javascript','.html':'text/html','.css':'text/css'}[path.extname(file)]||'application/octet-stream');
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
    const fixture=await page.evaluate(async()=>{
      const p=text=>'<w:p><w:r><w:t>'+text+'</w:t></w:r></w:p>';
      const block=(tr,col)=>'<w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/>'+
        (col===3&&tr===24?'<w:vMerge w:val="restart"/>':col===3&&tr===25?'<w:vMerge/>':'')+
        '</w:tcPr>'+p(tr===0?'Шапка измерений '+col:col===1?'ROW-'+String(tr).padStart(3,'0'):
          col===3&&tr===25?'':'Данные '+tr+' / '+col)+'</w:tc>';
      const landscape='<w:p><w:pPr><w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr></w:pPr></w:p>';
      const portrait='<w:p><w:pPr><w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:pPr></w:p>';
      const tbl='<w:tbl><w:tblPr><w:tblW w:w="13440" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>'+
        '<w:tblGrid>'+('<w:gridCol w:w="1680"/>'.repeat(8))+'</w:tblGrid>'+
        Array.from({length:49},(_,i)=>'<w:tr>'+
          (i===0?'<w:trPr><w:tblHeader/></w:trPr>':'')+
          Array.from({length:8},(_,j)=>block(i,j+1)).join('')+'</w:tr>').join('')+
        '</w:tbl>';
      const original=await StoTools.docxFromBody(p('Введение')+p('Начало документа.')+portrait+
        p('Приложение А')+p('Таблица 1. Парные измерения')+tbl+landscape+
        p('Приложение Б')+p('КОНЕЦ ДОКУМЕНТА'));
      return [...new Uint8Array(await original.arrayBuffer())];
    });
    await page.locator('#stoFile').setInputFiles({name:'Лабораторная работа.docx',mimeType:MIME,buffer:Buffer.from(fixture)});
    await page.locator('#stoKind').waitFor();
    if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
    await page.locator('#stoGo').click();
    await page.locator('#stoReady .sto-summary').waitFor();
    await page.locator('#stoPdf').click();
    const frame=page.getByRole('dialog').frameLocator('iframe');
    await frame.locator('#print:enabled').waitFor();
    const output=await frame.locator('#pages').evaluate(root=>{
      const sheets=[...root.querySelectorAll('.pagedjs_page')];
      return sheets.map(sheet=>{
        const text=sheet.textContent;
        const cells=[...sheet.querySelectorAll('td[rowspan]')];
        return {landscape:sheet.dataset.paper==='landscape',
          rows:text.match(/ROW-\d{3}/g)||[],
          header:text.includes('Шапка измерений 1'),
          merged:cells.some(c=>c.rowSpan===2&&c.textContent.includes('Данные 24 / 3')),
          end:text.includes('КОНЕЦ ДОКУМЕНТА')};
      });
    });
    const data=output.filter(sheet=>sheet.rows.length);
    assert.ok(data.length>=2,'long table spans multiple sheets');
    assert.ok(data.every(sheet=>sheet.landscape&&sheet.header),'all continuation sheets retain orientation and declared header');
    assert.deepEqual(data.flatMap(sheet=>sheet.rows),Array.from({length:48},(_,i)=>'ROW-'+String(i+1).padStart(3,'0')));
    assert.equal(data.filter(sheet=>sheet.merged).length,1,'vertical merge render is intact');
    assert.ok(data.some(sheet=>sheet.rows.includes('ROW-024')&&sheet.rows.includes('ROW-025')),'vertically merged rows cannot straddle a cut');
    assert.equal(output.at(-1).landscape,false);
    assert.equal(output.at(-1).end,true);
    console.log('390 px formatted PDF: all 48 ordered rows, native header repeated on landscape sheets, vertical merge preserved, portrait appendix retained');
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;});
