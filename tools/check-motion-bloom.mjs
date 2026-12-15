import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseFragment } from 'parse5'
import { bloomScene } from '../examples/motion/bloom.mjs'
import { bloomModel } from './motion-bloom-model.mjs'
import { writePcm } from './motion-study.mjs'
import { measureGlbShot } from './motion-model-bounds.mjs'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { importGlb } from '../src/motion/glb.js'
import { compileWebScene } from '../src/motion/web-scene.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { decodePng } from '../src/raster.js'

const length = 144, fps = 24, bytes = bloomModel(), html = bloomScene()
const keys = {
  'model.tilt': [[0, -62], [45, -35], [88, -12], [123, -2], [143, 3]],
  'model.yaw': [[0, 17], [65, -15], [126, 0], [143, 4]],
  'model.roll': [[0, -23], [85, 17], [143, 35]],
  'camera.zoom': [[0, 2.06], [18, 1.99], [49, 1.225], [70, 1.18], [143, 1.22]],
  'camera.centerX': [[0, -6.9], [17, -7.7], [43, -14.35], [77, -13.25], [143, -13.95]],
  'camera.centerY': [[0, -5.2], [15, -5.1], [30, -6.8], [57, 2.8], [90, 2.2], [127, 0], [143, -.3]],
  'light.keyAngle': [[0, -56], [73, 18], [115, -8], [143, -28]],
}
const base = normalizeTimeline({ version: 2, width: 1280, height: 720, fps, durationInFrames: length,
  shots: [], tracks: [{ id: 'main', role: 'main', clips: [] }] })
const picture = applyTimelineCommands(base, [
  { op: 'create_graphic', sourceId: 'dial', name: '花时 · 刻度', graphic: compileWebScene(parseFragment(html)), durationFrames: length },
  { op: 'insert_clip', shotId: 'dial', role: 'main', clipId: 'paper', startFrame: 0, durationFrames: length },
  { op: 'create_graphic', sourceId: 'flower', name: '花时 · 机芯', graphic: { ...importGlb(bytes), color: '#ffeccc',
    keyPower: 3, fillPower: 1.6, ambientPower: .37, reflection: 1.25 } },
  { op: 'insert_clip', shotId: 'flower', role: 'overlay', clipId: 'bloom', startFrame: 0, durationFrames: length },
  { op: 'set_keyframes', clipId: 'bloom', keyframes: Object.entries(keys).flatMap(([property, rows]) =>
    rows.map(([frame, value]) => ({ frame, value, property, easing: 'cubic-bezier(.37,.13,.55,.95)' }))) },
]).timeline

const bounds = measureGlbShot(picture, 'bloom', [858, 360])
const margin = 285 - Math.max(...bounds.map((v) => v.radius))
const offset = Math.max(...bounds.map((v) => Math.hypot((v.left + v.right) / 2 - 858, (v.top + v.bottom) / 2 - 360)))
if (process.argv.includes('--bounds')) {
  console.table(bounds.filter(({ frame }) => !(frame % 8) || frame === 143).map((v) => ({
    frame: v.frame, x: Math.round((v.left + v.right) / 2), y: Math.round((v.top + v.bottom) / 2),
    radius: Math.round(v.radius), cx: v.centerX.toFixed(2), cy: v.centerY.toFixed(2),
  })))
  console.log('margin', margin, 'offset', offset)
  process.exit(0)
}
assert.ok(margin >= 3 && offset < 26, '模型边界越出表盘 ' + [margin, offset])
console.log('PASS 144 帧三维模型边界，表盘内圈最小余量', margin, 'px，最大中心偏离', offset)

// A small stereo music box with a pitched escapement and lingering second hits.
const melody = [[0, 12], [.375, 19], [.75, 24], [1.125, 26], [1.5, 15], [1.875, 22], [2.25, 29], [2.625, 26],
  [3, 17], [3.375, 24], [3.75, 31], [4.125, 34], [4.5, 12], [4.56, 19], [4.62, 26], [4.68, 31]]
