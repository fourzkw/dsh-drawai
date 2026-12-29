// Open the packaged sample using only the public studio entry points.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openBrowser } from '@remotion/renderer'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { browserExecutable } from '../src/motion/capture.js'
import { startStudio } from '../lib/studio/server.js'
import { radioId, openRadio } from '../lib/studio/study.js'
import { createLocalEditor } from '../lib/studio/local.js'

export async function exerciseSample(url, { capture = false, review = false, assign = '' } = {}) {
  const browser = await openBrowser('chrome', headlessBrowserOptions(browserExecutable(), { logLevel: 'error' }))
  const page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0,
    onBrowserLog: null, onLog: () => {} })
  async function snap(name) {
    const result = await page._client().send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(resolve('.tmp', name + '.png'), Buffer.from(result.value.data, 'base64'))
  }
  try {
    await page.setViewport({ width: 1344, height: 846, deviceScaleFactor: 1 })
    assert.equal((await fetch(new URL('/studio/radio.png', url))).status, 403)
    await page.goto({ url, timeout: 15000 })
    await page.evaluate(async (review) => {
      window.waitFor = async (fn, label, ms = 20000) => {
        const now = performance.now()
        do {
          const value = fn()
          if (value) return value
          if (document.querySelector('p[role="alert"]')) break
          await new Promise((resolve) => setTimeout(resolve, 75))
        } while (performance.now() - now < ms)
        throw Error(label + ' ' + document.body.innerText.slice(-280))
      }
      window.hasButton = (name) => [...document.querySelectorAll('button')].find((b) =>
        !b.disabled && b.getClientRects().length && (b.textContent.trim() === name || b.ariaLabel === name))
      if (review) await waitFor(() => hasButton('打开 拾音 · 便携收音机'), '已有的拾音工程')
      else await waitFor(() => document.querySelector('.ds-study img')?.naturalWidth === 1280, '示例封面')
      if ((await fetch('/studio/example', { method: 'POST' })).status !== 403) throw Error('缺少导入意图')
    }, !!(review || assign))
    if (capture && !review && !assign) await snap('studio-study')
    await page.evaluate(async (review) => {
      hasButton(review ? '打开 拾音 · 便携收音机' : '添加并打开《拾音》').click()
      const button = await waitFor(() => document.querySelector('.drawai-workbench-entry:not([disabled])'), '打开真实示例')
      button.click()
      window.workbench = () => document.querySelector('iframe[title="DrawAI 剪辑工作台"]')?.contentDocument
      await waitFor(() => workbench()?.querySelectorAll('.wb-clip').length >= 8, '真实时间线')
      await waitFor(() => workbench().querySelector('.wb-stage iframe.active'), '原生预览')
    }, !!(review || assign))
    if (assign) {
      await page.evaluate(async (brief) => {
        const doc = workbench(), w = doc.defaultView
        const el = (selector) => doc.querySelector(selector)
        const field = (name) => el('[aria-label="' + name + '"]')
        const button = (label) => [...doc.querySelectorAll('.wb-candidates button')].find((b) =>
          !b.disabled && b.textContent.trim() === label)
        const set = async (name, value) => {
          const target = field(name)
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value').set.call(target, value)
          target.dispatchEvent(new w.Event(target.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
          await new Promise((r) => w.requestAnimationFrame(() => w.requestAnimationFrame(r)))
        }
        el('.wb-candidate-toggle').click()
        const tasks = await waitFor(() => button('镜头任务'), '镜头任务入口')
        tasks.click()
        await waitFor(() => field('接收任务的 Agent')?.options.length >= 2, '读取接收方')
        await set('目标镜头', 'radio-1')
        const codex = await waitFor(() => [...field('接收任务的 Agent').options].find((v) =>
          v.textContent.includes('Codex')), '读取 Codex 连接')
        await set('接收任务的 Agent', codex.value)
        await set('镜头要求', brief)
        const submit = await waitFor(() => button('派发 1 项任务'), '确认派发')
        submit.click()
        await waitFor(() => el('.wa-task')?.textContent.includes('Codex'), '派发给 Codex')
      }, assign)
      if (capture) await snap('studio-handoff-assign')
      console.log('PASS 安装包用户界面指派第二镜给 Codex')
    }
    if (review) {
      await page.evaluate(async () => {
        const doc = workbench()
        const el = (selector) => doc.querySelector(selector)
        const button = (name) => [...doc.querySelectorAll('.wb-candidates button')].find((b) =>
          !b.disabled && b.textContent.trim() === name)
        await waitFor(() => el('.wb-candidate-toggle .wb-compare-tag')?.textContent === '1', '收到第二镜候选')
        el('.wb-candidate-toggle').click()
        await waitFor(() => button('采用候选') && doc.querySelectorAll('.wb-candidates iframe.active').length === 2, '两份预览')
        button('循环对比').click()
        const slider = el('[aria-label="对比播放头"]')
        const initial = Number(slider.value)
        await waitFor(() => Math.abs(Number(slider.value) - initial) > 5, '同步播放')
        button('暂停对比').click()
        const w = doc.defaultView
        Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(slider, '131')
        slider.dispatchEvent(new w.Event('input', { bubbles: true }))
        await waitFor(() => slider.value === '131', '对比定位')
        await new Promise((r) => setTimeout(r, 900))
      })
      if (capture) await snap('studio-handoff')
      await page.evaluate(async () => {
        const doc = workbench()
        const el = (selector) => doc.querySelector(selector)
        const ready = () => !el('.wb-save.dirty') && !el('.wb-candidates')
        const button = [...doc.querySelectorAll('.wb-candidates button')].find((b) => b.textContent.trim() === '采用候选')
        button.click()
        await waitFor(ready, '采用候选')
        el('button[aria-label="撤销"]').click()
        await waitFor(() => el('.wb-save.dirty'), '撤销候选')
        el('button[aria-label="重做"]').click()
        await new Promise((r) => setTimeout(r, 240))
        if (el('.wb-save.dirty')) el('.wb-save').click()
        await waitFor(ready, '保存重做')
      })
    }
    if (capture && !review && !assign) {
      await new Promise((r) => setTimeout(r, 1100))
      await snap('studio-study-editor')
    }
    if (process.argv.includes('--layout')) {
      for (const [width, height, minStage] of [[1344, 846, 276], [1280, 720, 205], [1024, 768, 180], [820, 720, 170], [390, 780, 155]]) {
        await page.setViewport({ width, height, deviceScaleFactor: 1 })
        await new Promise((r) => setTimeout(r, 220))
        const layout = await page.evaluate(async () => {
          const doc = workbench(), w = doc.defaultView
          const el = (selector) => doc.querySelector(selector)
          const stage = el('.wb-stage').getBoundingClientRect()
          if (!doc.elementFromPoint(stage.left + stage.width / 2, stage.top + stage.height / 2)?.closest('.wb-stage')) {
            throw Error('切换宽度后画面被抽屉遮挡')
          }
          const ruler = el('.wb-resize.tracks')
          const rows = el('.wb-tl-scroll')
          const before = rows.offsetHeight
          const key = async (key) => {
            ruler.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
            await new Promise((r) => setTimeout(r, 100))
          }
          await key('ArrowDown')
          const smaller = rows.offsetHeight
          await key('Home')
          return { stage: Math.round(stage.height), stageWidth: Math.round(stage.width), before, smaller,
            reset: rows.offsetHeight, total: w.innerHeight, header: el('.wb-header').offsetHeight,
            bottom: Math.ceil(rows.getBoundingClientRect().bottom), horizontal: el('.wb-root').scrollWidth - w.innerWidth }
        })
        console.log('Layout', width, height, layout)
        assert.ok(layout.stage >= minStage, '预览过小 ' + width)
        assert.ok(layout.smaller < layout.before && layout.before === layout.reset, '方向键调整和恢复高度')
        assert.ok(layout.bottom <= layout.total + 1 && layout.horizontal < 2, '分栏越界 ' + width)
        if (capture) await snap('studio-layout-' + width)
      }
    }
    const reused = await page.evaluate(async (id) => {
      const response = await fetch('/studio/example', { method: 'POST', headers: { 'x-drawai-study': id } })
      return response.json()
    }, radioId)
    assert.deepEqual(reused, { id: radioId, created: false })
    console.log('PASS 已登录窗口打开示例，挂载预览和时间线，重复操作保留原件')
  } catch (error) {
    await snap('studio-study-failure').catch(() => {})
    throw error
  } finally { await browser.close({ silent: true }) }
}

async function run() {
  const arg = process.argv.indexOf('--sample')
  assert.ok(arg > 0, '请运行 node tools/demo-motion-radio.mjs --studio 并传入 --sample <Workspace>')
  const studyRoot = resolve(process.argv[arg + 1])
  assert.ok(existsSync(join(studyRoot, 'Motion.drawai')))
  mkdirSync('.tmp', { recursive: true })
  const root = mkdtempSync(resolve('.tmp', 'study-check-'))
  process.env.DRAWAI_HOME = join(root, 'DrawAI')
  delete process.env.DRAWAI_PROJECT_LIBRARY
  delete process.env.DSH_HOME
  // This fixture locates controls by their Chinese accessible names.
  mkdirSync(process.env.DRAWAI_HOME, { recursive: true })
  writeFileSync(join(process.env.DRAWAI_HOME, 'studio-language'), 'zh')
  const studio = await startStudio({ studyRoot, native: true })
  const host = createLocalEditor()
  try {
    await assert.rejects(openRadio({ root: studyRoot, readOnly: true }), /只读/)
    await exerciseSample(studio.url, { capture: process.argv.includes('--capture') })
    const { projects, ticket } = await host.post('project-list')
    assert.equal(projects.length, 1)
    assert.equal(projects[0].id, radioId)
    await host.post('project-rename', { id: radioId, ticket, title: '我调过的收音机' })
    const item = await openRadio({ root: studyRoot })
    assert.equal(item.created, false)
    assert.equal((await host.open(item.id)).title, '我调过的收音机')
    console.log('PASS 重新打开示例不覆盖已改动的工程')
  } finally {
    host.close()
    await studio.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await run()
