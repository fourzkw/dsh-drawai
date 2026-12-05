// S3 AI 操作闭环：范围查询、事务回执、持久撤销/重做与渲染/QA 观察。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { apply } from '../lib/index.js'
import { buildCanvas } from '../src/canvas-format.js'
import { writeTimeline } from '../src/motion/project.js'
import { canvasProjectDir } from '../src/motion/canvas-project.js'
import { diffTimelines, queryTimeline } from '../src/motion/operation-loop.js'
import { commitTimeline } from '../src/motion/timeline-commit.js'
import { timelineRevision } from '../src/motion/timeline.js'
import { qaDir } from '../src/motion/qa.js'

const root = mkdtempSync(join(tmpdir(), 'drawai-motion-operation-loop-'))
const assetRoot = join(root, 'runtime-assets')
mkdirSync(join(assetRoot, 'fonts'), { recursive: true })
mkdirSync(join(assetRoot, 'media-library'), { recursive: true })
process.env.DRAWAI_ASSETS_DIR = assetRoot

const canvasPath = join(root, 'operation.drawai')
const canvasText = buildCanvas({
  meta: {}, nodes: [], edges: [], layers: [{ id: '1' }],
}, { format: 'drawai', name: 'AI 操作闭环' }).text
writeFileSync(canvasPath, canvasText, 'utf8')
const documentId = JSON.parse(canvasText).id

const routes = []
const tools = []
const session = { header: { cwd: root }, requestHeader: () => ({ config: {} }) }
let readOnly = false
const ctx = {
  tools: { register(tool) { tools.push(tool); return () => {} } },
  webServer: { register(route) { routes.push(route); return () => {} } },
  fs: {
    resolve: async (path, options) => typeof path === 'object' ? path : { path: resolve(options?.cwd || root, path) },
    processPath: (target) => typeof target === 'string' ? target : target.path,
    contains: (base, target) => {
      const rel = relative(base.path, target.path)
      return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../')
    },
    stat: async (target) => existsSync(target.path) ? { size: readFileSync(target.path).length } : undefined,
    readText: async (target) => readFileSync(target.path, 'utf8'),
    writeText: async (target, text) => writeFileSync(target.path, text),
  },
  sessions: { get: (id) => id === 's' ? session : undefined },
  sandboxPolicy: { resolve: () => ({ mode: readOnly ? 'read-only' : 'workspace-write', workspaceRoot: root }) },
  effect(fn) { return fn() },
  get() { return undefined },
}
apply(ctx)

const editTool = tools.find((tool) => tool.name === 'motion_edit')
const projectTool = tools.find((tool) => tool.name === 'motion_project')
assert.ok(editTool && projectTool)
const exec = { agent: { id: 's' } }
const edit = (args) => editTool.execute({ path: 'operation.drawai', ...args }, exec)
const detailsOf = (result) => JSON.parse(result.details)

function fixture() {
  return {
    version: 2,
    width: 1280,
    height: 720,
    fps: 30,
    durationInFrames: 180,
    shots: [
      { id: 'scene-a', name: '开场', recipeId: 'scene', file: 'scene-0.tsx', sourceDurationFrames: 90 },
      { id: 'scene-b', name: '解释', recipeId: 'scene', file: 'scene-1.tsx', sourceDurationFrames: 90 },
      { id: 'still', name: '图表', recipeId: 'image', kind: 'image', file: 'still.svg', sourceDurationFrames: 1 },
    ],
    tracks: [
      {
        id: 'main', name: '主镜头', kind: 'video', role: 'main',
        clips: [
          { id: 'main-a', shotId: 'scene-a', startFrame: 0, durationFrames: 90, inOffset: 0, opacity: 1 },
          { id: 'main-b', shotId: 'scene-b', startFrame: 90, durationFrames: 90, inOffset: 0, opacity: 1 },
        ],
      },
      {
        id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay',
        clips: [{ id: 'overlay-a', shotId: 'still', startFrame: 30, durationFrames: 60, inOffset: 0, opacity: 0.8 }],
      },
    ],
    audio: [{ id: 'bgm', file: 'bgm.wav', role: 'bgm', from: 0, durationInFrames: 180, gainDb: -10, duck: true }],
    subtitles: [{ startFrame: 10, endFrame: 50, text: '第一句', shot: 'scene-a' }],
  }
}

