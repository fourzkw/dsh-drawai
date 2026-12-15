import assert from 'node:assert/strict'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { AnimationMixer, LoopOnce, Quaternion, Vector3 } from 'three'
import { bloomModel } from './motion-bloom-model.mjs'
import { glbFixture } from './motion-glb-fixture.mjs'
import { importGlb, decodeGlb, glbSummary } from '../src/motion/glb.js'
import { sampleGlbTrack, glbAnimationTime } from '../src/motion/glb-animation.js'
import { graphicOptions, createGraphic } from '../src/motion/graphics.js'
import { buildImportedModel } from '../src/motion/adapters/glb-model.js'
import { keyframeProperties } from '../src/motion/keyframes.js'
import { applyTimelineCommands, summarizeTimeline } from '../src/motion/commands.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'

const bytes = bloomModel()
const imported = importGlb(bytes)
const graphic = graphicOptions(imported)
const summary = glbSummary(graphic.glb)
const { animations } = decodeGlb(graphic.glb)
const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
assert.equal(graphic.turns, 0)
assert.equal(graphic.glbTake, 0)
assert.equal(summary.animations.length, 2)
assert.deepEqual(summary.animations.map((a) => [a.name, a.duration, a.channels]), [['初绽', 6, 58], ['轻颤', 2, 28]])
assert.equal(createGraphic({ shots: [], fps: 24 }, { sourceId: 'flower', graphic }).shots[0].sourceDurationFrames, 144)
assert.equal(createGraphic({ shots: [], fps: 30 }, { sourceId: 'flower', graphic: { ...graphic, glbTake: 1, rate: 2 } }).shots[0].sourceDurationFrames, 30)
assert.ok(keyframeProperties(graphic).includes('model.progress'))
const still = importGlb(glbFixture())
assert.ok(!keyframeProperties(still).includes('model.progress'))
assert.throws(() => graphicOptions(still, { glbTake: 0 }))
for (const bad of [{ glbTake: -2 }, { glbTake: 2 }, { glbTake: .5 }, { rate: 0 }, { rate: 8.1 },
  { loop: 'no' }, { reverse: 1 }, { animation: {} }]) assert.throws(() => graphicOptions(graphic, bad))
