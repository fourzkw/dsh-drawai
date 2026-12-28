// Actual installed DSH desktop host under an ephemeral web profile.
// Exercise the installed plugin manager with an empty offline pnpm store,
// or the explicit patch channel for the smaller development package.
// Do not contact a model or use any real workspace or DSH profile.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { resolve, dirname, join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { parseArgs } from 'node:util'
import { openBrowser } from '@remotion/renderer'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { browserExecutable } from '../src/motion/capture.js'
import { fingerprint } from '../lib/project-transfer.js'
import { radioId } from '../lib/studio/study.js'
import { isolatedEnv, runIsolated, temporaryWindows, windowsKit } from './check-studio-windows.mjs'

const string = { type: 'string' }, flag = { type: 'boolean' }
const { values } = parseArgs({ options: {
  cli: string, plugin: string, desktop: string, codex: string, manager: flag, render: flag, capture: flag, gallery: flag, 'desktop-first': flag, offline: flag,
} })
assert.ok(values.cli && values.plugin, '请提供 --cli <dsh.cmd> 和 --plugin <dsh-drawai.tgz>')
const app = resolve(dirname(values.cli), '../../../..')
const bin = join(app, 'DeepSeek Harness.exe')
const entry = join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')
assert.ok(fs.existsSync(bin))
if (values.manager && !values.offline) throw Error('使用 DSH 插件管理器测试需要 --offline 离线包')
const home = temporaryWindows()
const clean = isolatedEnv(home)
// Keep the synthetic Windows profile on one drive. Splitting USERPROFILE
// and LOCALAPPDATA across volumes can stall headless Chrome at startup.
const workspaceUser = home
const dsh = join(home, '.dsh')
const profile = join(dsh, 'profiles', 'web')
const modules = join(profile, 'node_modules')
const plugin = join(modules, 'dsh-drawai')
const kit = join(home, '独立版')
const desktop = windowsKit(kit, clean)
const data = clean.DRAWAI_HOME
// DSH itself needs its shell tools to initialize the default workspace.
// Keep those on PATH but exclude global Node.js, npm and FFmpeg binaries.
const hostPath = [clean.PATH, process.env.SystemRoot, join(clean.PATH, 'WindowsPowerShell', 'v1.0'),
  ...process.env.PATH.split(';').filter((p) => /[\\/](git[\\/](cmd|bin)|powershell[\\/]\d+)[\\/]?$/i.test(p))].join(';')
