// Real compiled React client against the plugin's HTTP route on loopback.
// The wrapped host uses disposable roots. No desktop profile or user projects.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { openBrowser } from '@remotion/renderer'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { projectHost } from './project-test-host.mjs'

const executable = [process.env.DRAWAI_CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((file) => file && existsSync(file))
if (!executable) throw new Error('需要本机 Chromium，请设置 DRAWAI_CHROME_PATH')
mkdirSync('.tmp', { recursive: true })
const base = mkdtempSync(resolve('.tmp', 'drawai-center-'))
const host = projectHost(base)
host.connect('a')
host.connect('b')
const js = (await build({ stdin: { resolveDir: process.cwd(), contents:
  'import React from "react"; import {createRoot} from "react-dom/client";window.React=React;window.createRoot=createRoot;' },
  bundle: true, write: false, minify: true, define: { 'process.env.NODE_ENV': '"production"' } })).outputFiles[0].text
const client = readFileSync('lib/client.js')

function bootstrap() {
  window.errors = []
  window.onerror = (message) => window.errors.push(String(message))
  window.onunhandledrejection = (e) => window.errors.push(String(e.reason))
  window.__ModuleLoader__ = { load({ factory }) {
    const plugin = factory((name) => { if (name === 'react') return window.React; throw Error(name) })
    let Body
    plugin.apply(new Proxy({
      inject(names, activate) { activate(this) },
      effect(fn) { return fn() },
      slots: { inject(name, fn) { return fn() }, register({ name }, component) {
        if (name === 'sidebar.right.pane.tab') Body = component
        return () => {}
      } },
      sidebarRightTabs: { register() { return () => {} } }, sidebarRight: {}, remote: {},
      get() {}, interval(fn, ms) { const token = setInterval(fn, ms); return () => clearInterval(token) },
      timeout(fn, ms) { const token = setTimeout(fn, ms); return () => clearTimeout(token) },
    }, { get(target, key) {
      if (key === 'studio') throw Error('cannot get property "studio" without inject')
      return target[key]
    } }))
    window.createRoot(document.querySelector('#app')).render(window.React.createElement(Body, { sessionId: location.search.slice(1) }))
  } }
}
const server = createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname
  const route = host.routes.get(pathname)
  if (route) return route.handler(req, res)
  if (pathname === '/react.js' || pathname === '/client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript;charset=utf-8' })
    return res.end(pathname === '/react.js' ? js : client)
  }
  res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' })
  res.end('<!doctype html><style>body{font:13px Arial,sans-serif;margin:0}#app{position:relative;height:100vh}</style>' +
    '<div id="app"></div><script>(' + bootstrap.toString() + ')()</script><script src="/react.js"></script><script src="/client.js"></script>')
})
let browser, last
async function setup(id, width) {
  const page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0, onBrowserLog: null, onLog: () => {} })
  last = page
  await page.setViewport({ width, height: 706, deviceScaleFactor: 1 })
  await page.goto({ url: 'http://127.0.0.1:' + server.address().port + '/?' + id, timeout: 15000 })
  await page.evaluate(() => {
    const wait = window.wait = async (f, label) => {
      const until = Date.now() + 7500
      for (;;) {
        if (window.errors.length) throw Error(JSON.stringify(window.errors))
        const item = f()
        if (item) return item
        if (Date.now() > until) throw Error(label + ' ' + document.body.innerText.slice(-350))
        await new Promise((ok) => setTimeout(ok, 30))
      }
    }
    const visible = (n) => n.getClientRects().length
    window.findEl = (selector) => [...document.querySelectorAll(selector)].find(visible)
    window.click = async (text) => {
      const item = await wait(() => [...document.querySelectorAll('button')].find((n) =>
        visible(n) && !n.disabled && (n.getAttribute('aria-label') === text || n.textContent.trim() === text ||
          n.querySelector('.drawai-menu-label')?.textContent === text)), '缺少按钮 ' + text)
      item.click()
      await new Promise((ok) => setTimeout(ok, 45))
    }
    window.fill = async (label, text) => {
      const input = await wait(() => window.findEl('input[aria-label="' + label + '"]'), label)
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((ok) => setTimeout(ok, 40))
    }
    // 侧栏窄屏会隐藏路径。检查可见画布的完整工程名，并确认工作台入口已就绪。
    window.activeProject = (name) => wait(() => window.findEl('.drawai-head')?.querySelector('.drawai-path')?.textContent === name &&
      window.findEl('.drawai-workbench-entry')?.disabled === false, '没有打开 ' + name)
    return wait(() => window.findEl('.drawai-head') != null, '画布未加载')
  })
  await page.evaluate(async () => {
    await new Promise((ok) => setTimeout(ok, 150))
    window.findEl('[aria-label="关闭欢迎公告"]')?.click()
  })
  return page
}
async function capture(page, name) {
  const metrics = await page.evaluate(() => {
    const el = window.findEl('.dai-project-center')
    const rect = el.getBoundingClientRect()
    const overflow = Math.max(...[el, ...el.querySelectorAll('.dai-project-body,.dai-project-row,.dai-project-list')].map((node) =>
      Math.max(node.scrollLeft, node.scrollWidth - node.clientWidth)))
    return { x: rect.left, y: rect.top, width: rect.width, bottom: rect.bottom,
      overflow, right: innerWidth - rect.right, errors: window.errors }
  })
  assert.ok(metrics.x >= 0 && metrics.right >= 0 && metrics.bottom <= 706 && metrics.overflow === 0, JSON.stringify(metrics))
  assert.deepEqual(metrics.errors, [])
  if (process.argv.includes('--capture')) {
    const result = await page._client().send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join('.tmp', 'projects-' + name + '.png'), Buffer.from(result.value.data, 'base64'))
  }
  console.log('项目中心布局', name, metrics)
}

