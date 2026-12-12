(function () {
'use strict';

const input = document.getElementById('sourcePdfFile');
const choose = document.getElementById('sourcePdfPick');
const error = document.getElementById('sourcePdfError');
const resetError = () => { error.textContent = ''; error.classList.add('hide'); };
choose.onclick = () => { resetError(); input.click(); };
input.onchange = () => {
  const file = input.files[0];
  input.value = '';
  resetError();
  if (!file) return;
  let message = '';
  if (!/\.docx$/i.test(file.name)) message = 'Выбери документ Word в формате .docx.';
  else if (!file.size) message = 'DOCX пустой. Выбери другой файл.';
  else if (file.size > Formatter.zipInputBytes) message = 'DOCX больше 48 МБ. Уменьши изображения или раздели документ.';
  if (message) {
    error.textContent = message;
    error.classList.remove('hide');
    return;
  }
  // Pass the source File to the isolated print viewer, never to the STO pipeline.
  StoExport.show(file, file.name, true);
};
})();
