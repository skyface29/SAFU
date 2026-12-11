'use strict';
const assert=require('node:assert/strict');
const db=require('../d1-local')();
const store=require('../store-d1')(db);
const g='zzzzzzzzzzzzzzzz', tag='aaaaaaaaaaaaaaaa';
const options={account:'a'.repeat(32),database:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',token:'fake-read-token'};
let hits=[], breakRest=false, badShape=false;
globalThis.fetch=async (input,opts)=>{
  const u=new URL(input);
  hits.push([u.hostname,opts.method]);
  if(u.hostname!=='api.cloudflare.com')return Response.json({ok:1},{status:200});
  assert.equal(u.pathname,`/client/v4/accounts/${options.account}/d1/database/${options.database}/query`);
  assert.equal(opts.headers.Authorization,'Bearer fake-read-token');
  assert.equal(opts.redirect,'error');
  const {sql,params}=JSON.parse(opts.body);
  assert.match(sql,/^SELECT /);
  assert.equal(params[0],g);
  if(breakRest)return Response.json({}, {status:503});
  if(badShape)return Response.json({success:true,result:[{success:false,results:[]}]});
  const result=await db.prepare(sql).bind(...params).all();
  return Response.json({success:true,result:[{success:true,results:result.results}]});
};
async function main(){
  await store.put(g,[{k:'meta',d:'encrypted-meta'},{k:'l/2026-12-11T1200-aaaaaaaa',d:'encrypted-lesson'},
    {k:'s/'+tag+'/2026-12-11T1200-aaaaaaaa',d:'encrypted-student'}]);
  process.env.CF_D1_ACCOUNT_ID=options.account;
  process.env.CF_D1_DATABASE_ID=options.database;
  process.env.CF_D1_READ_TOKEN=options.token;
  const {handler}=require('../dist/proxy.js');
  const get=(op,p)=>handler({httpMethod:'GET',queryStringParameters:{op,g,...p}});
  const meta=await get('get',{k:'meta'});
  assert.equal(meta.statusCode,200);assert.deepEqual(JSON.parse(meta.body),{d:'encrypted-meta'});
  assert.equal(meta.headers['Cache-Control'],'no-store');
  assert.equal(meta.headers['Access-Control-Allow-Origin'],'*');
  assert.equal((await get('get',{k:'st/'+tag})).statusCode,404);
  assert.deepEqual(JSON.parse((await get('month',{m:'2026-12'})).body).items,{'l/2026-12-11T1200-aaaaaaaa':'encrypted-lesson'});
  assert.deepEqual(JSON.parse((await get('student',{m:'2026-12',t:tag})).body).items,{'l/2026-12-11T1200-aaaaaaaa':'encrypted-student'});
  assert.deepEqual(JSON.parse((await get('student',{m:'2026-12',t:'bbbbbbbbbbbbbbbb'})).body).items,{});
  hits=[];assert.equal((await get('get',{k:'_w'})).statusCode,400);assert.equal(hits.length,0);
  assert.equal((await handler({httpMethod:'OPTIONS'})).statusCode,204);assert.equal(hits.length,0);
  await handler({httpMethod:'POST',queryStringParameters:{op:'put'},body:'{}'});
  assert.deepEqual(hits,[['otmetki-api.zarubin-kirillcka.workers.dev','POST']]);
  for(const kind of ['status','shape']){
    hits=[];breakRest=kind==='status';badShape=kind==='shape';await get('get',{k:'meta'});
    assert.deepEqual(hits,[['api.cloudflare.com','POST'],['otmetki-api.zarubin-kirillcka.workers.dev','GET']]);
  }
  hits=[];delete process.env.CF_D1_READ_TOKEN;await get('get',{k:'meta'});
  assert.deepEqual(hits,[['otmetki-api.zarubin-kirillcka.workers.dev','GET']]);
  console.log('PASS: meta, not found, month, personal isolation, invalid key, CORS, writes unchanged, fallback and optional configuration');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
