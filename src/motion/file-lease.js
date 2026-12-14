// Serialize writers from different local hosts. A lock is never stolen just
// because a render, a suspended laptop or a large copy took a long time.
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const held = new AsyncLocalStorage()

const transient = (error) => ['EPERM', 'EACCES', 'EBUSY'].includes(error.code)

// Windows can keep a just-enumerated directory open for a short time. Retire
// only our unique file, then the empty directory. Another owner is never removed.
async function retire(directory, owner) {
  for (const remove of [() => unlinkSync(owner), () => rmdirSync(directory)]) {
    for (let attempt = 0; ; attempt++) {
      try { remove(); break }
      catch (error) {
        if (['ENOENT', 'ENOTEMPTY'].includes(error.code)) return
        if (!transient(error) || attempt === 8) throw error
        await delay(10 * (attempt + 1))
      }
    }
  }
}

async function reapAbandoned(directory) {
  try {
    const info = lstatSync(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('工程写入锁不是普通目录')
    const entries = readdirSync(directory)
    // An interrupted release can leave an empty directory. Publication is
    // always nonempty, so rmdir can never remove a newly acquired lock.
    if (!entries.length) { rmdirSync(directory); return }
    const owner = entries.length === 1 && /^(\d+)-[0-9a-f-]{36}$/.exec(entries[0])
    if (!owner) return
    try { process.kill(Number(owner[1]), 0) }
    catch (error) {
      if (error.code !== 'ESRCH') return
      // Only the contender which removed this exact UUID may retire the lock.
      await retire(directory, join(directory, entries[0]))
    }
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY'].includes(error.code) && !transient(error)) throw error
  }
}

export async function withFileLease(parent, action, { timeout = 15000, signal } = {}) {
  const directory = join(realpathSync(parent), '.drawai-write.lock')
  const key = process.platform === 'win32' ? directory.toLowerCase() : directory
  const current = held.getStore()
  if (current?.get(key)?.active) return action()
  const token = process.pid + '-' + randomUUID()
  const pending = directory + '-' + token
  const end = Date.now() + timeout
  // Publish a nonempty directory in one operation. A crash between mkdir and
  // writing the owner can only leave a unique, non-blocking staging name.
  mkdirSync(pending, { mode: 0o700 })
  try {
    writeFileSync(join(pending, token), '', { flag: 'wx', mode: 0o600 })
    for (;;) {
      signal?.throwIfAborted()
      try { renameSync(pending, directory); break }
      catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(error.code) && !transient(error)) throw error
        await reapAbandoned(directory)
        if (Date.now() >= end) throw Object.assign(new Error('工程正由另一个窗口写入，请稍后重试'), { code: 'project_busy' })
        await delay(25, undefined, { signal })
      }
    }
  } catch (error) {
    await retire(pending, join(pending, token))
    throw error
  }
  const entry = { active: true }
  try {
    const next = new Map(current)
    next.set(key, entry)
    return await held.run(next, action)
  } finally {
    entry.active = false
    await retire(directory, join(directory, token))
  }
}
