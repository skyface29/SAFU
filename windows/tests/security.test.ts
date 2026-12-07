import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readBackupEntries } from '../electron/backup-import'
import { makeZip } from '../src/lib/zip'
import { canNavigateGuest, isAppDocument, isWebURL } from '../electron/security'

test('доступ к мосту сохраняется у главного экрана и маршрутов приложения', () => {
  const entry = 'file:///C:/Arktika/dist/index.html'
  assert.equal(isAppDocument(entry, entry), true)
  assert.equal(isAppDocument(entry + '#widget', entry), true)
  assert.equal(isAppDocument('http://localhost:5173/#home', 'http://localhost:5173/'), true)
  assert.equal(isAppDocument('file:///C:/Arktika/manual.html', entry), false)
  assert.equal(isAppDocument('https://narfu.ru/', entry), false)
})

test('сайты и локальные документы остаются в своих webview', () => {
  const resource = 'https://sakai.narfu.ru/portal'
  const file = 'safu-file://root/lecture.pdf'
  assert.equal(canNavigateGuest(resource, false), true)
  assert.equal(canNavigateGuest(resource, true), false)
  assert.equal(canNavigateGuest(file, true), true)
  assert.equal(canNavigateGuest(file, false), false)
  assert.equal(isWebURL('mailto:library@narfu.ru'), false)
})

test('импорт читает резервные копии формата Арктики и проверяет целостность файлов', () => {
  const archive = Buffer.from(makeZip([['data.plist', 'test plist'], ['files/Лекции/1.txt', 'text']]))
  const entries = readBackupEntries(archive)
  assert.deepEqual(entries.map(entry => entry.name), ['data.plist', 'files/Лекции/1.txt'])
  assert.deepEqual(entries.map(entry => entry.read().toString()), ['test plist', 'text'])
  archive[archive.indexOf('test plist')] ^= 1
  assert.throws(() => entries[0].read(), /Повреждённый/)
})
