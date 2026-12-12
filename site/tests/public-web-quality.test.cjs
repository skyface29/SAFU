'use strict';
// Static discoverability and keyboard/navigation smoke; no requests to production.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const base = 'https://arktika-app.ru';
const versions = [
  {platform:'iPhone',version:'20.15',status:'public',date:'2026-12-09',downloads:[{name:'stable.ipa',url:'https://example.invalid/stable.ipa'}],items:['Стабильная']},
  {platform:'iPhone',version:'20.25',status:'archive',date:'2026-12-12',downloads:[{name:'test.ipa',url:'https://example.invalid/test.ipa'}],items:['Тестовая']},
  {platform:'Android',version:'19.10',status:'work',items:['В работе']},
];
const mime={html:'text/html; charset=utf-8',js:'application/javascript',css:'text/css',woff2:'font/woff2'};
test('public SEO payload, releases and Iceberg tabs at phone/desktop sizes', async()=>{
  const server=http.createServer(async(req,res)=>{
    let u=new URL(req.url,'http://127.0.0.1').pathname;
    if(u==='/versions.json'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({versions}));}
    if(['/pulse','/pay','/proxy'].includes(u)){res.setHeader('content-type','application/json');return res.end('{}');}
    try {
      if(u.endsWith('/'))u+='index.html';
      const file=path.resolve(root,'.'+u);
      assert.ok(file.startsWith(root+path.sep));
      res.setHeader('content-type',mime[file.split('.').at(-1)]||'application/octet-stream');
      res.end(await fs.readFile(file));
    } catch {res.statusCode=404;res.end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try {
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    const plain=await browser.newContext({javaScriptEnabled:false});
    const raw=await plain.newPage();
    for(const [route,title] of [['/','Арктика'],['/antiplagiat/','Проверить, оформить и']]){
      await raw.goto(origin+route);
      assert.match(await raw.locator('h1').innerText(),new RegExp(title));
      assert.equal(await raw.locator('link[rel=canonical]').getAttribute('href'),base+route);
      const data=JSON.parse(await raw.locator('script[type="application/ld+json"]').textContent());
      assert.equal(data['@context'],'https://schema.org');
      assert.ok(data['@graph'].some(n=>n['@type']==='WebPage'&&n.url===base+route));
    }
    await raw.goto(origin+'/');
    assert.equal(await raw.locator('a[href="/antiplagiat/"]').count(),1);
    const robots=await (await raw.request.get(origin+'/robots.txt')).text();
    const sitemap=await (await raw.request.get(origin+'/sitemap.xml')).text();
    assert.match(robots,/Sitemap: https:\/\/arktika-app\.ru\/sitemap\.xml/);
    const paths=[...sitemap.matchAll(/<loc>https:\/\/arktika-app\.ru([^<]+)<\/loc>/g)].map(m=>m[1]);
    assert.deepEqual(paths,['/','/antiplagiat/','/raspisanie/','/spravka/']);
    for(const route of paths)assert.equal((await raw.request.get(origin+route)).status(),200);
    for(const name of ['sto-print','source-print','redesign']){
      await raw.goto(origin+'/antiplagiat/'+name+'.html');
      assert.equal(await raw.locator('meta[name=robots]').getAttribute('content'),'noindex');
    }
    await plain.close();
    for(const width of [320,390,1280]){
      const ctx=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
      await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      const p=await ctx.newPage(),errors=[];
      p.on('pageerror',e=>errors.push(e.message));
      await p.goto(origin+'/#iphone');
      await p.locator('#t-iphone[aria-selected=true]').waitFor();
      assert.equal(await p.locator('.hero .bigver').innerText(),'20.25');
      assert.equal(await p.locator('.hero a[href$="test.ipa"]').count(),1);
      assert.equal(await p.locator('.hero a[href$="stable.ipa"]').count(),1);
      await p.locator('#t-android').click();
      assert.equal(await p.locator('.hero a[href$=".ipa"]').count(),0);
      assert.equal(await p.locator('.hero .bigver').innerText(),'19.10');
      await p.goto(origin+'/antiplagiat/#sto');
      const sto=p.locator('#tab-sto'), defense=p.locator('#tab-zashita'), check=p.locator('#tab-check');
      await sto.focus();
      await p.keyboard.press('ArrowRight');
      assert.equal(await defense.evaluate(n=>document.activeElement===n),true);
      assert.equal(await sto.getAttribute('aria-selected'),'true','manual activation');
      await p.keyboard.press('Enter');
      await p.locator('body[data-mode=zashita]').waitFor();
      assert.equal(await defense.getAttribute('aria-selected'),'true');
      await p.keyboard.press('Home');
      await p.keyboard.press('Space');
      await p.locator('body[data-mode=check]').waitFor();
      assert.equal(await check.getAttribute('aria-selected'),'true');
      assert.equal(await p.locator('#checkPanel').isVisible(),true);
      assert.equal(await p.locator('#sto').isHidden(),true);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), 'no horizontal overflow at '+width);
      assert.deepEqual(errors,[]);
      await ctx.close();
    }
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
