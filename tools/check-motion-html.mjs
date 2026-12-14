import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseFragment } from 'parse5'
import { movingScene } from './motion-html-fixture.mjs'
import { applyTimelineCommands, summarizeTimeline } from '../src/motion/commands.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { compileWebScene, webSceneTime, validateWebScene } from '../src/motion/web-scene.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { decodePng } from '../src/raster.js'

const compile = (markup) => compileWebScene(parseFragment(markup))
const input = compile(movingScene)
for (const markup of [
  '<script>alert(1)</script>', '<iframe></iframe>', '<p onclick="alert(1)"></p>', '<img src="test.png">',
  '<style>@import "remote.css"</style>', '<style>.p{background:u/**/rl(//test)}</style>',
  '<style>.p{content:"/*";background:url(test);/* */}</style>',
  '<style>.p{background:IMAGE-SET("test.png" 1x)}</style>', '<style>.p{background:u\\72l(test)}</style>',
  '<style>:host{display:none}</style>', '<i style="background:url(data:image)"></i>', '<audio></audio>',
  '<div data-start="-1"></div>', '<p data-editable="title"><b>word</b></p>', '<span data-duration="9999"></span>',
  '<p>'.repeat(701), 'x'.repeat(192 * 1024),
]) assert.throws(() => compile(movingScene.replace('</section>', markup + '</section>')), /HTML 动画/)
assert.throws(() => validateWebScene({ ...input.scene, css: 'a{background:url(file.png)}' }))
assert.throws(() => validateWebScene({ ...input.scene, root: { ...input.scene.root, tag: 'script' } }))
assert.throws(() => compile('<div></div>'))
assert.throws(() => compile(movingScene + '<div></div>'))
const graphic = graphicOptions({ ...input, background: '#122035', accent: '#25d4bd' })
const example = compile(readFileSync(new URL('../examples/motion/studio-title.html', import.meta.url), 'utf8'))
assert.equal(example.title, '立方阵')
assert.equal(example.scene.duration, 3)
assert.throws(() => graphicOptions(graphic, { scene: input.scene }))
assert.throws(() => graphicOptions(graphic, { tint: true }))
assert.equal(graphic.title, '第一章')
assert.equal(webSceneTime(graphic, 12, 24), .5)
assert.equal(webSceneTime(graphic, 52, 24), 47 / 24)
assert.equal(webSceneTime({ ...graphic, loop: true }, 60, 24), .5)
assert.equal(webSceneTime({ ...graphic, rate: .5, reverse: true }, 24, 24), 47 / 24 - .5)
const width = 480, height = 270, fps = 24
const base = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames: 96, shots: [],
  tracks: [{ id: 'main', role: 'main', clips: [] }],
})
const timeline = applyTimelineCommands(base, [
  { op: 'create_graphic', sourceId: 'card', graphic },
  { op: 'insert_clip', clipId: 'one', role: 'main', shotId: 'card', startFrame: 0, durationFrames: 48 },
  { op: 'capture_sequence', sourceId: 'nested', clipIds: ['one'] },
  { op: 'insert_clip', clipId: 'two', role: 'main', shotId: 'nested', startFrame: 48, durationFrames: 48 },
  { op: 'update_clip', clipId: 'one', patch: { parameters: { title: '第二章' } } },
]).timeline
assert.equal(timeline.shots[0].sourceDurationFrames, 48)
const summary = summarizeTimeline(timeline).sources[0].graphic
assert.equal(summary.scene, undefined)
assert.equal(summary.duration, 2)
assert.deepEqual(resolveExportBackend(timeline, { backend: 'drawai' }), { backend: 'drawai', needsFonts: true })
console.log('PASS HTML import, script, resource and attribute guards, local timing, trim and source summary')
if (process.argv.includes('--unit')) process.exit(0)
const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-html-'))
const frames = [0, 11, 12, 18, 23, 24, 47, 48, 65, 71, 95]
function diff(a, b) {
  let total = 0
  for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) total += Math.abs(a.data[i] - b.data[i])
  return total / (width * height * 3)
}
function check(image, frame) {
  const local = frame % 48
  const pixel = (x, y) => [...image.data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)]
  const dark = [18, 32, 53]
  const cx = 40 + local * 8
  assert.deepEqual(pixel(0, 0), dark)
  assert.deepEqual(pixel(cx, 120), [37, 212, 189], '主图形位置 ' + frame)
  assert.deepEqual(pixel(cx + 21, 120), dark, '主图形边界 ' + frame)
  const orange = local >= 12 && local < 24
  const x = orange ? 32 + (local - 12) * 8 : 32
  assert.deepEqual(pixel(x, 212), orange ? [242, 105, 50] : dark, '子元素相对时间 ' + frame)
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
  for (const [frame, image] of native) check(image, frame)
  assert.ok(diff(native.get(0), native.get(48)) > .1, '文案应能按实例编辑')
  console.log('PASS CSS keyframes, timed child, per-instance text, first frame of nested composition')
  const fontFaces = availableBundledFontFaces(dir).filter((face) => face.family === 'Noto Sans SC')
  for (const nativeOnly of [true, false]) {
    preview = await openMotionPreview(dir, saved, { nativeOnly, fontFaces })
    const deltas = []
    for (const n of [...frames].reverse()) {
      const image = decodePng(await capturePreview(preview.page, n))
      check(image, n)
      deltas.push(diff(native.get(n), image))
    }
    await preview.page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 180)))
    const paused = await preview.page._client().send('Page.captureScreenshot', { format: 'png' })
    check(decodePng(Buffer.from(paused.value.data, 'base64')), 0)
    const stats = await preview.page.evaluate(() => ({ errors: window.test.errors, backend: window.test.backends.at(-1) }))
    assert.deepEqual(stats.errors, [])
    assert.match(stats.backend, /HTML/)
    assert.ok(Math.max(...deltas) < .5, JSON.stringify(deltas))
    console.log('PASS HTML reverse seeks and pause', nativeOnly ? 'native' : 'bundle', 'max RGB MAE', Math.max(...deltas))
    await preview.close()
    preview = null
  }
  const remotion = await stills('remotion')
  for (const [frame, image] of remotion) check(image, frame)
  const deltas = frames.map((n) => diff(native.get(n), remotion.get(n)))
  assert.ok(Math.max(...deltas) < .5, JSON.stringify(deltas))
  console.log('PASS HTML Remotion compatibility, max RGB MAE', Math.max(...deltas))
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