const env = {
  ...clean, PATH: values.offline ? hostPath : process.env.PATH,
  DSH_HOME: dsh, ELECTRON_RUN_AS_NODE: '1', HOME: workspaceUser, USERPROFILE: workspaceUser,
  LOCALAPPDATA: join(home, 'AppData', 'Local'), APPDATA: join(home, 'AppData', 'Roaming'),
  DRAWAI_CHROME_PATH: browserExecutable(),
  ...(!values.offline && process.env.DRAWAI_TEST_FFMPEG && { DRAWAI_FFMPEG_PATH: resolve(process.env.DRAWAI_TEST_FFMPEG) }),
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const mask = (text) => String(text).replace(/token=[^\s"'&]*/ig, 'token=…')
async function pluginManager(action) {
  const pkg = action === 'add' ? resolve(values.plugin) : 'dsh-drawai'
  const dir = join(home, 'pnpm-cache')
  await mkdir(env.LOCALAPPDATA, { recursive: true })
  await mkdir(env.APPDATA, { recursive: true })
  const flags = action === 'add' ? ['--offline', '--ignore-scripts', '--config.auto-install-peers=false'] : []
  await runIsolated(bin, ['--expose-internals', entry, 'plugin', '--profile', 'web', action, ...flags, pkg], {
    ...env, NPM_CONFIG_USERCONFIG: join(home, '.npmrc'), NPM_CONFIG_CACHE: dir,
    NPM_CONFIG_OFFLINE: 'true', NPM_CONFIG_REGISTRY: 'http://127.0.0.1:1/',
  }, { cwd: home, timeout: 180000 })
  const data = JSON.parse(fs.readFileSync(join(profile, 'package.json')))
  assert.equal(data.dsh.profile.bundles.includes('dsh-drawai'), action === 'add')
  assert.equal(!!data.dependencies?.['dsh-drawai'], action === 'add')
  console.log('PASS dsh plugin --profile web', action, '插件管理器自动更新 bundle 列表')
}
async function stagePlugin() {
  if (!values.manager) await mkdir(profile, { recursive: true })
  await mkdir(join(workspaceUser, 'Documents', 'deepseek-harness', 'default-workspace'), { recursive: true })
  if (values.manager) await pluginManager('add')
  else {
    // Run npm from the harness only for fixture setup. No checkout or
    // desktop dependency path is inherited by the host process.
    const pkg = join(profile, 'package.json')
    if (!fs.existsSync(pkg)) fs.writeFileSync(pkg, JSON.stringify({ name: 'dsh-profile-web', private: true,
      dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } }))
    await runIsolated(process.execPath, [resolve('node_modules/npm/bin/npm-cli.js'), 'install', '--ignore-scripts',
      '--legacy-peer-deps', '--no-audit', '--no-fund', '--no-save', '--package-lock=false',
      ...(values.offline ? ['--offline', '--cache', join(home, 'empty-cache')] : ['--prefer-offline']),
      resolve(values.plugin)], { ...clean, PATH: process.env.PATH }, { cwd: profile, timeout: 180000 })
  }
  assert.ok(fs.existsSync(join(plugin, 'cordis.patch.yml')))
  assert.ok(!fs.existsSync(join(plugin, 'src')))
  assert.equal(fs.existsSync(join(plugin, 'lib', 'motion', 'fonts')), !!values.offline)
  assert.equal(fs.existsSync(join(plugin, 'runtime', 'ffmpeg.exe')), !!values.offline)
  assert.ok(!fs.existsSync(join(plugin, 'runtime', 'node.exe')))
  assert.equal(fs.existsSync(join(plugin, 'examples', 'radio', 'Motion.drawai')), !!values.offline)
  console.log('PASS', values.offline ? '空缓存安装离线插件' : '安装标准轻量插件', '无工作区源码、无开发工具')
}
function installDesktop() {
  const { stage } = JSON.parse(fs.readFileSync(join(resolve(values.desktop), 'result.json')))
  fs.cpSync(stage, kit, { recursive: true, errorOnExist: true, force: false, filter: () => true })
}
async function session(label, { radio = false, study = false, bloom = false, render = false, revision } = {}) {
  const cwd = join(workspaceUser, label)
  for (const path of [env.LOCALAPPDATA, env.APPDATA]) await mkdir(path, { recursive: true })
  await mkdir(cwd, { recursive: true })
  const child = spawn(bin, ['--expose-internals', entry, 'web',
    ...(values.manager ? [] : ['--patch', join(plugin, 'cordis.patch.yml')]),
    '--no-open', '--host', '127.0.0.1', '--port', '0'], { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const done = once(child, 'exit')
  let tail = '', browser, page
  const capture = async (name) => {
    if (!page) return
    const shot = await page._client().send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(resolve('.tmp', name + '.png'), Buffer.from(shot.value.data, 'base64'))
  }
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('等候 DSH 本机服务超时')), 40000)
      const read = (chunk) => {
        tail = (tail + chunk.toString('utf8').replace(/\x1b\[[0-9;]*m/g, '')).slice(-4000)
        const result = tail.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+/)
        if (result) { clearTimeout(timer); resolve(result[0]) }
      }
      child.stdout.on('data', read)
      child.stderr.on('data', read)
      child.once('exit', () => { clearTimeout(timer); reject(Error('DSH 本机服务退出')) })
      child.once('error', reject)
    })
    browser = await openBrowser('chrome', headlessBrowserOptions(browserExecutable(), { logLevel: 'error' }))
    page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false,
      pageIndex: 0, onBrowserLog: null, onLog: () => {} })
    await page.setViewport({ width: 1560, height: 1000, deviceScaleFactor: 1 })
    await page.goto({ url, timeout: 25000 })
    const report = await page.evaluate(async () => {
      window.awaitUi = async (read, name, ms = 16000) => {
        const at = performance.now()
        do {
          const found = read()
          if (found) return found
          await new Promise((r) => setTimeout(r, 80))
        } while (performance.now() - at < ms)
        throw Error(name + ' ' + document.body.innerText.slice(0, 480))
      }
      window.look = (txt, root = document) => [...root.querySelectorAll('button,[role=button],a')]
        .find((v) => v.getClientRects().length && !v.disabled && (v.textContent.trim() === txt || v.ariaLabel === txt))
      await awaitUi(() => look('DrawAI') || [...document.querySelectorAll('span')].find((v) => v.textContent === 'DrawAI'), 'DSH 侧栏')
      const res = await fetch('/drawai/api/diagnostics')
      if (!res.ok) throw Error('诊断路由 ' + res.status)
      const info = await res.json()
      return [info.registered?.length, info.pending?.length, info.failed?.length]
    })
    assert.deepEqual(report, [21, 0, 0])
    console.log('PASS', label, '真实 DSH 注册 21 个工具')
    await page.evaluate(async ({ radio, study, bloom }) => {
      // 工作区选择器也能编辑文字。等临时用户真正进入会话再打开侧栏，
      // 否则即使已经显示「我的创作」，工程仍然无法绑定。
      const dismissWelcome = () => {
        const action = look('继续') || (document.body.innerText.includes('开始使用') &&
          (look('关闭') || document.querySelector('button[title="关闭"]')))
        if (action) action.click()
        return !!action
      }
      let requested = false
      await awaitUi(() => {
        if (dismissWelcome()) return false
        const text = document.body.innerText
        if (text.includes('无法创建默认工作区')) throw Error('未能准备 DSH 测试工作区')
        if (!text.includes('默认工作区')) return false
        const editor = [...document.querySelectorAll('[contenteditable="true"],textarea,[role=textbox]')]
          .some((v) => v.getClientRects().length && !v.disabled && v.ariaLabel !== '选择工作区')
        if (editor) return true
        if (!requested) {
          const create = [...document.querySelectorAll('button,[role=button]')].find((v) =>
            v.getClientRects().length && !v.disabled && (v.ariaLabel === '新会话' || v.textContent.trim().startsWith('新会话')))
          if (create) {
            requested = true
            create.click()
          }
        }
        return false
      }, '默认工作区与会话编辑器', 32000)
      const entry = await awaitUi(() => look('DrawAI') || [...document.querySelectorAll('span')].find((v) =>
        v.getClientRects().length && v.textContent === 'DrawAI'), '会话中的 DrawAI')
      entry.click()
      const projectsTab = await awaitUi(() => {
        if (dismissWelcome()) return false
        document.querySelector('[aria-label="关闭欢迎公告"]')?.click()
        return look('我的创作')
      }, '创作中心')
      projectsTab.click()
      await awaitUi(() => [...document.querySelectorAll('.dc-heading h2')].some((v) => v.innerText.includes('全局工程')), '全局库')
      const projects = () => [...document.querySelectorAll('button[aria-label^="打开全局工程"]')]
      if (radio && !study && look('打开示例《拾音》')) throw Error('已有工程不应重复添加示例')
      const ready = await awaitUi(() => bloom ? look('打开示例《花时》') : study ? look('打开示例《拾音》') : radio ? projects().find((v) => v.ariaLabel.includes('拾音')) :
        (projects()[0] || look('新建画布')), '工程卡片')
      ready.click()
      const work = await awaitUi(() => document.querySelector('.drawai-workbench-entry:not([disabled])'), '画布授权')
      if (!document.querySelector('.drawai-path').innerText.includes('全局工程')) throw Error('未绑定全局工程')
      if (radio && !document.querySelector('.drawai-path').innerText.includes('拾音')) throw Error('工程不匹配')
      work.click()
      window.wb = () => document.querySelector('iframe[title="DrawAI 剪辑工作台"]')?.contentDocument
      await awaitUi(() => wb()?.querySelector('.wb-save'), '工作台', 28000)
      if (radio || bloom) {
        if (bloom && !document.querySelector('.drawai-path')?.innerText.includes('花时') &&
            !wb().body.innerText.includes('花时')) throw Error('未切换到花时')
        await awaitUi(() => wb()?.querySelectorAll('.wb-clip').length >= (radio ? 8 : 3), '示例时间线')
        await awaitUi(() => wb()?.querySelector('.wb-stage iframe.active'), '独立环境预览', 30000)
      }
    }, { radio, study, bloom })
    console.log('PASS 全局画布与内嵌剪辑工作台', bloom ? '《花时》' : radio ? '《拾音》' : '空白工程')
    await wait(900)
    if (values.capture) await capture('dsh-' + label)
    if (radio && render) {
      await page.evaluate(async () => {
        const exportFilm = await awaitUi(() => look('导出成片', wb()), '导出按钮')
        const frame = wb().defaultView
        const fetch = frame.fetch.bind(frame)
        frame.fetch = async (...args) => {
          const res = await fetch(...args)
          if (res.url.includes('workbench/api') && !res.ok)
            window.renderFailure = (await res.clone().json().catch(() => ({}))).error || ('HTTP ' + res.status)
          return res
        }
        exportFilm.click()
      })
      // Chrome creates and removes directories throughout capture. Never
      // enumerate a running browser profile to locate an export receipt.
      const history = join(data, 'library', 'projects', fingerprint(radioId), 'motion', '.out', 'jobs.json')
      for (let i = 0; i < 420; i++) {
        await wait(750)
        if (fs.existsSync(history)) {
          const jobs = JSON.parse(fs.readFileSync(history, 'utf8'))
          const job = jobs.findLast((v) => v.kind === 'film')
          if (job?.status === 'failed') throw Error(job.error || job.message)
          if (job?.status === 'done') {
            assert.equal(job.timelineRevision, revision)
            assert.equal(job.backend, 'drawai')
            assert.ok(!job.mixError)
            assert.ok(job.output && fs.statSync(job.output).size > 120000)
            const decoder = values.offline ? join(plugin, 'runtime', 'ffmpeg.exe') : env.DRAWAI_FFMPEG_PATH || 'ffmpeg.exe'
            const decoded = await runIsolated(decoder, ['-v', 'error', '-i', job.output, '-map', '0:v', '-map', '0:a',
              '-progress', 'pipe:1', '-f', 'null', '-'], env)
            assert.match(decoded, /frame=\s*288\b/)
            assert.match(decoded, /progress=end/)
            console.log('PASS DSH 不依赖独立程序的内嵌导出，成片实际解码 288 帧与音频流')
            return
          }
        }
        const err = await page.evaluate(() => window.renderFailure || wb()?.querySelector('.wb-banner.error')?.innerText)
        if (err) throw Error(err)
      }
      throw Error('DSH 导出等待超时')
    }
  } catch (e) {
    await capture('dsh-check-failure').catch(() => {})
    console.error(mask(tail).slice(-1200))
    throw Error(mask(e.message))
  } finally {
    await browser?.close({ silent: true }).catch(() => {})
    if (child.exitCode == null) child.kill()
    await done
  }
}

