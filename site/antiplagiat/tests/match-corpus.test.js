/* Синтетический корпус: реальный путь runCheck -> «своя коллекция», без сети. */
const assert = require('node:assert/strict');
const path = require('node:path');
global.window = global;
let networkCalls = 0;
global.fetch = () => { networkCalls++; throw new Error('Сеть недоступна'); };
require(process.env.ICEBERG_ENGINE ? path.resolve(process.env.ICEBERG_ENGINE) : '../engine.js');

const p = 'Оптический датчик фиксирует колебания прозрачной плёнки возле кромки арктического льда. Калибровочный модуль оценивает задержку сигнала после каждого прохода судна.';
const q = 'Архивист сортирует карандашные эскизы северных деревень по авторству и состоянию бумаги. Каталог хранит сведения о мастерских, выставках, печатных тиражах и владельцах коллекций.';
const r = 'Агроном измеряет влажность торфяного субстрата перед высадкой рассады. Теплица получает питание через накопительный бак, капиллярные трубки и отдельные дозаторы раствора.';
const post = (body, text = q) => body + ' ' + text;
const generic = 'В данной работе представлены основные результаты исследования.';
const short = 'Калибровочный модуль оценивает задержку сигнала после каждого прохода судна.';
const ring = 'шаблон образец бланк форма';
const a = 'Датчик измеряет солёность ледяной пробы ночью';
const b = 'Камера записывает свечение редких морских водорослей';
const conjunction = 'а потом он';
const blocker = 'растение горшок лестница крыша окно чаша';
const repeatedAnchor = 'береговой радиомаяк передаёт';
const target = repeatedAnchor + ' уникальную последовательность синхронных импульсов аварийной навигации';
const testCases = [
  ['точная копия', post(p), post(p), { expected: true, exact: true, entire: true }],
  ['фрагмент в тематически другой работе', post(p), post(p, r), { expected: true, exact: true }],
  ['несвязанные работы', q, r, { expected: false }],
  ['одна общая фраза шаблона', post(generic), post(generic, r), { expected: false }],
  ['совпадение в кавычках размечено', post('Автор цитирует: «' + p + '»'), post(p, r), { expected: true, quote: true }],
  ['совпадение только в списке литературы исключено', q + '\n\nСписок литературы\n' + p, post(p, r), { expected: false }],
  ['добавленное слово в скопированном предложении', post(p.replace('задержку сигнала', 'задержку нового сигнала')), post(p, r), { expected: true, edited: true }],
  ['изменённое число не считается дословным совпадением', post(p.replace('задержку сигнала', 'задержку 20 сигнала')), post(p.replace('задержку сигнала', 'задержку 40 сигнала'), r), { expected: true, edited: true }],
  ['короткий документ в своей коллекции', post(short), short, { expected: true, exact: true }],
  ['периодически повторяющаяся строка шаблона', post((ring + ' ').repeat(7)), post((ring + ' ').repeat(8), r), { expected: false }],
  ['соседние интервалы не удваивают счётчик', post([a, conjunction, b].join(' ')), post([conjunction, b, blocker, a, conjunction].join(' '), r), { expected: true }],
  ['редкий фрагмент после 44 одинаковых коротких начальных последовательностей', post(target), post((repeatedAnchor + ' фальшивую фразу. ').repeat(44) + target, r), { expected: true }],
];
const options = { depth: 'fast', web: false, wiki: false, science: false, ring: false };
const ui = { say() {}, set() {}, counters() {}, cancelled: () => false };
let failures = 0;
(async () => {
  for (const [name, text, source, check] of testCases) {
    try {
      const result = await Iceberg.runCheck(text, { ...options, library: [{ name: 'Эталон', text: source }] }, ui);
      const hit = result.sources[0];
      assert.equal(Boolean(hit), check.expected);
      if (check.exact) assert(hit.spans.some(span => span.type === 'exact'));
      if (check.edited) assert(hit.spans.some(span => span.type === 'para'));
      if (check.entire) assert.equal(hit.percent, 100);
      if (check.quote) assert(result.quotes.some(([start, end]) => hit.spans.some(span => span.ws >= start && span.we < end)));
      if (hit) {
        const unique = new Set(hit.spans.flatMap(span => Array.from({ length: span.we - span.ws + 1 }, (_, i) => span.ws + i)));
        assert.equal(hit.words, unique.size);
        assert.equal(hit.percent, Math.round(10000 * unique.size / result.area_end) / 100);
      }
      console.log('✓', name);
    } catch (error) {
      failures++;
      console.error('✗', name, error.message);
    }
  }
  assert.equal(networkCalls, 0, 'Проверка своей коллекции должна идти без сети');
  console.log(`${testCases.length - failures}/${testCases.length} сценариев пройдено`);
  if (failures) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
