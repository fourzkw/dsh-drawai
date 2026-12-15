import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseFragment } from 'parse5'
import { Resvg } from '@resvg/resvg-js'
import { citrusScene } from '../examples/motion/citrus.mjs'
import { citrusModel } from './motion-citrus-model.mjs'
import { writePcm } from './motion-study.mjs'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { applyTimelineCommands, summarizeTimeline } from '../src/motion/commands.js'
import { importGlb, glbSummary, decodeGlb } from '../src/motion/glb.js'
import { buildImportedModel } from '../src/motion/adapters/glb-model.js'
import { compileWebScene } from '../src/motion/web-scene.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { decodePng } from '../src/raster.js'

const label = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8"><rect width="16" height="8" fill="#ff0022"/></svg>').render().asPng()
const fixture = (change) => citrusModel({ label, coating: label, change })
const test = importGlb(fixture((d) => {
  d.materials[0].occlusionTexture = { index: 1, strength: .3 }
  d.materials[0].normalTexture = { index: 0, scale: .5 }
  d.materials[0].emissiveTexture = { index: 0 }
}))
const part = decodeGlb(test.glb).roots[0].children[0].parts[0]
assert.equal(part.uv.count, part.position.count)
assert.equal(part.uv.values.at(-2), 1)
assert.ok(Math.abs(part.uv.values[1] - .998) < .001)
assert.equal(part.material.maps.surface, part.material.maps.occlusion)
for (const change of [
  (d) => { d.images[1].uri = 'unused.jpg' },
  (d) => { d.images[1].mimeType = 'image/jpeg' },
  (d, b) => b.writeUInt32BE(8192, 16),
  (d) => { d.bufferViews[0].byteLength = 24 },
  (d) => { d.bufferViews[1].byteStride = 4 },
  (d) => { d.textures[0].source = 3 },
  (d) => { d.samplers[0].wrapS = 120 },
  (d) => { d.materials[0].occlusionTexture = { index: 0, texCoord: 1 } },
  (d) => { d.materials[0].occlusionTexture = { index: 0, strength: -.1 } },
  (d) => { d.materials[0].normalTexture = { index: 2 } },
  (d) => { d.materials[0].pbrMetallicRoughness.baseColorTexture.extensions = {} },
  (d) => { delete d.meshes[0].primitives[0].attributes.TEXCOORD_0 },
  (d) => { d.accessors[2].normalized = false },
  (d) => { d.accessors[2].count-- },
  (d) => { d.accessors[2].type = 'VEC3' },
]) assert.throws(() => importGlb(fixture(change)), /GLB/)

const model = buildImportedModel(test.glb, {})
let mesh
model.object.traverse((item) => { if (item.material?.map) mesh = item })
const m = mesh.material
assert.equal(m.map, m.emissiveMap)
assert.notEqual(m.map, m.normalMap)
assert.equal(m.map.colorSpace, 'srgb')
assert.equal(m.normalMap.colorSpace, '')
assert.equal(m.aoMap, m.metalnessMap)
assert.equal(m.roughnessMap, m.metalnessMap)
assert.equal(m.normalScale.x, .5)
assert.equal(m.aoMapIntensity, .3)
assert.equal(m.map.flipY, false)
let opens = 0, closes = 0, freed = 0
for (const map of [m.map, m.normalMap, m.aoMap]) map.addEventListener('dispose', () => freed++)
const original = globalThis.createImageBitmap
try {
  globalThis.createImageBitmap = async () => { opens++; return { width: 16, height: 8, close: () => closes++ } }
  await model.loadImages()
  assert.equal(m.map.image, m.normalMap.image)
  assert.equal(opens, 2)
  model.surface('metal')
  assert.equal(mesh.material.map, undefined)
  model.surface('original')
  assert.equal(mesh.material.map, m.map)
} finally {
  model.dispose()
  if (original) globalThis.createImageBitmap = original
  else delete globalThis.createImageBitmap
}
assert.deepEqual([closes, freed], [2, 3])
console.log('PASS 纹理坐标、颜色空间、通道复用、材质切换、释放、尺寸与引用校验')
const bytes = citrusModel()
const imported = importGlb(bytes)
const info = glbSummary(imported.glb)
assert.equal(info.texturePixels, 2359296)
const length = 120, fps = 24, html = citrusScene()
const keys = {
  'camera.zoom': [[0, 1.62], [24, 1.02], [49, 1.07], [89, 1.025], [119, 1.07]],
  'camera.centerX': [[0, -12], [26, -20.6], [60, -21], [100, -20], [119, -20.5]],
  'camera.centerY': [[0, 7], [27, -.25], [52, 1.8], [89, -.4], [119, 1.4]],
  'model.tilt': [[0, 58], [26, 11], [63, 7], [90, 12], [119, 8]],
  'model.roll': [[0, 25], [27, -18], [57, -10], [91, -16], [119, -12]],
  'model.yaw': [[0, -145], [26, 10], [48, -12], [70, 4], [97, -7], [119, 1]],
  'light.keyAngle': [[0, 60], [48, 4], [79, 52], [119, 12]],
}
const base = normalizeTimeline({ version: 2, width: 1280, height: 720, fps, durationInFrames: length,
  shots: [], tracks: [{ id: 'main', role: 'main', clips: [] }] })
