'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const src = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function mockDocx({ afterYield } = {}) {
  const count = 9000;
  let unzips = 0, parses = 0, yields = 0, ticks = 0;
  const word = { localName: 't', namespaceURI: W, textContent: 'Исследование ' };
  const names = map => (_, name) => map[name] || [];
  const run = { childNodes: [word], getElementsByTagNameNS: names({ t:[word] }) };
  const para = { childNodes:[run], getElementsByTagNameNS: names({ r:[run], t:[word] }) };
  const paragraphs = Array.from({ length: count }, () => para);
  const body = { getElementsByTagNameNS: names({ p:paragraphs }) };
  const parsed = { getElementsByTagNameNS: names({ body:[body], p:paragraphs }) };
  const window = {
    StoInput: { checkDocxSize() {} },
    Formatter: {
      async unzip(buf, name) {
        if (name !== 'word/document.xml') return [];
        unzips++;
        return [{ data: new Uint8Array() }];
      }
    }
  };
  vm.runInNewContext(src('engine.js'), {
    window, DOMException, TextDecoder, URL, clearTimeout,
    DOMParser: class { parseFromString() { parses++; return parsed; } },
    performance: { now: () => (ticks += 15) },
    setTimeout(callback, ms) { yields++; return setTimeout(() => { afterYield?.(); callback(); }, ms); }
  });
  const file = { name:'курсовая.docx', async arrayBuffer() { return new ArrayBuffer(16); } };
  return { file, ice: window.Iceberg, count, stats: () => ({ unzips, parses, yields }) };
}

test('large DOCX reuses its main XML for the text and GOST and yields to UI', async () => {
  const { file, ice, count, stats } = mockDocx();
  const result = await ice.readFile(file);
  assert.equal(result.text.split('\n').length, count);
  assert.equal(result.flags.hidden_chars, 0);
  assert.ok(result.gost?.items.length);
  const { unzips, parses, yields } = stats();
  assert.equal(unzips, 1);
  assert.equal(parses, 1);
  assert.ok(yields > 1);
});

test('a replaced DOCX stops during traversal before analysis', async () => {
  const controller = new AbortController();
  const { file, ice, stats } = mockDocx({ afterYield: () => controller.abort() });
  await assert.rejects(ice.readFile(file, { signal:controller.signal }), { name:'AbortError' });
  assert.equal(stats().yields, 1);
});

function mockOcr(createWorker) {
  const window = { Tesseract:{ createWorker } };
  const document = {
    currentScript: { src:'https://example.test/antiplagiat/sto-ocr.js' },
    head: { appendChild(script) { script.onload(); } },
    createElement(tag) {
      if (tag === 'script') return {};
      return { getContext: () => ({}), toBlob: callback => callback(new Blob(['image'])) };
    }
  };
  vm.runInNewContext(src('sto-ocr.js'), { window, document, URL, DOMException, setTimeout, clearTimeout });
  return window.StoOcr;
}

test('stopping an OCR render settles pending recognition and terminates the worker once', async () => {
  let signalRecognize;
  const started = new Promise(resolve => { signalRecognize = resolve; });
  let exits = 0;
  const module = mockOcr(async () => ({
    recognize() { signalRecognize(); return new Promise(() => {}); },
    async terminate() { exits++; }
  }));
  const worker = await module.create();
  const pending = worker.recognize({
    rotate:0,
    getViewport: () => ({ width:500, height:700 }),
    render: () => ({ promise:Promise.resolve() })
  });
  await started;
  const rejected = assert.rejects(pending, { name:'AbortError' });
  await Promise.all([worker.destroy(), worker.destroy(), rejected]);
  assert.equal(exits, 1);
});

test('cancelling while the OCR worker starts still terminates a late worker', async () => {
  const controller = new AbortController();
  let resolveStartup, enteredStartup;
  const entered = new Promise(resolve => { enteredStartup = resolve; });
  const module = mockOcr(() => {
    enteredStartup();
    return new Promise(resolve => { resolveStartup = resolve; });
  });
  const startup = module.create({ signal:controller.signal });
  await entered;
  const rejected = assert.rejects(startup, { name:'AbortError' });
  controller.abort();
  await rejected;
  let exits = 0;
  resolveStartup({ async terminate() { exits++; } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(exits, 1);
});
