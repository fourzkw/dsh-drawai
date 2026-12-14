// Browser and production checks for independently timed Three.js layers.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyTimelineCommands, summarizeTimeline } from '../src/motion/commands.js'
import { queryTimeline } from '../src/motion/operation-loop.js'
import { importGlb, decodeGlb, glbSummary, MAX_GLB_BYTES } from '../src/motion/glb.js'
import { glbFixture } from './motion-glb-fixture.mjs'
import { graphicOptions } from '../src/motion/graphics.js'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { buildRenderGraph } from '../src/motion/render-graph.js'
import { frameRequests, pictureFrame } from '../src/motion/compositor/composition-planner.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { decodePng } from '../src/raster.js'

for (const invalid of [{ model: 'custom.js' }, { surface: 'chrome' }, { turns: Infinity }, { tilt: 91 }, { turns: -8.2 },
  { keyAngle: 721 }, { keyPower: -1 }, { ambientPower: '1' }, { reflection: 6 }, { roughnessBias: 1.1 }, { metalnessBias: -2 }])
  assert.throws(() => graphicOptions({ preset: 'three', ...invalid }))
assert.throws(() => graphicOptions({ preset: 'title' }, { model: 'rings' }))
const glb = importGlb(glbFixture())
const { summary, roots } = decodeGlb(glb.glb)
assert.deepEqual(summary, { bytes: glbFixture().length, objects: 4, meshes: 2, primitives: 3, triangles: 6, materials: 2 })
assert.equal(roots[0].children[0].parts, roots[0].children[2].parts)
assert.equal(roots[0].children[1].parts[0].color.values[1], 1)
assert.equal(glbSummary(glb.glb).triangles, 6)
assert.throws(() => importGlb(Buffer.alloc(MAX_GLB_BYTES + 1)), /MiB/)
assert.throws(() => importGlb(glbFixture().subarray(0, 48)), /glTF/)
assert.throws(() => graphicOptions(glb, { glb: glb.glb }))
assert.throws(() => graphicOptions(glb, { model: 'cube' }))
assert.throws(() => graphicOptions(glb, { yaw: 181 }))
assert.throws(() => graphicOptions(glb, { zoom: 8.1 }))
assert.throws(() => graphicOptions(glb, { centerY: 52 }))
assert.throws(() => graphicOptions({ preset: 'title', zoom: 1 }))
assert.throws(() => graphicOptions({ preset: 'three', model: 'glb' }))
const changed = structuredClone(glb.glb)
glbSummary(changed)
changed.data = 'broken'
assert.throws(() => glbSummary(changed), /GLB/)
for (const change of [
  (d) => { d.buffers[0].uri = 'mesh.bin' },
  (d) => { d.images = [{ uri: 'external.png' }] },
  (d) => { d.animations = [{}] },
  (d) => { d.extensionsUsed = ['KHR_draco_mesh_compression'] },
  (d) => { d.nodes[0].children.push(0) },
  (d) => { d.nodes[0].children.push(2) },
  (d) => { d.nodes[1].mesh = 9 },
  (d) => { d.nodes[2].matrix[15] = 0 },
  (d) => { d.accessors[0].count = 30000000 },
  (d) => { d.accessors[0].sparse = {} },
  (d) => { d.bufferViews[0].byteStride = 2 },
  (d) => { d.accessors[1].byteOffset = 112 },
  (d) => { d.meshes[0].primitives[0].mode = 0 },
  (d) => { d.materials[1].pbrMetallicRoughness.metallicFactor = 3 },
  (_, bytes) => bytes.writeUInt16LE(18, 112),
  (_, bytes) => bytes.writeFloatLE(NaN),
]) assert.throws(() => importGlb(glbFixture(change)), /GLB/)
console.log('PASS GLB chunks, interleaved attributes, transforms, PBR materials, validation and shared instances')
const width = 640, height = 360, fps = 24, durationInFrames = 276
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
operations.push(
  { op: 'create_graphic', sourceId: 'import', graphic: glb, durationFrames: 60 },
  { op: 'insert_clip', clipId: 'model', role: 'overlay', shotId: 'import', startFrame: 132, durationFrames: 36 },
  { op: 'insert_clip', clipId: 'other', role: 'overlay', shotId: 'import', startFrame: 168, durationFrames: 24 },
  { op: 'update_clip', clipId: 'other', patch: { parameters: { surface: 'metal', yaw: -20, roll: 50, turns: 0 } } },
  { op: 'set_element_keyframes', clipId: 'model', elementId: 'node-1',
    keyframes: [1, 0, .5, 1].map((value, frame) => ({ frame, value, property: 'opacity' })) },
  { op: 'set_element_keyframes', clipId: 'model', elementId: 'node-2',
    keyframes: [0, -70, 0].map((value, frame) => ({ frame, value, property: 'transform.x' })) },
  { op: 'set_element_keyframes', clipId: 'other', elementId: 'node-0',
    keyframes: [{ frame: 11, property: 'opacity', value: 1 }, { frame: 15, property: 'opacity', value: 0 }] })
