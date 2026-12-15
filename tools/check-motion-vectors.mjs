import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseFragment } from 'parse5'
import { ridgeScene } from '../examples/motion/ridge.mjs'
import { writePcm } from './motion-study.mjs'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { compileWebScene, validateWebScene, webSceneContents } from '../src/motion/web-scene.js'
import { expandSceneEdits } from '../src/motion/web-authoring.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { decodePng } from '../src/raster.js'

const html = ridgeScene()
const compile = (input) => compileWebScene(parseFragment(input))
const graphic = compile(html)
assert.equal(graphic.title, '暮山')
assert.equal(graphic.texts.series, '远山手记  /  其一')
const elements = webSceneContents(graphic.scene).elements
assert.ok(elements.some((e) => e.id === 'ridge' && e.tag === 'path'))
assert.equal(graphic.scene.motion.length, 21)
const vector = (body) => `<svg data-width="480" data-height="270" data-duration="1" viewBox="0 0 480 270">${body}</svg>`
for (const bad of [
  '<script>const t=gsap.timeline();t.set("svg",{x:0})</script>', '<image href="other.svg"/>',
  '<a href="other.svg"><text>go</text></a>', '<foreignObject><div>外部布局</div></foreignObject>',
  '<use href="#shape"/>', '<style>svg{display:none}</style>', '<animate attributeName="x"/>',
  '<path d="M0 0" onclick="noop()"/>', '<circle fill="url(#missing)"/>', '<circle fill="url(file:x)"/>',
  '<rect stroke="url(https://example.invalid)"/>', '<rect style="fill:url(https://example.invalid)"/>',
  '<circle data-editable="title"/>', '<linearGradient id="a" xlink:href="x"/>',
  '<clipPath id="c"><g clip-path="url(#c)"/></clipPath>', '<text><circle/></text>',
  '<defs><clipPath id="x"></clipPath></defs><rect fill="url(#x)"/>',
  '<linearGradient id="s"/><radialGradient id="s"/><path stroke="url(#s)"/>',
  '<svg viewBox="0 0 1 -1"/>', '<path d="invalid"/>', '<circle r="NaN"/>', '<stop/>',
]) assert.throws(() => compile(vector(bad)), /HTML 动画/, bad)
for (const bad of [
  '<section data-width="40" data-height="40" data-duration="1"><path d="M0 0"/></section>',
  '<section data-width="40" data-height="40" data-duration="1"></section>' +
    '<script>const t=gsap.timeline();t.fromTo("section",{strokeWidth:1},{strokeWidth:0})</script>',
]) assert.throws(() => compile(bad), /HTML 动画/)
const tile = '<pattern id="grain" patternUnits="userSpaceOnUse" width="14" height="14"><circle cx="3" cy="3" r="2" fill="#d2c2aa"/></pattern>'
const panel = vector('<defs>' + tile + '</defs><rect width="480" height="270" fill="url(#grain)"/>')
const panelEdit = { op: 'create_web_scene', sourceId: 'art', clipId: 'card', html: panel, durationFrames: 15, newTrackId: 'paper' }
const [master, instance] = expandSceneEdits([panelEdit], 30)
assert.equal(master.durationFrames, 30)
assert.equal(instance.durationFrames, 15)
assert.equal(instance.newTrackId, 'paper')
assert.deepEqual(expandSceneEdits([{ op: 'create_graphic', sourceId: 'art', graphic: { preset: 'html', html: panel } }], 30)[0].graphic, master.graphic)
for (const payload of [tile.replace('width="14"', 'width="0"'), tile.replace('width="14"', 'width="4096"'),
  tile.replace('userSpaceOnUse', 'objectBoundingBox'), tile.replace('#d2c2aa', 'url(#grain)'),
  tile.replace('circle', 'image'), tile.replace('circle', 'pattern')])
  assert.throws(() => compile(panel.replace(tile,payload)), /HTML 动画/)
assert.throws(() => expandSceneEdits([{ ...panelEdit, newTrackId: '../invalid' }], 30), /newTrackId/)
assert.throws(() => expandSceneEdits([{ ...panelEdit, unknownInput: true }], 30), /unknownInput.*durationFrames/)
assert.throws(() => expandSceneEdits([{ ...panelEdit, durationFrames: -1 }], 30), /durationFrames/)
assert.throws(() => expandSceneEdits([{ op:'create_graphic', graphic:{preset:'html',html:panel,scene:graphic.scene} }], 30), /同时/)
console.log('PASS SVG dot screens, explicit HTML masters, track ids and trim lengths')
const edited = structuredClone(graphic.scene)
const svg = edited.root.children.find((part) => part.tag === 'svg')
svg.children.push({ tag: 'image', attrs: { href: 'remote' }, children: [] })
assert.throws(() => validateWebScene(edited), /SVG/)
console.log('PASS SVG 图层、可改文案、同图渐变与裁剪，拒绝动态元素、外部引用及未校验存档')

