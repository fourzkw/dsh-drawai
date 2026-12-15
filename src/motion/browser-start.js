import { basename } from 'node:path'
import { installedBrowsers } from './capture.js'

// Each attempt owns a separate profile. A second browser may be tried
// before the first document or authenticated window opens, never afterwards.
export async function startBrowser(start, { signal, paths = installedBrowsers() } = {}) {
  const failed = []
  for (const [index, executable] of paths.entries()) {
    signal?.throwIfAborted()
    let accepted = false
    try {
      return await start({
        executable, index, failed: [...failed], hasNext: index + 1 < paths.length,
        accept: () => { accepted = true },
      })
    } catch (error) {
      signal?.throwIfAborted()
      if (accepted || ['EACCES', 'EPERM', 'ENOSPC', 'EROFS'].includes(error.code)) throw error
      failed.push({ name: basename(executable), reason: error.message.split(/[\r\n]/, 1)[0].slice(0, 220) })
    }
  }
  const detail = failed.map(({ name, reason }) => name + ' ' + reason).join('。')
  const hint = process.env.DRAWAI_CHROME_PATH?.trim()
    ? '请核对 DRAWAI_CHROME_PATH，或清除该设置以自动选择浏览器。'
    : '请检查 Chrome 或 Edge，或用 DRAWAI_CHROME_PATH 指定浏览器。'
  const error = new Error(detail + '。' + hint + (process.platform === 'win32' && /2147483651/.test(detail)
    ? '如果正在从开发目录运行，请将便携包完整解压到用户程序目录后重试。' : ''))
  error.code = 'BROWSER_START'
  error.attempts = failed
  throw error
}
