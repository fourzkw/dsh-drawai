import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { decodePng } from '../src/raster.js'
import { normalizeAppearance, presentation } from '../src/motion/source-adapters.js'
import { buildRenderGraph, evaluateFrame } from '../src/motion/render-graph.js'
import { frameRequests, groupSurfaces } from '../src/motion/compositor/composition-planner.js'
import { applyTimelineCommands, summarizeTimeline } from '../src/motion/commands.js'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { renderProject } from '../src/motion/render.js'

const width = 384, height = 216, fps = 24, length = 12
const neutral = { brightness: 100, contrast: 100, saturation: 100, hue: 0 }
assert.deepEqual(normalizeAppearance({ grade: neutral }), {})
const tone = { brightness: 82, contrast: 115, saturation: 67, hue: -36 }
assert.deepEqual(normalizeAppearance({ grade: tone }), { appearance: { grade: tone } })
for (const bad of [null, [], 'abc', { brightness: -1 }, { contrast: 201 }, { hue: '0' },
  { hue: 181 }, { saturation: 301 }, { opacity: 0 }, { gamma: 3 }])
  assert.throws(() => normalizeAppearance({ grade: bad }))
assert.equal(presentation({ appearance: { effect: 'sepia', grade: tone } }).filter,
  'sepia(1) brightness(82%) contrast(115%) saturate(67%) hue-rotate(-36deg)')

const styles = [
  {}, { grade: { brightness: 50 } }, { grade: { contrast: 0 } }, { grade: { saturation: 0 } },
  { grade: tone }, { effect: 'grayscale' }, { effect: 'sepia' }, { effect: 'contrast' },
  { effect: 'saturate' }, { mask: 'circle', crop: [0, 0, 0, 46], grade: tone },
  { mask: 'ellipse', effect: 'sepia' }, { mask: 'rounded', grade: { hue: 120 } },
  { effect: 'blur', grade: { saturation: 20 } },
]
const cuts = ['left', 'right', 'up', 'down']
const clips = Array.from({ length: styles.length + cuts.length + 1 }, (_, i) => ({
  id: 'c-' + i, shotId: i > styles.length && (i - styles.length) % 2 ? 'cool' : 'warm',
  startFrame: length * i, durationFrames: length, appearance: styles[i] || {},
  ...(i === 10 && { transform: { scale: .74, rotation: -27, x: -18, y: 9 } }),
  ...(i === 11 && { opacity: .75 }),
  ...(i > styles.length && { transform: { scale: 1.28, x: 12 } }),
}))
const frameCount = clips.length * length
const base = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames: frameCount,
  shots: ['warm', 'cool'].map((id) => ({ id, file: id + '.png', recipeId: 'image', sourceDurationFrames: length })),
  tracks: [{ id: 'main', role: 'main', clips }],
  transitions: cuts.map((direction, i) => ({ id: 'wipe-' + i, type: 'wipe', direction,
    durationFrames: 7, fromClipId: 'c-' + (styles.length + i), toClipId: 'c-' + (styles.length + i + 1) })),
})
const graph = buildRenderGraph(compileTimeline(base))
function groups(frame) {
  const rows = frameRequests(evaluateFrame(graph, frame))
  return groupSurfaces(rows.map((row) => ({ row, output: 'media' })), 4).map((g) => g.kind)
}
const centers = styles.map((_, i) => i * length + 5)
const wipes = cuts.map((_, i) => (styles.length + i + 1) * length)
for (const [i, frame] of centers.entries()) assert.deepEqual(groups(frame), [i === 12 ? 'dom' : 'gpu'])
for (const frame of wipes) assert.deepEqual(groups(frame), ['gpu'])
const changed = applyTimelineCommands(base, [{ op: 'update_clip', clipId: 'c-0', patch: {
  appearance: { grade: tone, mask: 'ellipse' },
} }]).timeline
assert.deepEqual(summarizeTimeline(changed).tracks[0].clips[0].appearance.grade, tone)
const reset = applyTimelineCommands(changed, [{ op: 'update_clip', clipId: 'c-0', patch: {
  appearance: { grade: neutral, mask: 'ellipse' },
} }]).timeline
assert.deepEqual(reset.tracks[0].clips[0].appearance, { mask: 'ellipse' })
console.log('PASS grading ranges, sparse reset, edit commands, texture grouping and wipe directions')
if (process.argv.includes('--unit')) process.exit(0)

const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-grade-'))
const frames = [...centers, ...wipes]
const pixel = (image, x, y) => [...image.data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)]
const center = (image) => pixel(image, width / 2, height / 2)
function similar(actual, expected, label) {
  assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) <= 3), JSON.stringify({ label, actual, expected }))
}
function distance(a, b) {
  let total = 0
  for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) total += Math.abs(a.data[i] - b.data[i])
  return total / (width * height * 3)
}

