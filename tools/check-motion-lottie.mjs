import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { movingBadge } from './motion-lottie-fixture.mjs'
import { applyTimelineCommands, summarizeTimeline } from '../src/motion/commands.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { validateLottie, lottieFrame } from '../src/motion/lottie.js'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { decodePng } from '../src/raster.js'

const data = movingBadge()
const original = JSON.stringify(data)
const layer = data.layers[0]
assert.throws(() => validateLottie(null))
assert.throws(() => validateLottie({ ...data, layers: [] }))
assert.throws(() => validateLottie({ ...data, fr: 0 }))
assert.throws(() => validateLottie({ ...data, op: data.ip }))
assert.throws(() => validateLottie({ ...data, layers: [{ ...layer, ty: 2 }] }))
assert.throws(() => validateLottie({ ...data, fonts: { list: [{ fName: 'Test' }] } }))
assert.throws(() => validateLottie({ ...data, assets: [{ id: 'a', p: 'test.png' }] }))
assert.throws(() => validateLottie({ ...data, markers: ['x'.repeat(525000)] }))
assert.throws(() => validateLottie({ ...data, layers: [{ ...layer, parent: 1 }] }))
assert.throws(() => validateLottie({ ...data, layers: [{ ...layer, ks: { ...layer.ks, x: 'expression' } }] }))
const composition = { ...layer, ty: 0, refId: 'nested' }
const precomp = { ...data, assets: [{ id: 'nested', layers: [layer] }], layers: [composition] }
assert.doesNotThrow(() => validateLottie(precomp))
assert.throws(() => validateLottie({ ...precomp, assets: [{ id: 'nested', layers: [composition] }] }))
const graphic = graphicOptions({ preset: 'lottie', animation: data })
assert.throws(() => graphicOptions(graphic, { animation: movingBadge() }))
assert.throws(() => graphicOptions(graphic, { rate: 0 }))
assert.equal(lottieFrame(graphic, 12, 24), 15)
assert.equal(lottieFrame(graphic, 48, 24), 0)
assert.equal(lottieFrame({ ...graphic, loop: false }, 60, 24), 59)
assert.equal(lottieFrame({ ...graphic, reverse: true }, 12, 24), 44)
assert.equal(lottieFrame({ ...graphic, rate: .5 }, 12, 24), 7.5)

const width = 480, height = 270, fps = 24
const base = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames: 120, shots: [],
  tracks: [{ id: 'main', role: 'main', clips: [] }],
})
const timeline = applyTimelineCommands(base, [
  { op: 'create_graphic', sourceId: 'badge', graphic: { preset: 'lottie', animation: data, background: '#122035' } },
  { op: 'insert_clip', clipId: 'one', role: 'main', shotId: 'badge', startFrame: 0, durationFrames: 120 },
  { op: 'split_clip', clipId: 'one', frame: 24, rightClipId: 'two' },
  { op: 'insert_clip', clipId: 'tinted', role: 'overlay', shotId: 'badge', startFrame: 48, inOffset: 6, durationFrames: 48 },
  { op: 'update_clip', clipId: 'tinted', patch: { parameters: {
      reverse: true, rate: .5, background: 'transparent', tint: true, accent: '#ff8844',
    }, transform: { y: -72, scale: .7 } } },
]).timeline
assert.equal(timeline.shots[0].sourceDurationFrames, 48)
assert.equal(compileTimeline(timeline).shots[1].inOffset, 24)
assert.equal(JSON.stringify(data), original)
const summary = summarizeTimeline(timeline).sources[0].graphic
assert.equal(summary.animation, undefined)
assert.equal(summary.fps, 30)
assert.deepEqual(resolveExportBackend(timeline, { backend: 'drawai' }), { backend: 'drawai', needsFonts: false })
console.log('PASS vector-only data, source FPS, precomposition checks, loop, reverse, trim, rate and source summary')
if (process.argv.includes('--unit')) process.exit(0)
const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-lottie-'))
const frames = [0, 12, 23, 24, 39, 48, 72, 89, 96]
function diff(a, b) {
  let total = 0
  for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) total += Math.abs(a.data[i] - b.data[i])
  return total / (width * height * 3)
}
function centroid(image, orange = false) {
  let x = 0, y = 0, n = 0
  for (let i = 0; i < image.data.length; i += 4) {
    const [r, g, b] = [image.data[i], image.data[i + 1], image.data[i + 2]]
    if (orange ? r > 229 && g > 98 && g < 168 && b < 99 : g > 155 && b > 110 && r < 80) {
      x += (i / 4) % width
      y += Math.floor(i / (width * 4))
      n++
    }
  }
  assert.ok(n > 600, '没有绘制动画 ' + (orange ? '着色' : '原色'))
  return [x / n, y / n]
}
async function stills(backend) {
  const job = renderProject(dir, { backend, operation: 'still', frames })
  assert.equal(job.backend, backend)
  const images = new Map()
  for (const item of (await job.promise).frames) {
    const png = readFileSync(join(dir, '.out', 'qa', item.filename))
    if (process.env.DRAWAI_KEEP_TEST_OUTPUT) writeFileSync(join(dir, backend + '-' + item.frame + '.png'), png)
    images.set(item.frame, decodePng(png))
  }
  return images
}
let preview
try {
  mkdirSync(join(dir, 'assets'))
  writeTimeline(dir, timeline)
  const saved = readTimeline(dir)
  const native = await stills('drawai')
  for (const [frame, image] of native) {
    const expected = 52 + (frame % 48) / 48 * 376
    assert.ok(Math.abs(centroid(image)[0] - expected) < 4, '动画帧位置 ' + frame)
    assert.deepEqual([...image.data.slice(0, 3)], [18, 32, 53])
  }
  assert.equal(diff(native.get(0), native.get(96)), 0)
  assert.ok(centroid(native.get(48), true)[0] > centroid(native.get(89), true)[0] + 85)
  console.log('PASS actual 30 fps Lottie at 24 fps, nonzero in-point, split continuity, loop and transparent second instance')
  for (const nativeOnly of [true, false]) {
    preview = await openMotionPreview(dir, saved, { nativeOnly })
    const deltas = []
    for (const n of [...frames].reverse()) {
      deltas.push(diff(native.get(n), decodePng(await capturePreview(preview.page, n))))
    }
    const stats = await preview.page.evaluate(() => ({ errors: window.test.errors, backend: window.test.backends.at(-1) }))
    assert.deepEqual(stats.errors, [])
    assert.match(stats.backend, /Lottie/)
    assert.ok(Math.max(...deltas) < .5, JSON.stringify(deltas))
    console.log('PASS Lottie reverse seeks', nativeOnly ? 'native' : 'bundle', 'max RGB MAE', Math.max(...deltas))
    await preview.close()
    preview = null
  }
  const remotion = await stills('remotion')
  const deltas = frames.map((n) => diff(native.get(n), remotion.get(n)))
  assert.ok(Math.max(...deltas) < .5, JSON.stringify(deltas))
  assert.equal(JSON.stringify(readTimeline(dir).shots[0].graphic.animation), original)
  console.log('PASS Remotion compatibility, max RGB MAE', Math.max(...deltas))
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
