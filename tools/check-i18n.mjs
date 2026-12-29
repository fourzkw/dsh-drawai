import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { composeClientBody } from './build.mjs'
import { startStudio } from '../lib/studio/server.js'

// Keep interpolated values intact in every browser bundle.
for (const area of ['canvas', 'creator', 'styles', 'studio', 'workbench']) {
  const messages = JSON.parse(readFileSync(new URL('../src/i18n/' + area + '.json', import.meta.url), 'utf8'))
  const slots = text => (text.match(/\{\w+\}/g) || []).sort()
  for (const [source, english] of Object.entries(messages)) {
    assert.ok(typeof english === 'string' && english.length, area + ' missing translation for ' + source)
    assert.deepEqual(slots(english), slots(source), area + ' missing placeholder in ' + source)
  }
}

// Exercise the assembled client, including its real picker and message tables.
const makeClient = new Function('window', 'document', 'module', 'exports', 'require',
  composeClientBody() + '\nreturn { drawaiT, drawaiLocale, drawaiSetHostLanguage, drawaiSubscribeLanguage, DrawaiLanguagePicker, CanvasTitle, TitleWithTab, ImageTracePanel }')
function client(win) {
  const React = { useState: value => [value, () => {}], useRef: value => ({ current: value }), useEffect() {},
    Component: class {}, createElement: (type, props, ...children) => ({ type, props, children }) }
  return makeClient(win, {}, { exports: {} }, {}, () => React)
}
const storage = new Map()
const win = Object.assign(new EventTarget(), {
  CustomEvent, navigator: { language: 'en-US' }, location: { origin: 'https://example.test' },
  parent: {}, localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
})
const ui = client(win)
const picker = () => ui.DrawaiLanguagePicker({}).children[1].props
const select = value => picker().onChange({ target: { value } })
assert.equal(picker().value, 'auto')
assert.equal(picker()['aria-label'], 'Language')
assert.equal(ui.CanvasTitle().children[0], '📐 DrawAI Canvas')
assert.equal(ui.drawaiT('文件'), 'File')
assert.equal(ui.drawaiT('未翻译'), '未翻译')
assert.equal(ui.drawaiT('删除第 {row} 行', { row: 12 }), 'Delete row 12')
const title = ui.TitleWithTab({ useTabInfo: () => ({ tab: { navigation: { address: '文件.drawai' } } }) })
assert.equal(title.children[0], '📐 文件.drawai')
let options
const trace = ui.ImageTracePanel({ onOptionsChange: value => { options = value } })
for (const field of trace.children.filter(child => child?.props?.className === 'drawai-export-field')) {
  const select = field.children[1].props
  const [key, value] = { Detail: ['level', 'high'], Style: ['preset', 'lineart'], Colors: ['colors', 24] }[select['aria-label']]
  select.onChange({ target: { value: String(value) } })
  assert.equal(options[key], value)
  assert.ok(!Object.hasOwn(options, 'undefined'))
}
assert.ok(options)
const peer = client(win)
const dispose = peer.drawaiSubscribeLanguage(() => {})
const unsubscribe = ui.drawaiSubscribeLanguage(() => {})
ui.drawaiSetHostLanguage('zh-CN')
assert.equal(ui.drawaiT('文件'), '文件')
select('en')
assert.equal(ui.drawaiLocale(), 'en')
select('zh')
assert.equal(peer.drawaiLocale(), 'zh')
assert.equal(client(win).drawaiLocale(), 'zh')
select('auto')
assert.equal(ui.drawaiLocale(), 'zh')
ui.drawaiSetHostLanguage('en-GB')
assert.equal(ui.drawaiLocale(), 'en')
ui.drawaiSetHostLanguage(null)
win.navigator.language = 'fr-FR'
win.dispatchEvent(new Event('languagechange'))
assert.equal(ui.drawaiLocale(), 'zh')
const message = (source, origin) => win.dispatchEvent(Object.assign(new Event('message'),
  { source, origin, data: { type: 'drawai:language', locale: 'en', preference: 'auto' } }))
message(win.parent, 'https://another.test')
message({}, win.location.origin)
assert.equal(ui.drawaiLocale(), 'zh')
message(win.parent, win.location.origin)
assert.equal(ui.drawaiLocale(), 'en')
win.dispatchEvent(Object.assign(new Event('storage'), { key: 'drawai.language', newValue: 'zh' }))
assert.equal(ui.drawaiLocale(), 'zh')
Object.defineProperty(win, 'localStorage', { get() { throw Error('Storage disabled') } })
select('en')
assert.equal(ui.drawaiLocale(), 'en')
assert.equal(peer.drawaiLocale(), 'en')
unsubscribe()
dispose()
console.log('PASS DSH language selection, host and browser locales, persistence, iframe and title isolation')

// A Studio restart uses a different origin, so localStorage alone is insufficient.
const home = mkdtempSync(join(tmpdir(), 'drawai-lang-'))
process.env.DRAWAI_HOME = home
delete process.env.DSH_HOME
delete process.env.DRAWAI_PROJECT_LIBRARY
async function checkStudio(expected, next, readOnly = false) {
  const server = await startStudio({ native: true, readOnly })
  try {
    const request = (path, headers) => fetch(server.origin + '/studio/' + path, { method: 'POST', headers })
    const change = (cookie, language, origin = server.origin) => request('language',
      { cookie, origin, 'x-drawai-language': language })
    assert.equal((await change('', 'zh')).status, 403)
    const session = await request('session', { 'x-drawai-launch': new URL(server.url).hash.slice(1) })
    assert.equal(session.status, 200)
    assert.equal((await session.json()).language, expected)
    const cookie = session.headers.get('set-cookie').split(';')[0]
    assert.equal((await change(cookie, 'en', 'https://another.test')).status, 403)
    assert.equal((await change(cookie, 'invalid')).status, 403)
    assert.equal((await change(cookie, next)).status, readOnly ? 403 : 200)
    assert.equal(readFileSync(join(home, 'studio-language'), 'utf8'), readOnly ? expected : next)
  } finally { await server.close() }
}
try {
  await checkStudio('auto', 'en')
  await checkStudio('en', 'zh', true)
  await checkStudio('en', 'zh')
  await checkStudio('zh', 'auto')
  console.log('PASS Studio language survives restarts and respects read-only sessions')
} finally { rmSync(home, { recursive: true, force: true }) }
