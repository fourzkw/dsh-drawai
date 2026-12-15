import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseFragment } from 'parse5'
import { queryTimeline } from '../src/motion/operation-loop.js'
import { webTweenPose } from '../src/motion/web-tweens.js'
import { movingScene, notationScene } from './motion-html-fixture.mjs'
import { applyTimelineCommands, summarizeTimeline } from '../src/motion/commands.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { compileWebScene, webSceneTime, validateWebScene } from '../src/motion/web-scene.js'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { decodePng } from '../src/raster.js'

const compile = (markup) => compileWebScene(parseFragment(markup))
const converted = compile(notationScene)
assert.deepEqual(converted.scene.motion.map((t) => [t.layer, t.start, t.duration]), [
  ['product', 0, 0], ['product', 0, 1], ['product', 1, 1],
])
assert.ok(!/gsap|<script|__timelines/.test(JSON.stringify(converted)))
assert.equal(webTweenPose(converted.scene.motion, 0).x, 0)
assert.equal(webTweenPose(converted.scene.motion, 1.5).x, 288)
const bulk = compile(notationScene.replace("'.box'", "'div'")).scene.motion
const initial = bulk.filter((row) => row.duration === 0)
assert.equal(initial.length, 5)
assert.equal(new Set(initial.map((t) => t.layer)).size, 5)
assert.ok(initial.every((t) => t.start === 0 && t.to.x === 0))
assert.deepEqual(bulk.slice(-2), converted.scene.motion.slice(-2))
assert.throws(() => compile(notationScene.replace('class="box"', 'id="a" class="box"')
  .replace('class="pip"', 'id="a" class="pip"').replace("'.box'", "'#a'")), /HTML 动画/)
const pulses = compile(movingScene + `
  <script>
    // Comments, absolute offsets and reverse repeats
    let a=gsap.timeline({paused:true});
    a.fromTo('.pip',{scale:.5,opacity:0,rotation:-180},
      {scale:1,opacity:1,rotation:180,duration:.5,repeat:1,yoyo:true,ease:'power1.out'},.25);
    window.__timelines = {card:a}
  </script>`).scene.motion
