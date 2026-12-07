/* Lazy, same-origin OCR for raster PDF pages. One worker per document. */
(function (global) {
'use strict';

const ASSETS = new URL('vendor/tesseract-7.0.0/', document.currentScript.src);
const asset = path => new URL(path, ASSETS).href;
const MAX_PIXELS = 3900000;
const TIMEOUT_MS = 75000;
let engine;

function deadline(promise, message, late) {
  let timer;
  let expired = false;
  const result = Promise.resolve(promise).then(value => {
    if (expired && late) late(value);
    return value;
  });
  return Promise.race([result, new Promise((_, reject) => {
    timer = setTimeout(() => { expired = true; reject(new Error(message)); }, TIMEOUT_MS);
  })]).finally(() => clearTimeout(timer));
}

function loadEngine() {
  if (!engine) engine = deadline(new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = asset('tesseract.min.js');
    script.onload = () => global.Tesseract ? resolve(global.Tesseract) : reject(new Error('Модуль OCR не запустился.'));
    script.onerror = () => { script.remove(); reject(new Error('Не удалось загрузить модуль OCR.')); };
    document.head.appendChild(script);
  }), 'Модуль OCR не успел загрузиться.').catch(error => { engine = null; throw error; });
  return engine;
}

const countWords = text => (text.match(/[\p{L}\p{N}]{2,}/gu) || []).length;
function strength(result) {
  return result.confidence * Math.min(1, countWords(result.text) / 5);
}

function enhanceContrast(context, width, height) {
  const image = context.getImageData(0, 0, width, height);
  const bytes = image.data;
  const bins = new Uint32Array(256);
  const luminance = (i) => (bytes[i] * 77 + bytes[i + 1] * 150 + bytes[i + 2] * 29) >> 8;
  for (let i=0; i<bytes.length; i+=16) bins[luminance(i)]++;
  const samples = Math.ceil(bytes.length/16);
  const percentile = cutoff => {
    let count = 0;
    for (let i=0; i<256; i++) {
      count += bins[i];
      if (count >= samples * cutoff) return i;
    }
    return 255;
  };
  const low = percentile(0.003), high = percentile(0.99);
  // Don't amplify scanner noise on an almost blank sheet.
  if (high - low < 6 || high - low > 220) return;
  const spread = 255 / (high - low);
  for (let i=0; i<bytes.length; i+=4) {
    const gray = (luminance(i) - low) * spread;
    bytes[i] = bytes[i + 1] = bytes[i + 2] = gray;
  }
  context.putImageData(image, 0, 0);
}

async function create() {
  const tess = await loadEngine();
  let activeProgress;
  let worker;
  let closing;
  let failed;
  let pendingReject;
  const workerFailed = new Promise((_, reject) => { pendingReject = reject; });
  // A worker can report a startup failure before createWorker returns a usable handle.
  workerFailed.catch(() => {});
  const startup = tess.createWorker(['rus', 'eng'], 1, {
    workerPath: asset('worker.min.js'),
    corePath: ASSETS.href,
    langPath: asset('lang'),
    workerBlobURL: false,
    logger: event => {
      if (event.status === 'recognizing text' && activeProgress) activeProgress(event.progress);
    },
    errorHandler: error => {
      failed = error instanceof Error ? error : new Error(String(error));
      pendingReject(failed);
    }
  });
  try {
    worker = await Promise.race([
      deadline(startup, 'OCR не успел запуститься. Повторите попытку.', w => { void w.terminate().catch(() => {}); }),
      workerFailed
    ]);
  } catch (error) {
    startup.then(w => w.terminate()).catch(() => {});
    throw error;
  }

  async function render(page, rotation, contrast) {
    const atOne = page.getViewport({ scale: 1, rotation });
    const pixels = atOne.width * atOne.height;
    if (!Number.isFinite(pixels) || pixels <= 0) throw new Error('Некорректный размер страницы PDF.');
    const scale = Math.min(2.9, Math.sqrt(MAX_PIXELS / pixels), 2550 / Math.max(atOne.width, atOne.height));
    const viewport = page.getViewport({ scale, rotation });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    try {
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('В браузере нет поддержки холста для OCR.');
      await page.render({ canvasContext: context, canvas, viewport, background: '#ffffff' }).promise;
      if (contrast) enhanceContrast(context, canvas.width, canvas.height);
      const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!image) throw new Error('Не удалось подготовить страницу PDF для OCR.');
      return image;
    } finally { canvas.width = canvas.height = 1; }
  }

  async function attempt(page, angle, progress, contrast) {
    if (failed) throw failed;
    activeProgress = progress;
    try {
      const image = await render(page, (page.rotate + angle + 360) % 360, contrast);
      const { data } = await Promise.race([
        deadline(worker.recognize(image, { rotateAuto: true, tessedit_pageseg_mode: contrast ? '11' : '3', user_defined_dpi: '200' }),
          'Страница обрабатывается слишком долго. Попробуйте загрузить скан меньшего размера.'),
        workerFailed
      ]);
      return { text: (data.text || '').trim(), confidence: Number.isFinite(data.confidence) ? data.confidence : 0 };
    } finally { activeProgress = null; }
  }

  return {
    async recognize(page, progress) {
      const run = (angle, stage, contrast = false) => attempt(page, angle,
        progress ? value => progress(stage, value) : null, contrast);
      let angleUsed = 0;
      let best = await run(angleUsed, 'ocr');
      if (strength(best) < 52) {
        for (const angle of [90, 270, 180]) {
          progress?.('rotate', 0);
          const candidate = await run(angle, 'rotate');
          if (strength(candidate) > strength(best)) { best = candidate; angleUsed = angle; }
          if (strength(best) >= 70) break;
        }
      }
      if (strength(best) < 64) {
        progress?.('contrast', 0);
        const candidate = await run(angleUsed, 'contrast', true);
        if (strength(candidate) > strength(best)) best = candidate;
      }
      return best;
    },
    destroy() { return closing ||= worker.terminate().catch(() => {}); }
  };
}

global.StoOcr = { create };
})(window);
