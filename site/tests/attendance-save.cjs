'use strict';
// Synthetic group on local SQLite, with both public route names intercepted.
const { chromium }=require('playwright');
const assert=require('node:assert/strict');
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:8790';
assert.match(origin,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const hosts=['functions.yandexcloud.net','otmetki-api.zarubin-kirillcka.workers.dev'];
(async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const html=fs.readFileSync(require('node:path').join(__dirname,'../otmetki/index.html'),'utf8');
 const start=html.indexOf('function verifyLessonSave('),stop=html.indexOf('function acceptLessonSave(',start);
 const fixture={k:'l/test',month:'2026-12',cipher:'expected',removed:['removed-tag'],metaCipher:'expected-meta',
   baseMetaSnapshot:JSON.stringify({name:'before'})};
 const group={gid:'synthetic',key:null};
 let response={month:{items:{'l/test':JSON.stringify({g:'expected'})}},student:{items:{'l/test':'old projection'}},get:{d:'expected-meta'}};
 const harness=vm.createContext({api:async op=>response[op],dec:async(_,cipher)=>({name:cipher})});
 vm.runInContext(html.slice(start,stop),harness);
 assert.equal((await harness.verifyLessonSave(group,fixture)).state,'partial','old personal projection prevents a false success');
 response.student.items={};
 assert.equal((await harness.verifyLessonSave(group,fixture)).state,'saved');
 response.get.d='changed';
 assert.equal((await harness.verifyLessonSave(group,fixture)).state,'partial','subgroup metadata must match');
 assert.equal(await harness.retryMetaState(group,fixture),'different','do not resend across a changed subgroup revision');
 response.get.d='before';
 assert.equal(await harness.retryMetaState(group,fixture),'ready');
 console.log('PASS: personal projection and subgroup verification, stale metadata retry guard');
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
 try {
 for(const width of [390,1280]){
  const p=await browser.newPage({viewport:{width,height:844},isMobile:width===390,hasTouch:width===390,reducedMotion:'reduce'});
  const writeRoutes=[],errors=[];p.on('pageerror',e=>errors.push(e.message));
  let mode='healthy',readFail=false,writes=0,commits=0,group,lastKey;
  await p.addInitScript(()=>{const t=window.setTimeout;window.setTimeout=(fn,ms,...a)=>t(fn,[15000,10500,5500].includes(ms)?450:ms,...a)});
  await p.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),op=u.searchParams.get('op');
    if(u.origin===origin)return r.continue();
    if(!hosts.includes(u.hostname))return r.abort();
    const headers={'access-control-allow-origin':'*'};
    if(req.method()==='POST'&&op==='put'){
      const d=JSON.parse(req.postData());group=d.g;lastKey=d.items[0].k;writes++;writeRoutes.push(u.hostname);
      if(mode==='drop-ack'&&u.hostname===hosts[1]||mode==='healthy'){
        const res=await p.request.post(origin+'/api'+u.search,{headers:{'Content-Type':'text/plain'},data:req.postData()});
        assert.equal(res.ok(),true);commits++;
        if(mode==='healthy')return r.fulfill({response:res,headers:{...res.headers(),...headers}});
      }
      if(mode==='drop-ack'||u.hostname===hosts[0])return r.fulfill({status:502,json:{},headers});
      if(mode!=='healthy'){await new Promise(r=>setTimeout(r,900));return r.abort().catch(()=>{});}
    }
    if(req.method()!=='GET')return r.abort();
    if(readFail&&op==='month')return r.fulfill({status:502,json:{},headers});
    const res=await p.request.get(origin+'/api'+u.search);
    return r.fulfill({response:res,headers:{...res.headers(),...headers}});
  });
  await p.goto(origin+'/otmetki/');
  await p.evaluate(()=>localStorage.setItem('otmetki.api','/api'));
  await p.reload();
  await p.locator('#bNew').click();
  await p.locator('#name').fill('Синтетическая группа');
  await p.locator('#next').click();
  await p.locator('#ros').fill(Array.from({length:30},(_,i)=>'Тестовый Студент '+(i+1)).join('\n'));
  await p.locator('#make').click();await p.locator('#ok').click();
  await p.evaluate(()=>localStorage.removeItem('otmetki.api'));
  await p.reload();await p.locator('#add').waitFor();
  let time='10:15',resume=false;
  p.on('dialog',d=>d.type()==='confirm'?(resume?d.accept():d.dismiss()):d.accept(d.message().includes('Время')?time:'Синтетика '+time));
  const open=async()=>{await p.locator('#add').click();if(!resume)await p.locator('#rest').click();await p.locator('#sv').waitFor();};
  const save=()=>p.locator('#sv').click();
  const confirmed=async()=>{await p.locator('.okfx').getByText('Сохранено',{exact:true}).waitFor();await p.locator('#sv').waitFor({state:'detached'});};
  mode='drop-ack';await open();await save();await confirmed();
  assert.equal(writes,1,'no repeat after 502 when the write actually reached storage');assert.equal(commits,1);
  assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('otmetki.lessonDraft')).length),0);
  let rows=await (await p.request.get(origin+'/api?op=month&g='+group+'&m='+lastKey.slice(2,9))).json();
  assert.equal(JSON.parse(rows.items[lastKey]).t.length,30);
  mode='unavailable';readFail=true;time='11:15';await open();await save();
  await p.getByText('Проверить сохранение',{exact:true}).waitFor();
  assert.equal(await p.locator('.review .rv').count(),30);
  assert.equal(writes,2);
  await save();await p.getByText('Проверить сохранение',{exact:true}).waitFor();assert.equal(writes,2,'verification never posts another write');
  const drafts=await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('otmetki.lessonDraft')).map(k=>sessionStorage.getItem(k)));
  assert.equal(drafts.length,1);assert.match(drafts[0],/^[A-Za-z0-9_-]+$/);assert.ok(!drafts[0].includes('Синтетика'));
  readFail=false;await save();await p.getByText('Повторить отправку',{exact:true}).waitFor();
  assert.equal(writes,2);
  // Same tab reload: recover the unfinished draft by opening the same lesson.
  await p.reload();await p.locator('#add').waitFor();resume=true;await open();
  assert.match(await p.locator('.review .score').innerText(),/30/);
  mode='healthy';await save();await p.getByText('Повторить отправку',{exact:true}).waitFor();
  assert.equal(writes,2,'a restored draft cannot post before read-back');
  await save();await confirmed();
  assert.equal(writes,3);assert.equal(commits,2);assert.deepEqual(writeRoutes,[hosts[1],hosts[1],hosts[0]]);
  mode='unavailable';time='12:15';resume=false;await open();await save();
  await p.getByText('Повторить отправку',{exact:true}).waitFor();
  assert.equal(writes,4,'a timeout does not auto-send a second POST');
  mode='healthy';await save();await confirmed();
  assert.equal(writes,5);assert.deepEqual(writeRoutes,[hosts[1],hosts[1],hosts[0],hosts[0],hosts[1]]);
  assert.deepEqual(errors,[]);
  console.log('PASS '+width+'px: 30 projections, lost acknowledgement, no false success, check without re-post, encrypted draft after reload, retry');
  await p.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
