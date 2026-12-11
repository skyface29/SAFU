/*
 * Synthetic browser regression; no production traffic.
 * Start: SLOW=260 node otmetki-api/dev-server.js 8790
 * Run: npm install --no-save playwright; node otmetki-api/tests/journal-recovery.cjs
 * CHROMIUM_EXECUTABLE can point to an existing Chromium.
 */
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const origin = process.env.TEST_ORIGIN || 'http://localhost:8790';
assert.match(origin, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);

(async () => {
  const b = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE,channel:process.env.BROWSER_CHANNEL});
  try {
    const page = await b.newPage(process.env.DESKTOP ? {viewport:{width:1280,height:800}} : {viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const reads = [];
    let fault=null, groupBarrier=null, ruzDown=false, scheduleBarrier=null, withTimetable=false, slowProxy=0, denyBoth=false;
    await page.route('**/*', async route => {
      const u=new URL(route.request().url()), read=route.request().method()==='GET';
      const remote=['functions.yandexcloud.net','otmetki-api.zarubin-kirillcka.workers.dev'].includes(u.hostname);
      if(u.origin!==origin&&!remote)return route.abort();
      if(u.pathname.endsWith('/web/m.json'))return route.fulfill(ruzDown?{status:503,body:'{}'}:{json:{s:{123:'school.json'}}});
      if(u.pathname.endsWith('/web/school.json')){
        if(scheduleBarrier)await scheduleBarrier;
        const day=new Date(Date.now()+3*3600e3).toISOString().slice(0,10);
        const base=Date.parse(day+'T11:30:00+03:00')/60000;
        const L=withTimetable?[[0,90,0,1,2,2,0,0,2,0]]:[];
        return route.fulfill({json:{base,G:[['TEST']],S:['Новая пара','Практика',''],L}});
      }
      if(read&&(u.pathname==='/api'||remote)){
        reads.push([u.searchParams.get('op'),u.searchParams.get('m'),u.hostname]);
        if(groupBarrier&&u.searchParams.get('op')==='get'&&u.searchParams.get('k')==='meta')await groupBarrier;
        if(u.searchParams.get('op')==='get'&&remote&&denyBoth){
          return route.fulfill({status:u.hostname==='functions.yandexcloud.net'?451:403,body:'private response must not be shown',headers:{'access-control-allow-origin':'*'}});
        }
        if(slowProxy&&u.hostname==='functions.yandexcloud.net'&&u.searchParams.get('op')==='get'){
          await new Promise(r=>setTimeout(r,slowProxy));
        }
        if(fault&&u.searchParams.get('op')===fault.op&&(!fault.host||u.hostname===fault.host)){
          const f=fault;
          if(f.once)fault=null;
          return route.fulfill({status:f.status,body:f.body,headers:{'access-control-allow-origin':'*'}});
        }
      }
      if(remote){
        const back=await page.request.get(origin+'/api'+u.search);
        return route.fulfill({response:back,headers:{...back.headers(),'access-control-allow-origin':'*'}});
      }
      return route.continue();
    });
    await page.goto(origin+'/otmetki/');
    await page.evaluate(() => localStorage.setItem('otmetki.api','/api'));
    await page.reload();
    await page.locator('#bNew').click();
    await page.locator('#name').fill('Синтетическая группа');
    await page.locator('#next').click();
    await page.locator('#ros').fill('Альфа Проверочная\nБета Проверочная');
    await page.locator('#make').click();
    await page.locator('#ok').click();
    let fixture = await page.evaluate(async () => {
      const keySeed = JSON.parse(localStorage.getItem('otmetki.v1')).cur;
      const te = new TextEncoder(), ABC = 'abcdefghjklmnpqrstuvwxyz23456789';
      function b32(v) {
        let n=0,x=0,out='';
        for(const z of v){x=((x<<8)|z)>>>0;n+=8;while(n>=5){out+=ABC[(x>>>(n-5))&31];n-=5;}x&=(1<<n)-1;}
        return out.slice(0,16);
      }
      function b64(x){return btoa(String.fromCharCode(...x)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
      function bytes(v){return Uint8Array.from(atob(v.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(v.length/4)*4,'=')),x=>x.charCodeAt(0));}
      const material = await crypto.subtle.importKey('raw',te.encode(keySeed),'HKDF',false,['deriveBits']);
      const derive = (info,len) => crypto.subtle.deriveBits({ name:'HKDF',hash:'SHA-256',salt:te.encode('arktika-otmetki-v1'),info:te.encode(info)},material,len*8);
      const group = b32(new Uint8Array(await derive('gid',10))), write = b64(new Uint8Array(await derive('write',24)));
      const aes = await crypto.subtle.importKey('raw',await derive('key',32),'AES-GCM',false,['encrypt','decrypt']);
      const headers = { 'Content-Type':'text/plain' };
      const packet = bytes((await (await fetch('/api?op=get&g='+group+'&k=meta')).json()).d);
      const meta = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:packet.slice(0,12)},aes,packet.slice(12))));
      async function encrypt(o){
        const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},aes,te.encode(JSON.stringify(o))));
        return b64(Uint8Array.from([...iv,...ct]));
      }
      meta.ruz={inst:123,num:'TEST'};
      const updated=await fetch('/api?op=put',{method:'POST',headers,body:JSON.stringify({g:group,w:write,items:[{k:'meta',d:await encrypt(meta)}]})});
      if(!updated.ok)throw Error('fixture metadata '+updated.status);
      const date = new Date(Date.now()+3*3600e3).toISOString().slice(0,10), month = date.slice(0,7);
      const a=meta.roster[0].id, b=meta.roster[1].id;
      const items=await Promise.all(Array.from({length:43},async (_,i)=>{
        const t=String(Math.floor(i/60)+10)+':'+String(i%60).padStart(2,'0');
        const marks=i<4?{[a]:['p','a','l','r'][i],[b]:'p'}:{[b]:'a'};
        const subj=i===3?'Перезачтённый предмет':i%2?'История':'Математика';
        return {k:'l/'+date+'T'+t.replace(':','')+'-abcdefgh',d:JSON.stringify({g:await encrypt({d:date,t,subj,kind:'Практика',marks}),s:{}})};
      }));
      for(let i=0;i<items.length;i+=15){
        const r=await fetch('/api?op=put',{method:'POST',headers,body:JSON.stringify({g:group,w:write,items:items.slice(i,i+15)})});
        if(!r.ok)throw Error('fixture write '+r.status);
      }
      return {month,personal:group+'.'+meta.roster[0].t};
    });
    reads.length=0;
    // Hold group metadata until the journal begins: proves overlap without timing assumptions.
    let unlock;
    const metadataHeld = new Promise(r=>unlock=r);
    groupBarrier=metadataHeld;
    const week=page.waitForRequest(r=>new URL(r.url()).searchParams.get('op')==='month');
    await page.reload({waitUntil:'domcontentloaded'});
    await week;
    unlock();groupBarrier=null;
    await page.locator('#les .lc').first().waitFor();
    assert.equal(await page.locator('#les .lc').count(),43);
    assert.equal(reads.filter(r=>r[0]==='month'&&r[1]===fixture.month).length,1);

    let releaseSchedule;
    scheduleBarrier=new Promise(r=>releaseSchedule=r);
    withTimetable=true;
    const start=Date.now();
    try {
      await page.reload({waitUntil:'domcontentloaded'});
      await page.locator('#les [data-schedule-pending]').waitFor();
      assert.equal(await page.locator('#les .lc').count(),43);
      assert.equal(await page.locator('#les .lc:not(.done)').count(),0);
      assert.equal(await page.locator('#rep').count(),0);
      console.log('Saved marks visible before timetable: '+(Date.now()-start)+'ms');
    } finally { releaseSchedule();scheduleBarrier=null; }
    await page.locator('#rep').waitFor();
    assert.equal(await page.locator('#les [data-schedule-pending]').count(),0);
    assert.equal(await page.locator('#les .lc.done').count(),43);
    assert.equal(await page.locator('#les .lc:not(.done)').count(),1);
    assert.match(await page.locator('#les .lc:not(.done)').innerText(),/Новая пара/);
    withTimetable=false;

    ruzDown=true;
    await page.reload();
    await page.locator('#les [data-retry]').waitFor();
    assert.equal(await page.locator('#les .lc').count(),43);
    ruzDown=false;
    await page.locator('#les [data-retry]').click();
    await page.locator('#les [data-retry]').waitFor({state:'detached'});
    await page.locator('#les .lc').first().waitFor();
    assert.equal(await page.locator('#les .lc').count(),43);

    // Non-JSON HTTP 200 must not be interpreted as an empty journal.
    fault={op:'month',status:200,body:'<html>temporary</html>'};
    await page.reload();
    await page.locator('#les [data-retry]').waitFor();
    fault=null;
    await page.locator('#les [data-retry]').click();
    await page.locator('#les .lc').first().waitFor();

    // A group metadata failure stays on a useful retry screen.
    fault={op:'get',status:503,body:'{}',once:true};
    await page.reload();
    await page.locator('#groupBack').waitFor();
    await page.locator('#app [data-retry]').click();
    await page.locator('#les .lc').first().waitFor();

    // Simulate a bad direct route and a healthy fallback; neither real host is contacted.
    reads.length=0;
    slowProxy=3750;
    fault={op:'get',host:'otmetki-api.zarubin-kirillcka.workers.dev',status:403,body:'Forbidden'};
    await page.evaluate(()=>{localStorage.removeItem('otmetki.api');sessionStorage.removeItem('otmetki.apiI');sessionStorage.removeItem('otmetki.readApiI');});
    await page.reload();
    await page.locator('#les .lc').first().waitFor();
    assert.deepEqual(reads.filter(x=>x[0]==='get').map(x=>x[2]),
      ['otmetki-api.zarubin-kirillcka.workers.dev','functions.yandexcloud.net']);

    assert.equal(await page.evaluate(()=>sessionStorage.getItem('otmetki.apiI')),null);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('otmetki.readApiI')),'0');
    slowProxy=0;
    fault=null;

    denyBoth=true;
    await page.reload();
    await page.locator('#groupDiag').waitFor();
    assert.match(await page.locator('#groupDiag').textContent(),/Яндекс: HTTP 451; Cloudflare: HTTP 403/);
    assert.equal(await page.getByText('private response must not be shown').count(),0);
    denyBoth=false;
    await page.locator('#app [data-retry]').click();
    await page.locator('#les .lc').first().waitFor();

    fault={op:'get',status:200,body:JSON.stringify({d:'invalid'})};
    await page.reload();
    await page.locator('#groupDiag').waitFor();
    assert.equal(await page.locator('#groupDiag').textContent(),'Чтение карточки');
    fault=null;
    await page.locator('#app [data-retry]').click();
    await page.locator('#les .lc').first().waitFor();
    reads.length=0;
    await page.goto(origin+'/otmetki/#s='+fixture.personal);
    await page.locator('#pass').waitFor();
    assert.equal(reads.some(r=>r[0]==='month'),false);
    assert.equal(await page.getByText('Бета Проверочная').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: overlap, deduplication, malformed JSON, metadata retry, mirror fallback, RUZ degradation and retry, personal scope');
  } finally { await b.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
