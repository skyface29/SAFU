'use strict';
// Browser regression for inline STO pages. Only synthetic Word content and local assets.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'};
(async()=>{
  const server=http.createServer(async(req,res)=>{
    try{
      const u=new URL(req.url,'http://127.0.0.1');
      let f=path.resolve(root,'.'+decodeURIComponent(u.pathname));
      if(req.method!=='GET'||!f.startsWith(root+path.sep))throw new Error('Rejected');
      if((await fs.stat(f)).isDirectory())f=path.join(f,'index.html');
      res.setHeader('content-type',types[path.extname(f)]||'application/octet-stream');
      res.end(await fs.readFile(f));
    } catch {res.statusCode=404;res.end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    const origin='http://127.0.0.1:'+server.address().port;
    for(const [viewport,blocked] of [[{width:360,height:800},false],[{width:1240,height:900},false],[{width:390,height:844},true]]){
      const ctx=await browser.newContext({viewport,reducedMotion:'reduce'});
      await ctx.route('**/*',async r=>{
        const url=new URL(r.request().url());
        if(url.origin!==origin || (blocked && url.pathname.endsWith('/sto-print.js')))return r.abort();
        if(viewport.width===360 && url.pathname.endsWith('/paged.min.js'))await new Promise(resolve=>setTimeout(resolve,8200));
        return r.continue();
      });
      const p=await ctx.newPage(), errors=[];
      p.on('pageerror',e=>errors.push(e.stack));
      if (process.env.STO_INLINE_DEBUG) { p.on('console',m=>console.log('CONSOLE',m.type(),m.text())); p.on('requestfailed',r=>console.log('FAILED',r.url(),r.failure())); }
      await p.goto(origin+'/antiplagiat/#sto');
      if(viewport.width===1240){
        // The Word preview schedules a tab measurement after rendering.
        // Paged preview can detach a tab between render and that callback.
        await p.evaluate(async()=>{
          await loadScript('vendor/jszip.min.js');
          await loadScript('vendor/docx-preview.min.js?v=sto-tab-guard');
          const file=await StoTools.docxFromBody('<w:p><w:r><w:t>Оглавление</w:t><w:tab/><w:t>1</w:t></w:r></w:p>');
          const host=document.createElement('div');
          document.body.append(host);
          try{
            await window.docx.renderAsync(await file.arrayBuffer(),host,null,{experimental:true});
            const tab=host.querySelector('span[class$="-tab-stop"]');
            if(!tab)throw new Error('Synthetic preview has no tab');
            tab.remove();
            await new Promise(resolve=>setTimeout(resolve,750));
          }finally{host.remove();}
        });
        assert.deepEqual(errors,[]);
        console.log('✓ detached document tabs do not cause an uncaught preview error');
      }
      const sample=await p.evaluate(async()=>{
        const para=(text,heading=false)=>'<w:p>'+(heading?'<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>':'')+'<w:r><w:t>'+text+'</w:t></w:r></w:p>';
        const content=Array.from({length:38},(_,i)=>para('Абзац '+(i+1)+' с текстом учебной работы. Исходные параметры, условия эксперимента и наблюдения учитывались в одинаковом порядке.')).join('');
        const table='<w:tbl><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:tc>'+para('Строка для проверки таблицы')+'</w:tc></w:tr></w:tbl>';
        const field=kind=>'<w:r><w:fldChar w:fldCharType="'+kind+'"/></w:r>';
        const instruction=cmd=>'<w:r><w:instrText xml:space="preserve"> '+cmd+' </w:instrText></w:r>';
        const link=(anchor,label)=>'<w:hyperlink w:anchor="'+anchor+'"><w:r><w:t>'+label+'</w:t></w:r></w:hyperlink>';
        const row=(anchor,label,first,last)=>'<w:p>'+(first?field('begin')+instruction('TOC')+field('separate'):'')+
          link(anchor,label).replace('</w:hyperlink>','<w:r><w:tab/></w:r>'+field('begin')+
            instruction('PAGEREF '+anchor)+field('separate')+'<w:r><w:t>999</w:t></w:r>'+field('end')+'</w:hyperlink>')+
          (last?field('end'):'')+'</w:p>';
        const book=(id,anchor,title)=>para(title,true).replace('<w:r>', '<w:bookmarkStart w:id="'+id+'" w:name="'+anchor+'"/><w:r>').replace('</w:p>','<w:bookmarkEnd w:id="'+id+'"/></w:p>');
        const toc=para('Оглавление')+row('customIntro','Введение',true,false)+row('customEnd','Заключение',false,true);
        const f=await StoTools.docxFromBody(para('РЕФЕРАТ')+toc+book('7','customIntro','Введение')+
          content+table+book('8','customEnd','Заключение')+para('Итоговые сведения для проверки.')+
          '<w:p>'+link('customIntro','Перейти ко введению')+'</w:p>');
        return Array.from(new Uint8Array(await f.arrayBuffer()));
      });
      const upload=(name)=>p.locator('#stoFile').setInputFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from(sample)});
      await upload('Первый реферат.docx');
      await p.locator('#stoKind').waitFor();
      if(await p.locator('#kConfirm').isVisible())await p.locator('#kConfirm').click();
      // A failed optional report must leave a completed result on screen.
      if(viewport.width===360)await p.evaluate(()=>{
        window.stoKindReport=()=>new Promise((resolve,reject)=>{
          window.finishReport=()=>reject(new Error('Report unavailable in regression test'));
        });
      });
      let downloads=0, pickers=0;
      p.on('download',()=>downloads++);
      p.on('filechooser',()=>pickers++);
      await p.locator('#stoGo').click();
      const host=p.locator('#stoInline iframe');
      await host.waitFor();
      if(blocked){
        await p.locator('#stoInline').getByText('Готовлю страницы документа…').waitFor();
        await p.getByText('Текстовый предпросмотр',{exact:true}).waitFor({timeout:11000});
        const text=p.getByRole('region',{name:'Текст готового документа'});
        await text.getByRole('heading',{name:'Введение',exact:true}).waitFor();
        await text.locator('td').getByText('Строка для проверки таблицы').waitFor();
        await text.getByText('Итоговые сведения для проверки.',{exact:true}).waitFor();
        assert.equal(await host.count(),0);
        assert.equal(await p.locator('#stoPdf').isVisible(),true);
        assert.equal(ctx.pages().length,1);
        assert.deepEqual(errors,[]);
        console.log('✓ 390 px: blocked viewer shows status then readable inline text and tables, export is still offered');
        await ctx.close();
        continue;
      }
      assert.equal(await host.getAttribute('sandbox'),'allow-scripts');
      assert.equal(await host.evaluate(f=>f.contentDocument===null),true);
      await p.getByRole('heading',{name:'Работа оформлена'}).waitFor();
      assert.equal(await p.locator('#stoDrop').isHidden(),true);
      assert.equal(await p.locator('#stoDl').isVisible(),true);
      assert.equal(p.url(),origin+'/antiplagiat/#sto');
      assert.equal(await p.locator('dialog[open]').count(),0);
      assert.equal(ctx.pages().length,1);
      const frame=p.frameLocator('#stoInline iframe');
      const pager=frame.locator('#pager'), print=frame.locator('#print');
      try{await pager.waitFor({timeout:30000});}
      catch(e){throw Error(errors.join('\n')+'; '+(await frame.locator('#status').textContent())+'; '+e.message);}
      await p.locator('#stoInline').getByText('Готовлю страницы документа…').waitFor({state:'detached'});
      assert.equal(await print.isHidden(),true);
      const current=frame.locator('#current');
      const label=await current.innerText();
      assert.match(label,/^1 \/ [2-9][0-9]*$/);
      assert.equal(await frame.locator('.pagedjs_page:visible').count(),1);
      await frame.locator('#next').click();
      assert.match(await current.innerText(),/^2 \/ /);
      await frame.locator('#prev').click();
      assert.equal(await current.innerText(),label);
      await frame.locator('#zoom').click();
      assert.equal(await frame.locator('#zoom').getAttribute('aria-pressed'),'true');
      await frame.locator('#zoom').click();
      assert.equal(await frame.locator('#zoom').getAttribute('aria-pressed'),'false');
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));

      const inlineToc=frame.locator('a.sto-print-toc');
      assert.equal(await inlineToc.count(),2,'native cached field detects arbitrary bookmark names');
      const targetPages=await inlineToc.evaluateAll(rows=>{
        const pages=[...document.querySelectorAll('#pages .pagedjs_page')];
        return rows.map(a=>{
          const target=document.getElementById(a.getAttribute('href').slice(1));
          const sheet=target.closest('.pagedjs_page');
          return [pages.indexOf(sheet)+1,a.querySelector('.sto-print-toc-number').textContent];
        });
      });
      assert.ok(targetPages.every(([actual,printed])=>actual>1&&String(actual)===printed),'TOC numbers match physical pages');
      assert.equal(await frame.locator('a[href="#customIntro"]').count(),2);
      assert.equal((await frame.locator('a[href="#customIntro"]:not(.sto-print-toc)').textContent()).replace(/\s+/g,' '),'Перейти ко введению','ordinary reference to same bookmark untouched');
      for(let scan=0;scan<15 && !await inlineToc.last().isVisible();scan++) await frame.locator('#next').click();
      await inlineToc.last().click();
      assert.match(await current.textContent(),new RegExp('^'+targetPages[1][0]+' / '));

      // Enable just the local export mode while exercising the ordinary PDF button.
      await p.evaluate(()=>{PAY.on=false;});
      await p.locator('#stoPdf').click();
      const modal=p.locator('dialog[open]');
      await modal.waitFor();
      assert.equal(await modal.locator('iframe').getAttribute('sandbox'),'allow-scripts allow-modals');
      const printing=p.frameLocator('dialog[open] iframe').locator('#print');
      await printing.waitFor();
      await p.waitForFunction(()=>!!document.querySelector('dialog[open]'));
      const printFrame=p.frameLocator('dialog[open] iframe');
      await printFrame.locator('#print:enabled').waitFor({timeout:30000});
      assert.equal(await printing.isEnabled(),true);
      const printedTargets=await printFrame.locator('a.sto-print-toc').evaluateAll(rows=>{
        const pages=[...document.querySelectorAll('#pages .pagedjs_page')];
        return rows.map(a=>{
          const id=a.getAttribute('href').slice(1);
          const target=document.getElementById(id);
          return [id,pages.indexOf(target?.closest('.pagedjs_page'))+1,
            a.querySelector('.sto-print-toc-number')?.textContent];
        });
      });
      // Validate each layout against its own physically laid-out sheets. The
      // embedded preview and print dialog can differ across browser versions.
      assert.deepEqual(printedTargets.map(x=>x[0]),['customIntro','customEnd'],'print preserves both bookmark destinations');
      assert.ok(printedTargets.every(([,actual,label])=>actual>1&&String(actual)===label),
        'printed labels match the actual PDF destination sheets');
      assert.equal(await printFrame.locator('a.sto-print-toc').filter({hasText:'999'}).count(),0,'stale Word cache is not printed');
      await modal.getByRole('button',{name:'Закрыть PDF'}).click();
      await modal.waitFor({state:'detached'});
      assert.equal(await pager.isVisible(),true);
      if(viewport.width===360){
        await p.waitForFunction(()=>typeof window.finishReport==='function');
        assert.equal(await p.locator('#stoReady').textContent(),'Проверяю оформление…');
        await p.evaluate(()=>window.finishReport());
        await p.getByText('Не удалось завершить автопроверку. Готовый DOCX доступен выше.').waitFor();
        assert.equal(await p.locator('#stoDrop').isHidden(),true);
        assert.equal(await p.locator('#stoDl').isVisible(),true);
        await p.getByRole('button',{name:'Показать текст',exact:true}).click();
        await p.getByRole('region',{name:'Текст готового документа'}).getByText('Итоговые сведения для проверки.',{exact:true}).waitFor();
        assert.equal(await host.count(),0);
        await p.getByRole('button',{name:'Показать страницы',exact:true}).click();
        await pager.waitFor({timeout:26000});
      }
      assert.deepEqual([downloads,pickers],[0,0]);
      await upload('Второй реферат.docx');
      await host.waitFor({state:'detached'});
      assert.deepEqual(errors,[]);
      console.log('✓ '+viewport.width+' px: inline navigation and zoom, separate print, no stale preview after replacement');
      await ctx.close();
    }
  } finally {await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;});
