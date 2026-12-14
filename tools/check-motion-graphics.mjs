import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyTimelineCommands, summarizeTimeline } from '../src/motion/commands.js'
import { graphicOptions, graphicPresets } from '../src/motion/graphics.js'
import { weights } from '../src/motion/adapters/particles.js'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { pictureAt } from '../src/motion/render-graph.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { decodePng } from '../src/raster.js'

const width = 480, height = 270, fps = 24
const base = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames: 240, shots: [],
  tracks: [{ id: 'main', role: 'main', clips: [] }],
})
const apply = (timeline, ...operations) => applyTimelineCommands(timeline, operations).timeline
for (const bad of [{ preset: 'constructor' }, { preset: 'bars', values: [] }, { preset: 'bars', values: [-1] },
  { preset: 'bars', values: [Infinity] }, { preset: 'counter', value: 1e10 },
  { preset: 'title', color: '#fff' }, { preset: 'title', css: 'url()' }, { preset: 'title', title: 'a'.repeat(201) }]) {
  assert.throws(() => apply(base, { op: 'create_graphic', graphic: bad }))
}
assert.throws(() => graphicOptions({ preset: 'particles', form: 'unknown' }))
assert.throws(() => graphicOptions({ preset: 'counter', form: 'sphere' }))
for (const [i, form] of ['sphere', 'wave', 'torus'].entries()) {
  assert.equal(weights(form, .125)[i], 1)
  assert.equal(weights('cycle', [.125, .36, .61][i])[i], 1)
}
for (let i = 0; i <= 100; i++) {
  const blend = weights('cycle', i / 100)
  assert.ok(blend.every((v) => v >= 0 && v <= 1))
  assert.ok(Math.abs(blend.reduce((a, b) => a + b, 0) - 1) < 1e-8)
}
const sources = ['title', 'lowerThird', 'counter', 'bars', 'orbit']
for (const preset of sources) assert.ok(graphicPresets[preset])
const operations = sources.flatMap((preset, i) => [
  { op: 'create_graphic', sourceId: preset, durationFrames: 48, graphic: {
    preset, accent: '#61f2bc', background: '#121933', ...(preset === 'title' ? { title: '从图到影', subtitle: 'DrawAI Motion' } : {}),
  } },
  { op: 'insert_clip', role: 'main', shotId: preset, startFrame: i * 48, clipId: 'clip-' + preset },
])
const timeline = apply(base, ...operations,
  { op: 'create_graphic', sourceId: 'surface', durationFrames: 96,
    graphic: { preset: 'particles', accent: '#64ffdd', background: '#121933' } },
  { op: 'insert_clip', role: 'main', shotId: 'surface', clipId: 'particles', startFrame: 336, durationFrames: 96 },
  { op: 'insert_clip', role: 'overlay', shotId: 'lowerThird', startFrame: 208, durationFrames: 32, clipId: 'copy' },
  { op: 'update_clip', clipId: 'copy', patch: { parameters: { title: '第二次引用', accent: '#ffa15b', background: 'transparent' } } },
  { op: 'update_clip', clipId: 'clip-counter', patch: { parameters: { value: 87.5 } } },
  { op: 'split_clip', clipId: 'clip-counter', rightClipId: 'after', frame: 110 })
assert.equal(base.shots.length, 0)
const plan = compileTimeline(timeline)
const clip = (id) => plan.shots.find((item) => item.id === id)
assert.equal(clip('copy').graphic.title, '第二次引用')
assert.equal(clip('clip-lowerThird').graphic.background, '#121933')
assert.equal(clip('clip-lowerThird').graphic.title, graphicPresets.lowerThird.title)
assert.equal(clip('after').graphic.value, 87.5)
assert.equal(pictureAt(clip('after'), 113).sourceFrame, 17)
const longer = apply(timeline,
  { op: 'trim_clip', clipId: 'clip-orbit', edge: 'right', frame: 330 },
  { op: 'split_clip', clipId: 'clip-orbit', frame: 283, rightClipId: 'tail' },
  { op: 'trim_clip', clipId: 'tail', edge: 'left', frame: 287 })
