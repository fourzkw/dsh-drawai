// Initial library conflict only, isolated legacy and current profiles.
// No operations on installed DrawAI / DSH projects.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createLocalEditor } from '../lib/studio/local.js'
import { startStudio } from '../lib/studio/server.js'
import { apply } from '../lib/index.js'
import { projectHost } from './project-test-host.mjs'
import { inspectLibraries } from '../lib/library-location.js'

mkdirSync('.tmp', { recursive: true })
const root = mkdtempSync(resolve('.tmp', 'catalog-choice-'))
delete process.env.DRAWAI_PROJECT_LIBRARY
delete process.env.DSH_HOME
const home = join(root, 'profile')
const current = join(home, 'library')
const legacyHome = join(root, 'previous')
const legacy = join(legacyHome, 'drawai-projects')
async function seed(name, directory, title) {
  process.env.DRAWAI_HOME = join(root, name)
  const local = createLocalEditor({ projectLibrary: directory })
  try {
    const { ticket } = await local.post('project-list')
    const project = await local.post('project-create', { ticket, title })
    return { ...project, content: readFileSync(project.path) }
  } finally { local.close() }
}

async function pickInStudio() {
  const { headlessBrowserOptions } = await import('../src/motion/headless-browser.js')
  const { browserExecutable } = await import('../src/motion/capture.js')
  const { openBrowser } = await import('@remotion/renderer')
  // This fixture locates controls by their Chinese accessible names.
  mkdirSync(process.env.DRAWAI_HOME, { recursive: true })
  writeFileSync(join(process.env.DRAWAI_HOME, 'studio-language'), 'zh')
  const server = await startStudio({ native: true })
  let browser, page
  try {
    browser = await openBrowser('chrome', headlessBrowserOptions(browserExecutable(), { logLevel: 'error' }))
    page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0,
      onBrowserLog: null, onLog: () => {} })
    await page.setViewport({ width: 1060, height: 740, deviceScaleFactor: 1 })
    await page.goto({ url: server.url, timeout: 15000 })
    await page.evaluate(async () => {
      window.waitFor = async (fn) => {
        const deadline = performance.now() + 10000
        while (!fn()) {
          if (performance.now() > deadline) throw Error(document.body.innerText.slice(-500))
          await new Promise((r) => setTimeout(r, 40))
        }
      }
      window.btn = () => document.querySelector('.dai-library-picker button.dai-project-primary')
      await waitFor(btn)
      const radios = document.querySelectorAll('.dai-library-picker input[type=radio]')
      if (radios.length !== 2 || Array.from(radios).some((r) => r.checked) || !btn().disabled) throw Error('预选了工程库')
      const chosen = Array.from(radios).find((r) => r.closest('label').innerText.includes('旧库'))
      chosen.click()
      await waitFor(() => !btn().disabled)
      const el = document.querySelector('.dai-library-picker')
      if (el.scrollWidth > el.clientWidth) throw Error('工程库选择溢出')
    })
    if (process.argv.includes('--capture')) {
      const snap = await page._client().send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(resolve('.tmp', 'studio-library-choice.png'), Buffer.from(snap.value.data, 'base64'))
    }
    await page.evaluate(async () => {
      btn().click()
      const open = () => document.querySelector('[aria-label="打开 旧库作品"]')
      await waitFor(open)
      if (document.body.innerText.includes('新库作品') || btn()) throw Error('混合了两个目录')
      open().click()
      await waitFor(() => document.querySelector('.drawai-path')?.textContent.includes('旧库作品'))
    })
    console.log('PASS Chrome 首次选择旧库，直接打开原作，不混入另一座库')
  } finally {
    await browser?.close({ silent: true })
    await server.close()
  }
}

let host, extra, bound
try {
  const a = await seed('a', current, '新库作品')
  const b = await seed('b', legacy, '旧库作品')
  process.env.DRAWAI_HOME = home
  process.env.DSH_HOME = legacyHome
  host = projectHost(root, { entry: (ctx) => apply(ctx, {}) })
  for (const key of ['x', 'y']) host.connect(key)
  host.connect('readonly', 'z', 'read-only')
  const post = async (session, action = 'list', fields = {}) => (await host.post(session, 'project-' + action, fields)).payload
  const select = (selection, index, session = 'x') => post(session, 'choose-library', { selection, index })
  const initial = await post('x')
  assert.equal(initial.enabled, false)
  assert.deepEqual(initial.choices.map((v) => v.count), [1, 1])
  assert.ok(initial.choices.every((v) => !v.id && !v.snapshot))
  assert.equal((await post('readonly')).selection, undefined)
  const index = initial.choices.findIndex((v) => v.directory === legacy)
  assert.equal(index, 1)
  for (const value of [legacy, -1, 2, '1', null]) assert.equal((await select(initial.selection, value)).ok, false)
  for (const session of ['y', 'readonly']) assert.equal((await select(initial.selection, index, session)).ok, false)
  assert.equal((await select('invalid', index)).ok, false)
  assert.equal((await post('x', 'create', { ticket: initial.selection, title: '错误尝试' })).ok, false)
  assert.equal(existsSync(join(home, 'library.json')), false)
  bound = createLocalEditor({ projectLibrary: current })
  assert.equal((await bound.post('project-list')).selection, undefined, '显式配置不得由候选切换')
  const off = join(root, 'unmounted')
  renameSync(legacy, off)
  assert.equal((await select(initial.selection, index)).ok, false)
  assert.equal((await post('x')).enabled, false)
  assert.ok(!existsSync(legacy))
  renameSync(off, legacy)
  const dir = join(legacy, 'catalog')
  const one = join(dir, '1'.repeat(64) + '.json')
  const two = join(dir, '2'.repeat(64) + '.json')
  writeFileSync(one, '{}')
  const next = await post('x')
  assert.equal(next.choices[1].count, 2)
  assert.notEqual(next.selection, initial.selection)
  renameSync(one, two)
  assert.equal((await select(next.selection, index)).ok, false, '数量不变、ID 已变')
  rmSync(two)
  assert.equal(existsSync(join(home, 'library.json')), false)
  console.log('PASS 选择限定于本机可写会话及已列出的目录，拒绝伪造、掉线和同数量下的 ID 变化')
  const verified = await post('x')
  extra = createLocalEditor({ native: true })
  const other = await extra.post('project-list')
  if (process.argv.includes('--ui')) await pickInStudio()
  else {
    const result = await select(verified.selection, index)
    assert.ok(result.ok && result.enabled)
  }
  assert.equal(inspectLibraries().directory, legacy)
  await assert.rejects(extra.post('project-choose-library', { selection: other.selection, index: 0 }))
  assert.deepEqual((await extra.post('project-list')).projects.map((v) => v.id), [b.id])
  assert.equal((await select(verified.selection, 0)).ok, false)
  assert.equal((await bound.post('project-list')).enabled, false)
  const shared = await post('y')
  assert.deepEqual(shared.projects.map((v) => v.id), [b.id])
  const opened = await post('y', 'open', { id: b.id, ticket: shared.ticket })
  assert.equal(opened.path, b.path)
  assert.deepEqual(readFileSync(a.path), a.content)
  assert.deepEqual(readFileSync(b.path), b.content)
  assert.equal(inspectLibraries().directory, legacy)
  console.log('PASS 另一个入口自动重读选择，旧确认失效，保留两库原件、路径与 ID')
} finally {
  extra?.close()
  bound?.close()
  host?.dispose()
  rmSync(root, { recursive: true, force: true, maxRetries: 6 })
}