function play(t, channel) {
  const tone = (x) => Math.sin(2 * Math.PI * x)
  let y = 0
  for (const [i, [start, note]] of melody.entries()) {
    const u = t - start - (i % 2 === channel ? 0 : .008)
    if (u < 0 || u > 2.4) continue
    const phase = 146.8324 * 2 ** (note / 12) * u
    const strike = tone(phase) + .38 * Math.exp(-3.6 * u) * tone(phase * 2.017) + .14 * Math.exp(-11 * u) * tone(phase * 4.2)
    y += .135 * Math.min(1, u * 330) * strike * Math.exp(-3 * u) * (i % 2 === channel ? 1 : .7)
  }
  const click = t % .5
  y += .023 * Math.sin(click * (16000 - click * 90000)) * Math.exp(-135 * click)
  y += .055 * Math.min(1, t * 1.8) * (tone(73.4162 * t) + .5 * tone(t * (channel ? 220.22 : 219.89)))
  return y * Math.min(1, 1.4 * (6 - t))
}

const root = resolve('.tmp')
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(join(root, 'bloom-study-')), assets = join(dir, 'assets')
const film = process.argv.includes('--film'), look = process.argv.includes('--look')
const keep = film || look || process.argv.includes('--capture')
const frames = look ? [0, 28, 52, 89, 131] : [0, 27, 52, 53, 54, 64, 89, 110, 143]
console.log('Bloom study', dir)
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
  assert.equal(a.data.length, b.data.length)
  let total = 0
  for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) total += Math.abs(a.data[i] - b.data[i])
  return total / (a.data.length * .75)
}
async function produce() {
  mkdirSync(assets)
  writeFileSync(join(dir, 'flora.glb'), bytes)
  writeFileSync(join(dir, 'clock.html'), html)
  writePcm(assets, 'bells.wav', 6, play)
  const cuts = applyTimelineCommands(picture, [
    { op: 'split_clip', clipId: 'bloom', frame: 53, rightClipId: 'corolla' },
    { op: 'add_audio', cueId: 'bells', file: 'bells.wav', role: 'bgm', from: 0, durationInFrames: length,
      gainDb: -2, fadeIn: 1, fadeOut: 8 },
  ]).timeline
  if (process.argv.includes('--studio')) {
    const { stageStudy } = await import('./stage-studio-study.mjs')
    return stageStudy('bloom', cuts, dir)
  }
  writeTimeline(dir, cuts)
  const reopened = readTimeline(dir)
  const native = await stills('drawai', reopened)
  if (!look) {
    const original = await stills('drawai', picture, [52, 53, 54, 89])
    const error = Math.max(...[...original].map(([n, png]) => diff(png, native.get(n))))
    assert.ok(error < .35, '切分差异 ' + error)
    const locked = applyTimelineCommands(picture, [{ op: 'update_clip', clipId: 'bloom',
      patch: { parameters: { glbTake: -1 } } }]).timeline
    const still = await stills('drawai', locked, [27])
    const movement = diff(native.get(27), still.get(27))
    assert.ok(movement > 1, '内置动作未播放')
    console.log('PASS 内置动作与静态差异', movement, '切分帧前后最大 RGB MAE', error)
    const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
    const fontFaces = availableBundledFontFaces(dir).filter((face) => face.family === 'Noto Sans SC')
    const preview = await openMotionPreview(dir, reopened, { nativeOnly: true, fontFaces })
    try {
      let high = 0
      for (const n of [...frames].reverse()) {
        const png = await capturePreview(preview.page, n)
        high = Math.max(high, diff(native.get(n), decodePng(png)))
      }
      assert.ok(high < 2, String(high))
      console.log('PASS 倒序定位与独立导出最大 RGB MAE', high)
    } finally { await preview.close() }
    if (process.argv.includes('--remotion')) {
      const alt = await stills('remotion', reopened)
      const maximum = Math.max(...frames.map((n) => diff(native.get(n), alt.get(n))))
      assert.ok(maximum < 2, String(maximum))
      console.log('PASS 兼容导出最大 RGB MAE', maximum)
    }
  }
  if (film) {
    const job = renderProject(dir, { backend: 'drawai', operation: 'full', render: { crf: 14, preset: 'medium' } })
    assert.equal((await job.promise).frames, length)
    console.log('PASS 带配乐的《花时》', job.output)
  }
}
try { await produce() } finally {
  if (!keep) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
}
