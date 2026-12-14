import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildExportSvg } from '../src/svg-export.js'
import { decodePng } from '../src/raster.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { compileTimeline } from '../src/motion/timeline-ops.js'
import { pictureFrame, frameRequests } from '../src/motion/compositor/composition-planner.js'
import { buildRenderGraph } from '../src/motion/render-graph.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { cachePreviewRange } from '../src/motion/preview-cache.js'
import { writeTimeline } from '../src/motion/project.js'
import { timelineRevision } from '../src/motion/timeline.js'
import { nativePreviewKey } from '../src/motion/workbench.js'

const width = 320, height = 180, fps = 24
function shot(id, x) {
  return { id, recipeId: 'image', file: id + '.svg', sourceDurationFrames: 24,
    elements: [{ id: 'dot', bounds: { x, y: 70, width: 40, height: 40 } }] }
}
const diagram = buildExportSvg({
  nodes: [{ id: 'one', x: 0, y: 0, w: 80, h: 45, label: '画布' }, { id: 'two', x: 210, y: 60, w: 80, h: 45, label: '视频' }],
  edges: [{ id: 'arrow', from: 'one', to: 'two', style: 'endArrow=classic;' }], layers: [], labels: [],
}, { background: '#121933' })
assert.match(diagram.svg, /data-node-id="two"/)
const { timeline } = applyTimelineCommands({
  version: 2, width, height, fps, durationInFrames: 72,
  shots: [shot('left', 20), shot('right', 240), shot('top', 0),
    { ...shot('drawing', 0), elements: [{ id: 'one' }, { id: 'two' }] }],
  tracks: [{ id: 'main', role: 'main', clips: ['left', 'right', 'drawing'].map((shotId, i) => ({
    id: 'clip-' + shotId, shotId, startFrame: i * 24, durationFrames: 24,
  })) }, { id: 'overlay', role: 'overlay', clips: [{ id: 'cover', shotId: 'top', startFrame: 22, durationFrames: 4 }] }],
}, [
  { op: 'set_element_keyframes', clipId: 'clip-left', elementId: 'dot', keyframes: [
    { frame: 0, property: 'transform.x', value: 0 }, { frame: 12, property: 'transform.x', value: 20 },
  ] },
  { op: 'apply_animation_preset', clipId: 'clip-drawing', elementId: 'two', preset: 'slide_in_left', durationFrames: 12 },
  { op: 'add_transition', transitionId: 'shared', fromClipId: 'clip-left', toClipId: 'clip-right',
    type: 'shared_element', durationFrames: 9, elements: [{ fromElementId: 'dot', toElementId: 'dot' }] },
])
const plan = compileTimeline(timeline)
const graph = buildRenderGraph(plan)
const request = (n) => frameRequests(pictureFrame(graph, n, false))
assert.deepEqual(request(24).map((r) => r.engine), ['svg', 'svg', 'shared-svg', 'svg'])
assert.deepEqual(request(24).slice(0, 2).map((r) => r.hiddenElements), [['dot'], ['dot']])
assert.deepEqual(request(20).map((r) => r.engine), ['svg'])
assert.deepEqual(request(28).map((r) => r.engine), ['svg'])
assert.deepEqual(resolveExportBackend(timeline, { backend: 'drawai' }), { backend: 'drawai', needsFonts: true })
const unknown = structuredClone(plan)
delete unknown.shots[0].elements
assert.equal(resolveExportBackend(null, { composition: unknown, backend: 'drawai' }).backend, 'remotion')
delete unknown.shots[0].elementKeyframes
assert.equal(resolveExportBackend(null, { composition: unknown, backend: 'drawai' }).backend, 'remotion')
const plain = {
  version: 2, width, height, fps, durationInFrames: 24, shots: [
    { id: 'logo', recipeId: 'image', file: 'logo.svg', sourceDurationFrames: 1 },
  ],
  tracks: [{ id: 'main', role: 'main', clips: [
    { id: 'letterbox', shotId: 'logo', startFrame: 0, durationFrames: 12 },
    { id: 'fill', shotId: 'logo', startFrame: 12, durationFrames: 12, transform: { fit: 'cover' } },
  ] }],
}
assert.deepEqual(resolveExportBackend(plain, { backend: 'drawai' }), { backend: 'drawai', needsFonts: false })
assert.equal(resolveExportBackend(plain, { backend: 'auto' }).backend, 'drawai')
console.log('PASS drawing adapter, hidden groups, ordered shared surface, endpoints and unstructured fallback')
if (process.argv.includes('--unit')) process.exit(0)

