'use strict';

const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const types = {'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'};

(async () => {
  const server=http.createServer(async(req,res)=>{
    try{
      let f=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
      if(!f.startsWith(root+path.sep)) throw new Error('Bad path');
      if((await fs.stat(f)).isDirectory()) f=path.join(f,'index.html');
      res.setHeader('content-type',types[path.extname(f)]||'application/octet-stream');
      res.end(await fs.readFile(f));
    } catch { res.statusCode=404; res.end('Not found'); }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const local='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    const context=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true,reducedMotion:'reduce'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===local?route.continue():route.abort());
    const page=await context.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(local+'/antiplagiat/#zashita');
    await page.locator('#modes [data-mode="zashita"]').click();
    assert.ok(await page.locator('#zHeading').isVisible());
    await page.waitForFunction(()=>{
      const top=document.querySelector('#zHeading').getBoundingClientRect().top;
      return top>=document.querySelector('#modes').getBoundingClientRect().bottom && top<innerHeight;
    },null,{timeout:5000});

    assert.equal(await page.locator('#stoZTop').isDisabled(),true);
    assert.ok(await page.locator('#zTheme').evaluate(el=>el.getBoundingClientRect().bottom <
      document.querySelector('#zDrop').getBoundingClientRect().top),'Themes go before the file input');
    let dialogs=0;page.on('filechooser',()=>dialogs++);
    await page.locator('#zExample summary').click();
    await page.locator('.z-demo-slide [class*=z-text]').first().waitFor();
    assert.match(await page.locator('[data-demo-position]').innerText(),/Пример 1 из 3/);
    await page.locator('[data-demo-next]').click();
    assert.match(await page.locator('[data-demo-position]').innerText(),/Пример 2 из 3/);
    await page.locator('#zTheme input[value="forest"]').check();
    assert.equal(await page.locator('.z-demo-slide').getAttribute('data-theme'),'forest');
    assert.equal(await page.locator('#payModal.on').count(),0);
    assert.equal(dialogs,0);
    await page.locator('#zExample summary').click();
    const sample=await page.evaluate(async()=>{
      const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const PR='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
      const p=(s,heading)=>'<w:p>'+(heading?'<w:pPr><w:pStyle w:val="Heading'+heading+'"/></w:pPr>':'')+'<w:r><w:t>'+s+'</w:t></w:r></w:p>';
      const drawing='<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="5486400" cy="2286000"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><a:blip xmlns:r="'+PR+'" r:embed="rIdImage"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
      const body=p('ЛАБОРАТОРНАЯ РАБОТА № 4')+p('Введение',1)+p('Измерение времени сборки помогает сравнить влияние кэша на повторные запуски.')+
        p('Цель: сравнить холодную и повторную сборки на одном наборе файлов.')+
        p('Задачи: 1) измерить холодный запуск; 2) сравнить повторные запуски; 3) описать ограничение эксперимента.')+
        p('Ход работы',1)+p('Подготовка стенда',2)+p('Для эксперимента выбраны одинаковые исходники, единый компилятор и одинаковый набор параметров. Версии инструментов зафиксированы до начала измерений.')+
        p('Запуск с пустым кэшем',2)+p('Первый запуск выполнялся после очистки локального кэша. Время измерялось от запуска команды до записи готового результата в каталог.')+
        drawing+p('Рисунок 1. Сравнение холодной и повторной сборок')+
        p('Повторная сборка',2)+p('Повторный запуск использовал те же входные файлы. На диаграмме показаны результаты двух запусков, время приведено в секундах.')+
        p('Ограничения',2)+p('Эксперимент проведён на одном компьютере. Результат не учитывает влияние сетевой задержки и фоновой нагрузки.')+
        p('Выводы',1)+p('Время повторной сборки составило 12 секунд против 34 секунд при холодном запуске. Выборка из двух запусков не позволяет оценить разброс измерений.')+
        p('Список источников',1)+p('Этой библиографической записи не должно быть ни на слайдах, ни в речи.');
      const seed=await StoTools.docxFromBody(body), enc=new TextEncoder(), dec=new TextDecoder();
      const zip=await Formatter.unzip(await seed.arrayBuffer());
      // The generated sample contains only shaped synthetic bars, never student screenshots.
      const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=450;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#f0f8f6';ctx.fillRect(0,0,1080,450);
      ctx.fillStyle='#173544';ctx.font='bold 44px Arial';ctx.fillText('ПОВТОРНАЯ СБОРКА',60,75);
      ctx.font='34px Arial';ctx.fillText('Холодная',60,165);ctx.fillText('Повторная',60,300);
      ctx.fillStyle='#285263';ctx.fillRect(60,186,820,49);ctx.fillStyle='#28a087';ctx.fillRect(60,321,290,49);
      ctx.fillStyle='#173544';ctx.fillText('34 с',901,222);ctx.fillText('12 с',367,357);
      const png=new Uint8Array(await (await new Promise(r=>canvas.toBlob(r,'image/png'))).arrayBuffer());
      const rel=zip.find(f=>f.name==='word/_rels/document.xml.rels');
      rel.data=enc.encode(dec.decode(rel.data).replace('</Relationships>','<Relationship Id="rIdImage" Type="'+PR+'/image" Target="media/timings.png"/></Relationships>'));
      const ct=zip.find(f=>f.name==='[Content_Types].xml');
      if(!dec.decode(ct.data).includes('Extension="png"')) ct.data=enc.encode(dec.decode(ct.data).replace('</Types>','<Default Extension="png" ContentType="image/png"/></Types>'));
      zip.push({name:'word/media/timings.png',data:png});
      const blob=await Formatter.zipFiles(zip);
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    const data=Buffer.from(sample);
    const values=await page.evaluate(async bytes=>{
      const buf=new Uint8Array(bytes).buffer;
      const metadata={topic:'Влияние кэша на время сборки проекта',student:'Анна Смирнова',group:'Группа 154101',discipline:'Инженерия ПО',year:'2026',city:'Архангельск'};
      const short=await Zashita.build(buf,{minutes:3,theme:'paper',title:metadata});
      const long=await Zashita.build(buf,{minutes:7,theme:'polar',title:metadata});
      const zip=await Formatter.unzip(await long.pptx.arrayBuffer());
      const byName=new Map(zip.map(x=>[x.name,x.data]));
      const dec=new TextDecoder();
      const reader=new DOMParser();
      const malformed=zip.filter(x=>/\.(xml|rels)$/.test(x.name)&&reader.parseFromString(dec.decode(x.data),'application/xml').querySelector('parsererror')).map(x=>x.name);
      const little=await StoTools.docxFromBody('<w:p><w:r><w:t>Описана конфигурация стенда. Упоминается один параметр, но данных для выводов недостаточно.</w:t></w:r></w:p>');
      const sparse=await Zashita.build(await little.arrayBuffer(),{title:metadata});
      const doc=await ZashitaUI.makeDoc(long);
      return {
        theme:[short.theme,long.theme], length:[short.slides.length,long.slides.length],
        notes:long.slides.map((s,i)=>dec.decode(byName.get('ppt/notesSlides/notesSlide'+(i+1)+'.xml'))),
        slides:long.slides.map(s=>[s.kind,s.title,s.body]),
        plan:long.speech,
        questions:long.questions,
        hasImage:zip.some(x=>x.name.startsWith('ppt/media/')),
        malformed,
        skipped:!long.speech.text.includes('библиографической записи'),
        sparse:{warnings:sparse.warnings,hasResult:sparse.slides.some(s=>s.kind==='result'),text:sparse.speech.text},
        pptx:Array.from(new Uint8Array(await long.pptx.arrayBuffer())),
        doc:Array.from(new Uint8Array(await doc.arrayBuffer()))
      };
    },sample);
    assert.deepEqual(values.theme,['paper','polar']);
    assert.ok(values.length[1]>values.length[0]);
    assert.deepEqual(values.malformed,[]);
    assert.equal(values.notes.length,values.length[1]);
    assert.ok(values.notes.every(n=>n.includes('Подсказка:')));
    assert.ok(values.skipped && values.hasImage);
    assert.ok(values.slides.some(([kind])=>kind==='process'));
    assert.match(values.plan.text,/12 секунд против 34/);
    assert.ok(values.questions.some(q=>q.a.includes('два')||q.a.includes('12 секунд')));
    assert.equal(values.sparse.hasResult,false);
    assert.ok(values.sparse.warnings.some(w=>w.includes('выводы')));
    assert.ok(!values.sparse.text.includes('цель достигнута'));
    console.log('✓ Grounded facts, photo relationships, speaker notes, sparse source warnings and distinct presets');

    await page.locator('#stoFile').setInputFiles({name:'Сборка.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:data});
    await page.selectOption('#zMinutes','5');
    const themes=page.locator('#zTheme input');
    assert.equal(await themes.count(),7);
    assert.deepEqual(await page.locator('#zTheme [data-theme]').evaluateAll(els=>els.map(x=>x.dataset.theme)),['polar','paper','graphite','cobalt','forest','bordeaux','protocol']);
    if(process.env.DEFENSE_OUT) {
      await fs.mkdir(process.env.DEFENSE_OUT,{recursive:true});
      await page.locator('.z-theme-field').screenshot({path:path.join(process.env.DEFENSE_OUT,'Айсберг (галерея тем).png')});
    }
    await page.locator('#zTheme input[value="polar"]').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#zTheme input:checked').inputValue(),'paper');
    await page.locator('#zTheme input[value="graphite"]').check();
    assert.equal(await page.locator('.z-studio').count(),0,'Selecting a file must not start a paid action');
    await page.evaluate(()=>{ PAY.on=true; });
    await page.locator('#stoZTop').click();
    await page.locator('#payModal.on').waitFor();
    assert.equal(await page.locator('.z-studio').count(),0,'Keep the existing unlock before generation');
    assert.match(await page.locator('#zBuildGate').innerText(),/нужен код с «Защитой»/);
    // Keep requests isolated: change only the test context back to the free test mode.
    await page.evaluate(()=>{ PAY.on=false; document.querySelector('#payModal').classList.remove('on'); });
    await page.locator('#stoZTop').click();
    await page.locator('.z-studio').waitFor();
    assert.equal(await page.locator('.z-preview').evaluate(el=>document.activeElement===el),true);
    assert.ok(await page.locator('.z-preview').isVisible());
    await page.waitForFunction(()=>{
      const view=document.querySelector('.z-preview')?.getBoundingClientRect();
      return view && view.top>=document.querySelector('#modes').getBoundingClientRect().bottom && view.bottom<=innerHeight;
    },null,{timeout:5000});
    assert.match(await page.locator('.z-position').innerText(),/Слайд 1 из/);
    await page.locator('[data-z-next]').click();
    assert.match(await page.locator('.z-position').innerText(),/Слайд 2 из/);
    await page.locator('.z-preview').focus();
    await page.keyboard.press('ArrowLeft');
    assert.match(await page.locator('.z-position').innerText(),/Слайд 1 из/);
    assert.equal(await page.locator('[data-z-prev]').isDisabled(),true);
    assert.equal(await page.locator('.z-preview').getAttribute('data-theme'),'graphite');
    await page.locator('[data-z-next]').click();
    const cueBefore=await page.locator('.z-say').textContent();
    await page.selectOption('[data-z-theme]','forest');
    assert.equal(await page.locator('#zTheme input:checked').inputValue(),'forest');
    assert.match(await page.locator('.z-position').innerText(),/Слайд 2 из/);
    assert.equal(await page.locator('.z-say').textContent(),cueBefore);
    assert.equal(await page.locator('.z-preview').getAttribute('data-theme'),'forest');
    await page.locator('#zTheme input[value="cobalt"]').check();
    assert.equal(await page.locator('[data-z-theme]').inputValue(),'cobalt');
    assert.equal(await page.locator('.z-preview').getAttribute('data-theme'),'cobalt');
    for(const [selector,ext] of [['[data-z-deck]','.pptx'],['[data-z-doc]','.docx']]) {
      const [download]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
      assert.ok(download.suggestedFilename().endsWith(ext));
      assert.equal(await download.failure(),null);
      if(ext==='.pptx') {
        const bytes=Array.from(await fs.readFile(await download.path()));
        const contents=await page.evaluate(async data=>{
          const zip=await Formatter.unzip(new Uint8Array(data).buffer);
          const title=new TextDecoder().decode(zip.find(x=>x.name==='ppt/slides/slide1.xml').data);
          const preview=Zashita.scene({kind:'title',title:'Пример',body:[]},1,4,document.querySelector('.z-preview').dataset.theme);
          return {title,background:preview[0].fill};
        },bytes);
        assert.equal(contents.background,'172D82');
        assert.ok(contents.title.includes(contents.background) && contents.title.includes('prst="ellipse"'),'Export uses the previewed theme geometry and color');
        if(process.env.DEFENSE_OUT) await fs.writeFile(path.join(process.env.DEFENSE_OUT,'Айсберг (Кобальт).pptx'),Buffer.from(bytes));
      }
    }
    const fits=await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1);
    assert.ok(fits,'Studio needs to fit a 390 px viewport');
    await page.reload();
    assert.equal(await page.locator('#zTheme input:checked').inputValue(),'cobalt');
    await page.setViewportSize({width:320,height:680});
    assert.ok(await page.evaluate(()=>document.querySelector('#zTheme').getBoundingClientRect().right<=innerWidth));
    assert.deepEqual(errors,[]);
    console.log('✓ Mobile-width Defense flow: select template, rehearse with buttons or keyboard, download PPTX and DOCX');
    if(process.env.DEFENSE_OUT) {
      await fs.mkdir(process.env.DEFENSE_OUT,{recursive:true});
      await fs.writeFile(path.join(process.env.DEFENSE_OUT,'Айсберг (пример презентации).pptx'),Buffer.from(values.pptx));
      await fs.writeFile(path.join(process.env.DEFENSE_OUT,'Айсберг (пример доклада).docx'),Buffer.from(values.doc));
    }
  } finally { await browser?.close(); await new Promise(resolve=>server.close(resolve)); }
})().then(()=>{
  // The existing website CI entry point runs all defense regressions.
  // Keeping orchestration here means a site-only merge won't start a native IPA release.
  const {execFileSync}=require('node:child_process');
  for(const name of ['defense-grounded','defense-adversarial','defense-readtime','defense-design','defense-word-outline']) {
    execFileSync(process.execPath,[path.join(__dirname,name+'.test.js')],{
      stdio:'inherit',
      env:{...process.env,DEFENSE_STRICT:'1',DEFENSE_STRICT_READTIME:'1'}
    });
  }
}).catch(error=>{console.error(error);process.exitCode=1;});