const cameraKeys = [
  { property: 'camera.zoom', frame: 0, value: 1, easing: 'cubic-bezier(.35,0,.24,1)' }, { property: 'camera.zoom', frame: 8, value: 4 },
  { property: 'camera.centerX', frame: 0, value: 0 }, { property: 'camera.centerX', frame: 8, value: 10 },
  { property: 'camera.centerX', frame: 16, value: -10 },
  { property: 'model.yaw', frame: 16, value: 0 }, { property: 'model.yaw', frame: 20, value: 90 },
  { property: 'opacity', frame: 0, value: 1 },
]
const lightKeys = [
  ['light.keyAngle', 0, 144, 0], ['light.keyPower', 2.8, 1.4, 2.8],
  ['light.fillPower', 2.1, .05, 2.1], ['light.rimPower', 1.8, .1, 1.8],
  ['light.ambientPower', .38, .05, .38], ['light.reflection', 1, .04, 1],
].flatMap(([property, ...values]) => values.map((value, i) => ({ property, frame: i * 5, value })))
const materialKeys = [
  ['material.metalnessBias', 0, .88, 0], ['material.roughnessBias', 0, -.5, 0],
].flatMap(([property, ...values]) => values.map((value, i) => ({ property, frame: 10 + i * 5, value })))
const timeline = applyTimelineCommands(base, [...operations,
  ...['import', 'object'].flatMap((shotId, i) => {
    const clipId = 'lighting-' + i
    return [
      { op: 'insert_clip', clipId, role: 'overlay', shotId, startFrame: 224 + i * 24, durationFrames: 24 },
      { op: 'update_clip', clipId, patch: { parameters: { turns: 0 } } },
      { op: 'set_keyframes', clipId, keyframes: [...lightKeys, ...materialKeys] },
    ]
  }),
  { op: 'insert_clip', clipId: 'close', role: 'overlay', shotId: 'import', startFrame: 200, durationFrames: 22, inOffset: 9 },
  { op: 'update_clip', clipId: 'close', patch: { parameters: { turns: 0, centerY: -5 } } },
  { op: 'set_keyframes', clipId: 'close', keyframes: cameraKeys },
  { op: 'set_element_keyframes', clipId: 'close', elementId: 'node-1', keyframes: [
    { property: 'opacity', frame: 0, value: 1, easing: 'easeOut' },
    { property: 'opacity', frame: 5, value: .25, easing: 'easeIn' },
    { property: 'opacity', frame: 8, value: 1 },
  ] },
]).timeline
for (const item of [
  { op: 'set_keyframes', clipId: 'bed', keyframes: lightKeys },
  { op: 'set_keyframes', clipId: 'bed', keyframes: cameraKeys },
  { op: 'set_keyframes', clipId: 'close', keyframes: [{ property: 'material.roughnessBias', frame: 0, value: 2 }] },
  { op: 'set_keyframes', clipId: 'model-0', keyframes: cameraKeys },
  { op: 'set_keyframes', clipId: 'close', keyframes: [{ property: 'camera.zoom', value: 0, frame: 0 }] },
  { op: 'set_element_keyframes', clipId: 'model', elementId: 'node-1', keyframes: cameraKeys },
]) assert.throws(() => applyTimelineCommands(timeline, [item]), /此目标不支持|镜头倍率|粗糙度/)
const swap = applyTimelineCommands(timeline, [{ op: 'replace_clip_asset', clipId: 'close', shotId: 'paper' }]).timeline
assert.deepEqual(swap.tracks.flatMap((t) => t.clips).find((c) => c.id === 'close').keyframes.map((k) => k.property), ['opacity'])
const targets = queryTimeline(timeline, { select: 'elements', ids: ['import'] }).items
assert.deepEqual(targets.map((e) => e.id), ['node-0', 'node-1', 'node-2', 'node-3'])
assert.equal(targets[1].animations[0].clipId, 'model')
assert.equal(targets[2].animations[0].keyframeCount, 3)
assert.equal(targets[3].animations, undefined)
assert.throws(() => applyTimelineCommands(base, [...operations, { ...operations.at(-1), elementId: 'node-9' }]), /node-9/)
const brief = summarizeTimeline(timeline).sources.find((s) => s.id === 'import').graphic
assert.deepEqual(brief.geometry, summary)
assert.equal(brief.glb, undefined)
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
const aroundCut = [201, 202, 203, 204, 205, 206, 207]
const frames = [0, 6, 17, 31, 49, 65, 82, 106, 127, 132, 133, 134, 146, 179, 181, 183, 198, 200, ...aroundCut, 208, 216, 220,
  224, 229, 234, 239, 244, 248, 253, 258, 263, 268, 275]