const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-svg-'))
const draw = (name, xml) => writeFileSync(join(dir, 'assets', name + '.svg'), xml)
const heading = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">'
function dot(x, color) {
  return heading + '<rect width="320" height="180" fill="#121933"/>' +
    '<g data-node-id="dot"><rect x="' + x + '" y="70" rx="8" width="40" height="40" fill="' + color + '"/></g></svg>'
}
const frames = [0, 12, 24, 20, 28, 47, 51, 67, 22, 26]
const pink = [255, 64, 128], green = [64, 240, 192], bg = [18, 25, 51]
function verify(image, frame) {
  const pixel = (x, y, target) => {
    const index = (y * width + x) * 4
    const rgb = [...image.data.slice(index, index + 3)]
    assert.ok(rgb.every((n, i) => Math.abs(n - target[i]) <= 5), JSON.stringify({ frame, x, y, target, rgb }))
  }
  if (frame === 0) { pixel(25, 90, pink); pixel(68, 90, bg) }
  if (frame === 12 || frame === 20) { pixel(25, 90, bg); pixel(68, 90, pink) }
  if (frame === 24) {
    pixel(60, 90, bg)
    pixel(260, 90, bg)
    pixel(148, 90, [160, 152, 160])
    pixel(160, 90, [255, 255, 255])
  }
  if (frame === 22 || frame === 26) pixel(frame === 22 ? 110 : 210, 90, frame === 22 ? [207, 108, 144] : [112, 196, 176])
  if (frame === 28 || frame === 47) pixel(260, 90, green)
  if (frame >= 48) {
    let count = 0
    for (let i = 0; i < image.data.length; i += 4) if (image.data[i] > 90) count++
    assert.ok(count > 100, 'DrawAI 画布为空')
  }
}
const difference = (left, right) => {
  let sum = 0
  // Remotion PNGs retain alpha for ProRes layer exports. Compare both
  // pictures on the opaque black background used for an H.264 movie.
  for (let i = 0; i < left.data.length; i += 4) for (let channel = 0; channel < 3; channel++) {
    sum += Math.abs(left.data[i + channel] * left.data[i + 3] - right.data[i + channel] * right.data[i + 3]) / 255
  }
  return sum / (width * height * 3)
}
let preview
try {
  mkdirSync(join(dir, 'assets'))
  draw('left', dot(20, '#ff4080'))
  draw('right', dot(240, '#40f0c0'))
  draw('top', heading + '<g data-node-id="dot"><rect x="156" y="84" width="8" height="12" fill="#fff"/></g></svg>')
  draw('drawing', diagram.svg)
  writeTimeline(dir, timeline)
  const cache = { baseRevision: timelineRevision(timeline), frame: 24, nativeOnly: true, bundleKey: nativePreviewKey() }
  const first = await cachePreviewRange(dir, cache, renderProject)
  assert.equal(first.reused, false)
  assert.equal((await cachePreviewRange(dir, cache, renderProject)).reused, true)
  console.log('PASS first render installs drawing fonts without invalidating its own cache')
  async function stills(backend) {
    const task = renderProject(dir, { timeline, backend, operation: 'still', frames })
    assert.equal(task.backend, backend)
    const results = new Map()
    for (const item of (await task.promise).frames) {
      const image = decodePng(readFileSync(join(dir, '.out', 'qa', item.filename)))
      verify(image, item.frame)
      results.set(item.frame, image)
    }
    assert.equal(results.size, frames.length)
    return results
  }
  const native = await stills('drawai')
  assert.deepEqual([...native.get(67).data.slice(0, 4)], [0, 0, 0, 255])
  assert.ok(difference(native.get(51), native.get(67)) > 1, '真实画布元素没有移动')
  console.log('PASS keyframes, independent shared motion, overlay ordering and actual DrawAI canvas export')
  const fontFaces = availableBundledFontFaces(dir).filter((face) => face.family === 'Noto Sans SC')
  preview = await openMotionPreview(dir, timeline, { fontFaces })
  const deltas = []
  for (const n of [...frames].reverse()) {
    const bytes = await capturePreview(preview.page, n)
    if (process.env.DRAWAI_KEEP_TEST_OUTPUT) writeFileSync(join(dir, 'preview-' + n + '.png'), bytes)
    const live = decodePng(bytes)
    if (n === 67) assert.deepEqual([...live.data.slice(0, 4)], [0, 0, 0, 255])
    verify(live, n)
    deltas.push(difference(native.get(n), live))
    const shared = await preview.page.evaluate(() => document.querySelectorAll('[data-drawai-surface="shared-svg"]').length)
    assert.equal(shared, Number(n > 20 && n < 28))
  }
  assert.doesNotMatch(await preview.page.evaluate(() => window.test.backends.join(' ')), /Remotion/)
  assert.ok(Math.max(...deltas) < .8, JSON.stringify(deltas))
  console.log('PASS reverse seeks, native SVG surfaces released at cuts, preview RGB MAE', Math.max(...deltas).toFixed(4))
  await preview.close()
  preview = null
  const remotion = await stills('remotion')
  assert.equal(remotion.get(67).data[3], 0, '兼容渲染保留透明通道')
  const compatibility = frames.map((n) => difference(native.get(n), remotion.get(n)))
  assert.ok(Math.max(...compatibility) < .8, JSON.stringify(compatibility))
  console.log('PASS compatibility export, max frame RGB MAE', Math.max(...compatibility).toFixed(4))
  draw('left', heading + '<script>throw Error("unexpected script")</script></svg>')
  const rejected = renderProject(dir, { timeline, backend: 'drawai', operation: 'still', frames: [0] })
  await assert.rejects(rejected.promise, /SVG.*script/i)
  console.log('PASS independent renderer rejects active content before DOM insertion')
  const logo = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">' +
    '<style>.paper{fill:#235adc}</style><rect width="100" height="100" class="paper"/>' +
    '<defs><circle id="mark" cx="50" cy="50" r="18" fill="#fc5512"/></defs><use href="#mark"/></svg>'
  draw('logo', logo)
  writeTimeline(dir, plain)
  const staticStills = async (backend) => {
    const job = renderProject(dir, { backend, operation: 'still', frames: [4, 17] })
    assert.equal(job.backend, backend)
    const pictures = new Map()
    for (const { frame, filename } of (await job.promise).frames) {
      const png = decodePng(readFileSync(join(dir, '.out', 'qa', filename)))
      const px = (x, i) => png.data[4 * (90 * width + x) + i]
      assert.ok(px(160, 0) > 220 && px(160, 2) < 50)
      assert.ok(px(96, 2) > 190)
      assert.equal(px(26, 2) > 190, frame === 17, 'intrinsic SVG aspect ratio in contain / cover mode')
      pictures.set(frame, png)
    }
    return pictures
  }
  const icons = await staticStills('drawai')
  preview = await openMotionPreview(dir, plain, { nativeOnly: true })
  for (const frame of [17, 4]) assert.ok(difference(icons.get(frame), decodePng(await capturePreview(preview.page, frame))) < .2)
  await preview.close()
  preview = null
  for (const [frame, picture] of await staticStills('remotion')) assert.ok(difference(icons.get(frame), picture) < .2)
  console.log('PASS plain SVG fit, passive local style and internal reference in preview and both renderers')
  for (const fragment of ['<animate attributeName="fill" dur="1s"/>', '<style>@keyframes moving {}</style>', '<use href="other.svg#dot"/>']) {
    draw('logo', heading + fragment + '</svg>')
    const task = renderProject(dir, { backend: 'drawai', operation: 'still', frames: [0] })
    await assert.rejects(task.promise, /SVG.*(animate|style|href)/i)
  }
  console.log('PASS plain SVG renderer rejects autonomous animation and external references')
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