const picture = applyTimelineCommands(base, [
  { op: 'create_graphic', sourceId: 'poster', name: '一口柚', graphic: compileWebScene(parseFragment(html)), durationFrames: length },
  { op: 'insert_clip', shotId: 'poster', role: 'main', clipId: 'back', startFrame: 0, durationFrames: length },
  { op: 'create_graphic', sourceId: 'can', name: 'YUZU', graphic: { ...imported, turns: 0,
    color: '#fff7ef', reflection: .83, keyPower: 2.12, ambientPower: .69 }, durationFrames: length },
  { op: 'insert_clip', shotId: 'can', role: 'overlay', clipId: 'product', startFrame: 0, durationFrames: length },
  { op: 'set_keyframes', clipId: 'product', keyframes: Object.entries(keys).flatMap(([property, rows]) =>
    rows.map(([frame, value]) => ({ frame, value, property, easing: frame ? 'cubic-bezier(.45,0,.55,1)' : 'cubic-bezier(.23,.77,.29,1)' }))) },
]).timeline
assert.ok(!JSON.stringify(summarizeTimeline(picture)).includes(imported.glb.data.slice(0, 100)))
if (process.argv.includes('--unit')) process.exit(0)
if (process.argv.includes('--ui')) {
  const { motionProjectBrowser } = await import('./motion-project-browser.mjs')
  const f = await motionProjectBrowser('YUZU · 贴图')
  try {
    const base = await f.a.edit({ action: 'assist', assist: { title: '柚子', durationFrames: 180 } })
    await f.a.edit({ action: 'apply', baseRevision: base.revision, operations: base.operations })
    const { page, screenshot } = await f.a.open()
    await page.evaluate(async (data) => {
      const file = one('[aria-label="导入 GLB 模型"]')
      const upload = new DataTransfer()
      const buffer = Uint8Array.from(atob(data), (x) => x.charCodeAt(0))
      upload.items.add(new File([buffer], 'citrus.glb', { type: 'model/gltf-binary' }))
      file.files = upload.files
      file.dispatchEvent(new Event('change', { bubbles: true }))
      await until(() => one('[aria-label="GLB 信息"]')?.textContent.includes('2 张纹理'), '纹理材质')
      await until(() => [...document.querySelectorAll('canvas')].some((canvas) => {
        if (canvas.width !== 320 || canvas.height !== 200) return false
        const { data } = canvas.getContext('2d').getImageData(0, 0, 320, 200)
        for (let i = 0; i < data.length; i += 4) if (data[i] > 156 && data[i + 2] < 104 && data[i + 3] > 220) return true
        return false
      }), '纹理缩略图')
      one('.wb-save').click()
      await until(() => one('.wb-save:disabled') && !one('.wb-save.dirty'), '保存')
    }, imported.glb.data)
    await screenshot('citrus-editor')
    const { timeline } = await f.b.call('reload')
    const source = timeline.shots.find((s) => s.graphic?.model === 'glb')
    assert.equal(source.graphic.glb.data, imported.glb.data)
    assert.deepEqual(glbSummary(source.graphic.glb), info)
    console.log('PASS 贴图缩略图、工作台导入、保存及第二工作区重开，二进制相同')
  } finally { await f.close() }
}

