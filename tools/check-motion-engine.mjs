import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { timelineRevision, normalizeTimeline, workbenchPlanOf } from '../src/motion/timeline.js'
import { buildComposition, readTimeline, writeTimeline } from '../src/motion/project.js'
import { createSeekScheduler, fitViewport, transformCommand } from '../src/motion/playback.js'
import { buildRenderGraph, evaluateFrame } from '../src/motion/render-graph.js'
import { cacheSignature, cacheWindow, rangeBudgetBytes } from '../src/motion/cache-window.js'
import { cachePreviewRange } from '../src/motion/preview-cache.js'
import { workbenchBundleKey } from '../src/motion/workbench.js'
import { cueGain, duckWindows } from '../src/motion/audio-plan.js'
import { supportsMediaPlan } from '../src/motion/media-engine.js'
import { supportsDirectExport } from '../src/motion/ffmpeg-export.js'
import { RENDER_DEFAULTS } from '../src/motion/render-settings.js'
import { prepareMotionProject } from '../src/motion-project.js'
import { jianyingNeedsRender } from '../src/motion/jianying-export.js'
import { generateSource } from '../src/motion/generate-source.mjs'
import { sourceFiles, renderHyperframes } from '../src/motion/adapters/hyperframes.mjs'
import { videoNeedsPreview } from '../src/motion/preview-media.js'

const mutate = (timeline, ...commands) => applyTimelineCommands(timeline, commands).timeline
const base = normalizeTimeline({
  version: 2, width: 640, height: 360, fps: 30, durationInFrames: 180,
  shots: ['a','b','c'].map((id) => ({ id, recipeId: id === 'c' ? 'scene' : 'video',
    file: id === 'c' ? 'scene-c.tsx' : id + '.mp4', sourceDurationFrames: 90 })),
  tracks: [{ id: 'main', role: 'main', clips: [] }],
})
const arranged = mutate(base, { op: 'arrange_sources', shotIds: ['a','b'], idPrefix: 'pair' })
const plan = workbenchPlanOf(arranged)
assert.deepEqual(plan.shots.map((s) => [s.id, s.sourceId, s.startFrame]), [['pair-0','a',0], ['pair-1','b',90]])
assert.equal(base.tracks[0].clips.length, 0)
assert.throws(() => mutate(base, { op: 'arrange_sources', shotIds: ['a','missing'] }), /找不到素材/)
assert.throws(() => mutate(base, { op: 'update_track', trackId: 'main', patch: { locked: true } },
  { op: 'arrange_sources', shotIds: ['a'] }), /锁定/)
assert.equal(supportsMediaPlan(plan), true)
assert.equal(supportsDirectExport(plan, RENDER_DEFAULTS), true)
assert.equal(supportsDirectExport(plan, { ...RENDER_DEFAULTS, pixelFormat: 'yuv444p' }), false)
assert.equal(supportsDirectExport({ ...plan, audio: [{}] }, RENDER_DEFAULTS), false)
assert.equal(supportsMediaPlan({ ...plan, transitions: [{}] }), false)
assert.equal(supportsMediaPlan({ ...plan, previewSegments: [{}] }), false)
assert.equal(supportsMediaPlan({ ...plan, subtitles: [{}] }), false)

const changeVideo = (patch) => mutate(arranged, { op: 'update_clip', clipId: 'pair-0', patch })
const appearance = { mask: 'circle', crop: [5, 10, 5, 10], effect: 'grayscale', blendMode: 'screen' }
const fast = changeVideo({ speed: 2, appearance })
const fastPlan = workbenchPlanOf(fast)
assert.equal(fastPlan.shots[0].durationFrames, 45)
assert.equal(fastPlan.shots[1].startFrame, 45)
assert.equal(fastPlan.durationFrames, 135)
assert.deepEqual(fastPlan.shots[0].appearance, appearance)
assert.equal(supportsMediaPlan(fastPlan), true)
assert.equal(supportsDirectExport(fastPlan, RENDER_DEFAULTS), false)
const splitVideo = (timeline, frame) => mutate(timeline, { op: 'split_clip', clipId: 'pair-0', frame })
const splitFast = splitVideo(fast, 10)
assert.equal(splitFast.tracks[0].clips[1].inOffset, 20)
assert.equal(evaluateFrame(buildRenderGraph(workbenchPlanOf(splitFast)), 11).layers[0].state.sourceFrame, 22)
const slow = splitVideo(changeVideo({ speed: 0.5 }), 15)
assert.equal(slow.tracks[0].clips[1].inOffset, 7.5)
assert.equal(evaluateFrame(buildRenderGraph(workbenchPlanOf(slow)), 16).layers[0].state.sourceFrame, 8)
assert.equal(supportsMediaPlan(workbenchPlanOf(slow)), true)
assert.throws(() => changeVideo({ speed: -1 }), /倍速/)
assert.throws(() => changeVideo({ appearance: { crop: [0, 30, 10, 70] } }), /裁剪/)
assert.throws(() => changeVideo({ appearance: { mask: 'arbitrary' } }), /画面属性/)

