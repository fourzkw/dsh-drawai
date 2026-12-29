import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { cp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { openBrowser } from '@remotion/renderer'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { browserExecutable } from '../src/motion/capture.js'
import { createLocalEditor } from '../lib/studio/local.js'
import { startStudio } from '../lib/studio/server.js'

mkdirSync('.tmp', { recursive: true })
const root = mkdtempSync(resolve('.tmp', 'backup-ui-'))
const source = join(root, '本机')
const target = join(root, '绘图工作站')
process.env.DRAWAI_HOME = source
delete process.env.DSH_HOME
delete process.env.DRAWAI_PROJECT_LIBRARY
let server, browser, page
const save = async (name) => {
  if (!page) return
  const screen = await page._client().send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(resolve('.tmp', name + '.png'), Buffer.from(screen.value.data, 'base64'))
}
const start = async () => {
  // This fixture locates controls by their Chinese accessible names.
  mkdirSync(process.env.DRAWAI_HOME, { recursive: true })
  writeFileSync(join(process.env.DRAWAI_HOME, 'studio-language'), 'zh')
  server = await startStudio({ native: true })
  page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0,
    onBrowserLog: null, onLog: () => {} })
  await page.setViewport({ width: 1270, height: 828, deviceScaleFactor: 1 })
  await page.goto({ url: server.url, timeout: 15000 })
  await page.evaluate(async () => {
    window.waitFor = async (fn, label) => {
      const start = performance.now()
      while (performance.now() - start < 16000) {
        const result = fn()
        if (result) return result
        if (document.querySelector('.dai-backups [role=alert]')) break
        await new Promise((r) => setTimeout(r, 75))
      }
      throw Error(label + ' / ' + document.body.innerText.slice(-420))
    }
    window.clickBy = async (name) => {
      const target = await waitFor(() => [...document.querySelectorAll('button')].find((v) =>
        (v.ariaLabel === name || v.textContent.trim() === name) && v.getClientRects().length && !v.disabled), name)
      target.click()
    }
    window.popup = () => document.querySelector('.dai-backups')
    await clickBy('工程备份')
    await waitFor(() => popup()?.querySelector('code'), '备份目录')
  })
}

try {
  const host = createLocalEditor()
  const { ticket } = await host.post('project-list')
  const { id } = await host.post('project-create', { title: '微雨 · 玻璃与光', ticket })
  host.close()
  browser = await openBrowser('chrome', headlessBrowserOptions(browserExecutable(), { logLevel: 'error' }))
  await start()
  await page.evaluate(async () => {
    await clickBy('查看备份范围')
    await waitFor(() => popup().innerText.includes('确认备份'), '盘点工程')
    await clickBy('确认备份')
    await waitFor(() => popup().innerText.includes('备份完成'), '备份已写入')
    await clickBy('校验备份 微雨 · 玻璃与光')
    await waitFor(() => popup().innerText.includes('校验通过'), '内容核对')
    if (!popup().innerText.includes('库中已有原工程')) throw Error('已有工程防覆盖未提示')
    popup().querySelector('details').open = true
  })
  if (process.argv.includes('--capture')) await save('studio-backup')
  for (const width of [390, 820, 1320]) {
    await page.setViewport({ width, height: 765, deviceScaleFactor: 1 })
    await page.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      if (popup().scrollWidth > popup().clientWidth + 1 || popup().closest('dialog').getBoundingClientRect().right > innerWidth)
        throw Error('备份面板溢出 ' + innerWidth)
    })
  }
  await page.close()
  await server.close()
  server = null
  console.log('PASS Studio 确认写入、校验、防止覆盖，三种宽度和长中文路径')
  process.env.DRAWAI_HOME = target
  await start()
  assert.ok(await page.evaluate(() => popup().innerText.includes('还没有备份')))
  await cp(join(source, 'backups'), join(target, 'backups'), { recursive: true })
  await page.evaluate(async () => {
    await clickBy('刷新备份列表')
    await clickBy('恢复工程 微雨 · 玻璃与光')
    await waitFor(() => popup().innerText.includes('恢复并打开'), '恢复确认')
  })
  if (process.argv.includes('--capture')) await save('studio-restore')
  await page.evaluate(async () => {
    await clickBy('恢复并打开')
    await waitFor(() => document.querySelector('.drawai-path')?.textContent.includes('微雨 · 玻璃与光'), '直接打开恢复的原件')
    await clickBy('剪辑工作台')
    await waitFor(() => document.querySelector('iframe[title="DrawAI 剪辑工作台"]')?.contentDocument?.querySelector('.wb-save'),
      '剪辑工作台')
  })
  const other = createLocalEditor({ workspace: join(root, '另一个工作区') })
  assert.deepEqual((await other.post('project-list')).projects.map((p) => p.id), [id])
  assert.equal((await other.open(id)).title, '微雨 · 玻璃与光')
  other.close()
  console.log('PASS 空库从备份目录刷新、恢复、启动剪辑，另一工作区直接打开相同 ID')
} catch (error) {
  await save('studio-backup-failure').catch(() => {})
  throw error
} finally {
  await browser?.close({ silent: true })
  await server?.close()
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
}