const root = resolve('.tmp')
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(join(root, 'citrus-study-')), assets = join(dir, 'assets')
const film = process.argv.includes('--film'), keep = film || process.argv.includes('--capture')
const frames = [0, 12, 27, 42, 43, 47, 66, 91, 119]
console.log('Citrus study', dir)
async function stills(backend, timeline, list = frames) {
  const job = renderProject(dir, { backend, operation: 'still', timeline, frames: list })
  assert.equal(job.backend, backend)
  const images = new Map()
  for (const { filename, frame } of (await job.promise).frames) {
    const png = readFileSync(join(dir, '.out', 'qa', filename))
    if (keep && list === frames) writeFileSync(join(dir, backend + '-' + frame + '.png'), png)
    images.set(frame, decodePng(png))
  }
  assert.equal(images.size, list.length)
  return images
}
function diff(a, b) {
  let total = 0
  for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) total += Math.abs(a.data[i] - b.data[i])
  return total / (a.data.length * .75)
}
function play(t, channel) {
  const step = .25, i = Math.floor(t / step)
  const u = t - i * step
  const note = [0, 7, 12, 16, 19, 16, 12, 7, 2, 9, 14, 17, 21, 19, 14, 9, 12, 7, 0, 0][i] || 0
  const oscillator = (f, x = u) => Math.sin(Math.PI * 2 * f * x)
  const high = 261.6256 * 2 ** (note / 12)
  const pop = .115 * oscillator(high, u + .012 * (1 - Math.exp(-25 * u))) * Math.exp(-12 * u)
  const chord = .053 * (oscillator(high / 2) + .4 * oscillator(high * 2.01)) * Math.exp(-18 * u)
  const low = .19 * oscillator(i >= 8 && i < 16 ? 73.4 : 65.4) * Math.exp(-13 * u)
  return Math.min(1, u * 300, (step - u) * 300) * (pop * (i % 2 === channel ? .8 : 1) + chord + (i % 2 ? 0 : low))
}
async function produce() {
  mkdirSync(assets)
  writeFileSync(join(dir, 'citrus.glb'), bytes)
  writeFileSync(join(dir, 'citrus.html'), html)
  writePcm(assets, 'fizz.wav', 5, play)
  const cuts = applyTimelineCommands(picture, [
    { op: 'split_clip', clipId: 'product', frame: 43, rightClipId: 'finish' },
    { op: 'add_audio', cueId: 'fizz', file: 'fizz.wav', role: 'bgm', from: 0, durationInFrames: length,
      gainDb: -2, fadeIn: 1, fadeOut: 9 },
  ]).timeline
  if (process.argv.includes('--studio')) {
    const { stageStudy } = await import('./stage-studio-study.mjs')
    return stageStudy('citrus', cuts, dir)
  }
  writeTimeline(dir, cuts)
  const reopened = readTimeline(dir)
  const native = await stills('drawai', reopened)
  if (!process.argv.includes('--look')) {
    const original = await stills('drawai', picture, [42, 43, 47, 91])
    const error = Math.max(...[...original].map(([n, png]) => diff(png, native.get(n))))
    assert.ok(error < .25, '切分差异 ' + error)
    const alternate = applyTimelineCommands(picture, [{ op: 'update_clip', clipId: 'product',
      patch: { parameters: { surface: 'metal' } } }]).timeline
    const bare = await stills('drawai', alternate, [91])
    assert.ok(diff(bare.get(91), native.get(91)) > 3)
    console.log('PASS 连续镜头和切分重开、材质差异，切分最大 RGB MAE', error)
    await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=0xf00921:size=48x32', '-frames:v', '1', 'label.jpg'], { cwd: dir })
    const jpg = readFileSync(join(dir, 'label.jpg'))
    const changed = structuredClone(picture)
    changed.shots.find((s) => s.id === 'can').graphic.glb = importGlb(citrusModel({ label: jpg, coating: label })).glb
    const red = await stills('drawai', changed, [91])
    assert.ok(diff(red.get(91), native.get(91)) > 3)
    console.log('PASS JPEG 贴图替换与真实渲染')
    const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
    const fontFaces = availableBundledFontFaces(dir).filter((face) => face.family === 'Noto Sans SC')
    const preview = await openMotionPreview(dir, reopened, { nativeOnly: true, fontFaces })
    try {
      let high = 0
      for (const n of [...frames].reverse()) {
        const png = await capturePreview(preview.page, n)
        high = Math.max(high, diff(native.get(n), decodePng(png)))
      }
      assert.ok(high < 2.5, String(high))
      console.log('PASS 倒序定位与独立导出最大 RGB MAE', high)
    } finally { await preview.close() }
    if (process.argv.includes('--remotion')) {
      const alt = await stills('remotion', reopened)
      const maximum = Math.max(...frames.map((n) => diff(native.get(n), alt.get(n))))
      assert.ok(maximum < 2.5, String(maximum))
      console.log('PASS 兼容导出最大 RGB MAE', maximum)
    }
  }
  if (film) {
    const job = renderProject(dir, { backend: 'drawai', operation: 'full', render: { crf: 14, preset: 'medium' } })
    assert.equal((await job.promise).frames, length)
    console.log('PASS 带配乐的罐身旋转与镜头动画', job.output)
  }
}
try { await produce() } finally {
  if (!keep) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
}
