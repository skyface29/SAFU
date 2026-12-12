/* =====================================================================
   Айсберг — «Защита под ключ».
   Из готовой работы (.docx) собирает выступление по таймингу, слайды
   презентации (.pptx) и лист вероятных вопросов комиссии с заготовками
   ответов. Всё в браузере: ни байта на сервер.

   Zashita.build(buf, { minutes, title, theme, previewOnly }) → { speech, slides, questions, pptx }
     buf      — ArrayBuffer файла .docx
     minutes  — длительность доклада (по умолчанию 7)
     title    — данные титула (как StoTools.titleData): topic, student,
                discipline, teacher, year… Если не передать — берём из файла.
   previewOnly — пропускает упаковку PPTX; для скачивания вызывай exportDeck(slides, theme).
   ===================================================================== */
(function (global) {
'use strict';

const esc = s => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const EMU = 914400;
const SLIDE_W = 12192000, SLIDE_H = 6858000;
const THEMES = {
  polar: { name:'Полярная', detail:'Холодные тона, геометрия', motif:'peaks', night:'071C2B', nightSoft:'0F3447', accent:'69E3C0', ink:'102B3B', muted:'466171', paper:'F2F9F8', card:'FFFFFF', line:'D2E5E3', coverText:'F6FFFC', coverMuted:'A7C9C6', label:'154B42' },
  paper: { name:'Светлая', detail:'Тёплая бумага, строгая сетка', motif:'folio', night:'F4EDD9', nightSoft:'E7DCC3', accent:'A4561B', ink:'242A30', muted:'515956', paper:'FCFAF3', card:'FFFFFF', line:'E6DCC8', coverText:'242A30', coverMuted:'49534F', label:'693B17' },
  graphite: { name:'Графит', detail:'Тёмный фон, лиловый свет', motif:'grid', night:'17172A', nightSoft:'2A2B48', accent:'B7AAFF', ink:'F0EFFF', muted:'C6C3DD', paper:'19192B', card:'25263D', line:'424364', coverText:'FCFCFF', coverMuted:'D1CCEE', label:'C9BFFF' },
  cobalt: { name:'Кобальт', detail:'Синий титул, яркие круги', motif:'orbit', night:'172D82', nightSoft:'253F9D', accent:'D8F45E', ink:'142755', muted:'4B5D86', paper:'F1F4FE', card:'FFFFFF', line:'D9E1F7', coverText:'F8FAFF', coverMuted:'E2E9FF', label:'254892' },
  forest: { name:'Хвоя', detail:'Тёмно-зелёный с золотом', motif:'arch', night:'123528', nightSoft:'254839', accent:'F1CB77', ink:'17382B', muted:'466357', paper:'F2F7EE', card:'FFFFFF', line:'DBE5D6', coverText:'FAFAEF', coverMuted:'D9E8D8', label:'315644' },
  bordeaux: { name:'Бордо', detail:'Винный титул, розовый акцент', motif:'ribbon', night:'501F36', nightSoft:'73374E', accent:'F4B3AD', ink:'421F35', muted:'755366', paper:'FCF2F1', card:'FFFDFC', line:'EED6DD', coverText:'FFF8F5', coverMuted:'F2D7E0', label:'84334E' },
  protocol: { name:'Протокол', detail:'Редакционная сетка, бирюза и лайм', motif:'protocol',
    night:'142C32', nightSoft:'203F43', accent:'DFF19A', ink:'172E34', muted:'405B5D',
    paper:'F5F1E7', card:'FFFCF5', line:'CDD3C4', coverText:'F8F5EA', coverMuted:'C7D9CE', label:'205D57' }
};
const themeKey = id => Object.hasOwn(THEMES,id) ? id : 'protocol';
const W = 13.333333, H = 7.5;
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const clrMap = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
const tag = {goal:'01 / ЗАДАЧА',process:'МАРШРУТ',section:'ОСНОВНАЯ ЧАСТЬ',figure:'МАТЕРИАЛ ИЗ РАБОТЫ',result:'ИТОГ',title:'ЗАЩИТА РАБОТЫ',end:'ОБСУЖДЕНИЕ'};
const inch = x => Math.round(x*EMU);
const color = value => '<a:solidFill><a:srgbClr val="'+value+'"/></a:solidFill>';
let SID = 1;
function transform(x,y,w,h) {
  return `<a:xfrm><a:off x="${inch(x)}" y="${inch(y)}"/><a:ext cx="${inch(w)}" cy="${inch(h)}"/></a:xfrm>`;
}
function box(x,y,w,h,fill,body='',geom='rect',anchor='ctr',stroke) {
  const id=++SID;
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Элемент ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${transform(x,y,w,h)}<a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>${fill?color(fill):'<a:noFill/>'}<a:ln>${stroke?color(stroke):'<a:noFill/>'}</a:ln></p:spPr>` +
    (body? `<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody>` : '') + '</p:sp>';
}
function run(value, size, c, b=false, algn='l', fitted=false) {
  return `<a:p><a:pPr algn="${algn}">${fitted ? '<a:lnSpc><a:spcPts val="'+Math.round(size*LINE*100)+'"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft>' : ''}</a:pPr><a:r><a:rPr lang="ru-RU" sz="${size*100}"${b?' b="1"':''}>${color(c)}<a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>${esc(value)}</a:t></a:r></a:p>`;
}
function pic(s,x,y,w,h) {
  const id=++SID;
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Изображение" descr="${esc(s.caption)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdImage"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${transform(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

// Wrap once using the same Arial family as the CSS preview and DrawingML.
const LINE = 1.10;
let textCanvas;
function fitText(value,w,h,preferred,bold) {
  const clean=String(value??'').trim();
  if(!clean)return {lines:[''],size:preferred};
  textCanvas ||= document.createElement('canvas').getContext('2d');
  // Keep a little horizontal/vertical headroom for Arial substitutes in Office.
  const available=w*96*.955;
  const wrap=size=>{
    textCanvas.font=(bold?'bold ':'')+(size*96/72)+'px Arial';
    const width=t=>textCanvas.measureText(t).width;
    const out=[];
    for(const paragraph of clean.split(/\r?\n/u)) {
      let line='';
      for(const token of paragraph.trim().split(/\s+/u)) {
        const next=line?line+' '+token:token;
        if(width(next)<=available){line=next;continue;}
        if(line)out.push(line);
        line='';
        if(width(token)<=available){line=token;continue;}
        for(const letter of token) {
          if(line&&width(line+letter)>available){out.push(line);line='';}
          line+=letter;
        }
      }
      out.push(line);
    }
    return out;
  };
  for(let size=preferred;size>=8;size--) {
    const lines=wrap(size);
    if(lines.length*size*LINE<=h*72*.94)return {lines,size};
  }
  return {lines:wrap(8),size:8};
}
function sceneBuilder(){
  const shapes=[];
  const shape=(x,y,w,h,fill,geom='rect',stroke)=>shapes.push({x,y,w,h,fill,geom,stroke});
  const txt=(x,y,w,h,value,size,fg,options={})=>{
    if(value==null||!String(value).trim())return;
    const bold=!!options.b;
    shapes.push({x,y,w,h,value,fg,anchor:options.anchor || 'ctr',align:options.algn || 'l',bold,
      ...fitText(value,w,h,size,bold)});
  };
  return {shapes,shape,txt};
}

// The editorial theme gives different kinds of evidence their own layout;
// it isn't a palette swap of the card-based decks.
function protocolScene(s,no,total,c){
  const {shapes,shape,txt}=sceneBuilder();
  const L=.72,R=12.60, dark=s.kind==='end';
  const page=String(no).padStart(2,'0'), of=String(total).padStart(2,'0');
  shape(0,0,W,H,dark?c.night:c.paper);
  if(s.kind==='title'||dark) {
    const fg=dark?c.coverText:c.ink, muted=dark?c.coverMuted:c.muted;
    shape(8.99,.53,3.62,6.25,dark?c.nightSoft:c.night);
    for(let i=1;i<7;i++)shape(9.20+i*.45,1.52,.012,4.24,'3E5956');
    for(let i=0;i<10;i++)shape(9.25,1.52+i*.47,3.10,.012,'3E5956');
    // Abstract registration marks, not a chart or invented measurements.
    shape(9.54,2.38,2.55,2.55,c.night,'ellipse',c.accent);
    shape(9.79,2.63,2.05,2.05,c.nightSoft,'ellipse','668277');
    shape(10.27,3.12,1.07,1.07,c.accent,'ellipse');
    shape(10.78,1.91,.013,3.56,'829276');
    shape(9.14,3.65,3.29,.013,'829276');
    txt(9.24,.79,3.10,.30,'АЙСБЕРГ / ПРОТОКОЛ',11,c.coverMuted,{b:true});
    txt(9.25,6.02,3.11,.40,page+'  /  '+of,22,c.accent,{b:true});
    txt(L,.75,7.88,.36,dark?'ОБСУЖДЕНИЕ':'ЗАЩИТА УЧЕБНОЙ РАБОТЫ',13,muted,{b:true});
    shape(L,1.44,.55,.09,dark?c.accent:c.label);
    txt(L,1.75,7.92,3.16,s.title,s.title.length>135?43:53,fg,{anchor:'t',b:true});
    s.body.slice(0,3).forEach((value,i)=>txt(L,5.08+i*.50,7.92,.43,value,i===0?19:15,i===0?fg:muted,{b:i===0}));
    shape(L,6.87,7.88,.014,dark?'385954':c.line);
    txt(L,7.04,7.88,.22,'АЙСБЕРГ / ЗАЩИТА',10,muted,{b:true});
  } else {
    shape(L,.57,.34,.075,c.label);
    txt(L+.50,.43,10.03,.31,tag[s.kind]||'МАТЕРИАЛ РАБОТЫ',12,c.label,{b:true});
    txt(L,.93,R-L,1.06,s.title,42,c.ink,{b:true,anchor:'t'});
    shape(L,2.02,R-L,.015,c.line);
    if(s.kind==='figure'&&s.figure){
      shape(L,2.20,R-L,4.24,c.card,'rect',c.line);
      const f=s.figure, ratio=Number.isFinite(f.ratio)&&f.ratio>0?f.ratio:1;
      const w=Math.min(R-L-.40,3.88*ratio),h=w/ratio;
      shapes.push({figure:f,x:(W-w)/2,y:2.38+(3.88-h)/2,w,h});
      txt(L,6.51,R-L,.39,f.caption,13,c.muted,{algn:'ctr'});
    } else if(s.kind==='process'){
      const rows=(s.steps||s.body).slice(0,4), step=4.25/Math.max(1,rows.length);
      shape(L+.31,2.46,.014,Math.max(.66,step*(rows.length-1)+.3),c.label);
      rows.forEach((value,i)=>{
        const y=2.30+i*step;
        shape(L+.03,y+.22,.59,.59,c.label,'ellipse');
        txt(L+.03,y+.22,.59,.59,String(i+1),17,c.coverText,{b:true,algn:'ctr'});
        shape(L+.87,y,R-L-.87,step-.16,c.card,'rect',c.line);
        txt(L+1.12,y+.11,R-L-1.48,step-.38,value,25,c.ink,{b:true});
      });
    } else if(s.kind==='goal'||s.kind==='result'){
      const [headline,...others]=s.body, wide=others.length?6.55:R-L;
      const top=2.30, height=4.10;
      shape(L,top,wide,height,c.night);
      shape(L+.28,top+.33,.50,.056,c.accent);
      txt(L+.28,top+.51,wide-.56,.34,s.kind==='goal'?'ЦЕЛЬ':'ГЛАВНЫЙ РЕЗУЛЬТАТ',13,c.accent,{b:true});
      txt(L+.30,top+1.05,wide-.60,2.70,headline,others.length?34:40,c.coverText,{b:true,anchor:'t'});
      const x=L+wide+.22, each=(height-.14*(others.length-1))/Math.max(1,others.length);
      others.forEach((value,i)=>{
        const y=top+i*(each+.14);
        shape(x,y,R-x,each,c.card,'rect',c.line);
        txt(x+.17,y+.09,.48,each-.18,String(i+1).padStart(2,'0'),15,c.label,{b:true});
        txt(x+.79,y+.09,R-x-.98,each-.18,value,20,c.ink);
      });
    } else {
      const rows=s.body.slice(0,4), n=Math.max(1,rows.length), each=Math.min(1.70,4.25/n);
      rows.forEach((value,i)=>{
        const y=2.29+i*each;
        shape(L,y,R-L,each-.13,i%2?c.paper:c.card,'rect',c.line);
        txt(L+.24,y+.10,.52,each-.32,String(i+1).padStart(2,'0'),22,c.label,{b:true});
        txt(L+1.07,y+.10,R-L-1.35,each-.32,value,n>3?23:27,c.ink);
      });
    }
    shape(L,6.97,R-L,.014,c.line);
    txt(L,7.08,9.12,.24,'АЙСБЕРГ / ПРОТОКОЛ',10,c.muted,{b:true});
    txt(10.72,7.06,1.88,.29,page+'  /  '+of,12,c.label,{b:true,algn:'r'});
  }
  return shapes;
}

// Editable PowerPoint shapes and the browser preview use the same positions and palette.
function scene(s, no, total, c) {
  if(c.motif==='protocol')return protocolScene(s,no,total,c);
  const {shapes,shape,txt}=sceneBuilder();
  const L=.72, R=12.62;
  const cover=s.kind==='title'||s.kind==='end';
  shape(0,0,W,H,cover?c.night:c.paper);
  if(cover) {
    shape(9.25,0,W-9.25,7.44,c.nightSoft);
    switch(c.motif) {
      case 'folio':
        for(let i=0;i<5;i++) shape(9.80,1.0+i*1.1,2.95,.022,c.accent);
        shape(9.80,1,.022,4.43,c.accent);
        shape(10.27,3.83,1.78,1.58,c.night,'rect',c.accent);
        break;
      case 'grid':
        for(let x=0;x<5;x++) for(let y=0;y<7;y++)
          shape(9.66+x*.68,1.33+y*.69,.42,.42,x+y>=6?c.accent:c.night,'ellipse');
        break;
      case 'orbit':
        shape(9.59,1.57,3.38,3.38,c.night,'ellipse',c.accent);
        shape(10.17,2.15,2.22,2.22,c.nightSoft,'ellipse',c.accent);
        shape(10.80,2.78,.96,.96,c.accent,'ellipse');
        shape(12.49,2.05,.34,.34,c.accent,'ellipse');
        break;
      case 'arch':
        shape(9.94,1.34,2.66,2.66,c.accent,'ellipse');
        shape(9.94,2.65,2.66,3.47,c.accent);
        shape(10.40,2.19,1.74,1.74,c.night,'ellipse');
        shape(10.40,3.0,1.74,3.13,c.night);
        break;
      case 'ribbon':
        shape(9.25,.25,4.08,4.08,c.night,'rtTriangle');
        shape(9.89,2.10,3.44,3.44,c.accent,'rtTriangle');
        shape(10.65,3.82,2.68,2.68,c.night,'rtTriangle');
        break;
      default:
        shape(9.25,1.98,3.98,5.44,c.night,'rtTriangle');
        shape(10.03,3.96,2.95,3.48,c.accent,'triangle');
        shape(10.08,4.92,2.64,2.51,c.nightSoft,'rtTriangle');
    }
    shape(L,1.28,1.05,.08,c.accent);
    txt(L,.65,7.9,.45,tag[s.kind],13,c.coverMuted,{b:true});
    txt(L,1.66,8.35,3.12,s.title,s.title.length>135?32:s.title.length>85?41:49,c.coverText,{b:true,anchor:'t'});
    s.body.slice(0,3).forEach((value,i)=>txt(L,5.13+i*.55,8.30,.50,value,i===0?18:14,i===0?c.coverText:c.coverMuted,{b:i===0}));
    txt(L,7.03,7.5,.20,'А Й С Б Е Р Г   /   З А Щ И Т А',9,c.coverMuted,{b:true});
  } else {
    shape(L,.47,.30,.055,c.accent);
    txt(L+.42,.32,9.2,.35,tag[s.kind],12,c.label,{b:true});
    txt(L,.82,11.86,.94,s.title,s.title.length>68?27:s.title.length>49?32:40,c.ink,{b:true});
    shape(L,1.87,R-L,.015,c.line);
    if(s.kind==='figure'&&s.figure) {
      shape(L,2.10,R-L,4.43,c.card,'roundRect',c.line);
      const f=s.figure, w=Math.min(11.25,4.08*f.ratio),h=w/f.ratio;
      shapes.push({figure:f,x:(W-w)/2,y:2.28+(4.08-h)/2,w,h});
      txt(L,6.58,R-L,.37,f.caption,13,c.muted,{algn:'ctr'});
    } else if(s.kind==='process') {
      const blocks=s.steps||s.body, gap=.20, width=(R-L-gap*(blocks.length-1))/blocks.length;
      shape(L+.30,3.16,R-L-.60,.035,c.accent);
      blocks.forEach((value,i)=>{
        const x=L+(width+gap)*i;
        shape(x,3.64,width,1.94,c.card,'roundRect',c.line);
        shape(x+.16,2.88,.59,.59,c.accent,'ellipse');
        txt(x+.16,2.88,.59,.59,String(i+1),17,c.motif==='folio'?'FFFFFF':c.night,{b:true,algn:'ctr'});
        txt(x+.19,3.93,width-.38,1.31,value,value.length>55?17:20,c.ink,{b:true,anchor:'t'});
      });
    } else if(s.kind==='result') {
      const [headline,...others]=s.body, hasMore=others.length>0;
      const w=hasMore?6.75:R-L;
      shape(L,2.22,w,3.98,c.nightSoft,'roundRect');
      shape(L+.29,2.63,.67,.05,c.accent);
      txt(L+.29,2.78,w-.58,.52,'ГЛАВНЫЙ РЕЗУЛЬТАТ',12,c.coverMuted,{b:true});
      txt(L+.29,3.43,w-.58,2.30,headline,headline.length>100?23:hasMore?29:34,c.coverText,{b:true,anchor:'t'});
      others.forEach((value,i)=>{
        const x=L+w+.22, h=Math.min(1.84,(3.98-(others.length-1)*.15)/others.length), y=2.22+i*(h+.15);
        shape(x,y,R-x,h,c.card,'roundRect',c.line);
        txt(x+.22,y+.07,R-x-.44,h-.14,value,value.length>98?15:19,c.ink);
      });
    } else if(s.kind==='section' && s.body.length===3) {
      const w=(R-L-.46)/3;
      s.body.forEach((value,i)=>{
        const x=L+i*(w+.23);
        shape(x,2.30,w,3.84,c.card,'roundRect',c.line);
        shape(x+.24,3.20,.52,.045,c.label);
        txt(x+.24,2.62,w-.48,.41,String(i+1).padStart(2,'0'),20,c.label,{b:true});
        txt(x+.24,3.49,w-.48,2.33,value,value.length>105?18:21,c.ink,{anchor:'t'});
      });
    } else {
      const rows=s.body, n=rows.length;
      rows.forEach((value,i)=>{
        const first=s.kind==='goal'&&i===0;
        const h=n===1?1.93:n===2?1.48:n>3?.91:1.13;
        const y=(n===1?2.85:n===2?2.52:2.20)+i*(h+.19);
        shape(L,y,R-L,h,first?c.nightSoft:c.card,'roundRect',c.line);
        shape(L+.22,y+(h-.48)/2,.47,.48,first?c.accent:c.paper,'roundRect');
        txt(L+.22,y+(h-.48)/2,.47,.48,String(i+1),16,first?(c.motif==='folio'?'FFFFFF':c.night):c.label,{b:true,algn:'ctr'});
        txt(L+.92,y+.10,R-L-1.15,h-.20,value,n<=2?25:first?23:21,first?c.coverText:c.ink,{b:first});
      });
    }
    txt(L,7.07,8.8,.22,'АЙСБЕРГ / ЗАЩИТА',10,c.muted,{b:true});
  }
  txt(11.32,7.07,1.25,.25,String(no).padStart(2,'0')+' / '+String(total).padStart(2,'0'),10,cover?c.coverMuted:c.muted,{algn:'r',b:true});
  shape(0,7.44,W,.06,cover?c.nightSoft:c.line);
  shape(0,7.44,W*no/total,.06,c.accent);
  return shapes;
}

function slideDoc(s, no, total, c) {
  SID=1;
  const shapes=scene(s,no,total,c).map(v=>{
    if(v.figure) return pic(v.figure,v.x,v.y,v.w,v.h);
    const body=v.value===undefined?'':v.lines.map(line=>run(line,v.size,v.fg,v.bold,v.align,true)).join('');
    return box(v.x,v.y,v.w,v.h,v.fill,body,v.geom,v.anchor,v.stroke);
  });
  return XML+`<p:sld ${NS}><p:cSld><p:spTree>`+group+shapes.join('')+'</p:spTree></p:cSld>'+clrMap+'</p:sld>';
}

function notesText(s) {
  const paras=[s.note, 'Подсказка: '+s.cue].map(x=>run(x,13,'222222')).join('');
  return XML+`<p:notes ${NS}><p:cSld><p:spTree>`+group+
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Заметки к выступлению"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>'+paras+
    '</p:txBody></p:sp></p:spTree></p:cSld>'+clrMap+'</p:notes>';
}
const notesMaster=XML+`<p:notesMaster ${NS}><p:cSld><p:spTree>`+group+
  '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Заметки"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>'+
  transform(.80,3.65,5.90,5.1)+'</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp></p:spTree></p:cSld>'+
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle/></p:notesMaster>';
const relationship = (id,type,target) => `<Relationship Id="${id}" Type="${REL+type}" Target="${target}"/>`;
const relationships = (...items) => XML+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+items.join('')+'</Relationships>';

async function packPptx(slides, palette) {
  const enc = new TextEncoder();
  const N = slides.length;
  const rels = slides.map((_, i) => `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('');
  const sldIds = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('');

  const files = {};
  files['[Content_Types].xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>` +
    slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`).join('') + `</Types>`;
  files['_rels/.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`;
  files['ppt/presentation.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rIdNotes"/></p:notesMasterIdLst><p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  files['ppt/_rels/presentation.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rIdTheme" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>${relationship("rIdNotes","notesMaster","notesMasters/notesMaster1.xml")}${rels}</Relationships>`;
  const themeColors={ '1F3B57':palette.ink,'EAF2F8':palette.paper,'2E6FB0':palette.label,'4C9BD6':palette.accent,'6FB7E0':palette.coverMuted,'9AD0EE':palette.line,'C8E6F7':palette.nightSoft };
  files['ppt/theme/theme1.xml'] = THEME.replace(/1F3B57|EAF2F8|2E6FB0|4C9BD6|6FB7E0|9AD0EE|C8E6F7/g, color=>themeColors[color]);
  files['ppt/slideMasters/slideMaster1.xml'] = MASTER;
  files['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`;
  files['ppt/slideLayouts/slideLayout1.xml'] = LAYOUT;
  files['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`;
  files['ppt/notesMasters/notesMaster1.xml'] = notesMaster;
  files['ppt/notesMasters/_rels/notesMaster1.xml.rels'] = relationships(relationship('rId1','theme','../theme/theme1.xml'));
  slides.forEach((s, i) => {
    const no = i+1, art = s.figure ? 'image'+no+'.'+s.figure.ext : '';
    if (art) files['ppt/media/'+art] = s.figure.data;
    files['ppt/slides/slide'+no+'.xml'] = slideDoc(s,no,N,palette);
    files['ppt/slides/_rels/slide'+no+'.xml.rels'] = relationships(
      relationship('rId1','slideLayout','../slideLayouts/slideLayout1.xml'),
      relationship('rIdNotes','notesSlide','../notesSlides/notesSlide'+no+'.xml'),
      art ? relationship('rIdImage','image','../media/'+art) : '');
    files['ppt/notesSlides/notesSlide'+no+'.xml'] = notesText(s);
    files['ppt/notesSlides/_rels/notesSlide'+no+'.xml.rels'] = relationships(
      relationship('rId1','notesMaster','../notesMasters/notesMaster1.xml'),
      relationship('rId2','slide','../slides/slide'+no+'.xml'));
  });
  return global.Formatter.zipFiles(Object.entries(files).map(([name,value])=>({name,data:typeof value==='string'?enc.encode(value):value})));
}

/* минимальные тема/мастер/макет — чтобы файл открывали PowerPoint, Keynote и LibreOffice */
const THEME = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Айсберг"><a:themeElements><a:clrScheme name="Айсберг"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F3B57"/></a:dk2><a:lt2><a:srgbClr val="EAF2F8"/></a:lt2><a:accent1><a:srgbClr val="2E6FB0"/></a:accent1><a:accent2><a:srgbClr val="4C9BD6"/></a:accent2><a:accent3><a:srgbClr val="6FB7E0"/></a:accent3><a:accent4><a:srgbClr val="9AD0EE"/></a:accent4><a:accent5><a:srgbClr val="C8E6F7"/></a:accent5><a:accent6><a:srgbClr val="1F3B57"/></a:accent6><a:hlink><a:srgbClr val="2E6FB0"/></a:hlink><a:folHlink><a:srgbClr val="6FB7E0"/></a:folHlink></a:clrScheme><a:fontScheme name="Айсберг"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Айсберг"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const MASTER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="2800" b="1"><a:solidFill><a:schemeClr val="dk2"/></a:solidFill><a:latin typeface="Arial"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2000"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="Arial"/></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`;
const LAYOUT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Пустой"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:overrideClrMapping bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:clrMapOvr></p:sldLayout>`;

async function build(buf, opts = {}) {
  const plan=global.ZashitaPlan;
  const minutes=[3,5,7,10].includes(Number(opts.minutes))?Number(opts.minutes):7;
  const theme=themeKey(opts.theme);
  const supplied=opts.title || {};
  let found={};
  if (!supplied.topic || !supplied.student) {
    try { found=await global.Formatter.readTitle(buf) || {}; } catch {}
  }
  const names=['topic','student','group','discipline','teacher','year','city'];
  const meta=Object.fromEntries(names.map(k=>[k,plan.clean(supplied[k]) || plan.clean(found[k])]));
  const entries=await global.Formatter.unzip(buf);
  const outline=plan.documentPlan(entries);
  const prepared=plan.assemble(meta,outline,minutes);
  const pptx=opts.previewOnly?null:await exportDeck(prepared.slides,theme);
  return {...prepared,pptx,meta,theme,outline};
}
function exportDeck(slides, theme) { return packPptx(slides,THEMES[themeKey(theme)]); }
global.Zashita={build,exportDeck,themeKey,themes:THEMES,slideSize:{w:W,h:H},
  scene:(slide,no,total,theme)=>scene(slide,no,total,THEMES[themeKey(theme)])};
})(window);