for (const mutate of [
  (a) => { a.channels[0].target.path = 'weights' },
  (a) => { a.channels[0].target.node = -1 },
  (a) => { a.channels[1].target = a.channels[0].target },
  (a) => { a.channels[0].target.extensions = { unsafe: {} } },
  (a) => { a.samplers[0].interpolation = 'bezier' },
  (a) => { a.samplers[0].interpolation = 'STEP' },
  (a) => { a.samplers[1].input = a.samplers[0].output },
  (a) => { a.samplers[0].input = 60000 },
  (a, d) => { d.animations = Array(33).fill(a) },
  (a, d) => { d.accessors[a.samplers[0].input].min = [-1] },
  (a, d) => { const node = d.nodes[a.channels[1].target.node]; delete node.translation
    node.matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
  (a, d) => { d.accessors[a.samplers[1].output].normalized = false },
  (a, d, data) => { data.writeFloatLE(0, d.bufferViews[d.accessors[a.samplers[0].input].bufferView].byteOffset + 4) },
  (a, d, data) => { data.writeFloatLE(Infinity, d.bufferViews[d.accessors[a.samplers[0].output].bufferView].byteOffset + 16) },
  (a, d, data) => { const start = d.bufferViews[d.accessors[a.samplers[1].output].bufferView].byteOffset
    data.fill(0, start, start + 8) },
]) assert.throws(() => importGlb(bloomModel((doc, data) => mutate(doc.animations[0], doc, data))), /GLB/)
console.log('PASS GLB 双动作边界、贴合时长、越界与插值数据校验', JSON.stringify(summary))

const zero = [0, 0, 0, 0], identity = [0, 0, 0, 1]
const spin = { mode: 'LINEAR', width: 4, times: [1, 3], output: [...identity, 0, 0, -Math.SQRT1_2, -Math.SQRT1_2], rotation: true }
const half = sampleGlbTrack(spin, 2)
assert.ok(Math.abs(half[2] - Math.sin(Math.PI / 8)) < 1e-12)
assert.equal(sampleGlbTrack(spin, -.5)[3], 1)
assert.ok(Math.abs(sampleGlbTrack(spin, 60)[3] + Math.SQRT1_2) < 1e-12)
const cubic = { ...spin, mode: 'CUBICSPLINE', output: [...zero, ...identity, ...zero, ...zero, 0, 1, 0, 0, ...zero] }
assert.ok(Math.abs(sampleGlbTrack(cubic, 2)[1] - Math.SQRT1_2) < 1e-12)
assert.ok(Math.abs(Math.hypot(...sampleGlbTrack(cubic, 1.37)) - 1) < 1e-12)
const step = { mode: 'STEP', width: 3, times: new Float32Array([.2, .4, .9]), output: [2, 3, 4, 5, 6, 7, 8, 9, 10] }
assert.deepEqual([.1, .39, .4, .89, .9, 2].map((v) => sampleGlbTrack(step, v)[0]), [2, 2, 5, 5, 8, 8])
assert.equal(glbAnimationTime({ loop: true }, Math.fround(.4), .8), 0)
assert.equal(glbAnimationTime({ reverse: true, loop: true, rate: 2 }, 2, 2.125), 1.75)
assert.equal(glbAnimationTime({ reverse: true }, 2, 99), 0)

// Compare a non-monotone sequence against Three's independent GLTFLoader
// and AnimationMixer. Parse the same original binary in both implementations.
const reference = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')
const runtime = buildImportedModel(graphic.glb)
let count = 0, high = 0
const groups = doc.nodes.map((_, index) => runtime.object.getObjectByName('node-' + index))
const originals = doc.nodes.map((n) => reference.scene.getObjectByName(n.name))
function compare(node, path) {
  const index = Number(node.slice(5))
  const ours = groups[index], theirs = originals[index]
  const delta = path === 'rotation' ? 1 - Math.abs(ours.quaternion.dot(theirs.quaternion.clone().normalize())) :
    path === 'scale' ? ours.scale.distanceTo(theirs.scale) : ours.position.distanceTo(theirs.position)
  high = Math.max(high, delta)
  count++
  assert.ok(delta < 5e-5, [node, path, delta].join(' '))
}
try {
  for (const [index, take] of animations.entries()) {
    const mixer = new AnimationMixer(reference.scene)
    const action = mixer.clipAction(reference.animations[index])
    action.clampWhenFinished = true
    action.setLoop(LoopOnce, 1).play()
    const clip = { graphic: { ...graphic, glbTake: index } }
    for (let i = 0; i < 317; i++) {
      const seconds = Math.fround((i * 137 % 317) / 317 * take.duration)
      runtime.animate(clip, i, .01, seconds)
      mixer.setTime(seconds)
      for (const track of take.tracks) compare(track.id, track.path)
    }
    action.stop()
    mixer.uncacheRoot(reference.scene)
  }
  console.log('PASS 与 Three.js GLTFLoader / AnimationMixer 比较', count, '个随机顺序采样，最大向量距离或旋转点积偏差', high)
  const petal = groups[doc.nodes.findIndex((n) => n.name === 'leaf_0_1')]
  const heart = groups[doc.nodes.findIndex((n) => n.name === 'heart')]
  const clip = { graphic }
  runtime.animate(clip, 0, .01, 3)
  const expected = petal.quaternion.clone()
  runtime.animate({ graphic: { ...graphic, glbTake: 1 } }, 0, .01, 1.3)
  assert.equal(heart.scale.x, Math.fround(1.14))
  runtime.animate({ graphic: { ...graphic, glbTake: -1 } }, 0, .01, 1.3)
  assert.ok(heart.scale.equals(new Vector3(1, 1, 1)) && heart.position.z === .26)
  assert.ok(petal.quaternion.angleTo(new Quaternion().fromArray(doc.nodes.find((v) => v.name === 'leaf_0_1').rotation)) < 1e-6)
  runtime.animate({ graphic, keyframes: [{ property: 'model.progress', frame: 0, value: 50 }] }, 88, .01, 5.94)
  assert.ok(petal.quaternion.angleTo(expected) < 1e-6)
  const base = normalizeTimeline({ version: 2, width: 1280, height: 720, fps: 24, durationInFrames: 144,
    shots: [], tracks: [{ id: 'main', role: 'main', clips: [] }] })
  const before = applyTimelineCommands(base, [
    { op: 'create_graphic', graphic, sourceId: 'flower' },
    { op: 'insert_clip', clipId: 'leaf', shotId: 'flower', role: 'main', startFrame: 0, durationFrames: 144 },
  ]).timeline
  const op = { op: 'set_keyframes', clipId: 'leaf', keyframes: [[0, 0], [55, 66], [78, 66], [112, 14], [143, 100]]
    .map(([frame, value]) => ({ property: 'model.progress', frame, value, easing: 'easeInOut' })) }
  const animated = applyTimelineCommands(before, [op]).timeline
  assert.ok(!JSON.stringify(summarizeTimeline(animated)).includes(graphic.glb.data.slice(0, 96)))
  assert.throws(() => applyTimelineCommands(before, [{ ...op, keyframes: [{ property: 'model.progress', frame: 0, value: 101 }] }]))
  const split = applyTimelineCommands(animated, [{ op: 'split_clip', clipId: 'leaf', frame: 41, rightClipId: 'head' }]).timeline
  const continuous = { ...animated.tracks[0].clips[0], graphic }
  for (const part of split.tracks[0].clips) {
    for (let i = 0; i < part.durationFrames; i++) {
      runtime.animate(continuous, i + part.startFrame, .01, 0)
      const q = petal.quaternion.clone()
      runtime.animate({ ...part, graphic }, i, .01, 0)
      assert.ok(petal.quaternion.angleTo(q) < 1e-5, String(i))
    }
  }
  console.log('PASS 切换动作恢复、关闭、暂停、进度回拨、切分及 144 帧数值连续')
} finally { runtime.dispose() }
