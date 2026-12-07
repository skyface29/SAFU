/* =====================================================================
   Айсберг — «Защита под ключ».
   Из готовой работы (.docx) собирает выступление по таймингу, слайды
   презентации (.pptx) и лист вероятных вопросов комиссии с заготовками
   ответов. Всё в браузере: ни байта на сервер.

   Zashita.build(buf, { minutes, title }) → { speech, slides, questions, pptx }
     buf      — ArrayBuffer файла .docx
     minutes  — длительность доклада (по умолчанию 7)
     title    — данные титула (как StoTools.titleData): topic, student,
                discipline, teacher, year… Если не передать — берём из файла.
   ===================================================================== */
(function (global) {
'use strict';

const esc = s => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const EMU = 914400;
const SLIDE_W = 12192000, SLIDE_H = 6858000;
const THEMES = {
  polar: { name:'Полярная', night:'071C2B', nightSoft:'0F3447', accent:'69E3C0', ink:'102B3B', muted:'466171', paper:'F2F9F8', card:'FFFFFF', line:'D2E5E3', coverText:'F6FFFC', coverMuted:'A7C9C6', label:'154B42' },
  paper: { name:'Светлая', night:'F4EDD9', nightSoft:'E7DCC3', accent:'B1601E', ink:'242A30', muted:'515956', paper:'FCFAF3', card:'FFFFFF', line:'E6DCC8', coverText:'242A30', coverMuted:'49534F', label:'693B17' },
  graphite: { name:'Графитовая', night:'151729', nightSoft:'292D49', accent:'C1C3FF', ink:'222947', muted:'4E5671', paper:'F3F4FC', card:'FFFFFF', line:'DADDF3', coverText:'FCFCFF', coverMuted:'C1C6E4', label:'443987' }
};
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
    (body? `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody>` : '') + '</p:sp>';
}
function run(value, size, c, b=false, algn='l') {
  return `<a:p><a:pPr algn="${algn}"/><a:r><a:rPr lang="ru-RU" sz="${size*100}"${b?' b="1"':''}>${color(c)}<a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>${esc(value)}</a:t></a:r></a:p>`;
}
function pic(s,x,y,w,h) {
  const id=++SID;
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Изображение" descr="${esc(s.caption)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdImage"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${transform(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

function slideDoc(s, no, total, c) {
  SID=1;
  const shapes=[];
  const shape=(...a)=>shapes.push(box(...a));
  const txt=(x,y,w,h,value,size,fg,options={})=>shape(x,y,w,h,null,run(value,size,fg,options.b,options.algn),'rect',options.anchor);
  const W=13.333333, H=7.5, L=.72, R=12.62;
  const cover=s.kind==='title'||s.kind==='end';
  shape(0,0,W,H,cover?c.night:c.paper);
  if(cover) {
    shape(9.25,0,4.08,7.44,c.nightSoft);
    shape(9.20,1.98,3.98,5.44,c.night,'','rtTriangle');
    shape(10.03,3.96,2.95,3.48,c.accent,'','triangle');
    shape(10.08,4.92,2.64,2.51,c.nightSoft,'','rtTriangle');
    shape(L,1.28,1.05,.08,c.accent);
    txt(L,.65,7.9,.45,tag[s.kind],13,c.coverMuted,{b:true});
    txt(L,1.66,8.35,3.12,s.title,s.title.length>115?37:48,c.coverText,{b:true,anchor:'t'});
    s.body.slice(0,3).forEach((value,i)=>txt(L,5.20+i*.50,8.50,.43,value,i===0?19:14,i===0?c.coverText:c.coverMuted,{b:i===0}));
    txt(L,7.03,7.5,.20,'А Й С Б Е Р Г   /   З А Щ И Т А',9,c.coverMuted,{b:true});
  } else {
    shape(L,.47,.30,.055,c.accent);
    txt(L+.42,.32,9.2,.35,tag[s.kind],12,c.label,{b:true});
    txt(L,.82,11.86,.94,s.title,s.title.length>58?29:39,c.ink,{b:true});
    shape(L,1.87,R-L,.015,c.line);
    if(s.kind==='figure'&&s.figure) {
      shape(L,2.10,R-L,4.43,c.card,'','roundRect','ctr',c.line);
      const f=s.figure, w=Math.min(11.25,4.08*f.ratio),h=w/f.ratio;
      shapes.push(pic(f,(W-w)/2,2.28+(4.08-h)/2,w,h));
      txt(L,6.58,R-L,.37,s.body[0],13,c.muted,{algn:'ctr'});
    } else if(s.kind==='process') {
      const blocks=s.steps||s.body, gap=.19, width=(R-L-gap*(blocks.length-1))/blocks.length;
      blocks.forEach((value,i)=>{
        const x=L+(width+gap)*i;
        shape(x,2.66,width,2.6,c.card,'','roundRect','ctr',c.line);
        shape(x+.21,2.96,.68,.59,c.nightSoft,run(String(i+1).padStart(2,'0'),20,c.coverText,true,'ctr'),'roundRect');
        txt(x+.22,3.78,width-.44,1.05,value,20,c.ink,{b:true,anchor:'t'});
      });
      shape(L+.08,5.58,R-L-.16,.052,c.accent);
    } else if(s.kind==='result') {
      const rows=s.body, width=rows.length===1 ? R-L : (R-L-.22)/2;
      rows.forEach((value,i)=>{
        const x=L+(i%2)*(width+.22),y=rows.length<=2?2.70:2.21+Math.floor(i/2)*1.9;
        const h=rows.length<=2?2.45:1.64;
        shape(x,y,width,h,i===0?c.nightSoft:c.card,'','roundRect','ctr',c.line);
        txt(x+.27,y+.23,width-.54,.32,i===0?'ГЛАВНЫЙ РЕЗУЛЬТАТ':'НАБЛЮДЕНИЕ '+(i+1),11,i===0?c.coverMuted:c.label,{b:true});
        txt(x+.27,y+.62,width-.54,h-.82,value,rows.length===1?30:rows.length===2?23:18,i===0?c.coverText:c.ink,{b:i===0});
      });
    } else {
      const rows=s.body, n=rows.length;
      rows.forEach((value,i)=>{
        const first=s.kind==='goal'&&i===0;
        const h=n===1?1.93:n===2?1.48:n>3?.91:1.13;
        const y=(n===1?2.85:n===2?2.52:2.20)+i*(h+.19);
        shape(L,y,R-L,h,first?c.nightSoft:c.card,'','roundRect','ctr',c.line);
        shape(L+.22,y+(h-.48)/2,.47,.48,first?c.accent:c.paper,run(String(i+1),16,first?c.night:c.label,true,'ctr'),'roundRect');
        txt(L+.92,y+.10,R-L-1.15,h-.20,value,n<=2?25:first?23:21,first?c.coverText:c.ink,{b:first});
      });
    }
    txt(L,7.07,8.8,.22,'АЙСБЕРГ / ЗАЩИТА',10,c.muted,{b:true});
  }
  txt(11.32,7.07,1.25,.25,String(no).padStart(2,'0')+' / '+String(total).padStart(2,'0'),10,cover?c.coverMuted:c.muted,{algn:'r',b:true});
  shape(0,7.44,W,.06,cover?c.nightSoft:c.line);
  shape(0,7.44,W*no/total,.06,c.accent);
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

/* ----------------------- мелкие помощники ----------------------- */
const wc = s => (s.trim().match(/\S+/g) || []).length;
const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
async function build(buf, opts = {}) {
  const plan=global.ZashitaPlan;
  const minutes=[3,5,7,10].includes(Number(opts.minutes))?Number(opts.minutes):7;
  const theme=Object.hasOwn(THEMES,opts.theme)?opts.theme:'polar';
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
  const pptx=await packPptx(prepared.slides,THEMES[theme]);
  return {...prepared,pptx,meta,theme,outline};
}
global.Zashita={build,themes:THEMES};
})(window);
