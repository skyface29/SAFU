'use strict';
// Synthetic UI tests with an actually formatted DOCX. No real records or production requests.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const useWebKit=process.env.STO_MOTION_ENGINE==='webkit';
const root=path.resolve(process.env.STO_TEST_SITE || path.join(__dirname,'..','..'));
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
    browser=useWebKit ? await webkit.launch() : await chromium.launch(process.env.CHROME ? {executablePath:process.env.CHROME} : {});
    const base='http://127.0.0.1:'+server.address().port;
    const sizes=useWebKit ? [[390,'no-preference'],[390,'reduce']] : [[390,'no-preference'],[1280,'no-preference'],[390,'reduce']];
    for(const [width,motion] of sizes){
      const context=await browser.newContext({viewport:{width,height:844},reducedMotion:motion,...(useWebKit?{isMobile:true,hasTouch:true,deviceScaleFactor:3}:{})});
      await context.route('**/*',route=>route.request().url().startsWith(base+'/')&&route.request().method()==='GET'?route.continue():route.abort());
      const page=await context.newPage(), errors=[];
      page.on('pageerror',err=>errors.push(err.message));
      await page.goto(base+'/antiplagiat/#sto');
      const file=Buffer.from(await page.evaluate(async()=>{
        const p=txt=>'<w:p><w:r><w:t>'+txt+'</w:t></w:r></w:p>';
        return [...new Uint8Array(await (await StoTools.docxFromBody(p('Введение')+
          p('Проверяем оформление тестовой работы.')+p('Заключение')+p('Результат сохранён.'))).arrayBuffer())];
      }));
      const upload={name:'Реферат синтетический.docx',mimeType:MIME,buffer:file};
      await page.locator('#stoFile').setInputFiles(upload);
      await page.locator('#stoKind').waitFor();
      if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
      // Keep the real formatter behind a gate long enough to inspect the processing state.
      await page.evaluate(()=>{
        const original=Formatter.formatDocx;
        Formatter.formatDocx=async(...args)=>{
          await new Promise((resolve,reject)=>{window.stoTestContinue=resolve;window.stoTestReject=reject;});
          Formatter.formatDocx=original;
          return original(...args);
        };
        window.motionLog=[];
        document.addEventListener('animationstart',e=>{
          if (e.target.closest?.('#stoRes')) window.motionLog.push(e.animationName);
        });
      });
      const action=page.locator('#stoGo');
      await action.click();
      const processing=page.getByRole('status').filter({hasText:'Оформляю документ'});
      await processing.waitFor();
      assert.equal(await action.isDisabled(),true);
      assert.equal(await action.evaluate(e=>getComputedStyle(e,'::before').animationName),motion==='reduce'?'none':'stoMotionSpin');
      assert.equal(await processing.locator('svg').count(),1,'processing has an animation icon');
      assert.equal(await processing.locator('svg').getAttribute('aria-hidden'),'true');
      assert.equal(await processing.locator('.sto-motion-spin').evaluate(e=>getComputedStyle(e).animationName),motion==='reduce'?'none':'stoMotionSpin');
      if(process.env.STO_MOTION_PNG) await processing.screenshot({path:path.join(process.env.STO_MOTION_PNG,'processing-'+width+'-'+motion+'.png')});
      await page.waitForFunction(()=>typeof window.stoTestContinue==="function");
      await page.evaluate(()=>window.stoTestContinue());
      const heading=page.getByRole('heading',{name:'Работа оформлена'});
      await heading.waitFor();
      assert.equal(await processing.count(),0);
      assert.equal(await page.locator('#stoResultHead .sto-motion-ring').evaluate(e=>getComputedStyle(e).animationName),motion==='reduce'?'none':'stoMotionDraw');
      if (motion==='no-preference') {
        await page.waitForFunction(()=>window.motionLog.includes('stoMotionSpin')&&window.motionLog.includes('stoMotionDraw'));
      } else {
        assert.deepEqual(await page.evaluate(()=>window.motionLog.filter(name=>name.startsWith('stoMotion'))),[]);
      }
      await page.locator('#stoReady .sto-summary').waitFor();
      assert.equal(await page.locator('#stoDl').isVisible(),true);
      if(process.env.STO_MOTION_PNG) {
        const tick=page.locator('#stoResultHead .sto-motion-tick');
        await page.waitForFunction(()=>Number.parseFloat(getComputedStyle(document.querySelector('.sto-motion-tick')).strokeDashoffset)===0);
        assert.equal(await tick.isVisible(),true);
        await page.locator('#stoResultHead').screenshot({path:path.join(process.env.STO_MOTION_PNG,'ready-'+width+'-'+motion+'.png')});
      }
      // Exercise the real formatter without a gate. The processing icon has
      // already painted when ZIP/XML work begins, including on the fast path.
      const stress=process.env.STO_MOTION_DOCX;
      await page.locator('#stoFile').setInputFiles(stress ? {name:path.basename(stress),mimeType:MIME,buffer:await fs.readFile(stress)} : upload);
      await page.locator('#stoKind').waitFor();
      if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
      await page.evaluate(()=>{
        window.motionLog=[];
        const original=Formatter.formatDocx;
        Formatter.formatDocx=(...args)=>{
          Formatter.formatDocx=original;
          const state=document.querySelector('#stoRes .sto-processing');
          window.stoFast={
            spinnerStarted:window.motionLog.includes('stoMotionSpin'),
            visible:state && state.getBoundingClientRect().bottom>0 && state.getBoundingClientRect().top<innerHeight,
            busy:document.getElementById('stoGo').getAttribute('aria-busy')
          };
          return original(...args);
        };
      });
      await action.click();
      await heading.waitFor();
      const fast=await page.evaluate(()=>window.stoFast);
      assert.equal(fast.spinnerStarted,motion!=='reduce','processing paints before actual formatting');
      assert.equal(fast.visible,true,'status is inside the viewport');
      assert.equal(fast.busy,'true');
      assert.equal(await action.getAttribute('aria-busy'),null);
      assert.equal(await page.locator('#stoDl').isVisible(),true);
      assert.equal(await page.locator('.sto-result-mark').evaluate(e=>getComputedStyle(e).animationName),motion==='reduce'?'none':'stoMotionConfirm');
      if(motion==='no-preference')await page.waitForFunction(()=>window.motionLog.includes('stoMotionConfirm'));
      await page.locator('#stoFile').setInputFiles(upload);
      await page.locator('#stoKind').waitFor();
      if(await page.locator('#kConfirm').isVisible())await page.locator('#kConfirm').click();
      await page.evaluate(()=>{Formatter.formatDocx=()=>Promise.reject(Error('Ошибка тестового оформления'));});
      await action.click();
      await page.getByText('Ошибка тестового оформления',{exact:true}).waitFor();
      assert.equal(await processing.count(),0);
      assert.equal(await heading.count(),0);
      assert.equal(await action.isEnabled(),true);
      // The unmodified export path must never show STO processing/completion.
      await page.locator('#sourcePdfFile').setInputFiles(upload);
      const modal=page.getByRole('dialog',{name:'DOCX → PDF без правок'});
      await modal.frameLocator('iframe').locator('#print:enabled').waitFor();
      assert.equal(await processing.count(),0);
      assert.equal(await heading.count(),0);
      assert.deepEqual(errors,[]);
      console.log(browser.browserType().name()+' '+width+' px '+motion+': actual formatting, processing and completion states, failed operation recovery, independent source export');
      await context.close();
    }
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;});
