(function (global) {
'use strict';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const clock = seconds => Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
const {themes, themeKey, slideSize:{w:W,h:H}} = global.Zashita;
const storageKey='iceberg.defense.theme';
const example={kind:'title',title:'Тема работы',body:['Пример оформления','Защита проекта']};

function slideView(host,s,index,total,theme) {
  const frag=document.createDocumentFragment();
  for(const item of global.Zashita.scene(s,index+1,total,theme)) {
    const {x,y,w,h,fill,geom,stroke,figure,value,lines,size,fg,anchor,align,bold}=item;
    const el=document.createElement(figure?'img':'span');
    el.className='z-shape'+(geom?' z-geom-'+geom:'')+(value===undefined?'':' z-text');
    Object.assign(el.style,{left:x/W*100+'%',top:y/H*100+'%',width:w/W*100+'%',height:h/H*100+'%'});
    if (fill) el.style.backgroundColor='#'+fill;
    if (stroke) el.style.boxShadow='inset 0 0 0 max(.12cqw, .4px) #'+stroke;
    if (figure) {
      el.alt=figure.caption;
      const url=URL.createObjectURL(new Blob([figure.data],{type:figure.ext==='jpeg'?'image/jpeg':'image/png'}));
      el.onload=el.onerror=()=>URL.revokeObjectURL(url);
      el.src=url;
      setTimeout(()=>URL.revokeObjectURL(url),20000);
    } else if (value!==undefined) {
      const content=document.createElement('span');
      content.textContent=lines.join('\n');
      el.append(content);
      Object.assign(el.style,{color:'#'+fg,fontSize:(size/72/W*100)+'cqw',
        fontWeight:bold?'bold':'normal',textAlign:align==='ctr'?'center':align==='r'?'right':'left',
        justifyContent:anchor==='t'?'flex-start':'center'});
    }
    frag.append(el);
  }
  host.dataset.theme=theme;
  host.replaceChildren(frag);
}

function themePicker(host) {
  let selected=themeKey(null);
  try { selected=themeKey(localStorage.getItem(storageKey)); } catch {}
  const inputs=new Map();
  for(const [id,palette] of Object.entries(themes)) {
    const label=document.createElement('label');
    label.className='z-theme-card';
    label.innerHTML='<input type="radio" name="z-theme"><span class="z-slide z-theme-shot" aria-hidden="true"></span>'+
      '<span class="z-theme-name"></span><span class="z-theme-desc"></span>';
    const input=label.querySelector('input');
    input.value=id;
    input.checked=id===selected;
    label.querySelector('.z-theme-name').textContent=palette.name;
    label.querySelector('.z-theme-desc').textContent=palette.detail;
    slideView(label.querySelector('.z-slide'),example,0,9,id);
    inputs.set(id,input);
    host.append(label);
  }
  function select(id) {
    selected=themeKey(id);
    inputs.get(selected).checked=true;
    try { localStorage.setItem(storageKey,selected); } catch {}
    picker.onChoice?.();
    host.dispatchEvent(new CustomEvent('zthemechange'));
  }
  host.addEventListener('change',e=>{ if(inputs.get(e.target.value)===e.target) select(e.target.value); });
  const picker={get value(){return selected;},select,onChoice:null};
  return picker;
}

function examplePreview(box,picker,host) {
  const slides=[
    {kind:'title',title:'Как сэкономить время сборки проекта',body:['Учебный пример','Сравнение двух запусков','2026']},
    {kind:'process',title:'Порядок эксперимента',body:['Подготовить один набор файлов','Запустить сборку без кэша','Повторить запуск с кэшем']},
    {kind:'result',title:'Что получилось',body:['Повторный запуск занял 12 секунд','Без кэша сборка заняла 34 секунды','Это пример оформления, не данные вашей работы.']}
  ];
  const slide=box.querySelector('.z-demo-slide'), counter=box.querySelector('[data-demo-position]');
  const prev=box.querySelector('[data-demo-prev]'), next=box.querySelector('[data-demo-next]');
  let i=0;
  function paint(){
    if(!box.open) return;
    const s=slides[i];
    slideView(slide,s,i,slides.length,picker.value);
    slide.setAttribute('aria-label','Пример: '+s.title);
    counter.textContent='Пример '+(i+1)+' из '+slides.length;
    prev.disabled=i===0; next.disabled=i===slides.length-1;
  }
  function move(step){i=Math.max(0,Math.min(slides.length-1,i+step));paint();}
  prev.onclick=()=>move(-1);next.onclick=()=>move(1);
  slide.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();move(e.key==='ArrowLeft'?-1:1);}
  };
  host.addEventListener('zthemechange',paint);
  box.addEventListener('toggle',paint);
  paint();
}

