// Start a dedicated app window without touching the user's browsing profile.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { startBrowser } from '../motion/browser-start.js'
import { browserLaunchEnv } from '../motion/headless-browser.js'
import { dataHome } from '../drawai-paths.js'
import { startStudio } from './server.js'

export async function launchStudio(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, options: {
    'no-open': { type: 'boolean' }, help: { type: 'boolean' }, 'read-only': { type: 'boolean' },
    native: { type: 'boolean' }, port: { type: 'string' }, project: { type: 'string' }, workspace: { type: 'string' },
  } })
  if (values.help) {
    console.log('DrawAI [--project <ID>] [--workspace <目录>] [--read-only] [--native] [--no-open] [--port <端口>]')
    return
  }
  if (values['no-open']) return openWindow(values)
  return startBrowser((attempt) => openWindow(values, attempt))
}

async function openWindow(values, attempt) {
  const browser = attempt?.executable
  // Bind a fresh launch token for each browser. A failed process cannot
  // claim the replacement window with an earlier URL.
  const app = await startStudio({
    port: Number(values.port || 0), projectId: values.project, workspace: values.workspace,
    readOnly: !!values['read-only'], native: !!values.native, idleTimeout: browser ? 180000 : 0,
  }).catch((error) => { attempt?.accept(); throw error })
  let windowProcess, exiting = false
  const exit = () => {
    exiting = true
    attempt?.accept()
    windowProcess?.kill()
    void app.close()
  }
  process.once('SIGINT', exit)
  process.once('SIGTERM', exit)
  const parent = resolve(dataHome(), 'window-sessions')
  let profile
  try {
    if (browser) {
      try {
        await mkdir(parent, { recursive: true, mode: 0o700 })
        profile = await mkdtemp(join(parent, 'app-'))
      } catch (error) {
        attempt.accept()
        throw new Error('无法创建窗口临时目录 ' + parent + '（' + (error.code || error.message) +
          '）。请检查数据目录权限和可用空间。', { cause: error })
      }
      if (exiting) return
      windowProcess = spawn(browser, ['--app=' + app.url, '--user-data-dir=' + profile,
        '--no-default-browser-check', '--no-first-run', '--disable-sync', '--disable-background-mode',
        '--window-size=1480,960', '--class=DrawAI'], { env: browserLaunchEnv(), stdio: 'ignore', windowsHide: false })
      const [code] = await once(windowProcess, 'exit')
      if (exiting) return
      if (!app.opened) throw new Error('浏览器在工作台连接前退出（' + code + '）')
      attempt.accept()
      if (code) throw new Error('DrawAI 窗口意外关闭。退出码 ' + code)
    } else {
      console.log('DrawAI 本机启动链接（两分钟内有效，仅限当前用户）\n' + app.url)
      await app.closed
    }
  } finally {
    process.removeListener('SIGINT', exit)
    process.removeListener('SIGTERM', exit)
    await app.close()
    if (profile && dirname(resolve(profile)) === parent) {
      try { await rm(profile, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }) }
      catch { console.error('窗口缓存尚在使用，可稍后清理 ' + profile) }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await launchStudio().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
