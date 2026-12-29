// Drive the registered tools through a real project and transaction log.
// Stop at backend selection so this test never requires FFmpeg or an asset download.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { createMotionRuntime, registerMotionTools } from '../src/host-motion-tools.js'
import { ensureCanvasProject } from '../src/motion/canvas-project.js'
import { readTimeline } from '../src/motion/project.js'
import { timelineRevision } from '../src/motion/timeline.js'
import { BIT_DEPTH_PIXEL_FORMAT, resolveRenderSettings } from '../src/motion/render-settings.js'

mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp', 'render-host-'))
const tools = new Map()
const projectId = 'render-host'
const runtime = createMotionRuntime({})
const stop = new Error('backend selected')
let request
runtime.prepareExportBackend = async (timeline, options) => {
  request = { ...options, settings: resolveRenderSettings(timeline, options.render) }
  throw stop
}
registerMotionTools({
  register: tool => tools.set(tool.name, tool),
  motionScope: () => ({ scope: { sessionId: 'a' }, loaded: { exists: true, projectId } }),
  canvasProjectFor: () => ({ dir, projectId, lockKey: dir }),
  policyFor: () => ({ mode: 'workspace-write' }),
  getAttachments: () => undefined,
  runtime,
})
const call = async (name, args) => JSON.parse((await tools.get(name).execute(args, {})).details)
const create = args => call('motion_project', { action: 'create', reveal: false, ...args })
const edit = (baseRevision, patch, dryRun = false) => call('motion_edit', {
  action: 'apply', baseRevision, dryRun, operations: [{ op: 'set_render_settings', patch }],
})
const render = args => call('motion_render', { action: 'start', ...args })
const revision = () => timelineRevision(readTimeline(dir))

try {
  await ensureCanvasProject(dir, { projectId })
  const spec = { width: 1280, height: 720, fps: 24, duration: 2 }
  const defaults = { width: 1920, height: 1080, fps: 60, codec: 'av1', crf: 55,
    audioBitrate: '320k', samples: 8, scale: 2, shutter: 0.8, sampleCaptions: true }
  const created = await create({ spec, render: defaults })
  assert.deepEqual(readTimeline(dir).render, defaults)
  assert.equal(created.timeline.fps, 24)
  assert.equal(created.timeline.durationInFrames, 48)
  assert.equal(revision(), created.revision)
  await assert.rejects(create({ render: { colorSpace: 'bt2020-10' } }), /colorSpace/)
  await assert.rejects(edit(created.revision, { width: 3840 }), /height/)
  const patch = { crf: 57, pixelFormat: BIT_DEPTH_PIXEL_FORMAT[10] }
  const draft = await edit(created.revision, patch, true)
  assert.notEqual(draft.revision, created.revision)
  assert.equal(revision(), created.revision)
  const saved = await edit(created.revision, patch)
  assert.equal(revision(), saved.revision)
  assert.equal(saved.revision, draft.revision)
  assert.ok(saved.transactionId)
  assert.equal(saved.affected.changed, true)
  assert.equal(saved.affected.timeRange, null)
  assert.deepEqual(saved.affected.render, [
    { id: 'crf', change: 'updated', before: 55, after: 57 },
    { id: 'pixelFormat', change: 'added', value: BIT_DEPTH_PIXEL_FORMAT[10] },
  ])
  assert.deepEqual(readTimeline(dir).render, { ...defaults, ...patch })
  assert.deepEqual(saved.timeline.render, { ...defaults, ...patch })
  assert.deepEqual((await call('motion_edit', { action: 'get' })).render, saved.timeline.render)
  await assert.rejects(create({ baseRevision: created.revision, render: { fps: 30 } }), /revision conflict/)

  await assert.rejects(render({ render: { codec: 'h264', crf: 57 } }), /crf/)
  await assert.rejects(render({ render: { colorSpace: 'bt2020-12' } }), /colorSpace/)
  const manual = { scale: 1, samples: 1, shutter: 0, sampleCaptions: false }
  const once = { width: null, height: null, fps: null, crf: 59, scale: 2, samples: 4, shutter: 0.2, sampleCaptions: true }
  await assert.rejects(render({ render: once, ...manual }), error => error === stop)
  assert.equal(request.operation, 'full')
  assert.deepEqual(request.render, { ...once, ...manual })
  for (const [key, value] of Object.entries({ ...manual, width: 1280, height: 720, fps: 24, crf: 59 })) {
    assert.equal(request.settings[key], value, key)
  }
  await assert.rejects(render({}), error => error === stop)
  assert.equal(request.render, undefined)
  assert.equal(request.settings.fps, 60)
  assert.equal(request.settings.crf, 57)
  assert.equal(revision(), saved.revision)

  const reset = await edit(saved.revision, { width: null, height: null, fps: null })
  assert.notEqual(reset.revision, saved.revision)
  assert.equal(reset.affected.changedCount, 3)
  for (const key of ['width', 'height', 'fps']) assert.ok(!(key in readTimeline(dir).render))
  const undo = await call('motion_edit', { action: 'undo', baseRevision: reset.revision })
  assert.equal(undo.revision, saved.revision)
  assert.deepEqual(readTimeline(dir).render, { ...defaults, ...patch })
  console.log('PASS motion project export defaults, edit history, validation and per-export overrides')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
