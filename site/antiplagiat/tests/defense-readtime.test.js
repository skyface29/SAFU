'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const source = path.resolve(process.env.DEFENSE_SOURCE || path.join(__dirname, '..', 'zashita-plan.js'));
const durations = [3, 5, 7, 10];
const count = text => (text.match(/[\p{L}\p{N}]+(?:[-–][\p{L}\p{N}]+)*/gu) || []).length;

(async () => {
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  try {
    const page = await b.newPage();
    await page.route('**/*', r => r.abort());
    await page.goto('about:blank');
    await page.addScriptTag({path:source});
    const result = await page.evaluate(durations => {
      const title = {topic:'Погрешность показаний в учебной лаборатории'};
      const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const p=(s,h) => '<w:p>'+(h?'<w:pPr><w:pStyle w:val="Heading'+h+'"/></w:pPr>':'')+'<w:r><w:t>'+s+'</w:t></w:r></w:p>';
      const documentPlan = source => ZashitaPlan.documentPlan([{
        name:'word/document.xml',
        data:new TextEncoder().encode('<w:document xmlns:w="'+W+'"><w:body>'+source+'</w:body></w:document>')
      }]);
      const sentence = (section, i) => 'В наблюдении '+i+' этапа '+section+
        ' образцы выдерживали при комнатной температуре и заносили показания датчика в учебный журнал, чтобы позднее сравнить сопоставимые наблюдения в одной и той же серии.';
      const sectionNames=['Подготовка оборудования','Одинаковые образцы','Сбор наблюдений','Калибровка сенсора','Контроль условий','Сверка записей','Сравнение серий','Измерения в конце работы'];
      const longSentence = 'В конце работы сверили '+ 'единичные записи на бумажных листах, выполненные во время учебного измерения в лаборатории, '.repeat(5)+
        'но в повторном наблюдении точность прибора подтвердить не удалось.';
      const denseBody = p('Введение',1)+p('Цель: сравнить показания прибора после калибровки в лаборатории.')+
        sectionNames.map((s, j)=>p(s,1)+Array.from({length:8},(_,i)=>p(sentence(j+1,i+1))).join('')).join('')+
        p(longSentence)+p('Выводы',1)+p('Гипотеза не подтверждена: предел погрешности составил 0,4 процента только для одной серии.')+
        p('Список источников',1)+p('СТОРОННИЙ МАРКЕР НЕ ДОЛЖЕН ПОПАСТЬ В ВЫСТУПЛЕНИЕ.');
      const suffix = 'но в повторном наблюдении точность прибора подтвердить не удалось.';
      const pivotal = p('Выводы',1)+p('Из первоначальных измерений получилось предварительное совпадение, после чего аналитик проверил '+
        'единичные записи на бумажных листах, выполненные во время учебного измерения в лаборатории, '.repeat(3)+suffix);
      const sparseBody = p('Работа содержит описание установки; измерения в исходнике не приведены.')+
        p('Параметры установки',1)+p('Для стенда выбран один учебный датчик с короткой шкалой.');
      const evaluate = (outline, minutes) => {
        const a=ZashitaPlan.assemble(title,outline,minutes);
        return {speech:a.speech,warnings:a.warnings,notes:a.slides.map(s=>s.note),
          findings:a.slides.filter(s=>s.kind==='result').map(s=>s.note)};
      };
      return {rawWords:denseBody.replace(/<[^>]+>/g,' ').split(/\s+/).filter(Boolean).length,
        dense:durations.map(m=>evaluate(documentPlan(denseBody),m)),
        sparse:durations.map(m=>evaluate(documentPlan(sparseBody),m)),
        pivotal:durations.map(m=>evaluate(documentPlan(pivotal),m))};
    },durations);
    for(const lane of ['dense','sparse']){
      let previous=0;
      for(let j=0;j<durations.length;j++){
        const min=durations[j], a=result[lane][j], s=a.speech;
        assert.equal(s.minutes,min);
        assert.equal(s.target,min*120);
        const exact=s.segments.reduce((n,seg)=>{
          assert.equal(seg.start,n);
          assert.ok(seg.seconds>=5);
          return n+seg.seconds;
        },0);
        assert.ok(s.estimate>=exact);
        assert.equal(s.text,a.notes.join('\n\n'));
        assert.equal(s.words,a.notes.flatMap(x=>x.trim().split(/\s+/).filter(Boolean)).length);
        assert.ok(!s.text.includes('СТОРОННИЙ МАРКЕР'));
        if(s.estimate<min*60*.75) assert.ok(a.warnings.some(w=>/короче|не хватает|меньше|добав/i.test(w)));
        if(lane==='sparse'){
          assert.equal(a.findings.length,0);
          assert.ok(s.estimate<min*60*.75,'sparse duration cannot be padded to selected time');
          assert.ok(a.warnings.some(w=>/короче|не хватает|меньше|добав/i.test(w)));
        } else {
          assert.ok(a.findings.join(' ').includes('не подтверждена'));
          assert.ok(s.words>=previous, 'dense output should not shrink as time increases');
          assert.ok(s.estimate<=min*60*1.10 || a.warnings.some(w=>/не улож|длин|сократ/i.test(w)));
          previous=s.words;
        }
        console.log(lane,min+'m',count(s.text)+' lexical words',s.estimate+'s',a.notes.filter(n=>n.includes('…')).length+' notes with ellipsis',a.warnings.join(' | '));
      }
    }
    let qualifiers=0;
    for(const a of result.pivotal) {
      assert.ok(a.findings.length);
      const preserved=a.findings.some(n=>n.includes('точность прибора подтвердить не удалось'));
      if(preserved)qualifiers++;
    }
    console.log('8 timed cases, truthful estimates and evidence; dense source '+result.rawWords+' words');
    console.log(qualifiers+'/4 assertions retain a late qualifying clause in long findings');
    if(process.env.DEFENSE_STRICT_READTIME==='1') assert.equal(qualifiers,durations.length,
      'Speech must not hide that the result could not be replicated by truncating a long finding');
  } finally { await b.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
