(function (global) {
'use strict';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const clock = seconds => Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
const type = {title:'ВСТУПЛЕНИЕ',goal:'ЗАДАЧА',process:'МАРШРУТ',section:'ОСНОВНАЯ ЧАСТЬ',figure:'ИЛЛЮСТРАЦИЯ',result:'РЕЗУЛЬТАТ',end:'ОБСУЖДЕНИЕ'};

function studio(out, r, { filename, save }) {
  const palette = global.Zashita.themes[r.theme];
  const warnings=r.warnings.length?'<ul class="z-studio-warnings">'+r.warnings.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'';
  out.innerHTML = `<div class="z-studio">
    <div class="z-studio-head"><div><small>ПАКЕТ К ЗАЩИТЕ</small><h3>Готово к репетиции</h3></div><div class="z-studio-stats"><span>${r.slides.length} слайдов</span><span>≈ ${clock(r.speech.estimate)} речи</span></div></div>
    ${warnings}
    <div class="z-rehearse">
      <div class="z-preview" tabindex="0" role="group" aria-label="Предпросмотр слайдов; стрелки листают"></div>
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
    <details class="z-questions"><summary>Вопросы для репетиции · ${r.questions.length}</summary>
      <div class="z-questions-list">${r.questions.map(q=>'<details><summary>'+esc(q.q)+'</summary><p>'+esc(q.a)+'</p><small>'+esc(q.source)+'</small></details>').join('')}</div>
    </details>
  </div>`;
  const q = sel => out.querySelector(sel);
  const preview=q('.z-preview'), prev=q('[data-z-prev]'), next=q('[data-z-next]');
  let index=0, doc;
  function paint() {
    const s=r.slides[index], cue=r.speech.segments[index];
    const cover=s.kind==='title'||s.kind==='end';
    preview.classList.toggle('z-cover',cover);
    preview.style.setProperty('--zd-bg','#'+(cover?palette.night:palette.paper));
    preview.style.setProperty('--zd-ink','#'+(cover?palette.coverText:palette.ink));
    preview.style.setProperty('--zd-muted','#'+(cover?palette.coverMuted:palette.muted));
    preview.style.setProperty('--zd-accent','#'+palette.accent);
    preview.style.setProperty('--zd-card','#'+(cover?palette.nightSoft:palette.card));
    const items=s.figure?'<figure><img alt="'+esc(s.figure.caption)+'"><figcaption>'+esc(s.figure.caption)+'</figcaption></figure>':
      '<ul class="z-slide-points'+(s.kind==='process'?' z-slide-steps':'')+'">'+s.body.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>';
    preview.innerHTML='<small>'+type[s.kind]+'</small><h4>'+esc(s.title)+'</h4>'+items+
      '<span class="z-slide-line" style="width:'+((index+1)*100/r.slides.length)+'%"></span>';
    if (s.figure) {
      const img=preview.querySelector('img');
      const url=URL.createObjectURL(new Blob([s.figure.data],{type:'image/'+s.figure.ext}));
      img.onload=img.onerror=()=>URL.revokeObjectURL(url);
      img.src=url;
      setTimeout(()=>URL.revokeObjectURL(url),20000);
    }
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
  q('[data-z-deck]').onclick=()=>save(r.pptx,filename+' (презентация).pptx');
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
  const para=(text,{sz=26,b=false,ink='173342',before=0,after=110,keep=false}={})=>
    '<w:p><w:pPr>'+(keep?'<w:keepNext/>':'')+'<w:spacing w:before="'+before+'" w:after="'+after+'" w:line="300" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>'+(b?'<w:b/>':'')+'<w:color w:val="'+ink+'"/><w:sz w:val="'+sz+'"/></w:rPr><w:t xml:space="preserve">'+esc(text)+'</w:t></w:r></w:p>';
  let body=para('Доклад к защите',{sz:42,b:true,keep:true})+
    para(r.meta.topic || 'Тема работы',{sz:32,b:true,keep:true})+
    para([r.meta.student,r.meta.group,'≈ '+clock(r.speech.estimate)+' речи'].filter(Boolean).join(' · '),{ink:'42695F'});
  for(const w of r.warnings) body+=para(w,{sz:23,ink:'825126'});
  r.speech.segments.forEach(s=>{
    body+=para(s.slide+' / '+s.title+' · '+clock(s.start)+'–'+clock(s.start+s.seconds),{b:true,sz:30,before:210,keep:true});
    body+=para(s.text)+para('На репетиции: '+s.cue,{sz:22,ink:'42695F'});
  });
  body+='<w:p><w:r><w:br w:type="page"/></w:r></w:p>'+para('Вопросы для репетиции',{sz:37,b:true,keep:true});
  r.questions.forEach(q=>{
    body+=para(q.q,{b:true,sz:28,before:190,keep:true})+para(q.a)+para(q.source,{sz:22,ink:'42695F'});
  });
  return global.StoTools.docxFromBody(body);
}

global.ZashitaUI={studio,makeDoc};
})(window);
