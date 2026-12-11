'use strict';
// Exercise the production utility against a response whose headers arrive immediately but body does not.
const assert=require('node:assert/strict'),http=require('node:http'),vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');
const html=fs.readFileSync(path.resolve(__dirname,'../../site/otmetki/index.html'),'utf8');
const code=html.slice(html.indexOf('function jsonWithin('),html.indexOf('/* очередь:'));
async function main(){
  const stalled=http.createServer((req,res)=>{
    res.writeHead(200,{'Content-Type':'application/json'});res.write('{"items":');
  });
  const healthy=http.createServer((req,res)=>{
    res.writeHead(200,{'Content-Type':'application/json'});res.end('{"items":{}}');
  });
  const serve=s=>new Promise(resolve=>s.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+s.address().port)));
  const APIS=await Promise.all([serve(stalled),serve(healthy)]);
  const hits=[];
  const ctx=vm.createContext({APIS,API_I:0,READ_API_I:0,AbortController,URLSearchParams,sessionStorage:{setItem(){}},
    fetch:(u,o)=>{hits.push(u);return fetch(u,o)},setTimeout:(fn,delay)=>setTimeout(fn,Math.max(100,delay/15)),clearTimeout});
  vm.runInContext(code,ctx);
  try{
    await assert.rejects(ctx.jsonWithin(APIS[0],{},1200),e=>e.offline&&/вовремя/.test(e.message));
    hits.length=0;
    const r=await ctx.api('month',{m:'2026-12'});
    assert.deepEqual(r,{items:{}});
    assert.deepEqual(hits.map(u=>new URL(u).origin),APIS);
    assert.equal(ctx.READ_API_I,1);assert.equal(ctx.API_I,0);
    console.log('PASS: HTTP headers then stalled body → timeout → alternate endpoint');
  } finally{
    for(const s of [stalled,healthy]){s.closeAllConnections();s.close();}
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
