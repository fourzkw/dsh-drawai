// Serialize writers from different local hosts. A lock is never stolen just
// because a render, a suspended laptop or a large copy took a long time.
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const held = new AsyncLocalStorage()

function reapAbandoned(directory) {
  try {
    const info = lstatSync(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('工程写入锁不是普通目录')
    const entries = readdirSync(directory)
    const owner = entries.length === 1 && /^(\d+)-[0-9a-f-]{36}$/.exec(entries[0])
    if (!owner) return
    try { process.kill(Number(owner[1]), 0) }
    catch (error) {
      if (error.code !== 'ESRCH') return
      // Only the contender which removed this exact UUID may retire the lock.
      unlinkSync(join(directory, entries[0]))
      rmdirSync(directory)
    }
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error
  }
}

export async function withFileLease(parent, action, { timeout = 15000, signal } = {}) {
  const directory = join(realpathSync(parent), '.drawai-write.lock')
  const key = process.platform === 'win32' ? directory.toLowerCase() : directory
  const current = held.getStore()
  if (current?.get(key)?.active) return action()
  const owner = join(directory, process.pid + '-' + randomUUID())
  const end = Date.now() + timeout
  for (;;) {
    signal?.throwIfAborted()
    try { mkdirSync(directory, { mode: 0o700 }); break }
    catch (error) {
      if (error.code !== 'EEXIST') throw error
      reapAbandoned(directory)
      if (Date.now() >= end) throw Object.assign(new Error('工程正由另一个窗口写入，请稍后重试'), { code: 'project_busy' })
      await delay(25, undefined, { signal })
    }
  }
  const entry = { active: true }
  try {
    writeFileSync(owner, '', { flag: 'wx', mode: 0o600 })
    const next = new Map(current)
    next.set(key, entry)
    try { return await held.run(next, action) }
    finally { entry.active = false; unlinkSync(owner) }
  } finally { rmdirSync(directory) }
}
