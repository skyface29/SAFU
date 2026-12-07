'use strict';
// Local UI regression coverage. Inputs are small synthetic documents, not attack samples.
const {chromium}=require('playwright');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'};
const DOCX='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const file=(name,buffer)=>({name,mimeType:name.endsWith('.pdf')?'application/pdf':DOCX,buffer});
const fixture=async name=>fs.readFile(path.join(__dirname,'fixtures','import',name));

test('invalid file import, recovery and offline Defense',async t=>{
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
    const c=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true,reducedMotion:'reduce'});
    await c.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await c.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const reset=()=>p.goto(origin+'/antiplagiat/#zashita');
    await reset();
    const paragraph='<w:p><w:r><w:t>Введение. Кэш измеряли трижды. Итоговое время 12 секунд. Значения проверены.</w:t></w:r></w:p>';
    const packs=await p.evaluate(async body=>{
      const good=await StoTools.docxFromBody(body), empty=await StoTools.docxFromBody('');
      const dec=new TextDecoder(), enc=new TextEncoder();
      const parts=await Formatter.unzip(await good.arrayBuffer());
      const pack=async entries=>Array.from(new Uint8Array(await (await Formatter.zipFiles(entries)).arrayBuffer()));
      return {
        good:Array.from(new Uint8Array(await good.arrayBuffer())),
        empty:Array.from(new Uint8Array(await empty.arrayBuffer())),
        missing:await pack(parts.filter(e=>e.name!=='word/document.xml')),
        broken:await pack(parts.map(e=>e.name==='word/document.xml'?{...e,data:enc.encode(dec.decode(e.data).replace('</w:body>',''))}:e))
      };
    },paragraph);
    const upload=payload=>p.locator('#stoFile').setInputFiles(payload);
    const error=p.locator('#zImportErr'),button=p.locator('#stoZTop');
    const awaitError=async regex=>{
      await p.waitForFunction(()=>!!document.querySelector('#zImportErr').textContent,null,{timeout:3500});
      assert.match(await error.innerText(),regex);
    };
    const bad=async (name,payload,message)=>{
      await t.test(name, async()=>{
        await reset();
        await upload(payload);
        await awaitError(message);
        assert.equal(await button.isDisabled(),true);
        assert.equal(await p.locator('#payModal.on,.z-studio').count(),0);
      });
    };
    await bad('file extension not supported',file('практика.doc',Buffer.from('fixture')),/Загрузите DOCX или PDF/);
    await bad('broken PDF',file('обрыв.pdf',Buffer.from('%PDF-1.4\n')),/не удалось прочитать PDF|PDF не содержит|PDF документ/i);
    await bad('password protected PDF',file('пароль.pdf',await fixture('locked.pdf')),/защищён паролем/i);
    await bad('201-page PDF',file('201.pdf',await fixture('too-many.pdf')),/до 200 страниц/i);
    await bad('valid Word package with empty body',file('пустая-работа.docx',Buffer.from(packs.empty)),/нет содержимого/);
    await t.test('PDF over byte limit is refused before parsing',async()=>{
      await assert.rejects(p.evaluate(async()=>{
        const f=new File([new Uint8Array(30 * 1024 * 1024 + 1)],'large.pdf');
        return StoInput.toDocx(f);
      }),/до 30 МБ/);
    });
    await bad('zero-byte DOCX',file('пустой.docx',Buffer.alloc(0)),/DOCX|Word/i);
    await bad('TXT renamed DOCX',file('не-word.docx',Buffer.from('plain text')),/DOCX|Word/i);
    await bad('truncated DOCX',file('обрыв.docx',Buffer.from(packs.good).subarray(0,200)),/DOCX|Word/i);
    await bad('package missing Word document',file('без-документа.docx',Buffer.from(packs.missing)),/DOCX|Word/i);
    await bad('package with malformed Word XML',file('битый-xml.docx',Buffer.from(packs.broken)),/DOCX|Word/i);
    await t.test('bad replacement preserves previous file and allows next valid upload',async()=>{
      await reset();
      await upload(file('Первая.docx',Buffer.from(packs.good)));
      await p.waitForFunction(()=>document.querySelector('#zHint').textContent.includes('Первая'));
      await upload(file('обрыв.pdf',Buffer.from('%PDF-1.4\n')));
      await awaitError(/не удалось прочитать PDF|PDF не содержит|PDF документ/i);
      assert.match(await p.locator('#zHint').innerText(),/Первая/);
      assert.equal(await button.isEnabled(),true);
      await upload(file('Новая работа.docx',Buffer.from(packs.good)));
      await p.waitForFunction(()=>document.querySelector('#zHint').textContent.includes('Новая работа'));
      assert.equal(await error.innerText(),'');
      await p.evaluate(()=>{PAY.on=false;});
      await button.click();
      await p.locator('.z-studio').waitFor();
      for(const [selector,extension] of [['[data-z-deck]','pptx'],['[data-z-doc]','docx']]){
        const [dl]=await Promise.all([p.waitForEvent('download'),p.locator(selector).click()]);
        assert.match(dl.suggestedFilename(),new RegExp('Новая работа.*\\.'+extension+'$'));
        const bytes=await fs.readFile(await dl.path());
        assert.equal(bytes.subarray(0,2).toString(),'PK');
      }
    });
    await t.test('СТО refuses bad Word input before enabling formatting',async()=>{
      await p.goto(origin+'/antiplagiat/?fresh=1#sto');
      await upload(file('сломанный.docx',Buffer.from(packs.broken)));
      await p.waitForFunction(()=>!!document.querySelector('#stoErr').textContent);
      assert.match(await p.locator('#stoErr').innerText(),/не удалось прочитать DOCX/i);
      assert.equal(await p.locator('#stoGo').isDisabled(),true);
    });
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