const fps = 24, length = 6 * fps
const empty = normalizeTimeline({ version: 2, width: 1280, height: 720, fps, durationInFrames: length,
  shots: [], tracks: [{ id: 'main', role: 'main', clips: [] }] })
const draft = expandSceneEdits([{ op: 'create_web_scene', sourceId: 'ridge', clipId: 'vista', role: 'main',
  name: '暮山', html }], fps)
const picture = applyTimelineCommands(empty, draft).timeline
const divided = applyTimelineCommands(picture, [{ op: 'split_clip', clipId: 'vista', frame: 59, rightClipId: 'ridge-end' }]).timeline
const right = compileTimeline(divided).shots.find((s) => s.id === 'ridge-end')
assert.equal(right.inOffset, 59)
assert.equal(right.graphic.title, '暮山')
const index = right.graphic.scene.motion.findIndex((v) => v.layer === 'ridge')
const local = applyTimelineCommands(divided, [{ op: 'update_clip', clipId: 'ridge-end',
  patch: { parameters: { title: '山行', tweens: { [index]: { to: { strokeDashoffset: 20 } } } } } }]).timeline
const parts = compileTimeline(local).shots
assert.deepEqual(parts.map((s) => s.graphic.title), ['暮山', '山行'])
assert.deepEqual(parts.map((s) => s.graphic.scene.motion[index].to.strokeDashoffset), [0, 20])
console.log('PASS 裁切保留时间位置，另一片段的文字和描边可以单改')

if (process.argv.includes('--unit')) process.exit(0)
if (process.argv.includes('--ui')) {
  const { motionProjectBrowser } = await import('./motion-project-browser.mjs')
  const f = await motionProjectBrowser('暮山 · 矢量场景')
  try {
    const base = await f.a.edit({ action: 'assist', assist: { title: '山间', durationFrames: 180 } })
    await f.a.edit({ action: 'apply', baseRevision: base.revision, operations: base.operations })
    const { page, screenshot } = await f.a.open()
    await page.evaluate(async ({ html, index }) => {
      const file = one('[aria-label="导入 HTML 动画"]')
      const upload = new DataTransfer()
      upload.items.add(new File([html], '暮山.html', { type: 'text/html' }))
      file.files = upload.files
      file.dispatchEvent(new Event('change', { bubbles: true }))
      await until(() => one('.wb-tween summary'), '导入矢量动画')
      one('.wb-tween summary').click()
      change(one('[aria-label="选择动画段"]'), String(index))
      const endpoint = () => one('.wb-tween input[name="to-strokeDashoffset"]')
      await until(() => endpoint(), '金色山脊')
      change(endpoint(), '20')
      one('.wb-tween button[type="submit"]').click()
      await until(() => one('.wb-tween select').selectedOptions[0].textContent.includes('◆'), '修改描边偏移')
      one('.wb-tween').scrollIntoView({ block: 'center' })
    }, { html, index })
    await screenshot('ridge-editor')
    await page.evaluate(async () => {
      one('.wb-save').click()
      await until(() => one('.wb-save:disabled') && !one('.wb-save.dirty'), '保存')
    })
    const { timeline } = await f.b.call('reload')
    const shot = timeline.shots.find((s) => s.graphic?.preset === 'html')
    assert.deepEqual(shot.graphic.scene, graphic.scene)
    const clip = timeline.tracks.flatMap((t) => t.clips).find((c) => c.shotId === shot.id)
    assert.deepEqual(clip.parameters.tweens, { [index]: { to: { strokeDashoffset: 20 } } })
    console.log('PASS 工作台导入与宿主预编译的 SVG 树一致，修改描边后跨工作区重开')
  } finally { await f.close() }
}
const root = resolve('.tmp')
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(join(root, 'ridge-study-'))
const assets = join(dir, 'assets')
const film = process.argv.includes('--film')
const keep = film || process.argv.includes('--capture')
console.log('Vector study', dir)
const frames = [0, 11, 28, 58, 59, 67, 94, 119, 143]
const maxDiff = (actual, expected) => {
  let total = 0
  const a = decodePng(actual).data, b = decodePng(expected).data
  assert.equal(a.length, b.length)
  for (let i = 0; i < a.length; i++) if (i % 4 !== 3) total += Math.abs(a[i] - b[i])
  return total / (a.length * .75)
}

