/* Build-time only: put integrity-checked, same-origin PDF/OCR assets under site/. */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const vendor = fileURLToPath(new URL('../site/antiplagiat/vendor/', import.meta.url));
const packages = [
  ['pdfjs-dist@6.5.438', 'pdfjs-dist-6.5.438.tgz', 'be0f0fc35c7e0052b2e00303be1b9697970e615f1debdf14a0400da0516173bf61a970e7650aa7397a31c371c6f74ed61ce8352583af2e13fbe7a6e875d171a4'],
  ['tesseract.js@7.0.0', 'tesseract.js-7.0.0.tgz', '7b13c191dfb3fb033506e324c7f063bf8dce78b07184be64296b33ffd258f835dc5dd8818e201c874578f50477a0026a09a2f9a94444d2fc7d128f86e5813b98'],
  ['tesseract.js-core@7.0.0', 'tesseract.js-core-7.0.0.tgz', '5a7347e75f0dce66d2abdce04cf7a817c73ec668a54bcac5225d5829b93fa6dbae73ba7a70b3442cdb8f033726b18c38e7471ae9b2daf23dedd1502dab8df957'],
  ['@tesseract.js-data/eng@1.0.0', 'tesseract.js-data-eng-1.0.0.tgz', '99b4ee9a6e8a40f507cb34cf41a17739b5d89f1d12aaa7d5da769ba855500700fa2a5ecf84648b4b33a57c54d6cb43f7063821692280d96f46075f4993e65c4e'],
  ['@tesseract.js-data/rus@1.0.0', 'tesseract.js-data-rus-1.0.0.tgz', '19539a2ee96daeef7482cb951a35f23c22ac83848c784c67a929f36fc19bfbdcd9d05e306c0e9b816bbf99eb5095c994ecec139d855de147521fd0f8c8131910']
];
const temp = mkdtempSync(join(tmpdir(), 'iceberg-pdf-'));
const pdf = join(temp, 'pdfjs-6.5.438'), ocr = join(temp, 'tesseract-7.0.0');
const run = (binary, args) => execFileSync(binary, args, { cwd:temp, maxBuffer:16*1024*1024 });
const extractFile = (name, entry, dest) => writeFileSync(dest, run('tar', ['-xOzf', name, 'package/' + entry]));
try {
  run('npm', ['pack','--ignore-scripts','--quiet','--registry=https://registry.npmjs.org', ...packages.map(p => p[0])]);
  for (const [pkg, name, sha] of packages) {
    if (createHash('sha512').update(readFileSync(join(temp,name))).digest('hex') !== sha)
      throw new Error('Tarball checksum mismatch: ' + pkg);
  }
  mkdirSync(join(pdf, 'wasm'), { recursive:true });
  mkdirSync(join(ocr, 'lang'), { recursive:true });
  for (const f of ['pdf.min.mjs','pdf.worker.min.mjs']) extractFile(packages[0][1], 'legacy/build/'+f, join(pdf,f));
  extractFile(packages[0][1], 'LICENSE', join(pdf,'LICENSE'));
  run('tar', ['-xzf', packages[0][1], '-C', pdf, '--strip-components=1', 'package/standard_fonts', 'package/cmaps']);
  for (const f of ['jbig2_nowasm_fallback.js','openjpeg_nowasm_fallback.js','LICENSE_JBIG2','LICENSE_OPENJPEG','LICENSE_PDFJS_JBIG2','LICENSE_PDFJS_OPENJPEG'])
    extractFile(packages[0][1], 'wasm/'+f, join(pdf,'wasm',f));
  for (const f of ['tesseract.min.js','worker.min.js','tesseract.min.js.LICENSE.txt','worker.min.js.LICENSE.txt'])
    extractFile(packages[1][1], 'dist/'+f, join(ocr,f));
  extractFile(packages[1][1], 'LICENSE.md', join(ocr,'TESSERACT-JS-LICENSE.md'));
  extractFile(packages[2][1], 'LICENSE', join(ocr,'CORE-LICENSE.txt'));
  for (const f of ['tesseract-core-lstm.wasm.js','tesseract-core-simd-lstm.wasm.js','tesseract-core-relaxedsimd-lstm.wasm.js'])
    extractFile(packages[2][1], f, join(ocr,f));
  for (const [lang, index] of [['eng',3], ['rus',4]]) {
    extractFile(packages[index][1], '4.0.0_best_int/'+lang+'.traineddata.gz', join(ocr,'lang',lang+'.traineddata.gz'));
    extractFile(packages[index][1], 'README.md', join(ocr,'lang',lang+'-source.md'));
  }
  cpSync(pdf, join(vendor,'pdfjs-6.5.438'), {recursive:true});
  cpSync(ocr, join(vendor,'tesseract-7.0.0'), {recursive:true});
  console.log('Iceberg PDF and OCR assets verified and staged.');
} finally { rmSync(temp, {recursive:true, force:true}); }