function diff(a, b, left = 0, right = width) {
  let d = 0
  for (let y = 0; y < height; y++) for (let x = left; x < right; x++) {
    const i = (width * y + x) * 4
    for (let j = 0; j < 3; j++) d += Math.abs(a.data[i + j] - b.data[i + j])
  }
  return d / ((right - left) * height * 3)
}
async function stills(backend, targets = frames) {
  const job = renderProject(dir, { backend, operation: 'still', frames: targets })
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
  const original = await stills('drawai', aroundCut)
  const sliced = applyTimelineCommands(timeline, [
    { op: 'split_clip', clipId: 'close', frame: 203, rightClipId: 'close-right' },
  ]).timeline
  writeTimeline(dir, sliced)
  const saved = readTimeline(dir)
  const keys = queryTimeline(saved, { select: 'keyframes', limit: 100 }).items.filter((key) => key.clipId === 'close-right')
  assert.deepEqual(keys.find((key) => key.property === 'camera.zoom' && key.localFrame === 0).easingRange, [3 / 8, 1])
  assert.deepEqual(keys.find((key) => key.elementId === 'node-1' && key.localFrame === 0).easingRange, [3 / 5, 1])
  const native = await stills('drawai')
  const cutError = Math.max(...aroundCut.map((frame) => diff(native.get(frame), original.get(frame))))
  assert.ok(cutError < .05, '分割后镜头与节点的合成像素偏差 ' + cutError)
  console.log('PASS split inside eased 3D camera and node animations, max RGB MAE', cutError.toFixed(5))
  assert.ok(!existsSync(join(dir, 'entry.gen.jsx')))
  assert.ok(diff(native.get(0), native.get(127)) < .01)
  for (const frame of frames.slice(1, -1).filter((f) => ![127, 183, 198, 220].includes(f))) assert.ok(diff(native.get(0), native.get(frame)) > 1, '三维画面缺失 ' + frame)
  assert.ok(diff(native.get(6), native.get(17)) > 6)
  assert.ok(diff(native.get(31), native.get(49)) > 6)
  for (const x of [0, width / 2]) assert.ok(diff(native.get(0), native.get(106), x, x + width / 2) > 4)
  const rgb = (x, y, frame = 132) => [...native.get(frame).data.slice((width * y + x) * 4, (width * y + x) * 4 + 3)]
  const left = rgb(250, 150), right = rgb(390, 150)
  assert.ok(left[0] - left[1] > 60 && right[1] - right[0] > 60, JSON.stringify({ left, right }))
  assert.deepEqual(rgb(250, 150, 133), rgb(250, 150, 0))
  assert.ok(rgb(320, 150, 133)[1] - rgb(320, 150, 133)[0] > 60)
  const faded = rgb(250, 150, 134)[0]
  assert.ok(faded > 30 && faded < left[0] - 20)
  assert.ok(diff(native.get(179), native.get(181)) > 1)
  assert.ok(diff(native.get(183), native.get(0)) < .01)
  console.log('PASS per-node matrix translation, opacity, parent visibility and isolated clip animation')
  assert.ok(diff(native.get(0), native.get(208)) > diff(native.get(0), native.get(200)) * 2)
  assert.ok(rgb(320, 180, 208)[1] - rgb(320, 180, 208)[0] > 60)
  assert.ok(rgb(320, 180, 216)[0] - rgb(320, 180, 216)[1] > 60)
  // The third node is 0.1 units closer, so the two large panels sit
  // behind the rotation center. At 90 degrees they still project a
  // narrow red/green strip through the off-axis perspective camera.
  assert.ok(diff(native.get(0), native.get(220), 0, 530) < .01)
  assert.ok(diff(native.get(0), native.get(220), 560) < .01)
  assert.ok(diff(native.get(0), native.get(220), 530, 560) > 25)
  assert.ok(rgb(544, 180, 220)[0] > rgb(544, 180, 220)[1])
  assert.ok(rgb(551, 180, 220)[1] > rgb(551, 180, 220)[0])
  console.log('PASS off-axis camera, local zoom, independent heading and color targets')
  assert.ok(diff(native.get(132), native.get(146)) > 1)
  assert.ok(diff(native.get(146), native.get(179)) > 1)
  assert.ok(diff(native.get(198), native.get(0)) < .01)
  for (const start of [224, 248]) {
    const delta = (frame) => diff(native.get(start), native.get(start + frame))
    assert.ok(delta(5) > 1, '布光未改变画面 ' + delta(5))
    assert.ok(delta(15) > .25, '材质未改变画面 ' + delta(15))
    assert.ok(delta(10) < .01 && delta(20) < .01, '往返后材质应回到原始取值')
    console.log('PASS reversible lighting and PBR controls', start, [delta(5), delta(15)].map((v) => v.toFixed(3)))
  }
  console.log('PASS actual lit geometry, isolated simultaneous views, GLB colors, rotation, override and deterministic removal')
  for (const nativeOnly of [true, false]) {
    preview = await openMotionPreview(dir, saved, { nativeOnly })
    const { page } = preview
    await capturePreview(page, 0)
    const loads = () => page.evaluate(() => performance.getEntriesByType('resource').map((v) => v.name)
      .filter((v) => v.endsWith('/three-player.js')).length)
    if (nativeOnly) assert.equal(await loads(), 0, '空镜头不应加载三维运行时')
    // Move away while the following GLB is being initialized. Unmount
    // must remain safe while the GPU links the speculative materials.
    await capturePreview(page, 124)
    await page.evaluate(async () => {
      const { runtime } = window.test
      for (let i = 0; i < 4; i++) {
        runtime.seekTo(124)
        runtime.play()
        for (let n = 0; n < 5 + i; n++) await new Promise(requestAnimationFrame)
        runtime.pause()
        runtime.seekTo(0)
        await new Promise(requestAnimationFrame)
      }
      await new Promise((resolve) => setTimeout(resolve, 750))
    })
    assert.ok(diff(native.get(0), decodePng(await capturePreview(page, 0))) < 2.5)
    if (nativeOnly) assert.equal(await loads(), 1, '播放进入预热窗口应提前装载三维模块')
    console.log('PASS cancelled 3D lookahead stays invisible and disposes cleanly')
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