try {
  if (values['desktop-first']) {
    installDesktop()
    await desktop.cli('example')
    const revision = await desktop.edit()
    await stagePlugin()
    await session('plugin-with-studio', { radio: true })
    if (values.manager) await pluginManager('remove')
    else await rm(modules, { recursive: true, force: true, maxRetries: 5 })
    assert.ok(!fs.existsSync(plugin))
    const current = await desktop.cli('inspect', '--project', radioId)
    assert.equal(current.revision, revision)
    if (values.render) await desktop.render(current.revision)
    console.log('PASS 独立版先安装，移除插件后可独立重开原件')
  } else {
    await stagePlugin()
    await session('plugin-only')
    if (values.offline) {
      await session('plugin-study', { radio: true, study: true })
      if (values.gallery) await session('plugin-bloom', { bloom: true })
      assert.ok(!fs.existsSync(kit))
      console.log('PASS 仅插件即可首次导入并预览可编辑的《拾音》')
    }
    if (values.desktop) {
      installDesktop()
      const count = values.offline ? (values.gallery ? 3 : 2) : 1
      assert.equal((await desktop.cli('projects')).projects.length, count)
      if (values.offline && values.gallery)
        assert.equal((await desktop.cli('example', '--sample', 'bloom')).created, false)
      assert.equal((await desktop.cli('example')).created, !values.offline)
      const revision = values.codex
        ? await (await import('./check-studio-handoff.mjs')).handoff(kit, clean, desktop, resolve(values.codex))
        : await desktop.edit()
      await rm(kit, { recursive: true, force: true, maxRetries: 6 })
      assert.ok(!fs.existsSync(kit))
      await session('plugin-after-uninstall', { radio: true, render: values.render, revision })
      console.log('PASS 插件先安装，移除独立版后重启 DSH 并打开同一原件')
    }
  }
} finally {
  assert.ok(relative(tmpdir(), home).startsWith('drawai-win-'))
  await rm(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch((e) => console.warn(e.code))
}