let preview
try {
  mkdirSync(join(dir, 'assets'))
  for (const [file, color] of [['warm', 'b76048'], ['cool', '265bae']]) {
    await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=0x' + color + ':s=384x216,format=rgb24',
      '-frames:v', '1', 'assets/' + file + '.png'], { cwd: dir })
  }
  writeTimeline(dir, base)
  const timeline = readTimeline(dir)
  assert.deepEqual(timeline.tracks[0].clips[4].appearance.grade, tone)
  async function exportFrames(backend) {
    const pictures = new Map()
    const job = renderProject(dir, { operation: 'still', frames, backend })
    assert.equal(job.backend, backend)
    for (const item of (await job.promise).frames) {
      if (backend === 'drawai') assert.match(item.compositor, item.frame === centers[12] ? /^DOM/ : /^WebGL 2/)
      const bytes = readFileSync(join(dir, '.out', 'qa', item.filename))
      if (process.env.DRAWAI_KEEP_TEST_OUTPUT) writeFileSync(join(dir, backend + '-' + item.frame + '.png'), bytes)
      pictures.set(item.frame, decodePng(bytes))
    }
    return pictures
  }
  const native = await exportFrames('drawai')
  const image = (i) => native.get(centers[i])
  const warm = [183, 96, 72], cool = [38, 91, 174], black = [0, 0, 0]
  similar(center(image(0)), warm, 'original')
  similar(center(image(1)), warm.map((v) => v / 2), 'brightness')
  similar(center(image(2)), [128, 128, 128], 'contrast')
  const gray = warm[0] * .213 + warm[1] * .715 + warm[2] * .072
  for (const i of [3, 5]) similar(center(image(i)), [gray, gray, gray], 'monochrome')
  assert.ok(distance(image(4), image(0)) > 18)
  similar(pixel(image(9), 171, 110), black, 'crop before mask')
  similar(pixel(image(9), 240, 110), center(image(4)), 'inside circle')
  similar(pixel(image(9), 304, 110), black, 'outside circle')
  similar(center(image(10)), center(image(6)), 'rotated ellipse')
  similar(pixel(image(10), 12, 8), black, 'outside ellipse')
  similar(pixel(image(11), 1, 1), black, 'rounded corner')
  for (const [i, frame] of wipes.entries()) {
    const [x, y] = [[45, 100], [326, 100], [182, 189], [182, 31]][i]
    similar(pixel(native.get(frame), x, y), i % 2 ? warm : cool, cuts[i] + ' incoming')
    similar(pixel(native.get(frame), width - x, height - y), i % 2 ? cool : warm, cuts[i] + ' outgoing')
  }
  console.log('PASS WebGL grading, filters, transformed masks, crop, DOM blur and project-space wipes')
  async function compare(label, capture) {
    const diff = []
    for (const frame of frames.toReversed()) {
      const expected = native.get(frame), actual = await capture(frame)
      const error = distance(expected, actual)
      diff.push(error)
      if (centers.includes(frame)) similar(center(actual), center(expected), label + ' ' + frame)
      assert.ok(error < 1.8, label + ' ' + frame + ', RGB MAE ' + error)
    }
    console.log('PASS ' + label + ', max RGB MAE', Math.max(...diff))
  }
  preview = await openMotionPreview(dir, timeline, { nativeOnly: true })
  const capture = async (frame) => decodePng(await capturePreview(preview.page, frame))
  await compare('native reverse seek', capture)
  await preview.page.evaluate(() => {
    document.querySelector('[data-drawai-surface="webgl2"]').dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
  })
  await compare('DOM after context loss', capture)
  assert.match(await preview.page.evaluate(() => window.test.backends.at(-1)), /^DOM/)
  await preview.close()
  preview = null
  const remotion = await exportFrames('remotion')
  // Remotion PNGs retain straight alpha. The DrawAI movie stage is opaque
  // black. Check coverage separately, then compare the same visible pixels.
  const alpha = (i, x, y) => remotion.get(centers[i]).data[(y * width + x) * 4 + 3]
  assert.equal(alpha(9, 171, 110), 0)
  assert.equal(alpha(9, 240, 110), 255)
  assert.ok(Math.abs(alpha(11, 190, 108) - 191) <= 1)
  assert.ok(alpha(12, 0, 0) > 0 && alpha(12, 0, 0) < 255)
  await compare('Remotion compatibility', (frame) => {
    const { data: rgba } = remotion.get(frame)
    const data = new Uint8Array(rgba)
    for (let p = 0; p < data.length; p += 4) {
      for (let j = 0; j < 3; j++) data[p + j] = Math.round(rgba[p + j] * rgba[p + 3] / 255)
      data[p + 3] = 255
    }
    return { data }
  })
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