async function stills(backend, timeline) {
  const results = new Map()
  const job = renderProject(dir, { backend, operation: 'still', timeline, frames })
  assert.equal(job.backend, backend)
  for (const row of (await job.promise).frames) {
    const png = readFileSync(join(dir, '.out', 'qa', row.filename))
    results.set(row.frame, png)
    if (keep) writeFileSync(join(dir, backend + '-' + row.frame + '.png'), png)
  }
  assert.equal(results.size, frames.length)
  return results
}
const score = [[0, 146.832, .14], [.14, 220, .085], [.54, 293.665, .075], [.96, 440, .052],
  [1.68, 659.255, .04], [2.6, 329.628, .058], [3.19, 293.665, .04], [3.62, 110, .076], [3.88, 220, .055]]
function play(t, side) {
  return score.reduce((sum, [on, hz, gain], i) => {
    const u = t - on - (side === i % 2 ? 0 : .007)
    if (u < 0) return sum
    const phase = Math.PI * 2 * u * (hz + .13 * side)
    return sum + gain * Math.min(1, u * 62) * Math.exp(-u * .72) * (Math.sin(phase) +
      .23 * Math.sin(phase * 2.007) * Math.exp(-u) + .085 * Math.sin(phase * 3.14) * Math.exp(-3 * u))
  }, 0)
}

async function produce() {
  mkdirSync(assets)
  writeFileSync(join(dir, 'ridge.html'), html)
  writePcm(assets, 'ridge.wav', 6, play)
  const audio = { op: 'add_audio', cueId: 'evening', file: 'ridge.wav', role: 'bgm', from: 0, durationInFrames: length,
    gainDb: -1, fadeIn: 1, fadeOut: 18 }
  const timeline = applyTimelineCommands(divided, [audio]).timeline
  if (process.argv.includes('--studio')) {
    const { stageStudy } = await import('./stage-studio-study.mjs')
    return stageStudy('ridge', timeline, dir)
  }
  writeTimeline(dir, timeline)
  const saved = readTimeline(dir)
  const native = await stills('drawai', saved)
  const whole = await stills('drawai', picture)
  const joinError = Math.max(...frames.map((n) => maxDiff(native.get(n), whole.get(n))))
  assert.ok(joinError < .02, String(joinError))
  const first = decodePng(native.get(0)), last = decodePng(native.get(143))
  assert.ok(maxDiff(native.get(0), native.get(143)) > 4)
  const rgb = (image, x, y) => [...image.data.slice((y * 1280 + x) * 4, (y * 1280 + x) * 4 + 3)]
  assert.ok(rgb(first, 864, 129)[0] > 240 && rgb(first, 864, 129)[1] > 212, '初始日轮')
  assert.ok(rgb(last, 864, 129)[1] < 220, '落日')
  assert.ok(rgb(last, 34, 711)[0] < 60 && rgb(last, 34, 711)[2] > 20, '前景山脊可见')
  console.log('PASS 日轮与深色前景，连续动画和剪成两段再打开的最大平均像素差', joinError)
  if (film) {
    const job = renderProject(dir, { backend: 'drawai', operation: 'full', render: { crf: 14, preset: 'medium' } })
    assert.equal((await job.promise).frames, length)
    console.log('PASS 六秒原创配乐及矢量成片', job.output)
  }
  const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
  const fontFaces = availableBundledFontFaces(dir).filter((face) => ['Noto Sans SC', 'Noto Serif SC'].includes(face.family))
  const preview = await openMotionPreview(dir, saved, { nativeOnly: true, fontFaces })
  try {
    let error = 0
    for (const n of [...frames].reverse()) {
      const png = await capturePreview(preview.page, n)
      error = Math.max(error, maxDiff(native.get(n), png))
      if (keep) writeFileSync(join(dir, 'preview-' + n + '.png'), png)
    }
    assert.ok(error < .2, String(error))
    console.log('PASS 9 个指定帧倒序定位，预览与独立导出最大帧均差', error)
  } finally { await preview.close() }
  if (process.argv.includes('--remotion')) {
    const alternate = await stills('remotion', saved)
    const error = Math.max(...frames.map((n) => maxDiff(native.get(n), alternate.get(n))))
    assert.ok(error < .2, String(error))
    console.log('PASS 兼容导出 9 帧最大帧均差', error)
  }
}
try { await produce() } finally {
  if (!keep) await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
}