const tail = compileTimeline(longer).shots.find((s) => s.id === 'tail')
assert.equal(pictureAt(tail, 290).sourceFrame, 98)
assert.equal(tail.durationFrames, 43)
assert.equal(summarizeTimeline(timeline).sources.find((s) => s.id === 'orbit').graphic.preset, 'orbit')
assert.deepEqual(resolveExportBackend(timeline, { backend: 'drawai' }), { backend: 'drawai', needsFonts: true })
assert.throws(() => apply(timeline, { op: 'update_clip', clipId: 'after', patch: { parameters: { preset: 'bars' } } }))
assert.throws(() => graphicOptions({ preset: 'title' }, { color: 'color()' }))
const nested = apply(timeline, { op: 'capture_sequence', sourceId: 'nested', clipIds: ['clip-title'] })
const nestedOnly = compileTimeline(normalizeTimeline({ ...nested, tracks: [{ id: 'main', role: 'main',
  clips: [{ id: 'one', shotId: 'nested', startFrame: 0, durationFrames: 48 }] }] }))
assert.equal(resolveExportBackend(null, { composition: nestedOnly, backend: 'drawai' }).needsFonts, true)
console.log('PASS graphic validation, per-instance parameters, split timing, source summary and nested font requirements')
if (process.argv.includes('--unit')) process.exit(0)

const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-graphics-'))
const frames = [23, 84, 110, 139, 188, 201, 233, 3, 109, 349, 371, 396]
let preview
function diff(left, right) {
  assert.deepEqual([left.width, left.height], [width, height])
  assert.deepEqual([right.width, right.height], [width, height])
  let sum = 0
  for (let i = 0; i < left.data.length; i++) sum += Math.abs(left.data[i] - right.data[i])
  return sum / (width * height * 3)
}
try {
  writeTimeline(dir, timeline)
  const saved = readTimeline(dir)
  assert.deepEqual(compileTimeline(saved).shots.map((s) => s.graphic), plan.shots.map((s) => s.graphic))
  const stills = async (backend) => {
    const job = renderProject(dir, { timeline: saved, backend, operation: 'still', frames })
    assert.equal(job.backend, backend)
    const results = (await job.promise).frames
    const images = new Map(results.map((item) => [item.frame, decodePng(readFileSync(join(dir, '.out', 'qa', item.filename)))]))
    assert.equal(images.size, frames.length)
    return images
  }
  const native = await stills('drawai')
  for (const [frame, image] of native) {
    assert.deepEqual([...image.data.slice(0, 3)], [18, 25, 51], '背景 ' + frame)
    let painted = 0
    for (let i = 0; i < image.data.length; i += 4) if (image.data[i + 1] >= 145) painted++
    assert.ok(painted > 80, '缺少文字或图形 ' + frame + ' ' + painted)
  }
  assert.ok(diff(native.get(3), native.get(23)) > 1)
  assert.ok(diff(native.get(349), native.get(371)) > 1 && diff(native.get(371), native.get(396)) > 1)
  assert.ok(diff(native.get(109), native.get(110)) < 2, '分割点跳回第一帧')
  console.log('PASS DrawAI stills retain animation progress, original colors and transparent overlays')
  const fontFaces = availableBundledFontFaces(dir).filter((face) => face.family === 'Noto Sans SC')
  assert.ok(fontFaces.length)
  preview = await openMotionPreview(dir, saved, { fontFaces })
  const liveDelta = []
  for (const frame of [...frames].reverse()) {
    const image = decodePng(await capturePreview(preview.page, frame))
    const distance = diff(native.get(frame), image)
    liveDelta.push(distance)
    assert.ok(distance < .8, '预览与独立导出差异 ' + frame + ' ' + distance)
  }
  assert.doesNotMatch(await preview.page.evaluate(() => window.test.backends.at(-1)), /Remotion/)
  await preview.close()
  preview = null
  console.log('PASS hybrid preview / native export max frame RGB MAE', Math.max(...liveDelta).toFixed(4))
  const compatible = await stills('remotion')
  const deltas = frames.map((n) => diff(native.get(n), compatible.get(n)))
  assert.ok(Math.max(...deltas) < .8, '兼容导出差异 ' + JSON.stringify(deltas))
  console.log('PASS Remotion / native export max frame RGB MAE', Math.max(...deltas).toFixed(4))
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
