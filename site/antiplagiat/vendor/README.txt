Сторонние библиотеки предпросмотра страниц (грузятся только по кнопке «Посмотреть страницы»):
- docx-preview 0.4.1 — https://github.com/VolodymyrBaydalka/docxjs — Apache License 2.0
  Local changes: render vertically aligned runs once (avoids repeated note bodies);
  keep footnote labels and list numbers aligned across rendered sections by default;
  render OMML combined subscript/superscript as MathML msubsup.
- JSZip 3.10.2 — https://github.com/Stuk/jszip — MIT (или GPL-3.0)
Paged.js 0.4.3 (MIT), paged.min.js, из npm. Используется для PDF-версии работ.
PDF.js 6.5.438 (Apache-2.0), legacy-сборка из pdfjs-dist. Читает текст PDF в браузере.
PDF.js использует локальные шрифты, карты символов и JS-декодеры JBIG2/JPEG 2000.
Tesseract.js 7.0.0 и tesseract.js-core 7.0.0 (Apache-2.0), из npm.
Сборки LSTM (обычная, SIMD, relaxed SIMD), worker и оболочка без модификаций.
Языковые данные rus и eng: @tesseract.js-data/{rus,eng}@1.0.0, профиль 4.0.0_best_int,
Apache-2.0 (https://github.com/tesseract-ocr/tessdata_best). Подгружаются только для OCR.
Файлы PDF и распознанный текст не передаются движком OCR на сервер.

Для локального запуска сайта и браузерных тестов сначала из корня репозитория
запустите node scripts/prepare-pdf-assets.mjs. В GitHub Actions это обязательный
шаг перед тестами и сборкой сайта. Приложение не обращается к npm из браузера.

The DOCX preview also exposes the existing Word w:tblHeader flag as
data-docx-repeat-header for the paged formatter, which repeats only author-marked rows.