const queue = new Map(), sent = [], shown = []
let uid = 0
const schedule = createSeekScheduler({
  player: () => ({ pause: () => sent.push('pause'), seekTo: (n) => sent.push(n) }),
  display: (n) => shown.push(n), request: (f) => { queue.set(++uid, f); return uid }, cancel: (n) => queue.delete(n),
})
for (const frame of [12, 19, 24]) schedule.move(frame)
assert.equal(queue.size, 1)
assert.equal(schedule.accepts(19), false)
queue.get(uid)()
queue.clear()
schedule.move(45)
schedule.settle(43)
assert.deepEqual(sent, ['pause', 24, 43])
assert.deepEqual(shown, [12, 19, 24, 45, 43])
assert.equal(queue.size, 0)
assert.deepEqual(fitViewport(500, 500, 1000, 500), { scale: .5, left: 0, top: 125 })

const anim = mutate(arranged, { op: 'set_keyframes', clipId: 'pair-0', keyframes: [
  { property: 'transform.x', frame: 0, value: 0 }, { property: 'transform.x', frame: 60, value: 60 }] })
const moved = mutate(anim, transformCommand(anim.tracks[0].clips[0], 30, { x: 15, y: 10 }))
const graph = buildRenderGraph(workbenchPlanOf(moved), true)
assert.equal(evaluateFrame(graph, 30).layers[0].state.transform.x, 15)
assert.equal(evaluateFrame(graph, 30).layers[0].state.transform.y, 10)
assert.equal(evaluateFrame(graph, 60).layers[0].state.transform.x, 60)
assert.equal(evaluateFrame(graph, 60).layers[1].prewarmFrame, 90)
assert.equal(evaluateFrame(graph, 90).layers[0].clip.id, 'pair-1')
assert.equal(supportsDirectExport(workbenchPlanOf(moved), RENDER_DEFAULTS), false)
// Extra decoder is reserved for a simultaneous cut in a playing preview.
const simultaneous = (active, later = 0) => ({ fps: 30, transitions: [], shots: [
  ...Array.from({ length: active }, (_, i) => ({ id: 'playing-' + i, startFrame: 0, durationFrames: 90 })),
  { id: 'primary', startFrame: 90, durationFrames: 90 },
  { id: 'secondary', startFrame: 90 + later, durationFrames: 90, trackRole: 'overlay' },
  { id: 'third', startFrame: 90 + later, durationFrames: 90, trackRole: 'overlay' },
].map((row) => ({ ...row, preview: true, recipeId: 'video' })) })
const primed = (plan, { preview = true, playing = true, frame = 80 } = {}) =>
  evaluateFrame(buildRenderGraph(plan, preview), frame, playing).layers
    .filter((v) => v.prewarmFrame != null).map((row) => row.clip.id)
assert.deepEqual(primed(simultaneous(2)), ['primary', 'secondary'])
assert.deepEqual(primed(simultaneous(3)), ['primary'])
assert.deepEqual(primed(simultaneous(2, 2)), ['primary'])
assert.deepEqual(primed(simultaneous(2), { playing: false }), ['primary'])
assert.deepEqual(primed(simultaneous(2), { preview: false }), [])
assert.deepEqual(primed(simultaneous(2), { frame: 90 }), [])
assert.deepEqual(primed(simultaneous(2), { frame: 59 }), [])
const cue = { from: 10, gainDb: 0, duck: true, fadeIn: 2, durationInFrames: 100 }
const windows = duckWindows([{ role: 'voice', from: 40, durationInFrames: 5 }])
assert.equal(cueGain(cue, 1, windows), .5)
assert.equal(cueGain(cue, 30, windows), Math.pow(10,-12/20))
assert.equal(cueGain(cue, 70, windows), 1)

