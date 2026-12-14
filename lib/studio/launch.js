// Start a dedicated app window without touching the user's browsing profile.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { browserExecutable } from '../motion/capture.js'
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
  const browser = values['no-open'] ? null : browserExecutable()
  const app = await startStudio({
    port: Number(values.port || 0), projectId: values.project, workspace: values.workspace,
    readOnly: !!values['read-only'], native: !!values.native, idleTimeout: browser ? 180000 : 0,
  })
  let windowProcess
  const exit = () => { windowProcess?.kill(); void app.close() }
  process.once('SIGINT', exit)
  process.once('SIGTERM', exit)
  const parent = resolve(dataHome(), 'window-sessions')
  let profile
  try {
    if (browser) {
      await mkdir(parent, { recursive: true, mode: 0o700 })
      profile = await mkdtemp(join(parent, 'app-'))
      windowProcess = spawn(browser, ['--app=' + app.url, '--user-data-dir=' + profile,
        '--no-default-browser-check', '--no-first-run', '--disable-sync', '--disable-background-mode',
        '--window-size=1480,960', '--class=DrawAI'], { stdio: 'ignore', windowsHide: false })
      const [code] = await once(windowProcess, 'exit')
      if (code) throw new Error('DrawAI 窗口启动失败，请检查 Chrome 或 Edge。退出码 ' + code)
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
