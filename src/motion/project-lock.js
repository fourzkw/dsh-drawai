// 同一文档的工程读写共享一串 Promise 锁，避免入口、导入、AI 编辑和领域工具互相覆盖。
import { withFileLease } from './file-lease.js'
const locks = new Map()

export async function withCanvasProjectLock(key, task) {
  // A managed project passes a capability, never a user-provided path. Verify
  // it again after waiting: session permissions may have changed in the queue.
  const capability = key?.lease ? key : null
  if (capability) key = capability.key
  const previous = locks.get(key) || Promise.resolve()
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const tail = previous.then(() => gate)
  locks.set(key, tail)
  await previous
  try {
    if (!capability) return await task()
    return await withFileLease(capability.lease, () => {
      capability.verify()
      return task()
    })
  } finally {
    release()
    if (locks.get(key) === tail) locks.delete(key)
  }
}
