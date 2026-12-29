// Validate a packaged installation tree without writing to the user's library
// or staging demo canvases in the checked-out examples directory.
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openBrowser } from '@remotion/renderer'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { browserExecutable } from '../src/motion/capture.js'
import { packageStudies } from './windows/study-package.mjs'

const capture = process.argv.includes('--capture')
const args = process.argv.indexOf('--prepared')
const samples = args > 0 ? JSON.parse(process.argv[args + 1]) : {}
mkdirSync('.tmp', { recursive: true })
const temp = mkdtempSync(resolve('.tmp', 'studio-gallery-'))
process.env.DRAWAI_HOME = join(temp, 'data')
delete process.env.DRAWAI_PROJECT_LIBRARY
delete process.env.DSH_HOME

async function testUI(url, specs) {
  const browser = await openBrowser('chrome', headlessBrowserOptions(browserExecutable(), { logLevel: 'error' }))
  const page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0,
    onBrowserLog: null, onLog: () => {} })
  async function snap(name) {
    const result = await page._client().send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(resolve('.tmp', name + '.png'), Buffer.from(result.value.data, 'base64'))
  }
  try {
    await page.setViewport({ width: 1344, height: 944, deviceScaleFactor: 1 })
    for (const { key } of specs) assert.equal((await fetch(new URL('/studio/' + key + '.png', url))).status, 403)
    await page.goto({ url, timeout: 15000 })
    await page.evaluate(async () => {
      window.waitFor = async (fn, label, ms = 20000) => {
        const now = performance.now()
        do {
          const value = fn()
          if (value) return value
          if (document.querySelector('p[role="alert"]')) break
          await new Promise((resolve) => setTimeout(resolve, 75))
        } while (performance.now() - now < ms)
        throw Error(label + ' ' + document.body.innerText.slice(-300))
      }
      await waitFor(() => [...document.querySelectorAll('.ds-study img,.ds-studies img')].filter((v) =>
        v.naturalWidth === 1280 && v.naturalHeight === 720).length === 5, '五个本机封面')
      if ((await fetch('/studio/example', { method: 'POST', headers: { 'x-drawai-study': 'unknown' } })).status !== 403)
        throw Error('不能导入未知示例')
    })
    if (capture) await snap('studio-collection')
    for (const [width, height] of [[390, 844], [820, 720], [1344, 846]]) {
      await page.setViewport({ width, height, deviceScaleFactor: 1 })
      await page.evaluate(async () => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const shelf = document.querySelector('.ds-library')
        const items = [...document.querySelectorAll('.ds-example')]
        if (!shelf || shelf.scrollWidth > shelf.clientWidth + 1 ||
          items.some((v) => v.scrollWidth > v.clientWidth + 1 || v.scrollHeight > v.clientHeight + 1))
          throw Error('示例超出可见区域 ' + innerWidth)
      })
    }
    await page.evaluate(async () => {
      const input = document.querySelector('input[aria-label="搜索工程"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '花时')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      const example = await waitFor(() => document.querySelectorAll('.ds-example').length === 1 &&
        document.querySelector('[aria-label="添加并打开《花时》"]'), '搜索示例')
      example.click()
      const entry = await waitFor(() => document.querySelector('.drawai-workbench-entry:not([disabled])'), '工程画布')
      entry.click()
      window.workbench = () => document.querySelector('iframe[title="DrawAI 剪辑工作台"]')?.contentDocument
      await waitFor(() => workbench()?.querySelectorAll('.wb-clip').length >= 3, '三维动效时间线')
      await waitFor(() => workbench()?.querySelector('.wb-stage iframe.active'), '三维画面预览')
      await new Promise((r) => setTimeout(r, 1200))
    })
    if (capture) await snap('studio-collection-editor')
    console.log('PASS 五个封面、手机和桌面宽度、按名筛选、点击导入《花时》与原生工作台预览')
  } catch (error) {
    await snap('studio-collection-failure').catch(() => {})
    throw error
  } finally { await browser.close({ silent: true }) }
}

try {
  const app = join(temp, 'desktop')
  cpSync(resolve('lib'), join(app, 'lib'), { recursive: true, filter: () => true })
  packageStudies(app, samples)
  const load = (file) => import(pathToFileURL(join(app, 'lib', 'studio', file + '.js')).href)
  const { studies, bundledStudies, openStudy } = await load('study')
  const { runCli } = await load('cli')
  const { createLocalEditor } = await load('local')
  const { startStudio } = await load('server')
  const specs = (await runCli(['examples'])).examples
  assert.equal(specs.length, 5)
  assert.deepEqual(specs, studies)
  assert.equal(bundledStudies().length, studies.length)
  await assert.rejects(openStudy({ key: '../radio' }), /未附带/)
  await assert.rejects(openStudy({ key: 'bloom', readOnly: true }), /只读/)
  // This fixture locates controls by their Chinese accessible names.
  mkdirSync(process.env.DRAWAI_HOME, { recursive: true })
  writeFileSync(join(process.env.DRAWAI_HOME, 'studio-language'), 'zh')
  const studio = await startStudio({ native: true })
  const a = createLocalEditor({ workspace: join(temp, '甲') })
  const b = createLocalEditor({ workspace: join(temp, '乙') })
  const reader = createLocalEditor({ workspace: a.cwd, readOnly: true })
  try {
    const list = await a.post('project-list')
    assert.deepEqual(list.samples, studies)
    assert.equal((await reader.post('project-list')).samples, undefined)
    await testUI(studio.url, specs)
    for (const { key, name, id } of specs) {
      const { ticket } = await a.post('project-list')
      const [record, opened] = await Promise.all([
        a.post('project-example', { ticket, id }), runCli(['example', '--sample', key]),
      ])
      assert.equal(record.id, id)
      assert.equal(opened.id, id)
      if (key === 'bloom') assert.equal(opened.created, false)
      assert.equal((await b.open(id)).path, record.path)
      const title = '我的修改 · ' + name
      await b.post('project-rename', { id, ticket: (await b.post('project-list')).ticket, title })
      assert.deepEqual(await openStudy({ key }), { id, created: false })
      assert.equal((await a.open(id)).title, title)
      assert.ok(existsSync(record.path))
    }
    const final = await b.post('project-list')
    assert.equal(final.projects.length, specs.length)
    assert.equal(final.samples, undefined)
    assert.equal(new Set(final.projects.map((p) => p.id)).size, specs.length)
    console.log('PASS 独立版、内嵌接口和命令行共用工程，两个工作区并发导入、改名和重新打开后仍为五个工程')
  } finally {
    a.close(); b.close(); reader.close()
    await studio.close()
  }
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
}
