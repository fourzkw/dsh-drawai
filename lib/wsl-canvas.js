/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
import { randomUUID } from 'node:crypto'
import * as native from 'node:fs/promises'
import { win32 } from 'node:path'

// DSH's Windows writer copies the destination DACL before replacing a file.
// The WSL redirector doesn't implement that operation. Never retry a generic
// I/O failure, an access denial, or a failed create as a local replacement.
function missingDacl(error, path) {
  // DSH may wrap the original Win32 error in FS_IO_ERROR or send only text.
  const seen = new Set()
  let matched = false
  for (let e = error; e; e = e.cause) {
    if (seen.has(e) || (e.code != null && !['EIO', 'FS_IO_ERROR'].includes(e.code))) return false
    seen.add(e)
    if (e.syscall != null && e.syscall !== 'GetFileSecurityW') return false
    if (e.win32Code != null && e.win32Code !== 1) return false
    if (e.path != null && e.path !== path) return false
    const message = String(e.message || '')
    if (/\b(?:FS_(?:SANDBOX|PERMISSION)_DENIED|EACCES|EPERM)\b/i.test(message)) return false
    if ((e.syscall === 'GetFileSecurityW' && e.code === 'EIO' && (e.win32Code ?? e.errno) === 1) ||
        /(?:^|:\s*)GetFileSecurityW EIO \(Win32 1\)(?=:|$)/.test(message)) matched = true
  }
  return matched
}

// A Linux path under a WSL share is case sensitive even on a Windows host.
// Do not extend this exception to arbitrary UNC shares or alternate streams.
function wslPath(value) {
  if (typeof value !== 'string') return
  const path = value.replaceAll('/', '\\').replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/\\$/, '')
  if (!/^\\\\wsl(?:\.localhost|\$)\\[^\\]+(?:\\|$)/i.test(path)) return
  if (path.slice(2).split('\\').some(part => !part || /[:*?"<>|\x00-\x1f]|[. ]$/.test(part))) return
  return path
}

export async function writeCanvasText({ fs, target, policy, original, text, authorize, locale },
  { platform = process.platform, io = native } = {}) {
  const { mode, workspaceRoot } = policy ?? {}
  if (mode === 'read-only') throw new Error(locale === 'en' ? 'This session is read-only.' : '当前会话为只读')
  try {
    return await (policy === undefined ? fs.writeText(target, text) : fs.writeText(target, text, undefined, undefined, policy))
  } catch (error) {
    if (platform !== 'win32' || typeof original !== 'string' ||
        !['workspace-write', 'danger-full-access'].includes(mode)) throw error
    const permitted = () => policy.mode === mode && policy.workspaceRoot === workspaceRoot && authorize()
    const root = wslPath(workspaceRoot)
    if (!root) throw error
    const file = fs.processPath(target)
    const path = wslPath(file)
    if (!path?.startsWith(root + '\\') || !/\.(drawai|drawio)$/i.test(path) ||
        !missingDacl(error, file) || !permitted()) throw error

    // Repeat after staging. The host target is an opaque handle, not a path.
    // In particular, an old handle must not follow a newly retargeted link.
    async function check() {
      const dir = await fs.resolve(workspaceRoot)
      const current = await fs.resolve(target.displayPath ?? file)
      if (wslPath(fs.processPath(dir)) !== root || fs.processPath(current) !== file ||
          !fs.contains(dir, current) || !fs.contains(dir, target) ||
          wslPath(await io.realpath(file)) !== path || !(await io.lstat(file)).isFile()) throw error
      const value = await fs.readText(current)
      if (value !== original) {
        throw Object.assign(new Error('revision conflict'), { code: 'DRAWAI_STALE_CANVAS', current: value })
      }
      if (!permitted()) throw error
    }

    // Same-directory staging keeps the old document intact if writing, syncing
    // or publishing fails. Do not create directories or truncate the destination.
    const temp = win32.join(win32.dirname(file), '.drawai-' + randomUUID() + '.tmp')
    let staged = false
    try {
      await check()
      await io.access(file, native.constants.W_OK)
      const handle = await io.open(temp, 'wx', 0o600)
      staged = true
      try {
        await handle.writeFile(text, 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      await check()
      await io.rename(temp, file)
      staged = false
    } catch (failure) {
      if (failure === error || failure.code === 'DRAWAI_STALE_CANVAS') throw failure
      const hint = locale === 'en'
        ? 'Could not save this WSL canvas. Keep the editor open, check that WSL is running and the folder is writable, then retry.'
        : 'WSL 画布保存失败，请保留编辑窗口，确认 WSL 正在运行且目录可写后重试。'
      throw new Error(hint + ' ' + failure.message, { cause: failure })
    } finally {
      if (staged) await io.unlink(temp).catch(() => {})
    }
  }
}
