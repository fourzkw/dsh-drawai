import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { openBrowser } from '@remotion/renderer'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { createLocalEditor } from '../lib/studio/local.js'
import { startStudio } from '../lib/studio/server.js'
import { projectHost } from './project-test-host.mjs'

const executable = [process.env.DRAWAI_CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path))
if (!executable) throw Error('请设置 DRAWAI_CHROME_PATH')
mkdirSync('.tmp', { recursive: true })
const root = mkdtempSync(resolve('.tmp', 'local-studio-'))
process.env.DRAWAI_HOME = join(root, 'profile')
delete process.env.DSH_HOME
delete process.env.DRAWAI_PROJECT_LIBRARY
const local = { native: true, projectLibrary: join(root, 'library') }
const capture = process.argv.includes('--capture')
const render = process.argv.includes('--render')
const dsh = projectHost(root)
const host = createLocalEditor(local)
const reader = createLocalEditor({ ...local, readOnly: true })
let browser, server, page
const snap = async (name, force = false) => {
  if (!page || (!capture && !force)) return
  const screen = await page._client().send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(resolve('.tmp', name + '.png'), Buffer.from(screen.value.data, 'base64'))
}
const waitForWorkbench = async () => {
  await page.evaluate(async () => {
    document.querySelector('.drawai-workbench-entry').click()
    window.wb = () => document.querySelector('iframe[title="DrawAI 剪辑工作台"]')?.contentDocument
    await wait(() => wb()?.querySelector('.wb-root .wb-save'), '真实剪辑工作台', 20000)
    await wait(() => wb().querySelector('.wb-stage iframe.active'), '内嵌预览', 20000)
  })
}
const init = async (url) => {
  await page.goto({ url, timeout: 15000 })
  await page.evaluate(() => {
    window.faults = []
    window.addEventListener('error', (e) => faults.push(e.message))
    window.addEventListener('unhandledrejection', (e) => faults.push(e.reason?.message))
    window.wait = async (fn, label, budget = 9000) => {
      const started = performance.now()
      while (!(await fn())) {
        if (faults.length > 0 || performance.now() - started > budget) throw Error(label + ' ' + JSON.stringify(faults) +
          ' ' + document.body.innerText.slice(-420) + ' ' + (window.wb?.()?.body?.innerText || '').slice(-330))
        await new Promise((r) => setTimeout(r, 45))
      }
    }
    window.clickText = async (text, parent = document) => {
      const find = () => Array.from(parent.querySelectorAll('button')).find((el) => el.getClientRects().length && !el.disabled &&
        (el.textContent.trim() === text || el.getAttribute('aria-label') === text))
      await wait(find, '找不到按钮 ' + text)
      find().click()
      await new Promise((r) => setTimeout(r, 50))
    }
    window.setValue = (element, value) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value)
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }
    window.ready = () => document.querySelector('.drawai-path')?.textContent.includes('拾音') &&
      !document.querySelector('.drawai-workbench-entry')?.disabled && !document.querySelector('.ds-editor')?.hidden
  })
}
try {
  // This fixture locates controls by their Chinese accessible names.
  mkdirSync(process.env.DRAWAI_HOME, { recursive: true })
  writeFileSync(join(process.env.DRAWAI_HOME, 'studio-language'), 'zh')
  server = await startStudio(local)
  const { url, origin } = server
  assert.equal((await fetch(origin + '/drawai/api/diagnostics')).status, 403)
  assert.equal((await fetch(origin + '/studio/editor.js')).status, 403)
  const grant = (headers = {}) => fetch(origin + '/studio/session', { method: 'POST', headers: {
    'x-drawai-launch': url.split('#')[1], ...headers,
  } })
  assert.equal((await grant({ origin: 'https://elsewhere.invalid' })).status, 403)
  assert.equal((await grant({ 'x-drawai-launch': 'bad' })).status, 403)
  browser = await openBrowser('chrome', headlessBrowserOptions(executable, { logLevel: 'error' }))
  page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0,
    onBrowserLog: null, onLog: () => {} })
  await page.setViewport({ width: 1330, height: 820, deviceScaleFactor: 1 })
  await init(url)
  await page.evaluate(async () => {
    await wait(() => document.querySelector('.ds-first'), '读取全局库')
    if (location.hash) throw Error('地址栏保留一次性启动参数')
  })
  assert.equal((await grant()).status, 403)
  await snap('studio-start')
  await page.evaluate(async () => {
    await clickText('新建工程')
    const input = document.querySelector('[aria-label="工程名称"]')
    setValue(input, '拾音')
    await clickText('创建并打开')
    await wait(ready, '打开工程')
    await clickText('工程库')
    await wait(() => document.querySelector('[aria-label="打开 拾音"]'), '回到库')
    await clickText('打开 拾音')
    await wait(ready, '再次打开')
    if (document.querySelectorAll('.drawai-tab').length > 1) throw Error('重复标签')
    await clickText('本机设置')
    await clickText('完成')
  })
  await snap('studio-canvas')
  console.log('PASS 一次性本机启动、禁止跨来源和未登录访问，Chrome 新建、列表与去重')
  dsh.connect('workspace-a')
  const request = async (action, fields) => {
    const { payload } = await dsh.post('workspace-a', action, fields)
    assert.ok(payload.ok, payload.error)
    return payload
  }
  const { ticket, projects } = await request('project-list')
  assert.equal(projects.length, 1)
  const { path, id } = await request('project-open', { ticket, id: projects[0].id })
  await assert.rejects(host.tool('diagram_read', { path }), /授权|目录/)
  await assert.rejects(host.tool('diagram_read', { path: resolve('package.json') }), /目录|画布|文件/)
  assert.equal((await reader.open(id)).path, path)
  assert.equal((await reader.post('read', { path })).projectId, id)
  await assert.rejects(reader.post('project-create', { ticket: (await reader.post('project-list')).ticket, title: '新建' }), /只读/)
  await host.open(id)
  const doc = await host.post('read', { path })
  doc.doc.nodes.push({ id: 'copy', label: '拾音 AIR 01', x: 100, y: 80, w: 190, h: 50, style: 'rounded=1;fillColor=#FFE5AA' })
  await host.post(undefined, { path, doc: doc.doc, revision: doc.revision })
  assert.equal((await request('read', { path })).doc.nodes[0].label, '拾音 AIR 01')
  assert.ok(readFileSync(path, 'utf8').includes('拾音 AIR 01'))
  const edit = async (args) => JSON.parse((await dsh.tool('workspace-a', 'motion_edit', { path, ...args })).details)
  const plan = await edit({ action: 'assist', assist: { sections: [{ title: '拾音 AIR 01', durationFrames: 36 }] } })
  await edit({ action: 'apply', operations: plan.operations, baseRevision: plan.revision })
  const workbench = await request('workbench-session', { path })
  const token = new URL(workbench.url, origin).searchParams.get('token')
  const reload = async () => (await dsh.workbench(token, 'reload')).payload
  const before = await reload()
  await init(origin + '/')
  await page.evaluate(() => wait(ready, '刷新后恢复同一工程'))
  await waitForWorkbench()
  await page.evaluate(async () => {
    await wait(() => wb().querySelector('.wb-clip'), '工作台片段')
    const doc = wb(), w = doc.defaultView
    doc.querySelector('.wb-clip').dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true, ctrlKey: true, button: 0 }))
    if (doc.querySelector('.inspector-toggle')?.getAttribute('aria-expanded') === 'false') doc.querySelector('.inspector-toggle').click()
    const target = () => Array.from(doc.querySelectorAll('.wb-field'))
      .find((v) => v.querySelector('label')?.textContent.startsWith('透明度'))?.querySelector('input[type=range]')
    await wait(target, '片段透明度')
    target().dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true }))
    setValue(target(), '84')
    await wait(() => doc.querySelector('.wb-save.dirty'), '本地编辑')
    doc.querySelector('.wb-save').click()
    await wait(() => !doc.querySelector('.wb-save.dirty'), '提交编辑')
  })
  await snap('studio-editor')
  await page.evaluate(async () => {
    await clickText('连接 Agent')
    const panel = () => document.querySelector('[aria-label="Agent 授权"]')
    await wait(() => panel()?.querySelector('[aria-label="编辑权限"]'), '选择连接权限')
    const select = panel().querySelector('[aria-label="编辑权限"]')
    if (select.value !== 'view') throw Error('默认必须只读')
    await clickText('生成连接配置')
    await wait(() => panel().querySelector('textarea')?.value.includes('[mcp_servers.drawai_'), '生成 Codex 配置')
    if (!panel().querySelector('textarea').value.includes('--connection')) throw Error('配置缺少授权')
  })
  await snap('studio-connect')
  await page.evaluate(async () => {
    await clickText('返回连接列表')
    await clickText('撤回授权')
    await wait(() => document.querySelector('.dai-connections')?.innerText.includes('有效连接 · 0'), '撤回权限')
    const panel = document.querySelector('.dai-connections')
    const timing = () => panel.querySelector('[aria-label="字幕与声音授权"]')
    const choice = (title, value) => {
      const target = panel.querySelector('[aria-label="' + title + '"]')
      target.value = value
      target.dispatchEvent(new Event('change', { bubbles: true }))
    }
    if (timing()) throw Error('默认只读不能授权字幕和声音')
    choice('编辑权限', 'edit')
    await wait(timing, '整片编辑显示可选字幕与声音授权')
    if (timing().checked) throw Error('不能默认启用字幕与声音授权')
    timing().click()
    choice('访问范围', panel.querySelector('[aria-label="访问范围"]').options[1].value)
    await wait(() => !timing(), '限定片段收回字幕与声音')
    choice('访问范围', '')
    await wait(timing, '整片可选')
    if (timing().checked) throw Error('返回整片不能恢复旧勾选')
    timing().click()
    choice('编辑权限', 'propose')
    await wait(() => !timing(), '候选连接不能调整字幕和声音')
    choice('编辑权限', 'edit')
    await wait(timing, '重新选择直接修改')
    if (timing().checked) throw Error('返回直接修改不能恢复旧勾选')
    timing().click()
  })
  await snap('studio-timing-grant')
  await page.evaluate(async () => {
    await clickText('生成连接配置')
    await wait(() => document.querySelector('.dai-connect-config')?.innerText.includes('可编辑字幕与已有声音'), '检查签发范围')
    await clickText('返回连接列表')
    await wait(() => document.querySelector('[aria-label="字幕与声音授权"]'), '返回授权列表')
    if (document.querySelector('[aria-label="字幕与声音授权"]').checked) throw Error('新连接意外沿用了上次勾选')
    await clickText('撤回授权')
    await wait(() => document.querySelector('.dai-connections')?.innerText.includes('有效连接 · 0'), '撤回扩展权限')
    document.querySelector('dialog [aria-label="关闭"]').click()
  })
  console.log('PASS Chrome 整片字幕与声音授权默认关闭，切换为提案或片段时清除，签发与撤回')
  console.log('PASS Chrome 默认只读连接、生成授权配置与撤回')
  const after = await reload()
  assert.notEqual(after.revision, before.revision)
  assert.ok(after.timeline.tracks.flatMap((t) => t.clips).some((v) => v.opacity === .84))
  console.log('PASS 独立版和插件适配器共用原件与历史，拒绝越界和只读写入，刷新重开、手工修改并保存')
  if (render) {
    await page.evaluate(() => clickText('导出成片', wb()))
    const deadline = Date.now() + 150000
    let job
    while (Date.now() < deadline) {
      const { payload } = await dsh.workbench(token, 'jobs')
      job = payload.jobs?.[0]
      if (job && !['queued', 'running'].includes(job.status)) break
      await new Promise((r) => setTimeout(r, 900))
    }
    assert.ok(job?.output && existsSync(job.output), job?.error || JSON.stringify(job) || '无成片')
    assert.equal(job.timelineRevision, after.revision)
    console.log('PASS 独立版真实按钮导出，插件端读回同版本成片')
  }
} catch (error) {
  await snap('studio-failure', true).catch(() => {})
  throw error
} finally {
  await browser?.close({ silent: true })
  await server?.close()
  host.close()
  reader.close()
  dsh.dispose()
  rmSync(root, { recursive: true, force: true, maxRetries: 8 })
}
