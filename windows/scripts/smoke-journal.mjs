// Launch the Windows x64 package built by this job (not the Vite dev server).
// Exercise the real Electron renderer/preload, but only with encrypted synthetic marks.
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import esbuild from 'esbuild'

const output = await esbuild.build({
  entryPoints: ['src/lib/otmetki.ts'], bundle: true, format: 'esm', platform: 'node', write: false,
})
const O = await import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].contents).toString('base64'))
const code = 'ABCDE-FGHJK-LMNPQ'
const { key } = await O.groupKeys(code)
const day = O.mskDate(Date.now())
const month = day.slice(0, 7)
const groupName = 'Тестовая группа CI'
const subject = 'Пробный предмет CI'
const roster = [{ id: 'alice', t: 'TESTSYNTHETICONLY', n: 'Учебный студент' }]
const meta = await O.enc(key, { name: groupName, v: 1, ruz: null, roster })
const lesson = { d: day, t: '10:10', e: '11:45', subj: subject, kind: 'Практика', teacher: '', sub: '', marks: { alice: 'p' } }
const lessonKey = await O.lessonKey(day, lesson)
const row = JSON.stringify({ g: await O.enc(key, lesson) })
const fixture = { meta, month, lessonKey, row }
const source = '(' + function install(f) {
  window.__journalFixture = { failing: true, monthCalls: 0 }
  window.fetch = async (input, init) => {
    const u = new URL(input instanceof Request ? input.url : input, location.href)
    const allowed = u.hostname === 'functions.yandexcloud.net' || u.hostname === 'otmetki-api.zarubin-kirillcka.workers.dev'
    if (!allowed || (init?.method && init.method !== 'GET')) throw new Error('No external network in journal smoke')
    const op = u.searchParams.get('op')
    if (op === 'get') return Response.json({ d: f.meta })
    if (op === 'month') {
      const mode = window.__journalFixture
      mode.monthCalls++
      if (mode.failing) return Response.json({ error: 'Ошибка тестового маршрута' }, { status: 503 })
      if (mode.monthCalls === 1) return new Response('<html>bad gateway</html>')
      return Response.json({ items: u.searchParams.get('m') === f.month ? { [f.lessonKey]: f.row } : {} })
    }
    throw new Error('Unexpected journal operation')
  }
} + ')(' + JSON.stringify(fixture) + ')'

