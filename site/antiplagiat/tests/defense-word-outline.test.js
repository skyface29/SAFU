'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../zashita-ui.js');
const window = {
  Zashita: {slideSize:{w:13.33,h:7.5}},
  StoTools: {docxFromBody: xml => xml}
};
vm.runInNewContext(fs.readFileSync(ui,'utf8'),{window});
const body = window.ZashitaUI.makeDoc({
  meta:{topic:'Тест < & >',student:'Учебный пример'},
  speech:{estimate:60,segments:[
    { slide:1,title:'Опыт',start:0,seconds:30,text:'Первый исходный абзац.',cue:'Пауза.' },
    { slide:2,title:'Результат',start:30,seconds:30,text:'Погрешность: 0,4 %.',cue:'Назови значение.' }
  ]},
  warnings:['Ограничение выбранного времени.'],
  questions:[{q:'Что измеряли?',a:'Время.',source:'Раздел работы.'}]
});
const paragraphs = Array.from(body.matchAll(/<w:p>[\s\S]*?<\/w:p>/g), m=>m[0]);
const headings = paragraphs.filter(p=>p.includes('<w:outlineLvl')).map(p=>[
  p.match(/<w:outlineLvl w:val="(\d)"\/>/)[1],
  p.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/)[1]
]);
assert.deepEqual(headings,[
  ['0','Доклад к защите'],
  ['1','1 / Опыт · 0:00–0:30'],
  ['1','2 / Результат · 0:30–1:00'],
  ['0','Вопросы для репетиции'],
  ['1','Что измеряли?']
]);
assert.ok(body.includes('Тест &lt; &amp; &gt;'));
for(const text of ['Первый исходный абзац.','Погрешность: 0,4 %.','Ограничение выбранного времени.','Время.']) {
  const match=paragraphs.find(p=>p.includes(text));
  assert.ok(match,'text lost: '+text);
  assert.ok(!match.includes('<w:outlineLvl'),'body wrongly marked as heading: '+text);
}
console.log('✓ Word outline tracks section, slide and question headings without changing the manuscript');
