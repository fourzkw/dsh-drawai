import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { echoScene } from '../examples/motion/echo.mjs'
import { writePcm } from './motion-study.mjs'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { expandSceneEdits } from '../src/motion/web-authoring.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { webTweenPose } from '../src/motion/web-tweens.js'
import { decodePng } from '../src/raster.js'

const fps = 24, length = 6 * fps
const empty = normalizeTimeline({ version: 2, width: 1280, height: 720, fps, durationInFrames: length,
  shots: [], tracks: [{ id: 'main', role: 'main', clips: [] }] })
const html = echoScene()
const draft = expandSceneEdits([{ op: 'create_web_scene', sourceId: 'sound', clipId: 'echo', role: 'main',
  name: '回声', html }], fps)
const picture = applyTimelineCommands(empty, draft).timeline
const split = applyTimelineCommands(picture, [
  { op: 'split_clip', clipId: 'echo', frame: 54, rightClipId: 'answer' },
  { op: 'add_audio', cueId: 'pulse', file: 'pulse.wav', role: 'bgm', from: 0, durationInFrames: length,
    gainDb: -1, fadeIn: 1, fadeOut: 10 },
]).timeline
const altered = applyTimelineCommands(split, [{ op: 'update_clip', clipId: 'answer',
  patch: { parameters: { tweens: { 1: { to: { 'attr.stroke': '#cc8844' } } } } } }]).timeline
const [before, after] = compileTimeline(altered).shots
assert.notEqual(before.graphic.scene.motion[1].to['attr.stroke'], after.graphic.scene.motion[1].to['attr.stroke'])
assert.equal(after.inOffset, 54)
console.log('PASS', before.graphic.scene.motion.length, '条时间段可在切分后单独修改')

// Sample every rendered shape, including the peak of each cubic curve, to
// catch collisions with the title and the scan line during transitions.
const rings = new Map()
for (const v of before.graphic.scene.motion) if (v.layer.startsWith('tone-')) {
  if (!rings.has(v.layer)) rings.set(v.layer, [])
  rings.get(v.layer).push(v)
}
let padding = Infinity
for (let frame = 0; frame < length; frame++) for (const group of rings.values()) {
  const path = webTweenPose(group, frame / fps)['attr.d']
  const values = path.match(/-?\d+(?:\.\d+)?/g).map(Number)
  for (let i = 0; i + 7 < values.length; i += 6) {
    for (let j = 0; j <= 24; j++) {
      const t = j / 24, u = 1 - t
      const coord = (k) => values[k] * u ** 3 + 3 * values[k + 2] * u ** 2 * t +
        3 * values[k + 4] * u * t ** 2 + values[k + 6] * t ** 3
      const x = coord(i), y = coord(i + 1)
      padding = Math.min(padding, x - 470, 1280 - x, y, 630 - y)
    }
  }
}
assert.ok(padding > 20, '边界余量 ' + padding)
console.log('PASS 全部 144 帧的声纹与左侧标题、下方刻度及画面边缘的最小采样间距', padding)
const notes = [48, 55, 62, 67, 70, 74, 79, 82, 50, 57, 62, 69, 72, 74, 79, 74, 43, 50, 58, 62, 67, 70, 74, 77]
function synth(time, channel) {
  let sum = 0
  const step = 3 / 13
  for (let i = 0; i < notes.length; i++) {
    const t = time - i * step - .045 - (i % 3 === channel ? 0 : .012)
    if (t < 0 || t > 2.35) continue
    const hz = 440 * 2 ** ((notes[i] - 69) / 12)
    const phase = Math.PI * 2 * t * hz
    const pan = .7 + .3 * Math.sin(i * 1.72 + channel * Math.PI)
    const e = Math.min(1, t * 120) * Math.exp(-3.85 * t)
    sum += pan * e * .25 * Math.sin(phase + 1.85 * Math.sin(2 * phase) * Math.exp(-14 * t))
    sum += pan * e * .05 * Math.sin(phase * 3.012)
    if (!(i % 8)) sum += .24 * Math.sin(phase / 2 + .6 * Math.sin(phase)) * Math.exp(-1.7 * t) * Math.min(1, t * 8)
    if (i % 4 === 0) sum += .18 * Math.sin(6.283 * (51 * t + 4.5 * (1 - Math.exp(-34 * t)))) * Math.exp(-10 * t)
  }
  return Math.tanh(1.25 * sum) * .9
}

function distance(a, b) {
  const first = decodePng(a), second = decodePng(b)
  assert.equal(first.data.length, second.data.length)
  let total = 0
  for (let i = 0; i < first.data.length; i++) if (i % 4 !== 3) total += Math.abs(first.data[i] - second.data[i])
  return total / (first.data.length * .75)
}
const look = process.argv.includes('--look')
const keep = process.argv.includes('--film') || process.argv.includes('--capture') || look
const frames = [0, 17, 39, 53, 54, 67, 84, 109, 143]
mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp', 'echo-study-'))
console.log('Echo', dir)
async function take(backend, timeline, list = frames) {
  const shot = renderProject(dir, { backend, operation: 'still', timeline, frames: list })
  assert.equal(shot.backend, backend)
  const result = new Map()
  for (const row of (await shot.promise).frames) {
    const frame = readFileSync(join(dir, '.out', 'qa', row.filename))
    result.set(row.frame, frame)
    if (keep && list === frames) writeFileSync(join(dir, backend + '-' + row.frame + '.png'), frame)
  }
  assert.equal(result.size, list.length)
  return result
}
async function produce() {
  const assets = join(dir, 'assets')
  mkdirSync(assets)
  writeFileSync(join(dir, 'echo.html'), html)
  writePcm(assets, 'pulse.wav', 6, synth)
  if (process.argv.includes('--studio')) {
    const { stageStudy } = await import('./stage-studio-study.mjs')
    return stageStudy('echo', split, dir)
  }
  writeTimeline(dir, split)
  const saved = readTimeline(dir)
  const native = await take('drawai', saved)
  if (!look) {
    assert.ok(distance(native.get(39), native.get(84)) > 4)
    const check = async (other) => {
      const delta = Math.max(...Array.from(other, ([n, png]) => distance(native.get(n), png)))
      assert.ok(delta < .2, String(delta))
      return delta
    }
    console.log('PASS 改动后读盘、切分连续性，最大 RGB 帧均差', await check(await take('drawai', picture, [39, 53, 54, 67, 84, 143])))
    const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
    const fontFaces = availableBundledFontFaces(dir).filter((face) => ['Noto Sans SC', 'Noto Serif SC'].includes(face.family))
    const preview = await openMotionPreview(dir, saved, { nativeOnly: true, fontFaces })
    try {
      const samples = new Map()
      for (const n of [...frames].reverse()) samples.set(n, await capturePreview(preview.page, n))
      console.log('PASS 工作台倒序定位 9 帧，最大 RGB 帧均差', await check(samples))
    } finally { await preview.close() }
    if (process.argv.includes('--remotion'))
      console.log('PASS 兼容导出 9 帧，最大 RGB 帧均差', await check(await take('remotion', saved)))
    if (process.argv.includes('--film')) {
      const film = renderProject(dir, { backend: 'drawai', operation: 'full', render: { crf: 14, preset: 'medium' } })
      assert.equal((await film.promise).frames, length)
      console.log('PASS 《回声》原生合成与原创配乐', film.output)
    }
  }
}
try {
  await produce()
} finally {
  if (!keep) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