async function waitFor(fn, name, ms = 30_000) {
  const end = Date.now() + ms
  let last
  do {
    try { const v = await fn(); if (v) return v } catch (e) { last = e }
    await sleep(200)
  } while (Date.now() < end)
  throw new Error('Timed out: ' + name, { cause: last })
}
const listener = net.createServer()
listener.listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve, reject) => listener.close(e => e ? reject(e) : resolve()))
const testProfile = await mkdtemp(path.join(os.tmpdir(), 'arktika-ci-'))
const binary = path.resolve('release', 'win-unpacked', process.platform === 'win32' ? 'Арктика.exe' : 'Арктика')
assert.equal(process.platform, 'win32')
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'The smoke fixture is for disposable GitHub runners only')
await access(binary)
const child = spawn(binary, [
  '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port,
  '--proxy-server=http://127.0.0.1:9', '--disable-gpu', '--user-data-dir=' + testProfile,
], { env: { ...process.env, APPDATA: testProfile }, stdio: 'ignore' })
let childError
child.on('error', e => { childError = e })
let ws
try {
  const base = 'http://127.0.0.1:' + port
  const tab = await waitFor(async () => {
    if (childError) throw childError
    const list = await (await fetch(base + '/json/list')).json()
    return list.find(x => x.type === 'page' && x.url.startsWith('file:') && x.url.includes('/index.html') && !x.url.includes('widget'))
  }, 'packaged Electron window')
  ws = new WebSocket(tab.webSocketDebuggerUrl)
  await once(ws, 'open')
  const outstanding = new Map()
  ws.addEventListener('message', evt => {
    const m = JSON.parse(evt.data)
    const cb = outstanding.get(m.id)
    if (!cb) return
    outstanding.delete(m.id)
    m.error ? cb.reject(new Error(m.error.message)) : cb.resolve(m.result)
  })
  let lastId = 0
  function rpc(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++lastId
      const timer = setTimeout(() => {
        outstanding.delete(id)
        reject(new Error('CDP timeout: ' + method))
      }, 10_000)
      outstanding.set(id, {
        resolve(v) { clearTimeout(timer); resolve(v) },
        reject(e) { clearTimeout(timer); reject(e) },
      })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async function js(expression) {
    const r = await rpc('Runtime.evaluate', { expression, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  await waitFor(() => js("!!window.safu?.kv?.set && !!document.querySelector('.shell')"), 'native preload and shell')
  const expectedElectron = JSON.parse(await readFile('package.json', 'utf8')).devDependencies.electron
  const runtime = await rpc('Browser.getVersion')
  const browserElectron = runtime.userAgent?.match(/\bElectron\/([\d.]+)/)?.[1]
  assert.equal(browserElectron, expectedElectron, 'Chromium DevTools must report the packaged Electron')
  console.log('Verified packaged Electron ' + browserElectron)

  const kv = {
    onboarded: true,
    'tour.seen': true,
    'user.role': 1,
    'tabs.order': 'home,schedule,homework,tasks,files,subjects,attendance,profile',
    'otmetki.link': { code, who: 'Староста' },
  }
  await rpc('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
  await js('Object.entries(' + JSON.stringify(kv) + ').forEach(([k, v]) => window.safu.kv.set(k, v))')
  await waitFor(() => js("window.safu.kv.all()['otmetki.link']?.code === " + JSON.stringify(code)), 'isolated test settings')
  const oldNavigation = await js('performance.timeOrigin')
  await js('setTimeout(() => location.reload(), 0); true')
  await waitFor(() => js("performance.timeOrigin !== " + oldNavigation + " && !!document.querySelector('.shell')"), 'native shell after profile reload')
  await js(source + '; true')
  assert.equal(await js('window.__journalFixture?.failing'), true)
  async function clickText(selector, label) {
    const point = await js('(' + function pick(selector, label) {
      const el = [...document.querySelectorAll(selector)].find(e => e.textContent.trim() === label)
      if (!el) return null
      const r = el.getBoundingClientRect()
      const x = r.x + r.width / 2, y = r.y + r.height / 2
      return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null
    } + ')(' + JSON.stringify(selector) + ',' + JSON.stringify(label) + ')')
    if (!point) return false
    await rpc('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', button: 'left', clickCount: 1 })
    await rpc('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', button: 'left', clickCount: 1 })
    return true
  }
  const screenHas = value => js('document.body?.innerText.includes(' + JSON.stringify(value) + ')')
  await waitFor(() => clickText('.side-item', 'Посещаемость'), 'attendance entry point')
  await waitFor(() => screenHas('Не удалось загрузить журнал'), 'journal error shown, not false empty')
  assert.equal(await screenHas('За неделю пар нет.'), false)
  await js('Object.assign(window.__journalFixture, { failing: false, monthCalls: 0 })')
  await waitFor(() => clickText('button', 'Повторить'), 'visible retry button')
  await waitFor(() => screenHas(subject), 'saved synthetic lesson after retry and alternate route')
  assert.equal(await screenHas(groupName), true)
  assert.ok(await js('window.__journalFixture.monthCalls >= 2'))
  await waitFor(() => clickText('button', 'Журнал за месяц'), 'monthly journal')
  await waitFor(() => screenHas('Учебный студент'), 'student row in monthly journal')
  await waitFor(() => screenHas('Отмечено пар: 1'), 'month journal populated')
  const png = await rpc('Page.captureScreenshot', { format: 'png' })
  await writeFile('release/journal-smoke.png', Buffer.from(png.data, 'base64'))
  console.log('Windows Electron smoke: fixture 503 response, retry, fallback, saved lesson, monthly journal, screenshot passed')
} finally {
  ws?.close()
  child.kill()
}