function studio(out, r, { filename, save, picker }) {
  const warnings=r.warnings.length?'<details class="z-questions"><summary>Что сверить · '+r.warnings.length+'</summary><ul class="z-studio-warnings">'+r.warnings.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':'';
  out.innerHTML = `<div class="z-studio">
    <div class="z-studio-head"><div><small>ПАКЕТ К ЗАЩИТЕ</small><h3>Презентация готова</h3></div><div class="z-studio-stats"><span>${r.slides.length} слайдов</span><span>≈ ${clock(r.speech.estimate)} речи</span></div></div>
    <label class="z-field z-live-theme">Тема презентации<select data-z-theme></select></label>
    <div class="z-rehearse">
      <div class="z-preview z-slide" tabindex="0" role="group" aria-label="Предпросмотр слайдов; стрелки листают"></div>
      <div class="z-cue"><small class="z-time"></small><strong class="z-cue-title"></strong><p class="z-say"></p><p class="z-cue-tip"></p></div>
    </div>
    <div class="z-control" aria-label="Навигация по слайдам">
      <button type="button" class="btn" data-z-prev aria-label="Предыдущий слайд">←</button>
      <span class="z-position" role="status"></span>
      <button type="button" class="btn" data-z-next aria-label="Следующий слайд">→</button>
    </div>
    <div class="z-downloads">
      <button type="button" class="primary" data-z-deck>Скачать презентацию <small>PPTX</small></button>
      <button type="button" class="btn" data-z-doc>Доклад и вопросы <small>DOCX</small></button>
    </div>
    <p class="z-export-error" role="status" hidden></p>
    ${warnings}
    <details class="z-questions"><summary>Вопросы для репетиции · ${r.questions.length}</summary>
      <div class="z-questions-list">${r.questions.map(q=>'<details><summary>'+esc(q.q)+'</summary><p>'+esc(q.a)+'</p><small>'+esc(q.source)+'</small></details>').join('')}</div>
    </details>
  </div>`;
  const q = sel => out.querySelector(sel);
  const preview=q('.z-preview'), prev=q('[data-z-prev]'), next=q('[data-z-next]');
  const dropdown=q('[data-z-theme]'), exportError=q('.z-export-error');
  for(const [id,palette] of Object.entries(themes)) dropdown.add(new Option(palette.name,id));
  let index=0, doc;
  function paint() {
    const s=r.slides[index], cue=r.speech.segments[index];
    const theme=picker.value;
    dropdown.value=theme;
    slideView(preview,s,index,r.slides.length,theme);
    preview.setAttribute('aria-label','Слайд '+(index+1)+': '+s.title+'. Стрелки листают');
    q('.z-time').textContent=clock(cue.start)+'–'+clock(cue.start+cue.seconds);
    q('.z-cue-title').textContent='Что сказать';
    q('.z-say').textContent=s.note;
    q('.z-cue-tip').textContent=s.cue;
    q('.z-position').textContent='Слайд '+(index+1)+' из '+r.slides.length;
    prev.disabled=index===0; next.disabled=index===r.slides.length-1;
  }
  function move(delta) { index=Math.max(0,Math.min(r.slides.length-1,index+delta)); paint(); }
  prev.onclick=()=>move(-1); next.onclick=()=>move(1);
  preview.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight') { e.preventDefault(); move(e.key==='ArrowLeft'?-1:1); }
  };
  dropdown.onchange=()=>picker.select(dropdown.value);
  // The picker outlives regenerated studios. Replace the previous handler.
  picker.onChoice=()=>{ if(preview.isConnected) paint(); };
  const deckBtn=q('[data-z-deck]');
  deckBtn.onclick=async ()=>{
    const theme=picker.value;
    deckBtn.disabled=true; exportError.hidden=true;
    try {
      const blob=await global.Zashita.exportDeck(r.slides,theme);
      if (deckBtn.isConnected) save(blob,filename+' (презентация).pptx');
    } catch (error) {
      exportError.textContent='Презентация не скачалась: '+error.message;
      exportError.hidden=false;
    } finally { deckBtn.disabled=false; }
  };
  const docBtn=q('[data-z-doc]');
  docBtn.onclick=async ()=>{
    docBtn.disabled=true;
    try { save(await (doc ||= makeDoc(r)),filename+' (доклад и вопросы).docx'); }
    catch (error) { doc=null; q('.z-position').textContent='Доклад не скачался: '+error.message; }
    finally { docBtn.disabled=false; }
  };
  paint();
}

function makeDoc(r) {
  const para=(text,{sz=26,b=false,ink='173342',before=0,after=110,keep=false,level=null}={})=>
    '<w:p><w:pPr>'+(keep?'<w:keepNext/>':'')+'<w:spacing w:before="'+before+'" w:after="'+after+'" w:line="300" w:lineRule="auto"/>'+(level == null?'':'<w:outlineLvl w:val="'+level+'"/>')+'</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>'+(b?'<w:b/>':'')+'<w:color w:val="'+ink+'"/><w:sz w:val="'+sz+'"/></w:rPr><w:t xml:space="preserve">'+esc(text)+'</w:t></w:r></w:p>';
  let body=para('Доклад к защите',{sz:42,b:true,keep:true,level:0})+
    para(r.meta.topic || 'Тема работы',{sz:32,b:true,keep:true})+
    para([r.meta.student,r.meta.group,'≈ '+clock(r.speech.estimate)+' речи'].filter(Boolean).join(' · '),{ink:'42695F'});
  for(const w of r.warnings) body+=para(w,{sz:23,ink:'825126'});
  r.speech.segments.forEach(s=>{
    body+=para(s.slide+' / '+s.title+' · '+clock(s.start)+'–'+clock(s.start+s.seconds),{b:true,sz:30,before:210,keep:true,level:1});
    body+=para(s.text)+para('На репетиции: '+s.cue,{sz:22,ink:'42695F'});
  });
  body+='<w:p><w:r><w:br w:type="page"/></w:r></w:p>'+para('Вопросы для репетиции',{sz:37,b:true,keep:true,level:0});
  r.questions.forEach(q=>{
    body+=para(q.q,{b:true,sz:28,before:190,keep:true,level:1})+para(q.a)+para(q.source,{sz:22,ink:'42695F'});
  });
  return global.StoTools.docxFromBody(body);
}

global.ZashitaUI={studio,makeDoc,themePicker,examplePreview};
})(window);
