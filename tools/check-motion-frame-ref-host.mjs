// Exercise the registered tool, persisted timeline, revision lock and history.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { createMotionRuntime, registerMotionTools } from '../src/host-motion-tools.js'
import { ensureCanvasProject } from '../src/motion/canvas-project.js'
import { createFrameRef, serializeFrameRef } from '../src/motion/frame-ref.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { timelineRevision } from '../src/motion/timeline.js'

mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp', 'frame-ref-host-'))
const projectId = 'frame-ref-host'
let readOnly = false
const tools = new Map()
registerMotionTools({
  register: tool => tools.set(tool.name, tool),
  motionScope: () => ({ scope: { sessionId: 'local' }, loaded: { exists: true, projectId } }),
  canvasProjectFor: () => ({ dir, projectId, lockKey: dir }),
  policyFor: () => ({ mode: readOnly ? 'read-only' : 'workspace-write' }),
  getAttachments: () => undefined,
  runtime: createMotionRuntime({}),
})
const edit = async args => JSON.parse((await tools.get('motion_edit').execute(args, {})).details)
const revision = () => timelineRevision(readTimeline(dir))
const opacity = (frame, value) => ({ frame, property: 'opacity', value, easing: 'linear' })
const clipAt = () => readTimeline(dir).tracks[0].clips[0]

try {
  await ensureCanvasProject(dir, { projectId })
  writeTimeline(dir, {
    version: 2, width: 1280, height: 720, fps: 30, durationInFrames: 90,
    shots: [{
      id: 'image', recipeId: 'image', file: 'chart.svg', sourceDurationFrames: 60,
      elements: [{ id: 'title', type: 'text' }, { id: 'bar', type: 'group' }],
    }],
    tracks: [{ id: 'main', role: 'main', clips: [{
      id: 'target', shotId: 'image', startFrame: 30, durationFrames: 60,
      keyframes: [opacity(12, 1)],
      elementKeyframes: { title: [opacity(0, 0), opacity(12, .5), opacity(40, 1)], bar: [opacity(12, .25)] },
    }] }],
    audio: [], subtitles: [{ id: 'caption', text: '标题', startFrame: 35, endFrame: 55 }],
  })
  const timeline = readTimeline(dir)
  const original = clipAt()
  const ref = createFrameRef({ clipId: 'target', elementId: 'title', globalFrame: 42, cueId: 'caption' },
    { timeline, projectId, currentRevision: revision() })
  const query = { action: 'query', frameRef: serializeFrameRef(ref) }
  const keyframe = { property: 'opacity', value: .8, easing: 'spring' }
  const apply = { action: 'apply', frameRef: ref, keyframe }
  const view = await edit(query)
  assert.deepEqual(view.frameRef, ref)
  assert.equal(view.select, 'clips')
  assert.deepEqual(view.range, { startFrame: 42, endFrame: 43 })
  assert.equal(view.items[0].id, 'target')
  assert.equal((await edit({ ...query, query: { select: 'subtitles' } })).items[0].id, 'caption')
  assert.equal((await edit({ ...query, select: 'elements' })).items[0].id, 'title')
  const initial = await edit({ ...query, select: 'keyframes' })
  assert.deepEqual(initial.items.map(k => [k.elementId, k.localFrame, k.value]), [['title', 12, .5]])

  for (const args of [
    { ...query, ids: ['other'] }, { ...query, range: { startFrame: 0, endFrame: 10 } },
    { ...query, query: { ids: [] } }, { ...query, query: { range: {} } }, { ...query, select: 'history' },
    { action: 'query', query: { frameRef: ref } }, { ...query, keyframe },
    { ...apply, operations: [] }, { ...apply, query: {} }, { ...apply, codeRepairs: [] },
    { ...apply, keyframe: { ...keyframe, frame: 10 } }, { ...apply, keyframe: { ...keyframe, elementId: 'bar' } },
    { ...apply, keyframe: undefined }, { ...apply, frameRef: undefined }, { ...apply, action: 'undo' },
    { ...apply, frameRef: { ...ref, revision: undefined }, baseRevision: ref.revision },
    { ...apply, frameRef: { ...ref, localFrame: 10 } }, { ...apply, frameRef: '{' },
  ]) await assert.rejects(edit(args), /frameRef|帧锚点|锚点|keyframe|localFrame/)
  await assert.rejects(edit({ ...apply, baseRevision: 'other' }), /revision conflict/)
  await assert.rejects(edit({ ...apply, frameRef: { ...ref, projectId: 'other' } }), { code: 'FRAME_REF_WRONG_PROJECT' })
  readOnly = true
  assert.equal((await edit(query)).total, 1)
  await assert.rejects(edit(apply), /只读/)
  readOnly = false
  const draft = await edit({ ...apply, dryRun: true })
  assert.ok(draft.dryRun)
  assert.equal(draft.transactionId, null)
  assert.equal(draft.frameRef.revision, ref.revision)
  assert.equal(revision(), ref.revision)
  assert.deepEqual(clipAt(), original)

  const result = await edit({ ...apply, frameRef: query.frameRef })
  assert.equal(result.revision, revision())
  assert.equal(result.revision, draft.revision)
  assert.equal(result.frameRef.revision, result.revision)
  assert.ok(result.revisionChanged && result.transactionId)
  assert.deepEqual(result.applied.map(item => item.op), ['set_element_keyframes'])
  assert.deepEqual(clipAt().elementKeyframes.title, [opacity(0, 0), { frame: 12, ...keyframe }, opacity(40, 1)])
  assert.deepEqual(clipAt().elementKeyframes.bar, original.elementKeyframes.bar)
  assert.deepEqual(clipAt().keyframes, original.keyframes)
  await assert.rejects(edit(query), { code: 'FRAME_REF_STALE' })
  await assert.rejects(edit({ ...apply, baseRevision: result.revision }), { code: 'FRAME_REF_STALE' })
  assert.equal((await edit({ ...query, frameRef: result.frameRef, select: 'keyframes' })).items[0].value, .8)
  const undo = await edit({ action: 'undo', baseRevision: result.revision, transactionId: result.transactionId })
  assert.equal(undo.revision, ref.revision)
  assert.deepEqual(clipAt(), original)
  const clipRef = createFrameRef({ clipId: 'target', globalFrame: 42 }, { timeline, projectId, currentRevision: undo.revision })
  const clipEdit = await edit({ ...apply, baseRevision: undo.revision, frameRef: clipRef })
  assert.deepEqual(clipEdit.applied.map(item => item.op), ['set_keyframes'])
  assert.deepEqual(clipAt().keyframes, [{ frame: 12, ...keyframe }])
  assert.deepEqual(clipAt().elementKeyframes, original.elementKeyframes)
  // Both calls can validate the same reference before acquiring the project
  // lock. The second commit must still observe the first one's revision.
  const results = await Promise.allSettled([.1, .9].map(value => edit({
    ...apply, frameRef: clipEdit.frameRef, keyframe: { property: 'opacity', value },
  })))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.match(results.find(r => r.status === 'rejected').reason.message, /revision/)
  assert.equal(results.find(r => r.status === 'fulfilled').value.revision, revision())
  console.log('PASS motion_edit frame reference query, scoped keyframes, permissions, stale and foreign references, dry run, undo and concurrent edits')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
