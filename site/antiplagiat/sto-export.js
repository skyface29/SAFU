(function () {
'use strict';

let preview;
globalThis.StoExport = { show(blob, name) {
  if (preview?.open) return;
  preview = document.createElement('dialog');
  preview.setAttribute('aria-label', 'Предпросмотр PDF');
  preview.style.cssText = 'width:min(1000px,96vw);height:92vh;max-height:none;box-sizing:border-box;padding:12px;border:0;border-radius:10px;background:white';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Закрыть PDF';
  close.onclick = () => preview.close();

  const frame = document.createElement('iframe');
  frame.title = 'Страницы PDF';
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-modals');
  frame.style.cssText = 'display:block;border:0;width:100%;height:calc(100% - 38px);margin-top:8px';
  frame.addEventListener('load', () => {
    frame.contentWindow.StoPrint?.render(blob, name).catch(() => {});
  }, { once: true });
  frame.src = 'sto-print.html';
  preview.append(close, frame);
  preview.addEventListener('close', event => event.currentTarget.remove(), { once: true });
  document.body.appendChild(preview);
  preview.showModal();
} };
})();
