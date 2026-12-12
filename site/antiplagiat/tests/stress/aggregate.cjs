'use strict';

const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
if (!dir) throw Error('Usage: node aggregate.cjs <reports-dir>');
fs.mkdirSync(dir, {recursive:true});

const allIds = new Set(), allHashes = new Set(), issues = [], failures = [], ledger = [];
const lanes = {};
for (const [lane, expected, shardSize] of [['sto',800,100],['source',200,25]]) {
  const count = lanes[lane] = {expected,tested:0,passed:0,failed:0,missing:0};
  for (let start=0; start<expected; start+=shardSize) {
    const name=lane+'-'+start;
    try {
      const report=JSON.parse(fs.readFileSync(path.join(dir,name+'.json'),'utf8'));
      if (report.start!==start || report.count!==shardSize || !Array.isArray(report.cases)) {
        issues.push(name+': malformed shard metadata');
        continue;
      }
      let pass=0, fail=0;
      for (const x of report.cases) {
        if(x.tested===false || (typeof x.error==='string' && x.error.startsWith('not run:'))) continue;
        const id=typeof x.id==='string' || Number.isInteger(x.id) ? String(x.id) : '';
        const key=lane+':'+id;
        const hash=x.inputSha256;
        if(!id || typeof x.passed!=='boolean' || !/^[a-f0-9]{64}$/.test(hash || '') ||
          allIds.has(key) || allHashes.has(hash)) {
          issues.push(name+': invalid or duplicate case '+(id||'?'));
          continue;
        }
        allIds.add(key); allHashes.add(hash);
        ledger.push({lane,shard:start,id,inputSha256:hash,passed:x.passed});
        if(x.passed) pass++;
        else {
          fail++;
          failures.push({lane,shard:start,id,reason:x.reason??x.error??x.checks??x.stages?.flatMap(s=>s.failed||[])??null});
        }
      }
      if(pass!==report.passed || fail!==report.failed || pass+fail!==shardSize) {
        issues.push(name+': outcome totals disagree');
      }
      count.tested+=pass+fail; count.passed+=pass; count.failed+=fail;
    } catch (e) { issues.push(name+': '+(e.code || e.message)); }
  }
  count.missing=Math.max(0,expected-count.tested);
}
const overall=Object.values(lanes).reduce((a,c)=>({
  expected:a.expected+c.expected,tested:a.tested+c.tested,passed:a.passed+c.passed,
  failed:a.failed+c.failed,missing:a.missing+c.missing
}),{expected:0,tested:0,passed:0,failed:0,missing:0});
if(process.env.SHARD_RESULT && process.env.SHARD_RESULT!=='success' && !overall.failed) {
  issues.push('At least one shard job did not finish successfully.');
}
fs.writeFileSync(path.join(dir,'combined.json'),JSON.stringify({overall,lanes,issues,failures,ledger},null,2)+'\n');
console.log('### Iceberg stress run\n');
console.log('| Lane | Expected | Unique files tested | Passed | Failed | Missing |');
console.log('|---|---:|---:|---:|---:|---:|');
for(const [name,c] of Object.entries({...lanes,total:overall})) {
  console.log('| '+[name,c.expected,c.tested,c.passed,c.failed,c.missing].join(' | ')+' |');
}
if(issues.length) console.log('\nManifest issues: '+issues.length);
if(failures.length) console.log('\nOpen the combined and shard artifacts for the failed case IDs.');
process.exitCode=Number(Boolean(issues.length||overall.failed||overall.missing));