try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  browser = await openBrowser('chrome', headlessBrowserOptions(executable, { logLevel: 'error' }))
  const a = await setup('a', 462)
  await a.evaluate(async () => {
    await click('文件')
    await click('新建画布…')
    await fill('工程名称', '拾音')
    await click('创建并打开')
    await activeProject('全局工程 · 拾音')
    await click('文件')
    await click('打开…')
    await click('重命名 拾音')
    await fill('工程名称', '拾音 · 调谐')
    await click('保存名称')
    await wait(() => findEl('.dai-project-item strong')?.textContent === '拾音 · 调谐', '重命名失败')
  })
  await capture(a, 'original')
  const b = await setup('b', 340)
  await b.evaluate(async () => {
    await click('打开工程中心')
    await fill('搜索工程', '不存在')
    await wait(() => !findEl('.dai-project-item'), '过滤失败')
    await fill('搜索工程', '拾音')
    await click('打开工程 拾音 · 调谐')
    await activeProject('全局工程 · 拾音 · 调谐')
    await click('文件')
    await click('打开…')
    await wait(() => Boolean(findEl('.dai-project-item')), '获取列表失败')
    if (/关联|副本/.test(findEl('.dai-project-center').innerText)) throw Error('工程中心不应显示工作区关联或副本')
  })
  await capture(b, 'shared')
  await b.evaluate(async () => {
    await click('打开工程 拾音 · 调谐')
    await activeProject('全局工程 · 拾音 · 调谐')
    if (document.querySelectorAll('.drawai-tab-name').length !== 1) throw Error('同一工程不能重复打开')
  })
  assert.deepEqual([...host.sessions.get('a').roots], [...host.sessions.get('b').roots])
  assert.equal(host.sessions.get('a').roots.size, 1)
  assert.equal(host.sessions.get('b').roots.size, 1)
  // Delay B's save after a real UI edit. Another editor commits first.
  const path = join([...host.sessions.get('a').roots][0], 'Canvas.drawai')
  const read = async () => (await host.post('a', 'read', { path })).payload
  await b.evaluate(async () => {
    const real = window.fetch
    window.fetch = async (url, init) => {
      if (url.endsWith('/api/save') && init?.body && JSON.parse(init.body).doc) {
        window.fetch = real
        await new Promise((resolve) => { window.releaseSave = resolve })
      }
      return real(url, init)
    }
    await click('图层')
    await click('＋ 新建图层')
    await wait(() => Boolean(window.releaseSave), '图层改动没有触发自动保存')
  })
  const source = await read()
  source.doc.nodes.push({ id: 'station', label: 'FM 98.6', x: 20, y: 10, w: 140, h: 36, style: '' })
  assert.equal((await host.post('a', undefined, { path, doc: source.doc, revision: source.revision })).status, 200)
  await b.evaluate(async () => {
    releaseSave()
    await click('其他窗口已保存 · 比较修改')
    await wait(() => findEl('.dai-project-review')?.innerText.includes('FM 98.6'), '缺少另一页的修改')
  })
  if (process.argv.includes('--capture')) {
    const shot = await b._client().send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join('.tmp', 'projects-compare.png'), Buffer.from(shot.value.data, 'base64'))
  }
  await b.evaluate(async () => {
    await click('合并并保存')
    await wait(() => !findEl('.dai-project-review') && document.body.innerText.includes('已保存（revision'), '合并保存失败')
  })
  const merged = await read()
  assert.equal(merged.doc.layers.length, 2)
  assert.equal(merged.doc.nodes[0].label, 'FM 98.6')
  await b.evaluate(async () => { await click('编辑'); await click('撤销') })
  const until = Date.now() + 5000
  while ((await read()).doc.layers.length !== 1 && Date.now() < until) await new Promise((ok) => setTimeout(ok, 75))
  const undone = await read()
  assert.equal(undone.doc.layers.length, 1)
  assert.equal(undone.doc.nodes[0].label, 'FM 98.6', '撤销合并只能撤回自己的改动')
  await b.evaluate(async () => {
    await click('文件')
    await click('打开…')
    await click('版本历史')
    await wait(() => findEl('.dai-project-list')?.innerText.includes('1 个节点'), '没有版本历史')
    await click('恢复画布')
    await click('确认恢复画布')
    await wait(() => !findEl('.dai-project-center'), '未关闭历史面板')
  })
  const restored = await read()
  assert.equal(restored.doc.layers.length, 2)
  assert.equal(restored.doc.nodes[0].label, 'FM 98.6')
  console.log('PASS Chrome 版本历史，确认恢复画布后其他窗口读到同一版本')
  await b.evaluate(async () => {
    await click('文件')
    await click('打开…')
    await click('工程备份')
    await click('查看备份范围')
    await click('确认备份')
    await wait(() => findEl('.dai-backups')?.innerText.includes('备份完成'), '未完成备份')
    await click('校验')
    await wait(() => findEl('.dai-backups')?.innerText.includes('校验通过'), '未完成校验')
    await click('返回')
    await click('关闭工程中心')
  })
  console.log('PASS 嵌入式画布的工程中心能备份已保存的工程并独立校验')
  assert.deepEqual(await b.evaluate(() => window.errors), [])
  console.log('PASS Chrome 两窗口并发，比较修改、合并保存、撤销不影响其他窗口的编辑')
  console.log('PASS Chrome 工程中心，真实客户端创建、重命名、跨区搜索、直接打开同一工程、切换和去重')
} catch (error) {
  if (last) console.error(await last.evaluate(() => [window.errors, document.body.innerText.slice(-500)]).catch(() => null))
  throw error
} finally {
  await browser?.close({ silent: true })
  server.closeAllConnections()
  server.close()
  host.dispose()
  rmSync(base, { recursive: true, force: true, maxRetries: 3 })
}
