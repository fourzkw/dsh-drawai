/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// The two applications may live on different drives and be removed separately.
// No user data is resolved relative to either application's installation.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

export function dataHome(directory = process.env.DRAWAI_HOME) {
  if (directory) {
    if (!isAbsolute(directory)) throw new Error('DRAWAI_HOME 需要使用绝对路径')
    return resolve(directory)
  }
  if (process.platform === 'win32') return resolve(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'DrawAI')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'DrawAI')
  return resolve(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'drawai')
}

export function legacyHomes(explicitHome) {
  const candidates = [process.env.DSH_HOME, ...(!explicitHome && !process.env.DRAWAI_HOME ? [join(homedir(), '.dsh')] : [])]
  return [...new Set(candidates.filter((v) => v && isAbsolute(v)).map((v) => resolve(v)))]
}

// Look at the requested version, never an unrelated version's parent.
// Callers still apply their own integrity checks before using any resource.
export function resourceDirectory(kind, parts = [], installed = existsSync) {
  const current = join(dataHome(), 'resources', kind, ...parts)
  if (existsSync(current)) return current
  for (const home of legacyHomes()) {
    const old = join(home, 'drawai-' + kind, ...parts)
    if (installed(old)) return old
  }
  return current
}