const rangeA = cacheWindow(plan, 89), rangeB = cacheWindow(plan, 90)
assert.deepEqual(rangeA, { start: 0, end: 90 })
assert.throws(() => cacheWindow(plan, 180))
assert.notEqual(cacheSignature(plan, rangeA), cacheSignature(workbenchPlanOf(moved), rangeA))
assert.equal(cacheSignature(plan, rangeB), cacheSignature(workbenchPlanOf(moved), rangeB))
assert.equal(cacheSignature(plan, rangeA), cacheSignature({ ...plan, audio: [cue] }, rangeA))
const dissolve = mutate(arranged, { op: 'add_transition', type: 'crossfade', fromClipId: 'pair-0',
  toClipId: 'pair-1', durationFrames: 12 })
const blended = evaluateFrame(buildRenderGraph(workbenchPlanOf(dissolve)), 90)
assert.equal(blended.layers.length, 2)
assert.equal(blended.layers[0].state.sourceFrame, 89)
assert.equal(blended.layers[1].state.sourceFrame, 0)
assert.notEqual(cacheSignature(workbenchPlanOf(dissolve), rangeB), cacheSignature(plan, rangeB))

const nested = mutate(arranged,
  { op: 'insert_clip', role: 'overlay', startFrame: 20, durationFrames: 15, clipId: 'logo', shotId: 'c' },
  { op: 'capture_sequence', sourceId: 'intro', clipIds: ['pair-0', 'logo'] },
  { op: 'delete_clip', clipId: 'logo' },
  { op: 'replace_clip_asset', clipId: 'pair-0', shotId: 'intro' },
  { op: 'edit_sequence', sourceId: 'intro', operations: [{ op: 'update_clip', clipId: 'logo', patch: { opacity: .7 } }] })
assert.equal(workbenchPlanOf(nested).shots[0].childPlan.shots[1].opacity, .7)
assert.equal(supportsMediaPlan(workbenchPlanOf(nested)), true)
assert.equal(jianyingNeedsRender(nested), true)
assert.throws(() => mutate(nested, { op: 'delete_asset', sourceId: 'c' }), /子序列/)
assert.throws(() => mutate(nested, { op: 'edit_sequence', sourceId: 'intro',
  operations: [{ op: 'replace_clip_asset', clipId: 'pair-0', shotId: 'intro' }] }), /循环引用/)
const again = mutate(nested, { op: 'capture_sequence', sourceId: 'second', clipIds: ['pair-0', 'pair-1'] },
  { op: 'insert_clip', role: 'overlay', startFrame: 0, durationFrames: 10, inOffset: 7, clipId: 'overlay-a', shotId: 'second' })
assert.equal(workbenchPlanOf(again).shots.at(-1).childPlan.shots[0].childPlan.shots.length, 2)