try {
  await projectTool.execute({ action: 'open', path: 'operation.drawai' }, exec)
  const dir = canvasProjectDir(root, documentId)
  const timelineFile = join(dir, 'timeline.json')
  const seeded = writeTimeline(dir, fixture())
  let revision = timelineRevision(seeded)

  const range = queryTimeline(seeded, {
    select: 'clips', range: { startFrame: 30, endFrame: 70 }, limit: 20,
  })
  assert.equal(range.total, 2)
  assert.deepEqual(range.items.map((item) => item.id).sort(), ['main-a', 'overlay-a'])
  assert.equal(range.project.counts.assets, 3)

  const paged = queryTimeline(seeded, { select: 'assets', limit: 1 })
  assert.equal(paged.total, 3)
  assert.equal(paged.items.length, 1)
  assert.match(paged.nextCursor, /^offset:/)
  const secondPage = queryTimeline(seeded, { select: 'assets', limit: 1, cursor: paged.nextCursor })
  assert.notEqual(secondPage.items[0].id, paged.items[0].id)

  const byId = queryTimeline(seeded, { select: 'assets', ids: ['still'] })
  assert.equal(byId.total, 1)
  assert.equal(byId.items[0].usageCount, 1)
  assert.deepEqual(byId.items[0].range, { startFrame: 30, endFrame: 90 })
  assert.throws(() => queryTimeline(seeded, { select: 'clips', range: { startFrame: 20, endFrame: 10 } }), /endFrame/)
  assert.throws(() => queryTimeline(seeded, { select: 'teleport' }), /不支持/)

  const read = detailsOf(await edit({ action: 'get' }))
  revision = read.revision
  assert.equal(read.clipCount, 3)

  const query = detailsOf(await edit({
    action: 'query', query: { select: 'clips', range: { startFrame: 90, endFrame: 180 } },
  }))
  assert.equal(query.total, 1)
  assert.equal(query.items[0].id, 'main-b')
  assert.equal(query.revision, revision)

  const dry = detailsOf(await edit({
    action: 'apply', baseRevision: revision, dryRun: true, description: '试运行',
    operations: [
      { op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.4 } },
      { op: 'set_keyframes', clipId: 'main-a', keyframes: [
        { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
        { frame: 30, property: 'opacity', value: 1, easing: 'easeOut' },
      ] },
    ],
  }))
  assert.equal(dry.success, true)
  assert.equal(dry.transactionId, null)
  assert.deepEqual(dry.affected.clips.map((item) => item.id), ['main-a'])
  assert.deepEqual(dry.affected.timeRange, { startFrame: 0, endFrame: 90 })
  assert.equal(detailsOf(await edit({ action: 'history' })).transactions.length, 0)
  assert.equal(timelineRevision(readTimeline(timelineFile)), revision)

  const first = detailsOf(await edit({
    action: 'apply', baseRevision: revision, description: '第一轮：开场淡入',
    operations: [
      { op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.4 } },
      { op: 'set_keyframes', clipId: 'main-a', keyframes: [
        { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
        { frame: 30, property: 'opacity', value: 1, easing: 'easeOut' },
      ] },
    ],
  }))
  assert.equal(first.success, true)
  assert.ok(first.transactionId)
  assert.deepEqual(first.affected.clips[0].before.opacity, 1)
  assert.deepEqual(first.affected.clips[0].after.opacity, 0.4)
  const firstRevision = first.revision
  revision = firstRevision
  let disk = readFileSync(timelineFile, 'utf8')
  assert.match(disk, /main-a/)

  const historyOne = detailsOf(await edit({ action: 'history' }))
  assert.equal(historyOne.transactions.length, 1)
  assert.equal(historyOne.undoable, first.transactionId)
  assert.equal(historyOne.transactions[0].description, '第一轮：开场淡入')
  assert.equal(historyOne.transactions[0].affected.clips.length, 1)

  const undo = detailsOf(await edit({ action: 'undo', baseRevision: revision, transactionId: first.transactionId }))
  assert.equal(undo.success, true)
  assert.equal(undo.transactionId, first.transactionId)
  assert.ok(undo.revision)
  const afterUndo = detailsOf(await edit({ action: 'get', includeTimeline: true }))
  assert.equal(afterUndo.timeline.tracks[0].clips[0].opacity, 1)
  assert.equal(afterUndo.timeline.tracks[0].clips[0].keyframes, undefined)
  revision = undo.revision
  const historyUndone = detailsOf(await edit({ action: 'history' }))
  assert.equal(historyUndone.undoable, null)
  assert.equal(historyUndone.redoable, first.transactionId)

  const redo = detailsOf(await edit({ action: 'redo', baseRevision: revision, transactionId: first.transactionId }))
  assert.equal(redo.success, true)
  assert.equal(redo.revision, firstRevision)
  revision = redo.revision
  const afterRedo = detailsOf(await edit({ action: 'get', includeTimeline: true }))
  assert.equal(afterRedo.timeline.tracks[0].clips[0].opacity, 0.4)
  assert.equal(afterRedo.timeline.tracks[0].clips[0].keyframes.length, 2)

  const beforeInvalid = readFileSync(timelineFile)
  await assert.rejects(edit({
    action: 'apply', baseRevision: revision,
    operations: [
      { op: 'update_clip', clipId: 'main-b', patch: { opacity: 0.2 } },
      { op: 'split_clip', clipId: 'missing', frame: 10 },
    ],
  }), /找不到片段/)
  assert.ok(readFileSync(timelineFile).equals(beforeInvalid), '失败批次不能写盘')
  assert.equal(detailsOf(await edit({ action: 'history' })).transactions.length, 1, '失败批次不能写入历史')

  const second = detailsOf(await edit({
    action: 'apply', baseRevision: revision, description: '第二轮：第二镜降透明度',
    operations: [{ op: 'update_clip', clipId: 'main-b', patch: { opacity: 0.7 } }],
  }))
  revision = second.revision
  assert.equal(detailsOf(await edit({ action: 'history' })).transactions.length, 2)
  const undoSecond = detailsOf(await edit({ action: 'undo', baseRevision: revision }))
  assert.equal(undoSecond.revision, firstRevision)
  revision = undoSecond.revision
  const redoSecond = detailsOf(await edit({ action: 'redo', baseRevision: revision }))
  assert.equal(redoSecond.revision, second.revision)
  revision = redoSecond.revision

  const manual = await commitTimeline(dir, {
    baseRevision: revision,
    operations: [{ op: 'update_clip', clipId: 'overlay-a', patch: { opacity: 0.3 } }],
  })
  assert.equal(manual.conflict, false)
  const manualDisk = readFileSync(timelineFile)
  await assert.rejects(edit({ action: 'undo', baseRevision: manual.revision }), /没有可撤销|不是当前 revision/)
  assert.ok(readFileSync(timelineFile).equals(manualDisk), '过期事务不能覆盖人工新修改')

  mkdirSync(join(dir, '.out'), { recursive: true })
  writeFileSync(join(dir, '.out', 'jobs.json'), JSON.stringify([{
    id: 'job-ai-preview', kind: 'pilot', dir, status: 'done', phase: 'done', progress: 1,
    createdAt: new Date().toISOString(), endedAt: new Date().toISOString(), output: join(dir, '.out', 'jobs', 'job-ai-preview', 'pilot.mp4'),
    timelineRevision: revision,
  }], null, 2))
  const renderQuery = detailsOf(await edit({ action: 'query', query: { select: 'render' } }))
  assert.equal(renderQuery.total, 1)
  assert.equal(renderQuery.items[0].id, 'job-ai-preview')
  assert.equal(renderQuery.items[0].status, 'done')

  mkdirSync(qaDir(dir), { recursive: true })
  writeFileSync(join(qaDir(dir), 'report.json'), JSON.stringify({
    verdict: 'warn', summary: { fail: 0, warn: 1, pass: 2 }, checks: [{ level: 'warn', id: 'freeze', message: '静止', detail: 'overlay-a' }],
  }, null, 2))
  const qaQuery = detailsOf(await edit({ action: 'query', query: { select: 'qa' } }))
  assert.equal(qaQuery.total, 1)
  assert.equal(qaQuery.items[0].verdict, 'warn')

  const changed = diffTimelines(seeded, {
    ...seeded,
    tracks: seeded.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => clip.id === 'main-a' ? { ...clip, startFrame: 5 } : clip),
    })),
  })
  assert.equal(changed.changed, true)
  assert.equal(changed.clips[0].id, 'main-a')
  assert.deepEqual(changed.timeRange, { startFrame: 0, endFrame: 185 })

  readOnly = true
  await assert.rejects(edit({ action: 'undo', baseRevision: manual.revision }), /只读/)
  readOnly = false

  console.log('Motion operation loop checks passed: scoped queries, transaction receipts, persistent undo/redo, stale-write protection, render and QA observation')
} finally {
  rmSync(root, { recursive: true, force: true })
}

function readTimeline(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}
