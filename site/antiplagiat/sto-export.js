(function () {
'use strict';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const byId = () => [...crypto.getRandomValues(new Uint32Array(2))].map(x => x.toString(16)).join('-');
const el = (tag, text) => {
  const node=document.createElement(tag);
  if(text) node.textContent=text;
  return node;
};

async function plainPreview(host, blob, manual) {
  const surface=el('div');
  surface.style.cssText='padding:14px;border:1px solid var(--line2,#ccd5e2);border-radius:10px';
  surface.append(el('strong','Текстовый предпросмотр'));
  const note=el('p',(manual ? '' : 'Страницы не загрузились. ') +
    'Здесь только текст и простые таблицы, без вёрстки. Для точных переносов открой скачанный DOCX.');
  note.className='muted';
  const content=el('div','Читаю текст документа…');
  content.setAttribute('role','region');
  content.setAttribute('aria-label','Текст готового документа');
  content.tabIndex=0;
  content.style.cssText='max-height:58vh;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere;white-space:pre-wrap';
  surface.append(note,content);
  host.replaceChildren(surface);
  try {
    const [main]=await Formatter.unzip(await blob.arrayBuffer(),'word/document.xml');
    if(!main || !surface.isConnected) throw new Error();
    const xml=new DOMParser().parseFromString(new TextDecoder().decode(main.data),'application/xml');
    const body=xml.getElementsByTagNameNS(W,'body')[0];
    if(!body || xml.querySelector('parsererror')) throw new Error();
    const frag=document.createDocumentFragment();
    let remaining=60000, truncated=false;
    const words=node=>{
      const iter=xml.createTreeWalker(node,1);
      const parts=[];
      for(let child=iter.nextNode();child;child=iter.nextNode()){
        let text='';
        if(child.localName==='t'&&(child.namespaceURI===W||child.namespaceURI===M))text=child.textContent;
        else if(child.namespaceURI===W&&child.localName==='tab')text=' ';
        else if(child.namespaceURI===W&&child.localName==='br')text='\n';
        if(text.length>remaining){text=text.slice(0,remaining);truncated=true;}
        parts.push(text);remaining-=text.length;
        if(!remaining) return parts.join('');
      }
      return parts.join('');
    };
    const table=node=>{
      const tbl=el('table'), rows=el('tbody');
      tbl.style.cssText='white-space:normal;border-collapse:collapse;max-width:100%;margin:12px 0';
      let nr=0;
      for(const row of node.children){
        if(row.namespaceURI!==W||row.localName!=='tr')continue;
        if(++nr>80||!remaining){truncated=true;break;}
        const tr=el('tr');
        let nc=0;
        for(const cell of row.children){
          if(cell.namespaceURI!==W||cell.localName!=='tc')continue;
          if(++nc>20||!remaining){truncated=true;break;}
          const td=el('td',words(cell));
          td.style.cssText='border:1px solid var(--line2,#ccd5e2);padding:4px 6px';
          tr.append(td);
        }
        rows.append(tr);
      }
      tbl.append(rows);return tbl;
    };
    let blocks=0;
    for(const node of body.children){
      if(node.namespaceURI!==W||!['tbl','p','sdt'].includes(node.localName))continue;
      if(++blocks>320||!remaining){truncated=true;break;}
      if(node.localName==='tbl'){frag.append(table(node));continue;}
      const text=words(node).trim();
      if(!text)continue;
      const style=node.getElementsByTagNameNS(W,'pStyle')[0]?.getAttributeNS(W,'val') || '';
      frag.append(el(/^heading|^title|^заголовок/iu.test(style)?'h4':'p',text));
    }
    if(!frag.childNodes.length)frag.append(el('p','В документе нет текста для упрощённого предпросмотра.'));
    if(truncated)frag.append(el('p','Показана только первая часть. Полный текст есть в DOCX.'));
    content.replaceChildren(frag);
  } catch {
    content.textContent='Не удалось прочитать текст для предпросмотра. Скачай DOCX или открой «PDF / печать».';
  }
}

function makeFrame(blob, name, printing, onReady, onFail, source = false) {
  const frame = el('iframe');
  frame.title = printing ? 'Страницы PDF для печати' : 'Предпросмотр страниц готового документа';
  frame.tabIndex=-1;
  frame.setAttribute('inert','');
  frame.setAttribute('sandbox', printing ? 'allow-scripts allow-modals' : 'allow-scripts');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  const id=byId();
  let active=true, offered=false, timer;
  const dispose=()=>{
    active=false;clearTimeout(timer);
    window.removeEventListener('message',receive);
  };
  const failed=()=>{
    if(!active)return;
    dispose();
    if(frame.isConnected)onFail();
  };
  const receive=async event=>{
    // A sandboxed frame has serialized origin "null"; check its actual window as well.
    if(!active || event.origin!=='null' || event.source!==frame.contentWindow || !frame.isConnected)return;
    const data=event.data;
    if(!offered && data?.type==='sto-preview-hello'){
      offered=true;clearTimeout(timer);timer=setTimeout(failed,18000);
      try {
        const bytes=await blob.arrayBuffer();
        // Send bytes, not a Blob across the opaque boundary (WebKit compatibility).
        if(active && frame.isConnected)frame.contentWindow?.postMessage({type:'sto-render',id,bytes,name},'*');
      } catch {failed();}
    } else if(offered && data?.id===id){
      if(data.type==='sto-preview-ready'){
        dispose();
        frame.removeAttribute('tabindex');
        frame.removeAttribute('inert');
        onReady();
      } else if(data.type==='sto-preview-error')failed();
    }
  };
  window.addEventListener('message',receive);
  timer=setTimeout(failed,source ? 20000 : 7500);
  frame.src = source ? 'source-print.html?viewer=ios-layout' : 'sto-print.html?viewer=3' + (printing ? '' : '&inline=1');
  return {frame,dispose};
}

function loader(text) {
  const cover=el('div');
  cover.style.cssText='position:absolute;inset:0;z-index:1;display:grid;align-content:center;justify-items:center;gap:8px;box-sizing:border-box;padding:16px;text-align:center;border-radius:10px;background:var(--bg2,#f3f5f9)';
  const status=el('div',text);
  status.setAttribute('role','status');
  cover.append(status);
  return cover;
}

let preview;
globalThis.StoExport = {
  inline(host, blob, name) {
    if (!host) return;
    const toggle=el('button','Показать текст');
    toggle.type='button';
    toggle.className='btn sto-preview-switch';
    const panel=el('div');
    panel.style.position='relative';
    host.replaceChildren(toggle,panel);
    let viewer, mode, cycle=0;
    const showText=manual=>{
      if(mode==='text')return;
      ++cycle;
      viewer?.dispose();
      mode='text';
      toggle.textContent='Показать страницы';
      panel.removeAttribute('aria-busy');
      void plainPreview(panel,blob,manual);
    };
    const showPages=()=>{
      const run=++cycle;
      mode='pages';
      toggle.textContent='Показать текст';
      panel.setAttribute('aria-busy','true');
      const loading=loader('Готовлю страницы документа…');
      viewer=makeFrame(blob,name,false,()=>{
        if(run!==cycle)return;
        panel.removeAttribute('aria-busy');
        loading.remove();
      },()=>{ if(run===cycle)showText(false); });
      viewer.frame.className='sto-inline-frame';
      panel.replaceChildren(viewer.frame,loading);
    };
    toggle.onclick=()=> mode==='pages' ? showText(true) : showPages();
    showPages();
  },
  show(blob, name, source = false) {
    if (preview?.open) return;
    preview = el('dialog');
    preview.setAttribute('aria-label', source ? 'DOCX → PDF без правок' : 'Экспорт PDF');
    preview.style.cssText = 'width:min(1000px,96vw);height:92vh;max-height:none;box-sizing:border-box;padding:12px;border:0;border-radius:10px;background:white';
    const close = el('button','Закрыть PDF');
    close.type = 'button';
    let header=close;
    if(source){
      preview.style.cssText='position:fixed;inset:0;margin:auto;width:min(960px,96vw);height:92vh;height:min(960px,92dvh);max-width:96vw;max-height:none;box-sizing:border-box;overflow:hidden;padding:0;border:1px solid #ccd7e8;border-radius:16px;background:#f9fbfe;color:#18253d';
      preview.style.display='flex';
      preview.style.flexDirection='column';
      header=el('div');
      header.style.cssText='display:flex;flex:0 0 auto;justify-content:space-between;align-items:center;gap:8px;padding:4px 10px 4px 14px;border-bottom:1px solid #d3ddeb;min-height:52px;box-sizing:border-box';
      const label=el('b','Предпросмотр PDF');
      close.textContent='×';
      close.setAttribute('aria-label','Закрыть PDF');
      close.style.cssText='width:44px;height:44px;border:0;border-radius:10px;background:#e8effb;color:#1c418b;font:24px/1 system-ui;cursor:pointer';
      header.append(label,close);
    }
    close.onclick = () => preview.close();
    const host=el('div');
    host.style.cssText=source?'position:relative;flex:1 1 0;min-height:0;overflow:hidden':'position:relative;height:calc(100% - 38px);margin-top:8px';
    host.setAttribute('aria-busy','true');
    const loading=loader('Готовлю страницы PDF…');
    const viewer=makeFrame(blob,name,true,()=>{
      host.removeAttribute('aria-busy');
      loading.remove();
    },()=>{
      host.removeAttribute('aria-busy');
      host.replaceChildren(el('p',source ? 'Не удалось подготовить PDF. Попробуй DOCX поменьше или сохрани файл как PDF в Word.' : 'Не удалось открыть печать в браузере. Скачай DOCX и сохрани его как PDF в Word.'));
    },source);
    viewer.frame.style.cssText = 'display:block;border:0;width:100%;height:100%';
    host.append(viewer.frame,loading);
    preview.append(header,host);
    preview.addEventListener('close', event => {viewer.dispose();event.currentTarget.remove();}, { once:true });
    document.body.appendChild(preview);
    preview.showModal();
  }
};
})();
