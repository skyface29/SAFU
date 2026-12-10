# Независимый корпус СТО

28 искусственных документов Word: четыре вида учебных работ, каждый в семи вариантах. В корпусе нет настоящих студенческих материалов. Он проверяет перенос подписей, размеры изображений, вложенность заголовков, сохранность таблиц и комментариев, сохранность авторского текста при неоднозначном оглавлении, лишние повторные разрывы и типографику.

`fixtures.json.br` содержит JSON «имя файла → DOCX в Base64», сжатый Brotli. GitHub Actions запускает его через `node site/antiplagiat/tests/sto-independent-corpus.test.cjs` с уже установленным для проекта Playwright Chromium. Тест блокирует внешние запросы. По желанию добавьте `STO_TEST_UI=1` для четырёх мобильных сценариев загрузки, скачивания и предпросмотра, `STO_TEST_OUTPUT=/tmp/sto-output` для выгрузки результатов или `STO_TEST_SITE=/path/to/site` для тестирования другого дерева.

Для изменения исходных документов можно запустить `python generate.py` из этой папки (нужны python-docx 1.2 и Pillow, только для генерации). После этого перепакуйте их из этой же папки:

```js
const fs = require('node:fs'), z = require('node:zlib');
const fixtures = Object.fromEntries(fs.readdirSync('input').sort().map(
  name => [name, fs.readFileSync('input/' + name).toString('base64')]
));
fs.writeFileSync('fixtures.json.br', z.brotliCompressSync(
  Buffer.from(JSON.stringify(fixtures)),
  { params: { [z.constants.BROTLI_PARAM_QUALITY]: 9, [z.constants.BROTLI_PARAM_LGWIN]: 22 } }
));
```

Сценарии проверяют содержимое DOCX, а не идентичное отображение в разных версиях Word. Свёрстанные по фиксированным ширинам таблицы не перестраиваются автоматически: важно сохранить данные и предупредить о выходе за поля.
