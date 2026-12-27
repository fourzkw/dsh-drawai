/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// The two applications may live on different drives and be removed separately.
// No user data is resolved relative to either application's installation.
import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

// 在启动时记住本次加载的构建。更新磁盘文件后，旧进程仍会报告原来的编号。
export const buildInfo = (() => {
  try {
    const { version, id } = JSON.parse(readFileSync(new URL('./build.json', import.meta.url), 'utf8'))
    if (typeof version === 'string' && typeof id === 'string' && /^[a-f0-9]{12}$/.test(id)) return Object.freeze({ version, id })
  } catch { /* 源码模式、旧版安装或标识损坏不影响使用 */ }
  return null
})()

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

// Callers hold the resource's cross-process installation lock. A failed
// directory rename must leave the old copy available. In particular never
// copy the ready marker until all files have made it to their final names.
const waitForIndexer = async (work) => {
  for (let i = 1; ; i++) {
    try { return work() } catch (error) {
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(error.code)) throw error
      await new Promise((done) => setTimeout(done, i * 150))
    }
  }
}

function copyVerifiedCache(source, target) {
  const ready = join(source, '.ready.json')
  const previous = readFileSync(ready)
  // mkdir with exclusive ownership: cleanup must never recurse into a
  // pre-existing target. An explicit filter also avoids a Windows cpSync
  // fast path which mangles non-ASCII names with Node 22.19.
  mkdirSync(target)
  try {
    cpSync(source, target, {
      recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true,
      filter: (file) => resolve(file) !== resolve(ready),
    })
    writeFileSync(join(target, '.ready.json'), previous, { flag: 'wx' })
  } catch (error) {
    try { rmSync(target, { recursive: true, force: true }) } catch { /* keep the original error */ }
    throw error
  }
  try { rmSync(source, { recursive: true, force: true }) } catch { /* only staging remains */ }
}

export async function publishResource(source, target, checkPrevious) {
  const backup = target + '.previous-' + randomUUID()
  const exists = existsSync(target)
  if (exists) {
    if (lstatSync(target).isSymbolicLink()) throw Error('缓存目标不能是符号链接或联接点')
    checkPrevious(target)
    await waitForIndexer(() => renameSync(target, backup))
  }
  try {
    try {
      await waitForIndexer(() => renameSync(source, target))
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EXDEV'].includes(error.code)) throw error
      copyVerifiedCache(source, target)
    }
  } catch (error) {
    if (exists) {
      try { await waitForIndexer(() => renameSync(backup, target)) }
      catch (failure) {
        throw Error(error.message + '。旧缓存保留在 ' + backup + '，无法恢复原位（' +
          (failure.code || failure.message) + '）', { cause: error })
      }
    }
    throw error
  }
  if (exists) {
    try { rmSync(backup, { recursive: true, force: true }) } catch { /* in use by an older process */ }
  }
}
