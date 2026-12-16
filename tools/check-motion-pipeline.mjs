import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { decodePng } from '../src/raster.js'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { expandSceneEdits } from '../src/motion/web-authoring.js'
import { writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { openMotionPreview, capturePreview } from './motion-preview-test.mjs'
import { validateProgram } from '../src/motion/code-scene.js'

const width = 320, height = 180, fps = 30, durationFrames = 32
const scene = (id, source, options = {}) => ({
  op: 'create_code_scene', clipId: id, sourceId: 's-' + id, source, durationFrames, ...options,
})
const base = scene('base', [
  'const {Color} = require("three")',
  'const {CustomEase} = require("gsap")',
  'const ramp = require("d3").scaleLinear([0,10],[0,100])',
  'const noise = require("simplex-noise").createNoise3D(random)',
  'if (ramp(5)!==50 || !isFinite(noise(1,2,time))) throw Error("procedural tools")',
  'const t = CustomEase.create("accel", "0.4,0,0.2,1")(progress)',
  'const v = { x: 0 }; seek(gsap.timeline({paused:true}).to(v,{x:30,duration:1,ease:"none"}))',
  'if (Math.abs(v.x-frame)>.001 || !isFinite(t) || !api.ImprovedNoise || !api.RoundedBoxGeometry) throw Error("libraries")',
  'ctx.fillStyle = new Color(require("./ink")()).getStyle()',
  'ctx.fillRect(0,0,width,height/2)',
  'ctx.fillStyle = "#0000ff"; ctx.fillRect(0,height/2,width,height/2)',
  'ctx.fillStyle = "#00ff00"; ctx.fillRect(70+v.x,5,12,12)',
].join('\n'), { role: 'main', libraries: ['gsap', 'three', 'd3', 'simplex-noise'], modules: {
  palette: 'exports.red = 0xff0000', ink: 'let n = 0\nmodule.exports = () => ++n === 1 ? require("./palette").red : 0',
} })
const sample = scene('sample', [
  'if (Object.keys(inputs).length !== 2 || inputs.full.width !== width) throw Error("bad access")',
  'ctx.drawImage(inputs.raw,0,0,20,40)',
  'ctx.drawImage(inputs.full,0,0,width,height)',
].join('\n'), { inputs: { full: { type: 'layer', clipId: 'base' }, raw: { type: 'texture', clipId: 'base' } } })
const post = scene('post', [
  'void main(){',
  '  vec4 a=texture(pass_first,uv);',
  '  vec4 b=texture(pass_second,uv);',
  '  float d=texture(input_z,uv).r;',
  '  if(uv.x>.90) outColor=vec4(0.);',
  '  else if(abs(uv.x-.5)<.02 && uv.y<.47) outColor=texture(input_customZ,uv);',
  '  else if(uv.x>.8 || abs(uv.x-.5)<.02) outColor=vec4(vec3(d),1.);',
  '  else outColor=uv.x<.4 ? a : b;',
  '}',
].join('\n'), { runtime: 'shader', output: 'replace', inputs: {
  color: { type: 'composite' }, z: { type: 'depth', clipId: 'mesh' },
  customZ: { type: 'depth', clipId: 'jsmesh' },
}, passes: [
  { name: 'first', source: 'void main(){ outColor=texture(input_color,uv).bgra; }' },
  { name: 'second', scale: .5, source: 'void main(){ outColor=resolution.x==160. ? texture(pass_first,uv).brga : vec4(0.); }' },
] })
const empty = normalizeTimeline({ version: 2, width, height, fps, durationInFrames: durationFrames, shots: [],
  tracks: [{ id: 'main', kind: 'video', role: 'main', clips: [] }] })
const apply = (timeline, ops) => applyTimelineCommands(timeline, expandSceneEdits(ops, fps)).timeline
const timeline = apply(empty, [base, { op: 'transform_clip', clipId: 'base', transform: { x: 30 } }, sample,
  { op: 'create_graphic', sourceId: 'product', name: 'cube', durationFrames, graphic: { preset: 'three', model: 'cube', background: 'transparent' } },
  { op: 'insert_clip', clipId: 'mesh', shotId: 'product', newTrackId: 'mesh-layer', role: 'overlay', startFrame: 0, durationFrames },
  scene('jsmesh', [
    'camera.near = 1; camera.far = 8; camera.updateProjectionMatrix()',
    'scene.add(new THREE.Mesh(new api.RoundedBoxGeometry(1,1,1,3,.05), new THREE.MeshBasicMaterial()))',
  ].join('\n'), { runtime: 'three' }), post])
const plan = compileTimeline(timeline)
assert.equal(plan.shots.find((v) => v.id === 'post').graphic.program.passes[1].scale, .5)
for (const extra of [
  { libraries: ['https://bad.example'] }, { modules: { '../x': 'x' } }, { inputs: { x: { type: 'texture', clipId: '../x' } } },
  { inputs: { x: { type: 'composite', clipId: 'base' } } }, { output: 'replace' }, { passes: post.passes },
  { modules: { a: 'x'.repeat(70000), b: 'x'.repeat(70000) } }, { runtime: 'shader', passes: Array(5).fill(post.passes[0]) },
  { runtime: 'shader', passes: [...post.passes, post.passes[0]] }, { runtime: 'shader', passes: [{ ...post.passes[0], scale: 5 }] },
]) assert.throws(() => validateProgram({ source: 'x', ...extra }))
console.log('PASS module names, channel types, sampler binding, pass count, scale, source budgets')
if (process.argv.includes('--unit')) process.exit(0)

mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp/pipeline-'))
let preview
const hash = (png) => createHash('sha256').update(decodePng(png).data).digest('hex')
function check(png, frame) {
  const { data } = decodePng(png)
  function at(x, y, rgb) {
    const i = (y * width + x) * 4
    const actual = [...data.slice(i, i + 3)]
    if (rgb) assert.ok(actual.every((v, j) => Math.abs(v - rgb[j]) < 4), JSON.stringify({ x, y, actual, rgb }))
    return actual
  }
  at(6, 32, [255, 0, 0]) // raw texture ignores the 30px offset
  at(24, 32, [0, 0, 0]) // layer honors it
  at(50, 32, [0, 0, 255])
  at(50, 150, [255, 0, 0])
  at(105 + frame, 10, [0, 255, 0])
  at(230, 150, [0, 255, 0])
  at(270, 25, [255, 255, 255]) // depth beyond the object
  const [r, g, b] = at(160, 90)
  assert.ok(r > 10 && r < 65 && r === g && g === b, JSON.stringify({ r, g, b }))
  at(160, 101, [128, 128, 128]) // (4.5 - 1) / (8 - 1) from the JS camera
  at(160, 172, [255, 255, 255])
  at(307, 58, [0, 0, 0]) // replace must remove the original opaque stack
}
try {
  mkdirSync(join(dir, 'assets'))
  writeTimeline(dir, timeline)
  preview = await openMotionPreview(dir, timeline, { nativeOnly: true })
  const { page } = preview
  const errors = () => page.evaluate(() => window.test.runtime.resourceStats().layers.errors)
  const frames = [0, 15, 3, 15], hashes = []
  for (const frame of frames) {
    const png = await capturePreview(page, frame)
    assert.deepEqual(await errors(), [])
    check(png, frame)
    hashes.push(hash(png))
  }
  assert.equal(hashes[1], hashes[3])
  assert.notEqual(hashes[0], hashes[1])
  console.log('PASS cross-runtime libraries, modules, current textures, transformed layers, depth, replace, 2 FBO passes, seek')
  const revise = async (id, patch) => {
    await page.evaluate(({ id, patch }) => {
      const s = window.test, next = structuredClone(s.inputs)
      Object.assign(next.inputProps.plan.shots.find((c) => c.id === id).graphic.program, patch)
      s.runtime.render(next, 0)
    }, { id, patch })
    return capturePreview(page, 15)
  }
  for (const [id, patch, match] of [
    ['post', { passes: [{ name: 'lost', source: 'void main(){outColor=texture(pass_lost,uv);}' }] }, /GLSL.*lost/],
    ['post', { inputs: { ...post.inputs, leak: { type: 'texture', clipId: 'post' } } }, /下层片段 post/],
    ['post', { inputs: { ...post.inputs, bad: { type: 'depth', clipId: 'sample' } } }, /没有深度/],
    ['base', { modules: { ink: '\nthrow Error("module crash")' } }, /模块 ink.*第 2 行.*module crash/],
    ['base', { source: '\nrequire("fs")' }, /第 2 行.*未声明的模块/],
  ]) {
    await revise(id, patch)
    assert.match((await errors()).map((v) => v.message).join(' '), match)
    const fixed = await revise(id, {})
    assert.deepEqual(await errors(), [])
    check(fixed, 15)
    assert.equal(hash(fixed), hashes[1], 'repair ' + match)
  }
  const different = await revise('base', { source: 'const inputs="#fff";ctx.fillStyle=inputs;ctx.fillRect(0,0,width,height)' })
  assert.notEqual(hash(different), hashes[1])
  assert.deepEqual(await errors(), [])
  await preview.close()
  preview = null
  const result = await renderProject(dir, { backend: 'drawai', operation: 'still', frames }).promise
  for (const [i, row] of result.frames.entries()) {
    const png = readFileSync(join(dir, '.out', 'qa', row.filename))
    check(png, row.frame)
    assert.equal(hash(png), hashes[i])
  }
  console.log('PASS rejected feedback, module and pass diagnostics, same-frame repairs, matching preview and export')
} finally {
  await preview?.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
