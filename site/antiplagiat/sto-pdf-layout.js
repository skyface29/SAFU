/* Conservative recovery of native PDF grids and captioned raster figures.
   Scans remain OCR text; their tables and formulas are not guessed. */
(function(global){
'use strict';
const figCaption=/^(?:рисунок|рис\.?|figure)\s+\d/iu;
const tableCaption=/^(?:таблица|table)\s+\d/iu;
const multiply=(a,b)=>[
  a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],
  a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],
  a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]
];
function imageBoxes(ops, lib, view) {
  const {OPS}=lib, found=[], stack=[];
  let m=[1,0,0,1,0,0];
  const area=(view[2]-view[0])*(view[3]-view[1]);
  function record(t){
    const xs=[t[4],t[4]+t[0],t[4]+t[2],t[4]+t[0]+t[2]];
    const ys=[t[5],t[5]+t[1],t[5]+t[3],t[5]+t[1]+t[3]];
    const b=[Math.max(view[0],Math.min(...xs)),Math.max(view[1],Math.min(...ys)),
      Math.min(view[2],Math.max(...xs)),Math.min(view[3],Math.max(...ys))];
    const w=b[2]-b[0],h=b[3]-b[1];
    if(w>=35 && h>=24 && w*h>=1200 && w*h<area*.78 && Math.max(w/h,h/w)<=7) found.push(b);
  }
  for(let i=0;i<ops.fnArray.length && found.length<40;i++){
    const fn=ops.fnArray[i],args=ops.argsArray[i];
    if(fn===OPS.save || fn===OPS.paintFormXObjectBegin) {
      stack.push(m);
      if(fn===OPS.paintFormXObjectBegin && args?.[0]?.length===6) m=multiply(m,args[0]);
    } else if(fn===OPS.restore || fn===OPS.paintFormXObjectEnd) m=stack.pop()||[1,0,0,1,0,0];
    else if(fn===OPS.transform && args?.length===6) m=multiply(m,args);
    else if(fn===OPS.paintImageXObject || fn===OPS.paintInlineImageXObject) record(m);
  }
  return found;
}
function tableUnder(items, caption, floor) {
  const rows=[];
  const parts=items.filter(t=> typeof t.str==='string' && t.str.trim() && t.transform[5]<caption.y-5 && t.transform[5]>floor)
    .map(t=>({x:t.transform[4],y:t.transform[5],end:t.transform[4]+t.width,text:t.str.trim()}))
    .sort((a,b)=>b.y-a.y||a.x-b.x);
  for(const p of parts){
    const row=rows.at(-1);
    if(!row||row.y-p.y>2.7) rows.push({y:p.y,parts:[p]});
    else row.parts.push(p);
  }
  const split = row => {
    const cells=[];
    for(const p of row.parts.sort((a,b)=>a.x-b.x)){
      const cell=cells.at(-1);
      if(cell && p.x-cell.end<Math.max(14,caption.size*1.45)) { cell.text+=' '+p.text; cell.end=Math.max(p.end,cell.end); }
      else cells.push({...p});
    }
    return cells;
  };
  if(!rows.length || caption.y-rows[0].y>caption.size*3.0) return null;
  const header=split(rows[0]);
  if(header.length<2 || header.length>8) return null;
  const same=cells=>cells.length===header.length && cells.every((cell,i)=>Math.abs(cell.x-header[i].x)<5);
  const matched=[header];
  for(let i=1;i<rows.length && matched.length<35;i++){
    const cells=split(rows[i]);
    if(rows[i-1].y-rows[i].y>caption.size*2.7 || !same(cells)) break;
    matched.push(cells);
  }
  if(matched.length<3) return null;
  // Do not recover a prefix of a likely multi-line or merged-cell table: leave it all as source text.
  if(matched.length<rows.length && rows[matched.length-1].y-rows[matched.length].y<=caption.size*2.0) return null;
  return {cells:matched.map(c=>c.map(x=>x.text)),bottom:rows[matched.length-1].y};
}
async function clip(page, rect) {
  const base=page.getViewport({scale:1});
  const [a,b,c,d,e,f]=base.transform;
  const xy=(x,y)=>[a*x+c*y+e,b*x+d*y+f];
  const normalized=[...xy(rect[0],rect[1]),...xy(rect[2],rect[3])];
  const x=Math.min(normalized[0],normalized[2]),y=Math.min(normalized[1],normalized[3]);
  const w=Math.abs(normalized[2]-normalized[0]),h=Math.abs(normalized[3]-normalized[1]);
  if(!Number.isFinite(w*h)||w*h<=0) return null;
  const scale=Math.min(2.5,1600/Math.max(w,h),Math.sqrt(1500000/(w*h)));
  const viewport=page.getViewport({scale});
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(w*scale);canvas.height=Math.ceil(h*scale);
  try{
    const c=canvas.getContext('2d',{alpha:false});
    if(!c) return null;
    await page.render({canvas,canvasContext:c,viewport,transform:[1,0,0,1,-x*scale,-y*scale],background:'#fff'}).promise;
    const blob=await new Promise(ok=>canvas.toBlob(ok,'image/png'));
    if(!blob || blob.size>1.5*1024*1024) return null;
    return {data:new Uint8Array(await blob.arrayBuffer()),w,h};
  }finally{canvas.width=canvas.height=1;}
}
async function recover(page,lib,items,lines,remaining,guard){
  const blocks=new Map(), skip=new Set();
  const captions=lines.filter(x=>figCaption.test(x.text)||tableCaption.test(x.text));
  const result={blocks,skip,figures:0,tables:0,review:false};
  if(!captions.length) return result;
  // Layout heuristics use upright PDF text coordinates; preserve rotated pages as text.
  if(page.rotate%360) return {...result,review:true};
  let boxes;
  if(remaining>0 && captions.some(c=>figCaption.test(c.text))) boxes=imageBoxes(await page.getOperatorList(),lib,page.view);
  for(const c of captions){
    guard();
    if(figCaption.test(c.text)){
      const before=boxes?.map(b=>({b,gap:b[1]-c.y})).filter(o=>o.gap>=-4 && o.gap<c.size*3.8 && o.b[3]>c.y+22)
        .sort((a,b)=>a.gap-b.gap);
      const box=before?.[0]?.b;
      // Do not pick from two similarly placed panels: their association is ambiguous.
      if(box && result.figures<remaining && (!before[1] || before[1].gap-before[0].gap>c.size)){
        const picture=await clip(page,box).catch(()=>{guard();return null;});
        if(picture){
          blocks.set(c,{before:{picture,caption:c.text}});result.figures++;
          boxes=boxes.filter(b=>b!==box);
          continue;
        }
      }
      result.review=true;
    }else{
      const next=captions.find(n=>n.y<c.y);
      const t=tableUnder(items,c,next?.y??page.view[1]);
      if(!t){result.review=true;continue;}
      blocks.set(c,{after:{table:t.cells}});
      for(const row of lines) if(row.y<c.y-5 && row.y>=t.bottom-2.7) skip.add(row);
      result.tables++;
    }
  }
  return result;
}
global.StoPdfLayout={recover};
})(window);
