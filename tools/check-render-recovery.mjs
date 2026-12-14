import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RenderJobs, jobFilmPath } from '../src/motion/jobs.js'

const { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } = fs
const childMode = process.argv[2] === '--owner'

if (childMode) {
  const dir = process.argv[3]
  const manager = new RenderJobs()
  try {
    const job = await manager.create({ dir, kind: 'film' })
    const output = jobFilmPath(dir, job.id)
    mkdirSync(join(dir, '.out', 'jobs', job.id), { recursive: true })
    writeFileSync(output, 'incomplete')
    manager.update(job, { output, outputOwned: true, timelineRevision: 'test-rev' })
    manager.attach(job, { promise: new Promise(() => {}), cancel() {}, output, backend: 'drawai' })
    process.send({ id: job.id })
    process.on('message', (message) => { if (message === 'exit') process.exit(42) })
    process.on('disconnect', () => process.exit(43))
  } catch (error) {
    process.send({ code: error.code || error.message })
    process.disconnect()
  }
} else {
  mkdirSync('.tmp', { recursive: true })
  const root = mkdtempSync(resolve('.tmp', 'render-recovery-'))
  const others = []
  const manager = new RenderJobs()
  const film = (dir) => manager.create({ dir, kind: 'film' })
  const spawn = () => {
    const child = fork(fileURLToPath(import.meta.url), ['--owner', root], { windowsHide: true })
    others.push(child)
    return once(child, 'message', { signal: AbortSignal.timeout(20000) }).then(([msg]) => ({ ...msg, child }))
  }
  try {
    const first = await film(root)
    const output = jobFilmPath(root, first.id)
    mkdirSync(join(root, '.out', 'jobs', first.id), { recursive: true })
    writeFileSync(output, 'delivered')
    manager.attach(first, { output, promise: Promise.resolve({ frames: 60 }) })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(first.status, 'done')
    assert.equal(manager.cancel(first.id), false, '已完成的任务不能被取消')
    const results = await Promise.all([spawn(), spawn()])
    assert.equal(results.filter((row) => row.code === 'render_busy').length, 1)
    const owner = results.find((row) => row.id)
    assert.equal(manager.list(root).find((job) => job.id === owner.id).status, 'running')
    await assert.rejects(film(root), { code: 'render_busy' })
    assert.equal(manager.cancel(owner.id), false, '不能取消其他进程的任务')
    const exited = once(owner.child, 'exit')
    owner.child.send('exit')
    assert.equal((await exited)[0], 42)
    const old = new RenderJobs().list(root).find((job) => job.id === owner.id)
    assert.equal(old.status, 'interrupted')
    assert.equal(old.output, null)
    assert.equal(old.outputOwned, false)
    const retry = await film(root)
    assert.notEqual(retry.id, owner.id)
    const late = deferred()
    let released = 0
    manager.attach(retry, { promise: late.promise, cancel() { released++ }, output: jobFilmPath(root, retry.id) })
    assert.ok(manager.cancel(retry.id))
    late.resolve({ frames: 100 })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(released, 1)
    assert.equal(new RenderJobs().list(root).find((job) => job.id === retry.id).status, 'canceled')
    assert.equal(readFileSync(output, 'utf8'), 'delivered')
    console.log('PASS 双进程竞争仅启动一次，异常退出后可重试，取消后的迟到结果无效，旧成片完整')

    const broken = await film(root)
    const history = manager.file(root)
    const before = readFileSync(history, 'utf8')
    const rename = fs.renameSync
    try {
      fs.renameSync = (from, to) => {
        if (to === history) throw Object.assign(Error('disk full'), { code: 'ENOSPC' })
        return rename(from, to)
      }
      syncBuiltinESMExports()
      manager.update(broken, { status: 'failed', error: 'disk full' })
    } finally { fs.renameSync = rename; syncBuiltinESMExports() }
    assert.match(broken.historyWarning, /记录写入失败/)
    assert.equal(readFileSync(history, 'utf8'), before)
    assert.equal(new RenderJobs().list(root).find((job) => job.id === broken.id).status, 'interrupted')
    const next = await film(root)
    assert.ok(manager.cancel(next.id))
    assert.ok(!readdirSync(join(root, '.out')).some((v) => /\.(active|tmp)$/.test(v)))
    const damaged = join(root, 'damaged')
    mkdirSync(join(damaged, '.out'), { recursive: true })
    writeFileSync(manager.file(damaged), '[{"unfinished":')
    const after = await film(damaged)
    assert.ok(manager.cancel(after.id))
    const kept = readdirSync(join(damaged, '.out')).find((v) => v.startsWith('jobs.invalid-'))
    assert.equal(readFileSync(join(damaged, '.out', kept), 'utf8'), '[{"unfinished":')
    assert.ok(existsSync(output))
    console.log('PASS 故障写入不破坏上次记录，损坏的旧任务表原样保留')
  } finally {
    for (const child of others) if (child.exitCode === null && child.connected) child.disconnect()
    rmSync(root, { recursive: true, force: true, maxRetries: 8 })
  }
}

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}
