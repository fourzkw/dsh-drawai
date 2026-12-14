import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { projectHost } from './project-test-host.mjs'
import { blankTimeline } from '../lib/motion/canvas-project.js'
import { writeTimeline } from '../lib/motion/timeline-store.js'

mkdirSync('.tmp', { recursive: true })
const base = mkdtempSync(resolve('.tmp', 'versions-'))
let host = projectHost(base)
async function ok(call) {
  const { payload } = await call
  assert.equal(payload.ok, true, payload.error)
  return payload
}
async function blocked(call, pattern) {
  const { payload } = await call
  assert.equal(payload.ok, false)
  assert.match(payload.error, pattern)
}
try {
  host.connect('a')
  const { ticket } = await ok(host.post('a', 'project-list'))
  const { path, id } = await ok(host.post('a', 'project-create', { ticket, title: '拾音' }))
  let canvas = await ok(host.post('a', 'read', { path }))
  const motion = join(dirname(path), 'motion')
  const media = join(path + '.media', 'clip-1')
  mkdirSync(media, { recursive: true })
  const clip = join(media, 'source.mp4')
  writeFileSync(clip, 'clip')
  writeFileSync(join(media, 'manifest.json'), JSON.stringify({ source: 'source.mp4' }))
  canvas.doc.nodes.push({ id: 'media', label: '收音机', x: 10, y: 20, w: 180, h: 80, data: { mediaClip: 'clip-1' } })
  const update = () => ok(host.post('a', undefined, { path, revision: canvas.revision, doc: canvas.doc }))
  await update()
  canvas = await ok(host.post('a', 'read', { path }))
  const mediaRevision = canvas.revision
  canvas.doc.nodes = []
  await update()
  const scene = join(motion, 'scene-intro.tsx')
  writeFileSync(scene, 'export default () => null')
  writeTimeline(motion, { ...blankTimeline(), durationInFrames: 123,
    shots: [{ id: 'intro', recipeId: 'scene', file: 'scene-intro.tsx', sourceDurationFrames: 36 }] })
  const workbench = async (session) => {
    const { url } = await ok(host.post(session, 'workbench-session', { path }))
    const token = new URL(url, 'http://localhost').searchParams.get('token')
    return (action, args) => host.workbench(token, action, args)
  }
  const a = await workbench('a')
  const start = await ok(a('reload'))
  await ok(a('save', { baseRevision: start.revision, timeline: { ...start.timeline, durationInFrames: 312 } }))
  await ok(host.post('a', 'media-cleanup', { path, doc: canvas.doc }))
  assert.ok(existsSync(clip), '媒体清理必须保护历史引用')
  host.dispose()
  host = projectHost(base)
  host.connect('b')
  const opts = { ticket: (await ok(host.post('b', 'project-list'))).ticket, path, id }
  const history = () => ok(host.post('b', 'project-history', opts))
  await blocked(host.post('b', 'project-history', opts), /授权|访问/)
  await ok(host.post('b', 'project-open', opts))
  const b = await workbench('b')
  const h = await history()
  assert.equal(h.items.length, 3)
  const mediaVersion = h.items.find((item) => item.revision === mediaRevision)
  const intro = h.items.find((item) => item.kind === 'timeline')
  assert.equal(intro.revision, start.revision)
  const restore = ({ kind, key }, baseRevision = h.revisions[kind]) =>
    host.post('b', 'project-restore', { ...opts, kind, key, baseRevision })
  await blocked(restore({ ...mediaVersion, key: '../' + mediaVersion.key }), /损坏/)
  await blocked(restore(mediaVersion, 'stale'), /画布已变化/)
  await blocked(restore(intro, 'stale'), /时间线已变化/)
  writeFileSync(clip, 'changed')
  await blocked(restore(mediaVersion), /素材/)
  writeFileSync(clip, 'clip')
  writeFileSync(scene, 'changed code')
  await blocked(restore(intro), /源码/)
  writeFileSync(scene, 'export default () => null')
  assert.equal((await ok(restore(mediaVersion))).revision, mediaRevision)
  assert.equal((await ok(b('reload'))).timeline.durationInFrames, 312)
  assert.equal((await ok(restore(intro))).revision, start.revision)
  assert.equal((await ok(b('reload'))).timeline.durationInFrames, 123)
  assert.equal((await ok(host.post('b', 'read', { path }))).doc.nodes[0].label, '收音机')
  const h2 = await history()
  assert.equal(h2.items.length, 5)
  const prior = h2.items.find((v) => v.revision === h.revisions.canvas)
  await ok(restore(prior, h2.revisions.canvas))
  const before = readFileSync(path)
  writeFileSync(join(dirname(path), 'history', 'canvas', mediaVersion.key + '.dv'), 'bad')
  await blocked(restore(mediaVersion), /损坏/)
  assert.deepEqual(readFileSync(path), before)
  assert.ok((await history()).items.some((item) => item.damaged))
  for (let i = 0; i < 42; i++) {
    canvas = await ok(host.post('b', 'read', { path }))
    canvas.doc.nodes = [{ id: 'marker', label: String(i), x: 0, y: 0, w: 40, h: 32 }]
    await ok(host.post('b', undefined, { path, doc: canvas.doc, revision: canvas.revision }))
  }
  assert.equal((await history()).items.filter((item) => item.kind === 'canvas').length, 40)
  console.log('PASS 重启后恢复画布和时间线、版本轮换、媒体保护、失效依赖与错误恢复测试')
} finally {
  host.dispose()
  rmSync(base, { recursive: true, force: true, maxRetries: 3 })
}
