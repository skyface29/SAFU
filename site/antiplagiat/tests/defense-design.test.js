'use strict';
// Regression for editorial slide layouts and the exact Browser / PPTX line model.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css'};
const out=process.env.DEFENSE_DESIGN_OUT;
(async()=>{
  const server=http.createServer(async(req,res)=>{
    try{
      let f=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname));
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
    const context=await browser.newContext({viewport:{width:1280,height:900},acceptDownloads:true,reducedMotion:'reduce'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage(),errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.goto(origin+'/antiplagiat/#zashita');
    assert.equal(await page.locator('#zTheme input:checked').inputValue(),'protocol');
    const result=await page.evaluate(async()=>{
      const check=(condition,l)=>{if(!condition)throw Error(l);};
      const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
      canvas.width=1000;canvas.height=460;ctx.fillStyle='#fffcf5';ctx.fillRect(0,0,1000,460);
      ctx.fillStyle='#205d57';ctx.font='bold 34px Arial';ctx.fillText('СИНТЕТИЧЕСКИЕ ИЗМЕРЕНИЯ',47,57);
      ctx.strokeStyle='#cdd3c4';ctx.lineWidth=2;
      for(let i=0;i<5;i++){ctx.beginPath();ctx.moveTo(55,105+i*64);ctx.lineTo(942,105+i*64);ctx.stroke();}
      ctx.fillStyle='#205d57';ctx.fillRect(104,135,737,51);ctx.fillRect(104,250,341,51);
      ctx.fillStyle='#172e34';ctx.font='29px Arial';ctx.fillText('34 с',852,171);ctx.fillText('12 с',460,284);
      ctx.fillText('Без кэша',107,218);ctx.fillText('С кэшем',107,335);
      const data=new Uint8Array(await (await new Promise(r=>canvas.toBlob(r))).arrayBuffer());
      const f={caption:'Рисунок 1. Два запуска на одном синтетическом наборе. Длина полос показывает время выполнения.',data,ext:'png',ratio:1000/460};
      const detail='Исходные файлы оставались одинаковыми. Порядок запуска и версия среды исполнения предварительно зафиксированы в журнале измерений.';
      const slideCases=[
        {kind:'title',title:'Проектирование эксперимента для сравнения скорости сборки с локальным кэшем и без сохранения промежуточных результатов',body:['Учебный пример, не данные вашей работы','Инженерия программного обеспечения · 2026','Условный эксперимент на одном наборе файлов']},
        {kind:'goal',title:'Что сравнивали в этой работе',body:['Измерить, меняется ли время повторной сборки проекта, если исходные файлы и параметры исполнения остаются теми же.',detail,'Сопоставить результаты с контрольным запуском без кэша.','Отдельно показать ограничения теста и границы применимости.']},
        {kind:'process',title:'Порядок эксперимента',steps:['Подготовить контрольную копию исходного проекта','Запустить первую сборку с очищенным кэшем','Повторить измерение без изменения входного набора','Сопоставить время и проверить журнал исполнения'],body:[]},
        {kind:'section',title:'Контрольный набор и особенности условий измерения',body:[detail,'Условия среды и параметры исполнения одинаковы для двух запусков.','Отдельно контролировалось время записи готового результата в каталог.']},
        {kind:'figure',title:'Два запуска на одном наборе файлов',body:[],figure:f},
        {kind:'result',title:'Что получилось',body:['В повторном запуске сборка заняла 12 секунд против 34 секунд без кэша на том же синтетическом наборе.',detail,'Измерение выполнено только на одном компьютере.','Разброс значений по этой паре запусков оценить нельзя.']},
        {kind:'end',title:'Вопросы и обсуждение',body:['Контрольные допущения','Ограничения эксперимента']}
      ].map((s,i)=>({...s,cue:'Подсказка '+(i+1),note:'Подготовленный учебный пример.'}));
      const scenarios=[...Object.keys(Zashita.themes)];
      const lineChecks=[];
      const lum=hex=>{
        const values=hex.match(/../g).map(s=>parseInt(s,16)/255).map(t=>t<=.04045?t/12.92:((t+.055)/1.055)**2.4);
        return .2126*values[0]+.7152*values[1]+.0722*values[2];
      };
      const rgbContrast=(a,b)=>{const x=lum(a),y=lum(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
      const fit=document.createElement('canvas').getContext('2d');
      const nsA='http://schemas.openxmlformats.org/drawingml/2006/main',nsP='http://schemas.openxmlformats.org/presentationml/2006/main';
      for(const theme of scenarios) {
        const scenes=slideCases.map((s,i)=>Zashita.scene(s,i+1,slideCases.length,theme));
        const deck=await Zashita.exportDeck(slideCases,theme);
        const files=await Formatter.unzip(await deck.arrayBuffer());
        const dec=new TextDecoder(), reader=new DOMParser();
        scenes.forEach((items,i)=>{
          const prefix=theme+'/'+slideCases[i].kind;
          const texts=items.filter(v=>v.value!==undefined);
          const doc=reader.parseFromString(dec.decode(files.find(f=>f.name==='ppt/slides/slide'+(i+1)+'.xml').data),'application/xml');
          check(!doc.querySelector('parsererror'),prefix+' DrawingML is valid');
          const boxes=Array.from(doc.getElementsByTagNameNS(nsP,'sp')).filter(s=>s.getElementsByTagNameNS(nsP,'txBody').length);
          check(boxes.length===texts.length,prefix+' editable text shape count');
          texts.forEach((t,j)=>{
            fit.font=(t.bold?'bold ':'')+(t.size*96/72)+'px Arial';
            check(t.x>=0&&t.y>=0&&t.x+t.w<=13.334&&t.y+t.h<=7.501,prefix+' viewport: '+t.value);
            check(t.lines.every(l=>fit.measureText(l).width<=t.w*96+.01),prefix+' line width: '+t.value);
            check(t.lines.length*t.size*1.10<=t.h*72+.01,prefix+' line height: '+t.value);
            const xml=boxes[j], lines=Array.from(xml.getElementsByTagNameNS(nsA,'t')).map(e=>e.textContent);
            check(lines.join('\n')===t.lines.join('\n'),prefix+' export and preview line parity');
            if(theme==='protocol'){
              const bg=items.slice(0,items.indexOf(t)).reverse().find(s=>s.fill&&s.x<=t.x+t.w/2&&s.x+s.w>=t.x+t.w/2&&s.y<=t.y+t.h/2&&s.y+s.h>=t.y+t.h/2);
              check(bg&&rgbContrast(t.fg,bg.fill)>=4.5,prefix+' text contrast: '+t.value);
            }
            lineChecks.push(t.lines.length);
          });
          if(slideCases[i].kind==='figure') {
            const picture=items.find(t=>t.figure);
            check(!!picture&&Math.abs(picture.w/picture.h-f.ratio)<.001,prefix+' retain figure aspect ratio');
          }
        });
      }
      window.syntheticDeck=slideCases;
      const host=document.createElement('div');host.id='design-harness';document.body.appendChild(host);
      const picker={value:'protocol',select(t){this.value=t;this.onChoice?.();}};
      const r={slides:slideCases,theme:'protocol',warnings:[],questions:[],
        speech:{estimate:180,segments:slideCases.map((s,i)=>({start:i*20,seconds:20}))}};
      ZashitaUI.studio(host,r,{filename:'Учебный пример',picker,save:(blob,name)=>{
        const url=URL.createObjectURL(blob), a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),4000);
      }});
      return {themes:scenarios.length,scenes:scenarios.length*slideCases.length,lines:lineChecks.reduce((a,b)=>a+b,0)};
    });
    const checkPreview=async()=>{
      const verdict=await page.locator('#design-harness .z-preview').evaluate(el=>{
        const fail=[];
        for(const node of el.querySelectorAll('.z-text')) {
          const box=node.getBoundingClientRect(), range=document.createRange();range.selectNodeContents(node.firstElementChild);
          for(const r of range.getClientRects())if(r.left<box.left-1.5||r.right>box.right+1.5||r.top<box.top-2||r.bottom>box.bottom+2)fail.push(node.textContent);
        }
        return fail;
      });
      assert.deepEqual(verdict,[]);
    };
    if(out)await fs.mkdir(out,{recursive:true});
    const preview=page.locator('#design-harness .z-preview');
    for(let i=0;i<7;i++){
      await checkPreview();
      if(out)await preview.screenshot({path:path.join(out,'protocol-preview-'+(i+1)+'.png')});
      if(i<6)await page.locator('#design-harness [data-z-next]').click();
    }
    await page.setViewportSize({width:390,height:844});
    for(let i=6;i>=0;i--){
      await checkPreview();
      if(i>0)await page.locator('#design-harness [data-z-prev]').click();
    }
    if(out)await preview.screenshot({path:path.join(out,'protocol-mobile.png')});
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#design-harness [data-z-deck]').click()]);
    assert.ok(download.suggestedFilename().endsWith('.pptx'));
    assert.equal(await download.failure(),null);
    if(out)await download.saveAs(path.join(out,'protocol-test.pptx'));
    // Keep an explicit stored preference; no forced migration to the new default.
    await page.evaluate(()=>localStorage.setItem('iceberg.defense.theme','forest'));
    await page.reload();
    assert.equal(await page.locator('#zTheme input:checked').inputValue(),'forest');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify(result)+'; all 7 editorial slides fit desktop and mobile, rendered line parity, PPTX download.');
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(err=>{console.error(err);process.exitCode=1;});
