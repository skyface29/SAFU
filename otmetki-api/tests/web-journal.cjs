/*
 * Synthetic browser regression; no production traffic.
 * Start: SLOW=260 node otmetki-api/dev-server.js 8790
 * Run: npm install --no-save playwright; node otmetki-api/tests/web-journal.cjs
 * CHROMIUM_EXECUTABLE can point to an existing Chromium.
 */
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const origin = process.env.TEST_ORIGIN || 'http://localhost:8790';
assert.match(origin, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);

(async () => {
  const b = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE});
  try {
    const page = await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const reads = [];
    let failOnce;
    let groupBarrier = null;
    await page.route('**/*', async route => {
      const u = new URL(route.request().url());
      if (u.origin !== origin) return route.abort();
      if (u.pathname === '/api' && route.request().method()==='GET') {
        reads.push([u.searchParams.get('op'), u.searchParams.get('m')]);
        if (groupBarrier && u.searchParams.get('op')==='get' && u.searchParams.get('k')==='meta') {
          return groupBarrier(route);
        }
        if (u.searchParams.get('op')==='month' && u.searchParams.get('m')===failOnce) {
          failOnce = null;
          await new Promise(r=>setTimeout(r,450));
          return route.fulfill({ status: 500, body: '{}' });
        }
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
    groupBarrier = async route => { await metadataHeld; return route.continue(); };
    const monthStarted=page.waitForRequest(r => new URL(r.url()).searchParams.get('op')==='month');
    await page.reload({waitUntil:'domcontentloaded'});
    await monthStarted;
    unlock();groupBarrier=null;
    await page.locator('#les .lc').first().waitFor();
    await page.locator('[data-tab=stats]').click();
    await page.locator('[data-student]').first().waitFor();
    assert.equal(reads.filter(r=>r[0]==='month'&&r[1]===fixture.month).length,1);
    assert.equal(await page.locator('.plist [data-x]').count(),40);
    await page.locator('#morePairs').click();
    assert.equal(await page.locator('.plist [data-x]').count(),43);
    await page.getByRole('button',{name:'Статистика: Альфа Проверочная'}).click();
    let panel=page.getByRole('dialog',{name:'Альфа Проверочная'});
    await panel.getByText('Перезачтённый предмет',{exact:true}).first().waitFor();
    assert.equal(await panel.locator('[data-history] > .item').count(),4);
    assert.equal(await panel.locator('[data-stats] > .card').innerText(),'Общая посещаемость\n67%\nБыл 1 · Нет 1 · Опоздал 1 · Уваж. 0 · Перезачёт 1');
    assert.equal(await panel.getByText('Бета Проверочная').count(),0);
    await panel.getByRole('button',{name:'Закрыть'}).click();
    await page.locator('[data-tab=group]').click();
    await page.getByRole('button',{name:'Статистика: Альфа Проверочная'}).click();
    await page.getByRole('dialog',{name:'Альфа Проверочная'}).getByText('По всем предметам').waitFor();
    // Reject a journal response. There must be a retry, not an empty-journal claim.
    await page.getByRole('dialog').getByRole('button',{name:'Закрыть'}).click();
    failOnce=fixture.month;
    await page.reload();
    await page.locator('#les [data-retry]').click();
    await page.locator('#les .lc').first().waitFor();

    reads.length=0;
    await page.goto(origin+'/otmetki/#s='+fixture.personal);
    await page.locator('#pass').waitFor();
    assert.equal(reads.some(r=>r[0]==='month'),false);
    assert.equal(await page.getByText('Бета Проверочная').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: parallel startup, single month fetch, pagination, student detail & marks, retry, personal scope');
  } finally { await b.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
