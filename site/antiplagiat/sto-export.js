(function () {
'use strict';

function makeFrame(blob, name, printing) {
  const frame = document.createElement('iframe');
  frame.title = printing ? 'Страницы PDF для печати' : 'Предпросмотр страниц готового документа';
  frame.setAttribute('sandbox', printing ? 'allow-scripts allow-modals' : 'allow-scripts');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.addEventListener('load', () => {
    // The sandbox forces an opaque child origin. Only send to this specific frame.
    if(frame.isConnected) frame.contentWindow?.postMessage({type:'sto-render',blob,name}, '*');
  }, { once:true });
  frame.src = 'sto-print.html' + (printing ? '' : '?inline=1');
  return frame;
}

let preview;
globalThis.StoExport = {
  inline(host, blob, name) {
    if (!host) return;
    const frame = makeFrame(blob, name, false);
    frame.className = 'sto-inline-frame';
    host.replaceChildren(frame);
  },
  show(blob, name) {
    if (preview?.open) return;
    preview = document.createElement('dialog');
    preview.setAttribute('aria-label', 'Экспорт PDF');
    preview.style.cssText = 'width:min(1000px,96vw);height:92vh;max-height:none;box-sizing:border-box;padding:12px;border:0;border-radius:10px;background:white';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Закрыть PDF';
    close.onclick = () => preview.close();

    const frame = makeFrame(blob, name, true);
    frame.style.cssText = 'display:block;border:0;width:100%;height:calc(100% - 38px);margin-top:8px';
    preview.append(close, frame);
    preview.addEventListener('close', event => event.currentTarget.remove(), { once:true });
    document.body.appendChild(preview);
    preview.showModal();
  }
};
})();
