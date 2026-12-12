'use strict';
// Unit-level browser DOM coverage of source fidelity. End-to-end exports live in defense.test.js.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
  const browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
  try {
    const page=await browser.newPage();
    await page.addScriptTag({path:path.resolve(__dirname,'../zashita-plan.js')});
    const result=await page.evaluate(()=>{
      const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const p=(s,h,style)=>'<w:p>'+(h||style?'<w:pPr><w:pStyle w:val="'+(style||'Heading'+h)+'"/></w:pPr>':'')+'<w:r><w:t>'+s+'</w:t></w:r></w:p>';
      const documentPlan=(source,extra=[])=>ZashitaPlan.documentPlan([{
        name:'word/document.xml',data:new TextEncoder().encode('<w:document xmlns:w="'+W+'"><w:body>'+source+'</w:body></w:document>')
      },...extra]);
      const assemble=(body,minutes=3)=>ZashitaPlan.assemble({topic:'Учебный пример'},documentPlan(body),minutes);
      const table=rows=>'<w:tbl>'+rows.map(r=>'<w:tr>'+r.map((v,j)=>'<w:tc>'+
        (j===0&&v==='Слитая метка'?'<w:tcPr><w:gridSpan w:val="2"/></w:tcPr>':'')+p(v)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
      const intro=p('Введение',1)+p('Контекст измерений: сравнение учебных рядов проведено для оценки принятой методики.');
      const cover=p('ОБЛОЖКА НЕ ДЛЯ РЕЧИ')+p('Выполнила: Имя на титуле');
      const abstract=p('Аннотация',1)+p('Задачи: НЕ БРАТЬ ЗАДАЧУ ИЗ АННОТАЦИИ.');
      const centeredTOC=p('Оглавление',1)+'<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr>'+
        '<w:sdtContent>'+p('Литература',1)+p('СЛУЧАЙНАЯ СТРОКА ОГЛАВЛЕНИЯ.')+'</w:sdtContent></w:sdt>'+
        p('Приложение А ........ 24');
      const literal='При повторном наблюдении точность прибора подтвердить не удалось.';
      const pivotal='Первоначально измерения совпали; '+'данные одной пробной серии сверили с записями в журнале, '.repeat(5)+
        'но при повторном наблюдении точность прибора подтвердить не удалось.';
      const long=assemble(cover+abstract+centeredTOC+intro+
        p('Материалы',1)+p('В разделе представлено обычное описание общего назначения устройства.')+
        p('Модель',1)+p('На схеме перечислены компоненты системы без указания числовых значений.')+
        p('Справочные сведения',1)+p('Обзор содержит общие объяснения назначения учебного стенда.')+
        p('Методика измерений',1)+p('Зафиксированы одинаковые условия для всех образцов при измерении. Измерили задержку 13,7 мс против 27,3 мс.')+
        p('Результаты исследования: погрешность 0,4 %.',1)+
        p('Таблица 1. Сравнение задержки')+
        table([['Режим','Задержка'],['БетаЛёд','13,7 мс'],['СеверТест','27,3 мс']])+
        p('Таблица 2. Слияние ячеек')+
        table([['Слитая метка','999 мс']])+
        p('Выводы',1)+p(pivotal)+p(literal)+p('Литература',1)+p('ЗАПИСЬ ИЗ БИБЛИОГРАФИИ НЕ ДЛЯ РЕЧИ.'),
        3);
      const onlyAbstract=assemble(cover+abstract+p('Это длинное содержание аннотации не должно превращаться в основную речь.'));
      const unlabeled=assemble(intro+p('Раздел 1',1)+table([['Альфа','100 мс'],['Бета','200 мс']]));
      const flattened=assemble(p('ПОДЛОЖКА НЕ ДЛЯ РЕЧИ')+p('Введение')+
        p('Использовались открытые учебные данные и описанный в работе метод.')+
        p('Результаты')+p('Проверено 15 записей.')+
        p('Заключение')+p('Погрешность: 0,4 %.')+p('Список источников')+p('НЕ БРАТЬ ИСТОЧНИК.'));
      const multilineValue='<w:tbl><w:tr><w:tc>'+p('Режим')+'</w:tc><w:tc>'+p('Скорость')+'</w:tc></w:tr>'+
        '<w:tr><w:tc>'+p('Отключено')+'</w:tc><w:tc><w:p><w:r><w:t>4</w:t><w:br/><w:t>9 мс</w:t></w:r></w:p></w:tc></w:tr>'+
        '<w:tr><w:tc>'+p('Дрезден')+'</w:tc><w:tc><w:p><w:r><w:t>8</w:t><w:tab/><w:t>2 мс</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
      const boundaries=assemble(p('Результаты')+p('Таблица 1. Результаты измерений')+multilineValue+
        p('Выводы')+'<w:p><w:r><w:t>Прибор № 1</w:t><w:br/><w:t>2 измерения не выполнены.</w:t></w:r></w:p>');
      const signed=assemble(p('Выводы')+p('Температура первого режима: −5 °C.')+p('Температура первого режима: +5 °C.'));
      const uncertainty=p('Выводы')+p('По двум запускам производство достигло 44 событий в минуту.')+
        p('Длительность измеренного цикла составила 18 секунд.')+p('Однако параметры не проверяли в реальной эксплуатации.');
      const imageParts=id=>[
        {name:'word/_rels/document.xml.rels',data:new TextEncoder().encode('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="'+id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/swatch.png"/></Relationships>')},
        {name:'word/media/swatch.png',data:Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2gAAAAASUVORK5CYII='),c=>c.charCodeAt(0))}
      ];
      const graphic='<w:p><w:r><w:drawing xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><a:blip r:embed="rIdImage"/></w:drawing></w:r></w:p>';
      const nativePDF=documentPlan(p('Study of processing times in a repeatable experiment')+graphic+
        p('Figure 1. Measurements of processing time')+p('Source measurements were checked against the experimental log.'),imageParts('rIdImage'));
      const logo=documentPlan(p('A university document')+graphic+p('Figure 1. University logo')+p('Subsequent prose describes a repeatable controlled experiment.'),imageParts('rIdImage'));
      const frontFigure=documentPlan(p('Выполнила: Имя на титуле')+graphic+p('Рисунок 1. Титульная иллюстрация')+
        p('Последующий основной текст подробно описывает метод работы с измерительным стендом.'),imageParts('rIdImage'));
      const summary=deck=>({text:deck.speech.text,words:deck.speech.words,slides:deck.slides,warnings:deck.warnings});
      return {long:summary(long),onlyAbstract:summary(onlyAbstract),unlabeled:summary(unlabeled),flattened:summary(flattened),pivotal,
        nativeFigure:nativePDF.figures.map(f=>f.caption),logoFigures:logo.figures.length,frontFigures:frontFigure.figures.length,
        boundaries:summary(boundaries),signed:summary(signed),caveats:[3,5].map(minutes=>summary(assemble(uncertainty,minutes)))};
    });
    const deck=result.long, noteResults=deck.slides.filter(s=>s.kind==='result');
    assert.doesNotMatch(deck.text,/ОБЛОЖКА|ИМЯ НА ТИТУЛЕ|брать задачу из аннотации|случайная строка оглавления|запись из библиографии|999 мс/iu);
    assert.ok(deck.slides.some(s=>s.title==='Контекст работы'));
    assert.doesNotMatch(deck.text,/Цель работы: Контекст/);
    assert.match(deck.text,/погрешность 0,4 %/iu);
    assert.match(deck.text,/БетаЛёд[^.]*(?:13,7 мс)/u);
    assert.match(deck.text,/СеверТест[^.]*(?:27,3 мс)/u);
    assert.ok(noteResults.some(s=>s.note.includes(result.pivotal)));
    assert.ok(noteResults.some(s=>s.body.includes('Полная формулировка в заметках')));
    assert.ok(deck.slides.some(s=>s.title==='Методика измерений'),'late informative section outranks earlier filler');
    assert.doesNotMatch(result.onlyAbstract.text,/АННОТАЦИИ|длинное содержание/iu);
    assert.ok(result.onlyAbstract.warnings.some(w=>w.includes('короче')));
    assert.doesNotMatch(result.unlabeled.text,/100 мс|200 мс/u);
    assert.match(result.flattened.text,/Проверено 15 записей/u);
    assert.match(result.flattened.text,/Погрешность: 0,4 %/u);
    assert.doesNotMatch(result.flattened.text,/НЕ БРАТЬ ИСТОЧНИК/u);
    assert.match(result.boundaries.text,/Прибор № 1 2 измерения не выполнены/);
    assert.doesNotMatch(result.boundaries.text,/№ 12|49 мс|82 мс|Отключено|Дрезден/u);
    assert.match(result.signed.text,/−5 °C/u);
    assert.match(result.signed.text,/\+5 °C/u);
    for(const resultPlan of result.caveats) {
      const resultNotes=resultPlan.slides.find(s=>s.kind==='result').note;
      assert.match(resultNotes,/44 событий в минуту/u);
      assert.match(resultNotes,/18 секунд/u);
      assert.match(resultNotes,/не проверяли в реальной эксплуатации/u);
    }
    assert.deepEqual(result.nativeFigure,['Figure 1. Measurements of processing time']);
    assert.equal(result.logoFigures,0);
    assert.equal(result.frontFigures,0);
    console.log('✓ 11 cases: includes authentic early PDF figure but no logos/front figures, preserves source numbers and caveats');
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
