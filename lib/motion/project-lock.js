// 同一文档的工程读写共享一串 Promise 锁，避免入口、导入、AI 编辑和领域工具互相覆盖。
const locks = new Map()

export async function withCanvasProjectLock(key, task) {
  const previous = locks.get(key) || Promise.resolve()
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const tail = previous.then(() => gate)
  locks.set(key, tail)
  await previous
  try {
    return await task()
  } finally {
    release()
    if (locks.get(key) === tail) locks.delete(key)
  }
}
