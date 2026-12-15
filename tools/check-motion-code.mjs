import assert from 'node:assert/strict'
import { gsap } from 'gsap/gsap-core'
import { MotionPathPlugin } from 'gsap/MotionPathPlugin'
import { createHash } from 'node:crypto'
import { Resvg } from '@resvg/resvg-js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { expandSceneEdits } from '../src/motion/web-authoring.js'
import { codeGraphic, defaultCodeGraphic } from '../src/motion/code-scene.js'
import { frameAPI } from '../src/motion/adapters/code-scene.js'
import { writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { decodePng } from '../src/raster.js'

const width = 320, height = 180, fps = 30, durationFrames = 121
// Reference the installed GSAP implementation directly. MotionPath's
// cubic interpolation through waypoints is not linear distance in y.
gsap.registerPlugin({ ...MotionPathPlugin, headless: true })
const poses = {}
for (const frame of [0, 48, 120]) {
  const a = { x: 0, y: 0 }, b = { x: 0, y: 0 }
  const child = gsap.timeline().to([a, b], { duration: 2, x: 60, stagger: .1, ease: 'none' })
  const tl = gsap.timeline({ paused: true }).addLabel('start', 0).add(child, 'start')
  tl.to(a, { duration: 2, motionPath: { path: [{ y: 10 }, { y: 20 }] }, ease: 'none', repeat: 1, yoyo: true }, 'start')
  tl.totalTime(frame / fps)
  poses[frame] = [a.x, a.y, b.x]
  tl.kill()
}
gsap.ticker.sleep()
const inputs = [
  ['canvas', [
    'if (typeof window!=="undefined" || typeof fetch!=="undefined" || typeof Worker!=="undefined" || typeof process!=="undefined") throw Error("isolation")',
    'ctx.drawImage(assets.art, 112, 142, 20, 20)',
    'ctx.fillStyle = props.ink',
    'ctx.fillRect(props.x, 20, 20, 20)',
    'ctx.fillRect(Math.floor(random()*20), 145, 20, 20)',
  ].join('\n'), [
    { name: 'x', label: '位置', type: 'number', min: 0, max: 100, default: 12 },
    { name: 'ink', type: 'color', default: '#00ff00' },
  ]],
  ['gsap', [
    'const a={x:0,y:0}, b={x:0,y:0}',
    'const nested=gsap.timeline().to([a,b],{duration:2,x:60,stagger:.1,ease:"none"})',
    'const tl=gsap.timeline({paused:true}).addLabel("start",0).add(nested,"start")',
    'tl.to(a,{duration:2,motionPath:{path:[{y:10},{y:20}]},ease:"none",repeat:1,yoyo:true},"start")',
    'seek(tl)',
    'const expected=' + JSON.stringify(poses) + '[frame]',
    'if(expected && [a.x,a.y,b.x].some((v,i)=>Math.abs(v-expected[i])>.0001)) throw Error("motionPath: "+a.y)',
    'ctx.fillStyle="#ff0000"; ctx.fillRect(10+a.x,60+a.y,14,14)',
  ].join('\n')],
  ['pixi', [
    'const group = new PIXI.Container(); stage.addChild(group)',
    'const texture = PIXI.Texture.from(assets.art)',
    'const badge = new PIXI.Sprite(texture); badge.position.set(188,142); stage.addChild(badge)',
    'badge.filters=[new PIXI.AlphaFilter({alpha:.5})]',
    'const cloud = new PIXI.ParticleContainer(); stage.addChild(cloud)',
    'cloud.addParticle(new PIXI.Particle({texture,x:226,y:142}))',
    'const bar = new PIXI.Graphics().rect(0,0,52,32).fill(0x0088ff)',
    'const mask = new PIXI.Graphics().circle(15,15,15).fill(0xffffff)',
    'group.addChild(bar,mask); bar.mask=mask; group.position.set(200,10+frame/4)',
  ].join('\n')],
  ['three', [
    'const mesh = new THREE.Mesh(new THREE.BoxGeometry(1,1,1), new THREE.MeshBasicMaterial({color:0xffff00}))',
    'mesh.rotation.y = time; scene.add(mesh)',
  ].join('\n')],
  ['shader', 'void main(){ outColor=uv.x>.91 ? vec4(1.,0.,1.,1.) : vec4(0.); }'],
]
const make = (source, runtime = 'canvas', controls = []) => codeGraphic({ preset: 'code', program: { runtime, source, controls } })
const edits = (timeline, operations) => applyTimelineCommands(timeline, expandSceneEdits(operations, fps)).timeline
const operations = inputs.map(([runtime, source, controls], i) => ({
  op: 'create_code_scene', sourceId: 'source-' + runtime, clipId: runtime, name: runtime, role: i ? 'overlay' : 'main',
  startFrame: 0, durationFrames, runtime, source, controls,
  ...(['canvas', 'pixi'].includes(runtime) && { assets: { art: 'test-image' } }),
}))
const empty = normalizeTimeline({ version: 2, width, height, fps, durationInFrames: durationFrames,
  shots: [{ id: 'test-image', file: 'stamp.png', recipeId: 'image' }],
  tracks: [{ id: 'main', kind: 'video', role: 'main', clips: [] }] })
const base = edits(empty, operations)
const timeline = edits(base, [{ op: 'set_keyframes', clipId: 'canvas', keyframes: [
  { property: 'param.x', frame: 0, value: 10 }, { property: 'param.x', frame: 120, value: 70 },
] }])
const plan = compileTimeline(timeline)
assert.equal(frameAPI(plan.shots[0], 48, 48, plan).props.x, 34)
assert.throws(() => edits(timeline, [{ op: 'set_keyframes', clipId: 'canvas', keyframes: [
  { property: 'param.x', frame: 0, value: 300 },
] }]), /范围/)
assert.throws(() => edits(timeline, [{ op: 'update_code_scene', sourceId: 'source-canvas', controls: [] }]), /关键帧/)
assert.throws(() => edits(timeline, [{ op: 'update_code_scene', sourceId: 'source-canvas', assets: { logo: '../outside.png' } }]), /图片/)
assert.throws(() => edits(timeline, [{ op: 'update_code_scene', sourceId: 'source-canvas', assets: { logo: 'unknown' } }]), /引用/)
assert.throws(() => codeGraphic(defaultCodeGraphic(), { program: { source: 'bad' } }), /未知/)
assert.throws(() => make(''), /非空/)
assert.throws(() => make('x'.repeat(131073)), /128/)
assert.throws(() => make('a', 'wasm'), /运行时/)
assert.throws(() => make('a', 'canvas', [{ type: 'text', name: 'constructor', default: 'test' }]), /名称/)
const updated = edits(timeline, [
  { op: 'update_code_scene', sourceId: 'source-canvas', source: 'ctx.fillRect(props.x,0,5,5)' },
  { op: 'update_clip', clipId: 'canvas', patch: { parameters: { props: { ink: '#abcdef' } } } },
])
assert.equal(compileTimeline(updated).shots[0].graphic.props.ink, '#abcdef')
assert.equal(compileTimeline(updated).shots[0].keyframes.length, 2)
assert.equal(plan.shots[0].graphic.props.ink, '#00ff00')
console.log('PASS explicit code registration, input limits, editable keys, retained clips and controls, rejected paths')
if (process.argv.includes('--unit')) process.exit(0)

const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'code-scenes-'))
const frames = [0, 120, 48, 120]
const hash = (png) => createHash('sha256').update(decodePng(png).data).digest('hex')
function check(png, frame) {
  const image = decodePng(png)
  function pixel(x, y, rgb) {
    const i = (Math.round(y) * image.width + Math.round(x)) * 4
    const actual = [...image.data.slice(i, i + 3)]
    assert.ok(actual.every((v, j) => Math.abs(v - rgb[j]) < 4), JSON.stringify({ frame, x, y, actual, rgb }))
  }
  pixel(18 + frame / 2, 28, [0, 255, 0])
  pixel(16 + poses[frame][0], 66 + poses[frame][1], [255, 0, 0])
  pixel(215, 25 + frame / 4, [0, 136, 255])
  pixel(245, 25 + frame / 4, [0, 0, 0])
  pixel(160, 90, [255, 255, 0])
  pixel(310, 90, [255, 0, 255])
  pixel(122, 152, [0, 255, 255])
  pixel(198, 152, [0, 128, 128])
  pixel(236, 152, [0, 255, 255])
}
let preview
try {
  const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
  mkdirSync(join(dir, 'assets'))
  const art = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#00ffff"/></svg>')
  writeFileSync(join(dir, 'assets', 'stamp.png'), art.render().asPng())
  writeTimeline(dir, timeline)
  preview = await openMotionPreview(dir, timeline, { nativeOnly: !process.argv.includes('--bundle') })
  const { page } = preview
  const status = () => page.evaluate(() => ({ error: window.test.runtime.resourceStats().layers.errors,
    sessions: document.querySelectorAll('iframe[sandbox]').length, backend: window.test.backends.at(-1) }))
  const reference = []
  for (const frame of frames) {
    const png = await capturePreview(page, frame)
    const current = await status()
    assert.deepEqual(current.error, [], JSON.stringify(current))
    check(png, frame)
    reference.push(hash(png))
  }
  assert.equal(reference[1], reference[3])
  assert.notEqual(reference[0], reference[1])
  console.log('PASS canvas + GSAP motion path + Pixi mask + Three mesh + GLSL transparency, 0→120→48→120', await status())

  const interaction = await page.evaluate(async () => {
    const player = window.test.runtime
    const start = performance.now()
    for (let i = 0; i < 20; i++) player.seekTo(1 + (i * 47) % 108)
    player.seekTo(48)
    const at = () => document.querySelector('[data-drawai-frame]')?.dataset.drawaiFrame
    while ((at() !== '48' || player.resourceStats().layers.pending) && performance.now() - start < 7000)
      await new Promise(requestAnimationFrame)
    const result = { frame: at(), stats: player.resourceStats().layers }
    player.play()
    const target = performance.now() + 650
    while (performance.now() < target) await new Promise(requestAnimationFrame)
    player.pause()
    result.end = player.getCurrentFrame()
    return result
  })
  assert.equal(interaction.frame, '48')
  assert.deepEqual(interaction.stats.errors, [])
  assert.equal(interaction.stats.pending, 0)
  assert.ok(interaction.end > 48, JSON.stringify(interaction))
  assert.equal(hash(await capturePreview(page, 48)), reference[2])
  console.log('PASS coalesced seeks, playback, pause and exact re-seek', interaction.end)
  const apply = async (source, frame) => {
    await page.evaluate((source) => {
      const s = window.test
      const next = structuredClone(s.inputs)
      next.inputProps.plan.shots[0].graphic.program.source = source
      s.runtime.render(next, 0)
    }, source)
    const png = await capturePreview(page, frame)
    return { png, ...(await status()) }
  }
  for (const [source, pattern] of [['throw Error("test failure")', /test failure/], ['if (', /行|SyntaxError|编译/],
    ['while (true) {}', /超时/]]) {
    const failure = await apply(source, 37)
    assert.match(failure.error[0]?.message || '', pattern)
    assert.equal(failure.error.length, 1)
    const fixed = await apply(inputs[0][1], 48)
    assert.deepEqual(fixed.error, [])
    assert.equal(hash(fixed.png), reference[2])
  }
  await page.evaluate(() => window.test.runtime.dispose())
  assert.equal((await status()).sessions, 0)
  await preview.close()
  preview = null
  console.log('PASS syntax, execution and watchdog errors stay local, correction restores pixels, all sandboxes released')
  const result = await renderProject(dir, { backend: 'drawai', operation: 'still', frames }).promise
  for (const [i, row] of result.frames.entries()) {
    const png = readFileSync(join(dir, '.out', 'qa', row.filename))
    check(png, row.frame)
    assert.equal(hash(png), reference[i])
  }
  console.log('PASS isolated export under CSP, identical lossless preview and production pixels')
} finally {
  await preview?.close()
  if (!process.env.DRAWAI_KEEP_TEST_OUTPUT) rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  else console.log('Fixture', dir)
}
