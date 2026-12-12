'use strict';
// Local fixture crosses actual build.py → versions.json → /#iphone browser UI.
// No real releases, accounts or credentials are fetched or changed.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require('playwright');
const repo=path.resolve(__dirname,'../..');
const fixture=String.raw`
import io, json, os, runpy, shutil, sys, urllib.request, zipfile
from pathlib import Path
src, target = map(Path, sys.argv[1:3])
future = sys.argv[3] == 'future'
site = target/'site'
site.mkdir(parents=True, exist_ok=True)
for f in ('build.py', 'index.html', 'preview-builds.json', 'iphone-archive.json', 'history-extra.json'):
    shutil.copyfile(src/'site'/f, site/f)
# Only build.py's changelog input; the application archive is not required.
with zipfile.ZipFile(target/'SAFU.zip', 'w') as archive:
    archive.writestr('SAFU/Sources/Developer.swift','ChangelogEntry(version: "20.15", items: ["Публичный релиз"])')
def release(version, build, *, draft=False, archived=False):
    return {'tag_name':('build-archive-'+version if archived else 'build-'+str(build)),
            'name':f'Арктика {version} · сборка {build}', 'draft':draft, 'prerelease':archived,
            'created_at':'2026-12-10T12:15:00Z', 'published_at':'2026-12-10T13:15:00Z',
            'target_commitish':'main','html_url':f'https://example.invalid/release/{version}',
            'assets':[{'name':f'Арктика-{version}.ipa','browser_download_url':f'https://example.invalid/{version}.ipa','size':7}]}
known=[release('20.15',333),release('20.23',173,archived=True),release('20.24',174,draft=True)]
if future:
    known.append(release('20.25',177))
calls=[]
def stub(req, timeout):
    url=req.full_url
    assert 'api.github.com/repos/skyface29/SAFU/' in url
    if '/releases?' in url:
        calls.append(url)
        return io.BytesIO(json.dumps(known).encode())
    if '/actions/' in url:
        return io.BytesIO(b'{"workflow_runs":[]}')
    raise AssertionError(url)
os.environ['GITHUB_REPOSITORY']='skyface29/SAFU'
os.environ.pop('GH_TOKEN',None)
urllib.request.urlopen=stub
runpy.run_path(str(site/'build.py'))
assert len(calls)==1
`;
(async()=>{
  const scratch=await fs.mkdtemp(path.join(os.tmpdir(),'iphone-diary-test-'));
  let browser,server;
  try {
    for(const mode of ['now','future'])execFileSync('python3',['-c',fixture,repo,path.join(scratch,mode),mode]);
    const read=async mode=>JSON.parse(await fs.readFile(path.join(scratch,mode,'_site','versions.json'),'utf8')).versions;
    const versions=await read('now'), v=key=>versions.find(x=>x.platform==='iPhone'&&x.version===key);
    assert.deepEqual(['20.25','20.24'].map(key=>{
      const r=v(key);assert.equal(r.status,'preview');assert.deepEqual(r.downloads,[]);assert.equal(r.page,'');
      assert.ok(r.items.length>=3);return [r.version,r.build,r.date,r.pullRequest];
    }),[
      ['20.25',176,'2026-12-12','https://github.com/skyface29/SAFU/pull/143'],
      ['20.24',175,'2026-12-11','https://github.com/skyface29/SAFU/pull/122']
    ]);
    assert.equal(v('20.15').status,'public');assert.equal(v('20.15').downloads.length,1);
    assert.equal(v('20.23').status,'archive');assert.equal(v('20.23').downloads.length,1);
    assert.equal(versions.find(x=>x.platform==='Android').status,'work');
    assert.equal((await read('future')).find(x=>x.platform==='iPhone'&&x.version==='20.25').status,'public');
    server=http.createServer(async(req,res)=>{
      const url=new URL(req.url,'http://127.0.0.1');
      const [_,mode,name]=url.pathname.split('/');
      if(!['now','future'].includes(mode)||!['','versions.json'].includes(name)){res.statusCode=404;res.end();return;}
      res.setHeader('content-type',name?'application/json':'text/html');
      res.end(await fs.readFile(path.join(scratch,mode,'_site',name||'index.html')));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
    for(const width of [390,1280]){
      const ctx=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
      await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      const page=await ctx.newPage(),errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+'/now/#iphone');
      const banner=page.locator('.iphone-journal'),hero=page.locator('.hero').first();
      await banner.waitFor();
      assert.match(await hero.locator('.eyebrow').innerText(),/Последний публичный релиз/i);
      assert.equal(await hero.locator('.bigver').innerText(),'20.15');
      assert.equal(await hero.locator('.iphone-journal-summary').innerText(),'В дневнике ниже: 20.25 и 20.24');
      assert.equal(await hero.locator('a[href$="/20.15.ipa"]').count(),1);
      assert.deepEqual(await banner.locator('.vtag').allTextContents(),['20.25','20.24']);
      assert.deepEqual(await banner.locator('.when').allTextContents(),['собрана 12 декабря 2026 · сборка 176','собрана 11 декабря 2026 · сборка 175']);
      assert.equal(await banner.locator('a[href$=".ipa"]').count(),0);
      assert.deepEqual(await banner.locator('a').evaluateAll(a=>a.map(el=>el.href)),[
        'https://github.com/skyface29/SAFU/pull/143','https://github.com/skyface29/SAFU/pull/122'
      ]);
      assert.equal(await page.locator('.feed .vtag').allTextContents().then(x=>x.includes('20.25')),false);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      if(process.env.DIARY_OUT){
        await fs.mkdir(process.env.DIARY_OUT,{recursive:true});
        await page.screenshot({path:path.join(process.env.DIARY_OUT,'iphone-diary-'+width+'.png'),fullPage:true});
      }
      await page.locator('#q').fill('20.25');
      await banner.waitFor({state:'detached'});
      assert.deepEqual(await page.locator('.feed .vtag').allTextContents(),['20.25']);
      await page.locator('#q').fill('');
      await page.locator('#t-all').click();
      await banner.waitFor();
      assert.deepEqual(await banner.locator('.vtag').allTextContents(),['20.25','20.24']);
      await page.locator('#t-android').click();
      await banner.waitFor({state:'detached'});
      assert.equal(await hero.locator('.bigver').innerText(),'19.10');
      await page.goto(origin+'/future/#iphone');await hero.waitFor();
      assert.equal(await hero.locator('.bigver').innerText(),'20.25');
      assert.equal(await banner.count(),0,'Published version supersedes both older preview highlights');
      assert.equal(await hero.locator('a[href$="/20.25.ipa"]').count(),1);
      assert.deepEqual(errors,[]);
      await ctx.close();
    }
    console.log('✓ Version feed, two iPhone preview entries, unaffected Android, filter & search, future public release, 390/1280 px.');
  }finally{
    await browser?.close();
    if(server)await new Promise(r=>server.close(r));
    await fs.rm(scratch,{recursive:true,force:true});
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
