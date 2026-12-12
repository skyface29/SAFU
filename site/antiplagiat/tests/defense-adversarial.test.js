'use strict';
// Synthetic-only defense tests. DEFENSE_STRICT=1 makes all quality probes release gates.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const types = {'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css'};
const escaped = s => s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const para = (text,level=0)=>'<w:p>'+(level?'<w:pPr><w:pStyle w:val="Heading'+level+'"/></w:pPr>':'')+'<w:r><w:t>'+escaped(text)+'</w:t></w:r></w:p>';
const table = rows => '<w:tbl>'+rows.map(r=>'<w:tr>'+r.map(c=>'<w:tc>'+para(c)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
const drawing = id=>'<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="5486400" cy="2286000"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="'+id+'"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
const lead=para('Введение',1)+para('Задача испытания связана с проверкой отклика учебного стенда по заранее выбранному показателю.')+
  para('Цель: проверить локальный учебный стенд без подключения внешних сервисов.')+
  para('Методика',1)+para('Замеры выполнялись независимыми запусками; каждое испытание занимало только один этап работы.');
const fixtures=[
  {id:'lab-short', kind:'Лабораторная работа', name:'Лабораторная №4', body:lead+para('Выводы',1)+para('Погрешность: 0,4 %.'), probes:['short-result']},
  {id:'course-table',kind:'Курсовая работа', name:'Курсовая', body:lead+para('Результаты',1)+table([['Режим','Задержка'],['БетаЛёд','13,7 мс'],['СеверТест','27,3 мс']])+para('Заключение',1)+para('Измерения выполнены в одном локальном контуре без внешнего трафика.'),probes:['table-pair']},
  {id:'report-caption-before',kind:'Отчёт по практике',name:'Практика',body:lead+para('Рисунок 2. Схема выхода на учебный режим')+drawing('rQaMedia')+para('Испытания',1)+para('После подключения датчика был записан независимый журнал учебных измерений.')+para('Заключение',1)+para('Один цикл измерения не подтверждает стабильность показаний в других условиях.'),images:['rQaMedia'],probes:['figure-before']},
  {id:'essay-sparse',kind:'Эссе',name:'Эссе',body:para('ЭССЕ')+para('Учебный пример содержит только наблюдение о данных, которых недостаточно для проверки гипотезы.'),probes:['sparse-no-invention']},
  {id:'diploma-abstract',kind:'Выпускная квалификационная работа',name:'ВКР',body:para('Аннотация',1)+para('Здесь добавлено описание учебного шаблона, а не наблюдение автора, ИСКЛЮЧИТЬАННОТАЦИЮ.')+para('Задачи: исключённый блок не может управлять задачами всего документа.')+lead+para('Заключение',1)+para('Температура снизилась на 13,7 °C; два прогона не объясняют причину.')+para('Список использованных источников',1)+para('Совершенно несвязанный источник ИСКЛЮЧИТЬССЫЛКУ: 9198 замеров.'),probes:['skip-abstract','skip-references','bounded-caveat']},
  {id:'article-heading-inline',kind:'Научная статья',name:'Статья',body:lead+para('Результаты исследования: медиана составляла 41,8 мс в контрольной группе.',1)+para('Ограничения',1)+para('Сравнение краткосрочное, тест не учитывает сезонные изменения в учебном ряду.'),probes:['inline-result']},
  {id:'project-dual-figure',kind:'Проектная работа',name:'Проект',body:lead+drawing('rQaMedia')+para('Рисунок 1. Контур измерения')+drawing('rQaMedia2')+para('Рисунок 2. Независимая схема стенда')+para('Заключение',1)+para('Гипотеза не подтверждена: эксперимент проводился только в одном стенде.'),images:['rQaMedia','rQaMedia2'],probes:['two-images','negation']},
  {id:'review-multi-section',kind:'Реферат',name:'Реферат',body:lead+[1,2,3,4,5,6,7,8].map(i=>para(i+' Сопоставление подходов',1)+para('В разделе '+i+' рассмотрен вариант работы учебного стенда и сопоставлены несколько независимых измерений.')).join('')+para('Заключение',1)+para('Подходи синтезированы без использования неподтверждённых чисел.'),probes:['timing-transparent']},
];
const quality={
  'short-result':r=>r.results.some(s=>s.includes('0,4')),
  'table-pair':r=>/БетаЛёд[^\n]{0,40}13,7 мс/u.test(r.all) && /СеверТест[^\n]{0,40}27,3 мс/u.test(r.all),
  'figure-before':r=>r.slideImageCount===1 && r.all.includes('Схема выхода на учебный режим'),
  'sparse-no-invention':r=>r.results.length===0 && !/цель достигнута|гипотеза подтверждена/i.test(r.all),
  'skip-abstract':r=>!/ИСКЛЮЧИТЬАННОТАЦИЮ|исключённый блок/.test(r.all),
  'skip-references':r=>!/ИСКЛЮЧИТЬССЫЛКУ|9198/.test(r.all),
  'bounded-caveat':r=>r.all.includes('13,7 °C') && r.all.includes('два прогона не объясняют причину'),
  'inline-result':r=>r.results.some(s=>s.includes('41,8 мс')),
  'two-images':r=>r.slideImageCount===2 && r.pptMedia===2,
  'negation':r=>r.all.includes('Гипотеза не подтверждена'),
  'timing-transparent':r=>r.seconds>0&&r.seconds<450?r.warnings.some(w=>/короче/i.test(w)):true,
};
(async()=>{
  const server=http.createServer(async(req,res)=>{
    try{
      if(req.method!=='GET') throw Error('Read-only test');
      let f=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
      if(!f.startsWith(root+path.sep)) throw Error('Bad path');
      if((await fs.stat(f)).isDirectory()) f=path.join(f,'index.html');
      const bytes=await fs.readFile(f);
      res.setHeader('content-type',types[path.extname(f)]||'application/octet-stream');
      res.end(bytes);
    }catch{res.statusCode=404;res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const local='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    const context=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true,reducedMotion:'reduce'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===local&&r.request().method()==='GET'?r.continue():r.abort());
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(local+'/antiplagiat/#zashita');
    const findings=[];
    for(const fixture of fixtures){
      const built=await page.evaluate(async spec=>{
        const blob=await StoTools.docxFromBody( '<w:p><w:r><w:t>'+spec.kind+'</w:t></w:r></w:p>'+spec.body);
        const zs=await Formatter.unzip(await blob.arrayBuffer());
        const e=new TextEncoder(),d=new TextDecoder();
        for(const [i,id] of (spec.images||[]).entries()){
          const c=document.createElement('canvas');c.width=650+i*10;c.height=340;
          const cx=c.getContext('2d');cx.fillStyle='#194985';cx.fillRect(0,0,c.width,c.height);
          cx.fillStyle='#f3f5ff';cx.fillRect(10+i,40,400,40);
          const png=await new Promise(r=>c.toBlob(r));
          const target='media/'+id+'.png';
          const rel=zs.find(z=>z.name==='word/_rels/document.xml.rels');
          rel.data=e.encode(d.decode(rel.data).replace('</Relationships>','<Relationship Id="'+id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="'+target+'"/></Relationships>'));
          const types=zs.find(z=>z.name==='[Content_Types].xml');
          if(!d.decode(types.data).includes('Extension="png"')) types.data=e.encode(d.decode(types.data).replace('</Types>','<Default Extension="png" ContentType="image/png"/></Types>'));
          zs.push({name:'word/'+target,data:new Uint8Array(await png.arrayBuffer())});
        }
        const src=await (await Formatter.zipFiles(zs)).arrayBuffer();
        const r=await Zashita.build(src,{minutes:10,theme:'cobalt',title:{topic:'Учебный пример: '+spec.name}});
        const zp=await Formatter.unzip(await r.pptx.arrayBuffer());
        const zd=await Formatter.unzip(await (await ZashitaUI.makeDoc(r)).arrayBuffer());
        const dom=x=>new DOMParser().parseFromString(d.decode(x.data),'application/xml');
        const text=(x,ns)=>[...dom(x).getElementsByTagNameNS(ns,'t')].map(t=>t.textContent).join(' ');
        const a='http://schemas.openxmlformats.org/drawingml/2006/main';
        const w='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
        const notes=zp.filter(x=>/^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(x.name)).map(row=>text(row,a));
        const slides=zp.filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x.name)).map(row=>text(row,a));
        const speechXml=text(zd.find(x=>x.name==='word/document.xml'),w);
        const results=r.slides.filter(s=>s.kind==='result').map(s=>[...s.body,s.note].join(' '));
        return {source:Array.from(new Uint8Array(src)),results,notes,slideXml:slides,speechXml,count:r.slides.length,
          noteModel:r.slides.map(s=>s.note),
          all:[r.speech.text,...r.questions.map(q=>q.a),...slides,...notes,speechXml].join('\n'),
          warnings:r.warnings,seconds:r.speech.estimate,
          slideImageCount:r.slides.filter(x=>x.figure).length,pptMedia:zp.filter(x=>x.name.startsWith('ppt/media/')).length,
          invalid:[...zp,...zd].filter(x=>/\.(xml|rels)$/.test(x.name)&&dom(x).querySelector('parsererror')).map(x=>x.name)};
      },fixture);
      assert.deepEqual(built.invalid,[],fixture.id+': export XML syntax');
      assert.equal(built.notes.length,built.count,fixture.id+': every slide has notes');
      assert.equal(built.slideXml.length,built.count,fixture.id+': every slide exported');
      for(const sentence of built.noteModel.filter(Boolean)){
        assert.ok(built.notes.some(note=>note.includes(sentence)),fixture.id+': PPTX note bytes match model');
        assert.ok(built.speechXml.includes(sentence),fixture.id+': DOCX paragraph matches model');
      }
      for(const probe of fixture.probes){
        const pass=quality[probe](built);
        findings.push({case:fixture.id,probe,pass});
        console.log((pass?'✓ ':'✗ ')+fixture.id+' / '+probe);
      }
      if(fixture.id==='project-dual-figure'){
        await page.locator('#stoFile').setInputFiles({name:'Проект.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from(built.source)});
        await page.selectOption('#zMinutes','10');
        await page.locator('#stoZTop').click();
        await page.locator('.z-studio').waitFor();
        for(const [selector,ext] of [['[data-z-deck]','.pptx'],['[data-z-doc]','.docx']]){
          const [event]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
          assert.equal(await event.failure(),null);
          assert.ok(event.suggestedFilename().endsWith(ext));
          const exported=await fs.readFile(await event.path());
          assert.ok(exported.subarray(0,2).equals(Buffer.from('PK')));
          const proof=await page.evaluate(async({data,ext})=>{
            const entries=await Formatter.unzip(new Uint8Array(data).buffer);
            const d=new TextDecoder();
            const notes=entries.filter(x=>/^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(x.name));
            const speech=entries.find(x=>x.name==='word/document.xml');
            return {assertion:(ext==='.pptx'?notes.some(x=>d.decode(x.data).includes('Гипотеза не подтверждена')):d.decode(speech.data).includes('Гипотеза не подтверждена')),
              media:entries.filter(x=>x.name.startsWith('ppt/media/')).length};
          },{data:Array.from(exported),ext});
          assert.ok(proof.assertion,'Grounded negation is present in the browser-downloaded '+ext);
          if(ext==='.pptx') assert.equal(proof.media,2,'Browser-downloaded PPTX includes both linked figures');
        }
      }
    }
    assert.deepEqual(errors,[]);
    const broken=findings.filter(x=>!x.pass);
    console.log(JSON.stringify({fixtures:fixtures.length,total:findings.length,passed:findings.length-broken.length,broken}));
    if(process.env.DEFENSE_STRICT==='1') assert.deepEqual(broken,[]);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(err=>{console.error(err);process.exitCode=1;});
