// Browser and production checks for independently timed Three.js layers.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { buildRenderGraph } from '../src/motion/render-graph.js'
import { frameRequests, pictureFrame } from '../src/motion/compositor/composition-planner.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { decodePng } from '../src/raster.js'

for (const invalid of [{ model: 'custom.js' }, { surface: 'chrome' }, { turns: Infinity }, { tilt: 91 }, { turns: -8.2 }])
  assert.throws(() => graphicOptions({ preset: 'three', ...invalid }))
assert.throws(() => graphicOptions({ preset: 'title' }, { model: 'rings' }))
const width = 640, height = 360, fps = 24, durationInFrames = 132
const base = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames,
  shots: [{ id: 'paper', file: 'paper.png', recipeId: 'image', sourceDurationFrames: durationInFrames }],
  tracks: [{ id: 'main', role: 'main', clips: [{ id: 'bed', shotId: 'paper', startFrame: 0, durationFrames: durationInFrames }] }],
})
const operations = [{ op: 'create_graphic', sourceId: 'object', durationFrames: 96,
  graphic: { preset: 'three', accent: '#45e9f7', model: 'knot' } }]
for (const [index, [model, surface]] of [['knot', 'satin'], ['cube', 'metal'], ['crystal', 'satin'], ['rings', 'wire']].entries()) {
  const clipId = 'model-' + index
  operations.push({ op: 'insert_clip', clipId, role: 'overlay', shotId: 'object', startFrame: 4 + index * 24, durationFrames: 24 },
    { op: 'update_clip', clipId, patch: { parameters: { model, surface, turns: index === 1 ? -1 : 1 } } })
}
for (let i = 0; i < 2; i++) operations.push(
  { op: 'insert_clip', clipId: 'copy-' + i, role: 'overlay', shotId: 'object', startFrame: 100, durationFrames: 24, inOffset: i * 24 },
  { op: 'update_clip', clipId: 'copy-' + i, patch: { transform: { x: i ? 155 : -155, scale: .74 },
    parameters: { accent: i ? '#ff7b4b' : '#45e9f7' } } })
const timeline = applyTimelineCommands(base, operations).timeline
const graph = buildRenderGraph(compileTimeline(timeline))
const at = (frame) => frameRequests(pictureFrame(graph, frame, false)).filter((s) => s.engine === 'three')
assert.deepEqual(at(102).map((s) => s.state.sourceFrame), [2, 26])
assert.equal(at(50)[0].clip.graphic.surface, 'metal')
assert.equal(at(78)[0].clip.graphic.model, 'rings')
assert.equal(at(124).length, 0)
assert.deepEqual(resolveExportBackend(timeline, { backend: 'drawai' }), { backend: 'drawai', needsFonts: false })
console.log('PASS Three.js typed controls, isolated overrides, local times and independent capability')
if (process.argv.includes('--unit')) process.exit(0)

const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-three-'))
const frames = [0, 6, 17, 31, 49, 65, 82, 106, 127]
function diff(a, b, left = 0, right = width) {
  let d = 0
  for (let y = 0; y < height; y++) for (let x = left; x < right; x++) {
    const i = (width * y + x) * 4
    for (let j = 0; j < 3; j++) d += Math.abs(a.data[i + j] - b.data[i + j])
  }
  return d / ((right - left) * height * 3)
}
async function stills(backend) {
  const job = renderProject(dir, { backend, operation: 'still', frames })
  assert.equal(job.backend, backend)
  const results = (await job.promise).frames
  const images = new Map()
  for (const item of results) {
    const bytes = readFileSync(join(dir, '.out', 'qa', item.filename))
    if (process.env.DRAWAI_KEEP_TEST_OUTPUT) writeFileSync(join(dir, backend + '-' + item.frame + '.png'), bytes)
    images.set(item.frame, decodePng(bytes))
  }
  return images
}
let preview
try {
  mkdirSync(join(dir, 'assets'))
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=0x0c1528:size=640x360', '-frames:v', '1', 'assets/paper.png'], { cwd: dir })
  writeTimeline(dir, timeline)
  const saved = readTimeline(dir)
  const native = await stills('drawai')
  assert.ok(!existsSync(join(dir, 'entry.gen.jsx')))
  assert.ok(diff(native.get(0), native.get(127)) < .01)
  for (const frame of frames.slice(1, -1)) assert.ok(diff(native.get(0), native.get(frame)) > 1, '三维画面缺失 ' + frame)
  assert.ok(diff(native.get(6), native.get(17)) > 6)
  assert.ok(diff(native.get(31), native.get(49)) > 6)
  for (const x of [0, width / 2]) assert.ok(diff(native.get(0), native.get(106), x, x + width / 2) > 4)
  console.log('PASS actual lit geometry, isolated simultaneous views, deterministic removal')
  for (const nativeOnly of [true, false]) {
    preview = await openMotionPreview(dir, saved, { nativeOnly })
    const { page } = preview
    await capturePreview(page, 0)
    const loads = () => page.evaluate(() => performance.getEntriesByType('resource').map((v) => v.name)
      .filter((v) => v.endsWith('/three-player.js')).length)
    if (nativeOnly) assert.equal(await loads(), 0, '空镜头不应加载三维运行时')
    const delta = []
    for (const frame of [...frames].reverse().concat([106, 6])) {
      const png = await capturePreview(page, frame)
      const value = diff(native.get(frame), decodePng(png))
      delta.push(value)
      assert.ok(value < 2.5, '三维预览与独立导出差异 ' + frame + ' ' + value)
    }
    if (nativeOnly) assert.equal(await loads(), 1, '多个实例应共用一次导入')
    const stats = await page.evaluate(() => ({ errors: window.test.errors, backend: window.test.backends.at(-1) }))
    assert.deepEqual(stats.errors, [])
    assert.doesNotMatch(stats.backend, /Remotion/)
    console.log('PASS Three.js reverse seek and reuse', nativeOnly ? 'native' : 'bundle', 'max RGB MAE', Math.max(...delta).toFixed(4))
    await preview.close()
    preview = null
  }
  const compatible = await stills('remotion')
  const deltas = frames.map((frame) => diff(native.get(frame), compatible.get(frame)))
  console.log('Remotion RGB MAE', deltas.map((v) => +v.toFixed(4)))
  assert.ok(Math.max(...deltas) < 2.5)
  console.log('PASS Three.js compatibility captures')
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
