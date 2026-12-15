import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { AnimationMixer, LoopOnce } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { importGlb, decodeGlb, glbSummary } from '../src/motion/glb.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { buildImportedModel } from '../src/motion/adapters/glb-model.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { decodePng } from '../src/raster.js'

function fixture(mutate) {
  const views = [], chunks = []
  let size = 0
  function put(values, bytes = false) {
    const raw = bytes ? Buffer.from(values) : Buffer.from(new Float32Array(values).buffer)
    const id = views.push({ buffer: 0, byteOffset: size, byteLength: raw.length }) - 1
    const padding = (4 - raw.length % 4) % 4
    chunks.push(raw, Buffer.alloc(padding))
    size += raw.length + padding
    return id
  }
  const accessor = (values, type = 'SCALAR') => ({ type, componentType: 5126,
    count: values.length / (type === 'SCALAR' ? 1 : 3), bufferView: put(values) })
  const accessors = [
    { ...accessor([-1,-1,0, 1,-1,0, -1,1,0, 1,1,0], 'VEC3'), min: [-1,-1,0], max: [1,1,0] },
    { type: 'VEC3', count: 4, componentType: 5126, min: [-.8,0,0], max: [0,0,0],
      sparse: { count: 2, indices: { bufferView: put([2,3], true), componentType: 5121 },
        values: { bufferView: put([-.8,0,0, -.8,0,0]) } } },
    { ...accessor([0,0,0, 0,0,0, 0,-.9,0, 0,-.9,0], 'VEC3'), min: [0,-.9,0], max: [0,0,0] },
    { ...accessor([0,4]), min: [0], max: [4] },
    accessor([0,0,1,0]),
    accessor([0,0, 0,0, 0,0, 0,0, 0,1, 0,0]),
  ]
  const animations = [4,5].map((output, i) => ({ name: 'take' + i,
    samplers: [{ input: 3, output, interpolation: i ? 'CUBICSPLINE' : 'LINEAR' }],
    channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }] }))
  const doc = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Paper' }],
    meshes: [{ weights: [0,0], extras: { targetNames: ['Fold', 'Press'] },
      primitives: [{ attributes: { POSITION: 0 }, mode: 5, targets: [{ POSITION: 1 }, { POSITION: 2 }] }] }],
    buffers: [{ byteLength: size }], bufferViews: views, accessors, animations }
  const raw = Buffer.concat(chunks)
  mutate?.(doc, raw)
  const data = Buffer.from(JSON.stringify(doc))
  const json = Buffer.concat([data, Buffer.alloc((4 - data.length % 4) % 4, 32)])
  const word = (n) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(n); return bytes }
  return Buffer.concat([word(0x46546c67), word(2), word(28 + json.length + size), word(json.length),
    word(0x4e4f534a), json, word(size), word(0x004e4942), raw])
}

const file = fixture()
const graphic = graphicOptions(importGlb(file))
const summary = glbSummary(graphic.glb)
assert.deepEqual(summary.morphs[0].names, ['Fold', 'Press'])
assert.equal(summary.triangles, 2)
const first = decodeGlb(graphic.glb).roots[0].parts[0]
assert.deepEqual([...first.index.values], [0,1,2,2,1,3])
assert.equal(first.targets[0].position.values[0], 0)
assert.equal(first.targets[0].position.values[6], Math.fround(-.8))
const fan = importGlb(fixture((d) => { d.meshes[0].primitives[0].mode = 6 }))
assert.deepEqual([...decodeGlb(fan.glb).roots[0].parts[0].index.values], [0,1,2,0,2,3])
for (const mutate of [
  (d) => { d.nodes[0].weights = [1] },
  (d) => { d.meshes[0].weights = [1, 35] },
  (d) => { d.accessors[1].sparse.count = 5 },
  (d, raw) => { raw[d.bufferViews[1].byteOffset + 1] = 2 },
  (d) => { d.accessors[2].count-- },
  (d) => { d.animations[0].samplers[0].output = 3 },
]) assert.throws(() => importGlb(fixture(mutate)), /GLB/)
for (const patch of [{ blend: 125 }, { blendTake: 2 }, { morphWeights: { 'node-0': [0] } }])
  assert.throws(() => graphicOptions(graphic, patch))
const runtime = buildImportedModel(graphic.glb)
try {
  const reference = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.length), '')
  const mesh = runtime.object.getObjectByName('node-0').children[0].children[0]
  const expected = reference.scene.getObjectByName('Paper')
  const mixer = new AnimationMixer(reference.scene)
  const actions = reference.animations.map((animation) => {
    const action = mixer.clipAction(animation)
    action.clampWhenFinished = true
    return action.setLoop(LoopOnce, 1).play()
  })
  for (const blend of [0, 25, 50, 90, 100]) {
    actions[0].setEffectiveWeight(1 - blend / 100)
    actions[1].setEffectiveWeight(blend / 100)
    for (let i = 0; i < 121; i++) {
      const frame = (i * 37) % 121, t = frame / 30
      runtime.animate({ graphic: { ...graphic, blendTake: 1 }, keyframes: [{ property: 'model.blend', frame: 0, value: blend }] }, frame, .01, t)
      for (const a of actions) a.paused = false
      mixer.setTime(t)
      for (let j = 0; j < 2; j++) assert.ok(Math.abs(expected.morphTargetInfluences[j] - mesh.morphTargetInfluences[j]) < 1e-5,
        JSON.stringify({ t, j, blend, actual: mesh.morphTargetInfluences, expected: expected.morphTargetInfluences }))
    }
  }
  runtime.animate({ graphic: { ...graphic, morphWeights: { 'node-0': [.25, null] } } }, 0, .01, 4)
  assert.deepEqual(mesh.morphTargetInfluences, [.25, 0])
  runtime.animate({ graphic: { ...graphic, glbTake: -1 } }, 0, .01, 4)
  assert.deepEqual(mesh.morphTargetInfluences, [0, 0])
} finally { runtime.dispose() }
console.log('PASS sparse GLB, strips/fans, 1210 independent shape weights, blended takes, overrides and reset')
if (process.argv.includes('--unit')) process.exit(0)

const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'morph-'))
try {
  mkdirSync(join(dir, 'assets'))
  const timeline = normalizeTimeline({ version: 2, width: 320, height: 180, fps: 30, durationInFrames: 121,
    shots: [{ id: 'model', recipeId: 'graphic', graphic: { ...graphic, blendTake: 1 }, sourceDurationFrames: 121 }],
    tracks: [{ id: 'main', role: 'main', clips: [{ id: 'fold', shotId: 'model', startFrame: 0, durationFrames: 121,
      keyframes: [{ property: 'model.blend', frame: 0, value: 0 }, { property: 'model.blend', frame: 120, value: 100 }] }] }] })
  writeTimeline(dir, timeline)
  const result = await renderProject(dir, { backend: 'drawai', operation: 'still', frames: [0, 120, 48, 120] }).promise
  const pixels = result.frames.map((r) => decodePng(readFileSync(join(dir, '.out', 'qa', r.filename))).data)
  const area = (data) => data.filter((v, i) => i % 4 === 0 && v > 4).length
  assert.equal(result.frames[1].sha256, result.frames[3].sha256)
  assert.ok(area(pixels[0]) > 300 && area(pixels[1]) / area(pixels[0]) < .65 && area(pixels[1]) > 200)
  assert.ok(area(pixels[2]) > area(pixels[1]))
  console.log('PASS Chromium GLB displacement and deterministic repeat frame', pixels.map(area))
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 4 }) }