const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'motion-engine-'))
try {
  mkdirSync(join(dir, 'assets'))
  for (const id of ['a', 'b']) writeFileSync(join(dir, 'assets', id + '.mp4'), 'unit fixture')
  writeFileSync(join(dir, 'scene-c.tsx'), 'import React from "react"; export default function Scene(){ return <div /> }')
  for (const version of [splitFast, slow]) {
    writeTimeline(dir, version)
    const saved = readTimeline(dir)
    assert.equal(timelineRevision(saved), timelineRevision(version))
    const shot = buildComposition(dir, saved).shots[1]
    assert.equal(shot.inOffset, version.tracks[0].clips[1].inOffset)
    assert.equal(shot.speed, version.tracks[0].clips[1].speed)
    assert.deepEqual(shot.appearance, version.tracks[0].clips[1].appearance)
  }
  writeTimeline(dir, nested)
  const restored = readTimeline(dir)
  const composition = buildComposition(dir, restored)
  const preview = workbenchPlanOf(restored)
  assert.equal(timelineRevision(restored), timelineRevision(nested))
  assert.equal(composition.shots[0].childPlan.shots[1].opacity, preview.shots[0].childPlan.shots[1].opacity)
  assert.equal(composition.shots[0].childPlan.shots[0].preview, undefined)
  prepareMotionProject(composition, dir, { preserveSources: true })
  assert.match(readFileSync(join(dir, 'index.jsx'), 'utf8'), /scene-c\.tsx/)
  const opts = { frame: 12, baseRevision: timelineRevision(restored), bundleKey: workbenchBundleKey(dir, restored) }
  let count = 0
  const render = (_, req) => {
    count++
    assert.deepEqual(req.frameRange, [0, 89])
    assert.deepEqual(req.composition.audio, [])
    writeFileSync(req.output, 'cached')
    return { promise: Promise.resolve() }
  }
  await assert.rejects(cachePreviewRange(dir, { ...opts, baseRevision: 'old' }, render))
  assert.equal(rangeBudgetBytes('compact'), 256 * 1048576)
  assert.equal(rangeBudgetBytes('extended'), 4096 * 1048576)
  assert.equal(rangeBudgetBytes('constructor'), 1024 * 1048576)
  const controller = new AbortController()
  let cancelledTmp
  const cancelled = cachePreviewRange(dir, { ...opts, signal: controller.signal }, (_, req) => {
    assert.equal(req.signal, controller.signal)
    writeFileSync(cancelledTmp = req.output, 'not a valid result')
    return { promise: new Promise((ok) => req.signal.addEventListener('abort', ok)) }
  })
  await assert.rejects(cachePreviewRange(dir, opts, render), /正在预渲染/)
  controller.abort(new Error('stop preview'))
  await assert.rejects(cancelled, /stop preview/)
  assert.throws(() => readFileSync(cancelledTmp), /ENOENT/)
  await assert.rejects(cachePreviewRange(dir, { ...opts, signal: controller.signal }, render), /stop preview/)
  assert.equal((await cachePreviewRange(dir, opts, render)).reused, false)
  assert.equal((await cachePreviewRange(dir, opts, render)).reused, true)
  assert.equal(count, 1)
  await assert.rejects(generateSource(dir, { engine: 'unregistered', input: 'scene-c.tsx' }))
  await assert.rejects(generateSource(dir, { engine: 'manim', input: '../../package.json' }), /工程内/)
  await assert.rejects(generateSource(dir, { engine: 'python', input: 'scene-c.tsx', transparent: true }), /仅用于/)
  await assert.rejects(generateSource(dir, { engine: 'hyperframes', input: 'scene-c.tsx' }), /html/)
  const art = join(dir, 'intro')
  mkdirSync(art)
  writeFileSync(join(art, 'index.html'), '<script src="./move.js?v=1"></script><div data-composition-src="sub.html"></div>')
  writeFileSync(join(art, 'sub.html'), '<img src="icon%20blue.png"><div data-composition-src="index.html"></div>')
  writeFileSync(join(art, 'icon blue.png'), 'icon')
  writeFileSync(join(art, 'move.js'), 'original')
  const hf = { engine: 'hyperframes', input: 'intro/index.html' }
  const files = sourceFiles(dir, hf)
  assert.deepEqual(files.map((file) => file.name), ['intro/index.html', 'intro/move.js', 'intro/sub.html', 'intro/icon blue.png'])
  const dest = join(dir, 'snapshot')
  let runs = 0
  const movie = await renderHyperframes({ files, dir: dest, fps: 24, transparent: true, executable: 'test-hf',
    execute(command, args, cwd) {
      runs++
      assert.equal(command, 'test-hf')
      assert.equal(args[args.indexOf('--format') + 1], 'webm')
      assert.equal(readFileSync(join(cwd, 'move.js'), 'utf8'), 'original')
      assert.equal(cwd, join(dest, 'source', 'intro'))
      writeFileSync(args[args.indexOf('--output') + 1], 'stub')
    } })
  assert.match(movie, /\.webm$/)
  assert.equal(runs, 1)
  writeFileSync(join(art, 'move.js'), 'modified')
  assert.notEqual(sourceFiles(dir, hf)[1].hash, files[1].hash)
  await assert.rejects(renderHyperframes({ files, dir: dest, fps: 24 }), /已更改/)
  writeFileSync(join(art, 'sub.html'), '<script src="../../../package.json"></script>')
  assert.throws(() => sourceFiles(dir, hf), /工程内/)
  const transparent = { ...plan.shots[0], generator: { engine: 'hyperframes', transparent: true } }
  assert.equal(videoNeedsPreview(transparent), false)
  assert.equal(supportsDirectExport({ ...plan, shots: [transparent, plan.shots[1]] }, RENDER_DEFAULTS), false)
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 4 }) }
console.log('Motion engine checks passed: edit, seek, graph, audio, cache, backend selection, nested scenes and persistence')