assert.equal(pulses[0].layer, 'pip')
assert.deepEqual(webTweenPose(pulses, 0), { scaleX: .5, scaleY: .5, opacity: 0, rotation: -180 })
assert.deepEqual(webTweenPose(pulses, .5), { scaleX: .875, scaleY: .875, opacity: .75, rotation: 90 })
assert.deepEqual(webTweenPose(pulses, 1), webTweenPose(pulses, .5))
assert.deepEqual(webTweenPose(pulses, 2), webTweenPose(pulses, 0))
for (const invalid of [
  { layer: 'unknown' }, { ease: 'random' }, { from: { x: NaN } }, { from: { x: 1, y: 2 } },
  { start: -1 }, { repeat: -1 }, { yoyo: 'false' }, { to: { x: '3px' } }, { action: 'run' },
]) assert.throws(() => validateWebScene({ ...converted.scene, motion: [{ ...converted.scene.motion[1], ...invalid }] }), /时间线/)
for (const [before, after] of [
  ['tl.set', 'tl.call'], ['tl.set', 'window.open();tl.set'], ['tl.set', 'alert(1);tl.set'],
  ["'.box'", "'div > i'"], ["'.box'", "'#missing'"],
  ['{x:0}', '{x:0,onComplete:1}'], ['{x:0}', '{x:Math.random()}'], ['{x:0}', '{y:0}'],
  ['duration:1}', 'duration:1,repeat:-1}'], ['x:384, duration:1})', 'x:384, duration:1},.2)'],
  ['.to(', '.to(()=>{},'], ['.to(', '.to.call('], ['x:384', 'x:2,x:384'],
  ['<script>', '<script type="module">'], ['gsap.min.js', 'custom.js'], ['./gsap', 'https://example.invalid/gsap'],
  ['= tl\n', '= tl\nalert(1)'], ["['card']", "['other']"], ['paused:true', 'paused:true,onUpdate:1'],
]) {
  const unsafe = notationScene.replace(before, after)
  assert.notEqual(unsafe, notationScene)
  assert.throws(() => compile(unsafe), /HTML 动画/, after)
}
console.log('PASS static timeline conversion, named targets, chaining, repeat and yoyo, rejects executable logic')
const tweens = { 1: { to: { x: 160 }, duration: .875, ease: 'power2.out' } }
const customized = graphicOptions(converted, { tweens })
assert.equal(converted.scene.motion[1].to.x, 192)
assert.equal(customized.scene.motion[1].to.x, 160)
assert.equal(customized.scene.motion[1].ease, 'power2.out')
assert.equal(customized.scene.motion[2], converted.scene.motion[2])
assert.equal(webTweenPose(customized.scene.motion, .4375).x, 140)
assert.equal(webTweenPose(customized.scene.motion, .99).x, 160)
assert.equal(webTweenPose(customized.scene.motion, 1).x, 192)
for (const invalid of [
  { 1: { layer: 'other' } }, { 1: { duration: 1.6 } }, { 1: { from: { y: .1 } } },
  { 1: { to: { x: 1e7 } } }, { 1: { ease: 'fn' } }, { 0: { duration: .7 } }, { unknown: {} },
]) assert.throws(() => graphicOptions(converted, { tweens: invalid }), /时间线/)
assert.throws(() => graphicOptions(compile(movingScene), { tweens }))
assert.throws(() => graphicOptions({ ...converted, tweens }))
const input = process.argv.includes('--timeline') ? converted : compile(movingScene)
for (const markup of [
  '<script>alert(1)</script>', '<iframe></iframe>', '<p onclick="alert(1)"></p>', '<img src="test.png">',
  '<style>@import "remote.css"</style>', '<style>.p{background:u/**/rl(//test)}</style>',
  '<style>.p{content:"/*";background:url(test);/* */}</style>',
  '<style>.p{background:IMAGE-SET("test.png" 1x)}</style>', '<style>.p{background:u\\72l(test)}</style>',
  '<style>:host{display:none}</style>', '<i style="background:url(data:image)"></i>', '<audio></audio>',
  '<div data-start="-1"></div>', '<p data-editable="title"><b>word</b></p>', '<span data-duration="9999"></span>',
  '<p data-layer="a b"></p>', '<span data-layer="__proto__"></span>', '<p data-editable="constructor">x</p>',
  '<p data-editable="note">' + 'a'.repeat(201) + '</p>',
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
const onAir = compile(readFileSync(new URL('../examples/motion/on-air.html', import.meta.url), 'utf8'))
assert.equal(onAir.title, 'On air.')
assert.equal(onAir.scene.motion.length, 6)
assert.equal(webTweenPose(onAir.scene.motion.filter((row) => row.layer === 'tracker'), 1.5).x, 396)
assert.throws(() => graphicOptions(graphic, { scene: input.scene }))
assert.throws(() => graphicOptions(graphic, { tint: true }))
assert.equal(graphic.title, '第一章')
assert.deepEqual(graphic.texts, { price: '200', 城市: '杭州' })
assert.deepEqual(graphicOptions(graphic, { texts: { price: '<script>' } }).texts, { price: '<script>', 城市: '杭州' })
assert.throws(() => graphicOptions(graphic, { texts: { foo: 'unregistered' } }), /未登记/)
assert.throws(() => graphicOptions(graphic, { texts: { price: 25 } }), /文字字段/)
assert.throws(() => graphicOptions(graphic, { texts: { title: 'wrong' } }), /未登记/)
assert.throws(() => graphicOptions({ preset: 'title', texts: {} }))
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
  { op: 'update_clip', clipId: 'one', patch: { parameters: { title: '第二章', texts: { price: '96' },
    ...(input === converted && { tweens: { 1: { to: { x: 168 } } } }) } } },
  { op: 'set_element_keyframes', clipId: 'one', elementId: 'product', keyframes: [
    { frame: 0, property: 'transform.y', value: 0 }, { frame: 47, property: 'transform.y', value: 47 },
  ] },
  { op: 'edit_sequence', sourceId: 'nested', operations: [
    { op: 'set_element_keyframes', clipId: 'one', elementId: 'product', keyframes: [
      { frame: 0, property: 'transform.y', value: -30 }, { frame: 47, property: 'transform.y', value: 17 },
    ] },
    { op: 'apply_animation_preset', clipId: 'one', elementId: 'price', preset: 'pop_in', durationFrames: 18 },
  ] },
]).timeline
assert.equal(timeline.shots[0].sourceDurationFrames, 48)
const summary = summarizeTimeline(timeline).sources[0].graphic
assert.equal(summary.scene, undefined)
assert.equal(summary.duration, 2)
assert.deepEqual(summarizeTimeline(timeline).sources[0].elementIds, ['title', 'product', 'price', '城市'])
const product = queryTimeline(timeline, { select: 'elements', ids: ['product'] }).items[0]
assert.equal(product.label, '产品')
if (input === converted) {
  assert.deepEqual(product.tweens.map((row) => row.index), [1, 2])
  const updated = applyTimelineCommands(timeline, [{ op: 'update_clip', clipId: 'one', patch: { parameters: { tweens } } }])
  const shots = compileTimeline(updated.timeline).shots
  assert.equal(shots.find((s) => s.id === 'one').graphic.scene.motion[1].to.x, 160)
  assert.equal(shots.find((s) => s.id === 'two').childPlan.shots[0].graphic.scene.motion[1].to.x, 192)
}
assert.equal(product.animations[0].clipId, 'one')
const duplicate = applyTimelineCommands(timeline, [{ op: 'create_graphic', sourceId: 'second', graphic }]).timeline
const sameNames = queryTimeline(duplicate, { select: 'elements', ids: ['product'] }).items
assert.equal(sameNames.length, 2)
assert.equal(sameNames.find((item) => item.assetId === 'second').animations, undefined, '不同来源的同名元素必须独立')
const preset = { op: 'apply_animation_preset', clipId: 'one', elementId: 'product', preset: 'fade_in' }
assert.throws(() => applyTimelineCommands(timeline, [{ ...preset, elementId: 'missing' }]), /没有元素/)
const locked = structuredClone(timeline)
locked.tracks.find((track) => track.role === 'main').locked = true
assert.throws(() => applyTimelineCommands(locked, [preset]), /锁定/)
const divided = applyTimelineCommands(timeline, [{ op: 'split_clip', frame: 18, clipId: 'one', rightClipId: 'cut' }]).timeline
const right = divided.tracks.flatMap((t) => t.clips).find((c) => c.id === 'cut')
assert.equal(right.elementKeyframes.product[0].value, 18)
assert.equal(right.elementKeyframes.product[0].frame, 0)
assert.equal(right.inOffset, 18)
const replaced = applyTimelineCommands(timeline, [{ op: 'replace_clip_asset', clipId: 'one', shotId: 'nested' }]).timeline
const retargeted = replaced.tracks.flatMap((t) => t.clips).find((c) => c.id === 'one')
assert.equal(retargeted.parameters, undefined)
assert.equal(retargeted.elementKeyframes, undefined)
assert.equal(timeline.shots.find((s) => s.id === 'nested').sequence.tracks.flatMap((t) => t.clips)[0].elementKeyframes.price.length, 5)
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
  // The first occurrence is edited, split and saved. Its nested sibling
  // must keep the original speed across all four rendering paths.
  const cx = 40 + local * (input === converted && frame < 24 ? 7 : 8)
  const cy = (frame < 48 ? 120 : 90) + local
  assert.deepEqual(pixel(0, 0), dark)
  assert.deepEqual(pixel(cx, cy), [37, 212, 189], '主图形位置 ' + frame)
  assert.deepEqual(pixel(cx + 21, cy), dark, '主图形边界 ' + frame)
  assert.deepEqual(pixel(cx, cy + 21), dark, '局部元素位移与模板 CSS 独立叠加 ' + frame)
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
  // The right clip starts with a source trim of 18. Animation keys there
  // must use local frame zero while CSS continues at source frame 18.
  writeTimeline(dir, divided)
  const saved = readTimeline(dir)
  const native = await stills('drawai')
  for (const [frame, image] of native) check(image, frame)
  const titleRegion = (image) => ({ data: image.data.slice(0, 60 * width * 4) })
  assert.notDeepEqual(titleRegion(native.get(0)), titleRegion(native.get(48)), '文案应能按实例编辑')
  console.log('PASS CSS transform with independent element channels, text overrides, timed child and nested animation')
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
