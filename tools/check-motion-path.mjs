import assert from 'node:assert/strict'
import { easeProgress, keyframeValueAt, keyframesForRange, normalizeKeyframes, pathHeading,
  putKeyframe, shiftKeyframes, springSettings } from '../src/motion/keyframes.js'
import { withMotionPath, readMotionPath } from '../src/motion/spatial-path.js'
import { transformCommand } from '../src/motion/playback.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { normalizeTimeline, serializeTimeline } from '../src/motion/timeline-ops.js'
import { buildRenderGraph, evaluateFrame } from '../src/motion/render-graph.js'
import { workbenchPlanOf } from '../src/motion/timeline-ops.js'
const X = 'transform.x', Y = 'transform.y', R = 'transform.rotation'
const points = [
  { frame: 3, x: -192, y: 88, out: [-112, -120], easing: 'easeInOut' },
  { frame: 55, x: 95, y: 0, in: [0, -130], out: [170, 120], easing: 'cubic-bezier(.6,.3,.67,.9)' },
  { frame: 87, x: 185, y: 66, in: [230, 122] },
]
const rows = normalizeKeyframes([{ property: R, value: 12, frame: 0 },
  { property: 'opacity', frame: 1, value: .8, easing: 'spring' }, { property: 'opacity', frame: 78, value: .96 }])
function equal(a, b, name) {
  assert.ok(Number.isFinite(b) && Math.abs(a - b) < 1e-6, name + ' ' + a + ' vs ' + b)
}
function compare(reference, other, from, duration) {
  for (let n = duration - 1; n >= 0; n--) for (const property of [X, Y, R, 'opacity']) {
    equal(keyframeValueAt(reference, property, n + from), keyframeValueAt(other, property, n), property + '@' + (n + from))
  }
}
for (const value of ['spring(6,10)', 'spring(-1,12)', 'spring(0,1)', 'spring(1,1200)', 'spring(2,4)drop', 'NaN']) {
  assert.equal(springSettings(value), null)
}
for (const easing of ['linear', 'step', 'easeInOut', 'easeIn', 'easeOut', 'inertia', 'spring', 'spring(2.8,4)', 'cubic-bezier(.7,0,.9,1)']) {
  const keys = withMotionPath(rows, points.map((p) => ({ ...p, easing })), 100, true)
  const angle = Math.atan2(-208, 80) * 180 / Math.PI
  equal(keyframeValueAt(keys, R, 3), (easing === 'step' ? 0 : angle) + 12, easing)
  assert.equal(keyframeValueAt(keys, R, 1), 12)
  assert.equal(easeProgress(0, easing), 0)
  assert.equal(easeProgress(1, easing), 1)
  assert.deepEqual(normalizeKeyframes(keys), keys)
  compare(keys, withMotionPath(rows, readMotionPath(keys), 100), 0, 100)
  compare(keys, withMotionPath(rows, readMotionPath(keys, [23, 68]), 100), 0, 100)
  for (const [a, n] of [[0, 3], [0, 38], [15, 18], [25, 64], [55, 30], [69, 27], [87, 7], [91, 6]]) {
    const cut = keyframesForRange(keys, a, n)
    compare(keys, cut, a, n)
    compare(keys, keyframesForRange(cut, 1, n - 2), a + 1, n - 2)
  }
  const clip = { id: 'air', keyframes: keys, transform: {} }
  const changed = transformCommand(clip, 12, { rotation: 36 })
  equal(keyframeValueAt(changed.keyframes, R, 12), 36, '画面旋转避免重复叠加路径角度')
  const added = putKeyframe(keys, X, 36, keyframeValueAt(keys, X, 36))
  compare(keys, putKeyframe(added, Y, 36, keyframeValueAt(keys, Y, 36)), 0, 100)
  assert.ok(Number.isFinite(pathHeading(keys, 10)))
}
assert.ok(easeProgress(.31, 'spring') > 1)
assert.ok(easeProgress(.5, 'inertia') > .9)
console.log('PASS 九种缓动、空间曲线、切线方向、正向与反向求值、插入关键帧和多次裁剪')

const spring = normalizeKeyframes([{ property: 'opacity', frame: 0, value: 0, easing: 'spring(2,4)' },
  { property: 'opacity', frame: 100, value: 1 }])
// Both clipping boundaries saturate at opacity 1, but the animation between
// the endpoints dips. A generic normalized subcurve would silently flatten.
const rebound = keyframesForRange(spring, 25, 50)
assert.equal(rebound[0].value, rebound[1].value)
assert.ok(keyframeValueAt(rebound, 'opacity', 25) < .95)
compare(spring, rebound, 25, 50)
const keys = withMotionPath(rows, points, 100, true)
for (const bad of [[points[0]], [points[0], points[0]], [points[0], { ...points[1], frame: 120 }],
  [points[0], { ...points[1], y: NaN }], [{ ...points[0], out: [0] }, points[1]]]) {
  assert.throws(() => withMotionPath(rows, bad, 100))
}
assert.throws(() => normalizeKeyframes([{ property: 'opacity', frame: 0, value: 1, spatial: [1, 2] }]))
const shifted = shiftKeyframes(keys, { points: [{ property: X, frame: 55 }], deltaFrames: 5 }, 100)
assert.equal(shifted.filter((k) => k.frame === 60).length, 2)
assert.ok(shifted.find((v) => v.property === X && v.frame === 60).orient)
console.log('PASS 起终点重合的弹簧回摆、输入校验和双轴联动')

const source = normalizeTimeline({ version: 2, width: 960, height: 540, fps: 25, durationInFrames: 100,
  shots: [{ id: 'text', recipeId: 'graphic', sourceDurationFrames: 100, graphic: { preset: 'title', title: '寻迹' } }],
  tracks: [{ id: 'main', role: 'main', clips: [{ id: 'main-1', shotId: 'text', startFrame: 0, durationFrames: 100, keyframes: rows }] }],
  audio: [], subtitles: [{ id: 'line', text: '保留字幕', startFrame: 60, endFrame: 90 }] })
const command = { op: 'set_motion_path', clipId: 'main-1', points, orient: true }
const timeline = applyTimelineCommands(source, [command]).timeline
const plan = (t) => buildRenderGraph(workbenchPlanOf(normalizeTimeline(JSON.parse(JSON.stringify(serializeTimeline(t))))))
const graph = plan(timeline)
const split = applyTimelineCommands(timeline, [{ op: 'split_clip', clipId: command.clipId, frame: 37 }]).timeline
const splitGraph = plan(split)
for (const frame of [12, 93, 36, 37, 54, 68, 0, 27, 99, 16, 55, 33]) {
  const sample = (g) => evaluateFrame(g, frame).layers[0].state
  const original = sample(graph), cut = sample(splitGraph)
  for (const key of ['x', 'y', 'rotation']) {
    equal(original.transform[key], cut.transform[key], '分割 ' + key)
    equal(original.transform[key], keyframeValueAt(keys, 'transform.' + key, frame), '合成 ' + key)
  }
  equal(original.opacity, cut.opacity, '分割透明度')
}
assert.deepEqual(split.subtitles, timeline.subtitles)
assert.deepEqual(timeline.tracks[0].clips[0].keyframes, keys)
console.log('PASS 时间线命令、保存重开、随机跳帧、渲染图、剪切和字幕保持')
