// Exercise the real disk lock across processes, not just the in-process queue.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { withFileLease } from '../lib/motion/file-lease.js'
import { commitTimeline } from '../lib/motion/timeline-commit.js'
import { readTimeline, writeTimeline } from '../lib/motion/timeline-store.js'
import { blankTimeline } from '../lib/motion/canvas-project.js'
import { timelineRevision } from '../lib/motion/timeline.js'
import { buildCanvas, parseCanvas } from '../lib/canvas-format.js'
import { inspectTransfer, publishProject } from '../lib/project-transfer.js'

const [role, dir] = process.argv.slice(2)
if (role === 'crash') {
  await withFileLease(dir, () => process.exit(29))
} else if (role === 'writer') {
  const version = timelineRevision(readTimeline(dir))
  process.send({ version })
  const [durationInFrames] = await once(process, 'message')
  const result = await commitTimeline(dir, {
    lockKey: { key: dir, lease: dirname(dir), verify() {} }, baseRevision: version,
    async mutate(current) { await delay(180); return { ...current, durationInFrames } },
  })
  process.send({ conflict: result.conflict })
  process.disconnect()
} else {
  mkdirSync('.tmp', { recursive: true })
  const root = mkdtempSync(resolve('.tmp', 'drawai-lock-'))
  try {
    const motion = join(root, 'motion')
    mkdirSync(motion)
    writeTimeline(motion, blankTimeline())
    const run = (role, dir) => fork(new URL(import.meta.url), [role, dir], { windowsHide: true })
    const child = run('crash', root)
    assert.equal((await once(child, 'exit'))[0], 29)
    assert.ok(existsSync(join(root, '.drawai-write.lock')))
    const writers = [run('writer', motion), run('writer', motion)]
    const exits = writers.map((c) => once(c, 'exit'))
    const versions = await Promise.all(writers.map((c) => once(c, 'message')))
    assert.equal(versions[0][0].version, versions[1][0].version)
    const results = Promise.all(writers.map((c) => once(c, 'message')))
    writers.forEach((c, i) => c.send(300 + i))
    const conflicts = (await results).map(([r]) => r.conflict)
    assert.equal(conflicts.filter(Boolean).length, 1)
    assert.equal(readTimeline(motion).durationInFrames, conflicts[0] ? 301 : 300)
    assert.deepEqual((await Promise.all(exits)).map(([code]) => code), [0, 0])
    assert.equal(existsSync(join(root, '.drawai-write.lock')), false)
    console.log('PASS 两个独立进程争写同一基础版本，只有一次成功，可回收崩溃进程的写锁')

    const text = buildCanvas({ nodes: [], edges: [] }, { format: 'drawai' }).text
    const id = parseCanvas(text).projectId
    const canvas = join(root, 'source.drawai')
    writeFileSync(canvas, text)
    writeFileSync(join(motion, 'scene-intro.tsx'), 'export default () => null')
    const source = { canvas, id, motion, root }
    const target = join(root, 'copy')
    const setup = { parent: root, title: '测试', destination: () => target, source, fork: true,
      expectedVersion: inspectTransfer(source).summary.version }
    const controller = new AbortController()
    let count = 0
    await assert.rejects(publishProject({ ...setup, signal: controller.signal, verify() {
      if (++count === 2) controller.abort()
    } }), /aborted/)
    await assert.rejects(publishProject({ ...setup, beforePublish() { throw Object.assign(new Error('模拟磁盘不足'), { code: 'ENOSPC' }) } }), /磁盘不足/)
    assert.equal(existsSync(target), false)
    assert.equal(readFileSync(canvas, 'utf8'), text)
    assert.ok(!readdirSync(root).some((entry) => entry.startsWith('.stage-')))
    await publishProject(setup)
    assert.equal(timelineRevision(readTimeline(join(target, 'motion'))), timelineRevision(readTimeline(motion)))
    console.log('PASS 中断复制、发布前磁盘不足均不切换主位置，保留原件并能重新导入')
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 3 }) }
}
