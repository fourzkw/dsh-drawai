// 帧级锚点回归：规范化、revision/projectId 校验、关键帧合并语义与真实命令层写回。
// 纯 node:assert/strict；命令层测试只作用于内存 timeline fixture，不读盘、不改工程。

import assert from 'node:assert/strict'
import {
  FRAME_REF_VERSION,
  assertFresh,
  isFresh,
  normalizeFrameRef,
  parseFrameRef,
  serializeFrameRef,
  toEditTarget,
  toKeyframeOperation,
  toQueryArgs,
  validateFrameRef,
} from '../src/motion/frame-ref.js'
import { applyTimelineCommands } from '../src/motion/commands.js'

let passed = 0
const check = (name, fn) => { fn(); passed++; console.log('PASS ' + name) }

function expectCode(code, fn) {
  let caught = null
  try { fn() } catch (error) { caught = error }
  assert.ok(caught, 'expected throw with code ' + code)
  assert.equal(caught.code, code)
  return caught
}

const REV = 'abcd1234abcd1234'
const PROJECT = 'doc-1'
const clipA = { id: 'clip-a', shotId: 'shot-a', startFrame: 30, durationFrames: 60, inOffset: 0 }
const timeline = {
  version: 2,
  fps: 30,
  durationInFrames: 180,
  shots: [
    { id: 'shot-a', elements: [{ id: 'title', type: 'text' }, { id: 'bar', type: 'shape' }] },
    { id: 'shot-b', elements: [{ id: 'subtitle', type: 'text' }] },
  ],
  tracks: [
    { id: 'main', role: 'main', clips: [
      clipA,
      { id: 'clip-b', shotId: 'shot-b', startFrame: 90, durationFrames: 60, inOffset: 0 },
    ] },
  ],
  subtitles: [
    { id: 'cue-1', startFrame: 30, endFrame: 60, text: '这是第一句口播' },
  ],
}
const base = () => ({
  projectId: PROJECT,
  clipId: 'clip-a',
  elementId: 'title',
  cueId: 'cue-1',
  globalFrame: 42,
  localFrame: 12,
  revision: REV,
})
const context = () => ({ timeline, projectId: PROJECT, currentRevision: REV })

check('规范化：字段固定顺序且冻结', () => {
  const ref = normalizeFrameRef(base())
  assert.deepEqual(Object.keys(ref), [
    'projectId', 'clipId', 'elementId', 'cueId', 'globalFrame', 'localFrame', 'revision',
  ])
  assert.ok(Object.isFrozen(ref))
  assert.equal(ref.localFrame, 12)
})

check('缺字段拒绝：projectId / clipId / revision', () => {
  for (const key of ['projectId', 'clipId', 'revision']) {
    const value = { ...base() }
    delete value[key]
    expectCode('FRAME_REF_MISSING_FIELD', () => normalizeFrameRef(value))
  }
})

check('revision 只取锚点自带值：options.currentRevision 不参与规范化', () => {
  const missing = { ...base() }
  delete missing.revision
  expectCode('FRAME_REF_MISSING_FIELD', () => normalizeFrameRef(missing, { currentRevision: REV }))
  expectCode('FRAME_REF_MISSING_FIELD', () => validateFrameRef(missing, context()))
})

check('帧必须是非负整数：globalFrame / localFrame', () => {
  expectCode('FRAME_REF_BAD_FRAME', () => normalizeFrameRef({ ...base(), globalFrame: 42.5 }))
  expectCode('FRAME_REF_BAD_FRAME', () => normalizeFrameRef({ ...base(), localFrame: -1 }))
})

check('有 clip 时可推导 localFrame 并校验片段范围', () => {
  const ref = normalizeFrameRef(
    { projectId: PROJECT, clipId: 'clip-a', globalFrame: 42, revision: REV },
    { clip: clipA },
  )
  assert.equal(ref.localFrame, 12)
})

check('localFrame 与 globalFrame - clip.startFrame 不一致时拒绝', () => {
  expectCode('FRAME_REF_LOCAL_MISMATCH', () =>
    normalizeFrameRef({ ...base(), localFrame: 13 }, { clip: clipA }))
})

check('revision 过期拒绝并提示重新取锚点', () => {
  const error = expectCode('FRAME_REF_STALE', () => assertFresh(base(), 'deadbeefdeadbeef'))
  assert.match(error.message, /重新点选/)
  assert.deepEqual(error.details, { expected: REV, actual: 'deadbeefdeadbeef' })
})

check('isFresh 只按 revision 等值判断，不偷偷放行缺失值', () => {
  assert.equal(isFresh(base(), REV), true)
  assert.equal(isFresh(base(), 'other'), false)
  assert.equal(isFresh(base(), undefined), false)
})

check('校验时没有 currentRevision / revisionOf 不静默放行', () => {
  const ctx = { ...context() }
  delete ctx.currentRevision
  expectCode('FRAME_REF_MISSING_FIELD', () => validateFrameRef(base(), ctx))
})

check('校验缺 context.projectId 拒绝（FRAME_REF_MISSING_CONTEXT）', () => {
  const ctx = { ...context() }
  delete ctx.projectId
  expectCode('FRAME_REF_MISSING_CONTEXT', () => validateFrameRef(base(), ctx))
})

check('跨画布锚点：clipId/revision 相同但 projectId 不同仍拒绝', () => {
  const error = expectCode('FRAME_REF_WRONG_PROJECT', () =>
    validateFrameRef(base(), { ...context(), projectId: 'doc-2' }))
  assert.match(error.message, /doc-1/)
  assert.match(error.message, /doc-2/)
  assert.deepEqual(error.details, { refProjectId: 'doc-1', contextProjectId: 'doc-2' })
})

check('globalFrame→query range：ids 锁 clip，range 为 1 帧窗口', () => {
  const args = toQueryArgs(base())
  assert.equal(args.select, 'clips')
  assert.deepEqual([...args.ids], ['clip-a'])
  assert.deepEqual({ ...args.range }, { startFrame: 42, endFrame: 43 })
})

check('elementId / cueId 保留：serialize→parse 与 edit target', () => {
  const round = parseFrameRef(serializeFrameRef(base()))
  assert.deepEqual(round, normalizeFrameRef(base()))
  const target = toEditTarget(round)
  assert.equal(target.elementId, 'title')
  assert.equal(target.cueId, 'cue-1')
  assert.equal(target.frame, 12)
  assert.equal(target.globalFrame, 42)
  assert.equal(target.revision, REV)
})

check('跨 clip 校验：锚点 clip 不在当前工程任何轨道上拒绝', () => {
  expectCode('FRAME_REF_CLIP_NOT_FOUND', () =>
    validateFrameRef({ ...base(), clipId: 'clip-x' }, context()))
})

check('globalFrame 越出片段范围拒绝', () => {
  expectCode('FRAME_REF_OUT_OF_CLIP', () =>
    validateFrameRef({ ...base(), globalFrame: 200, localFrame: 170 }, context()))
})

check('跨 clip 校验：elementId 属于别的 shot 拒绝', () => {
  expectCode('FRAME_REF_ELEMENT_NOT_IN_CLIP', () =>
    validateFrameRef({ ...base(), elementId: 'subtitle' }, context()))
})

check('cueId 命中保留；cue 范围外与不存在的 cue 拒绝', () => {
  const ok = validateFrameRef(base(), context())
  assert.equal(ok.cue.id, 'cue-1')
  expectCode('FRAME_REF_CUE_OUT_OF_RANGE', () =>
    validateFrameRef({ ...base(), globalFrame: 70, localFrame: 40 }, context()))
  expectCode('FRAME_REF_CUE_NOT_FOUND', () =>
    validateFrameRef({ ...base(), cueId: 'cue-x' }, context()))
})

check('revisionOf 回调可替代 currentRevision', () => {
  const result = validateFrameRef(base(), { ...context(), revisionOf: () => REV, currentRevision: undefined })
  assert.equal(result.ref.revision, REV)
  assert.equal(result.clip.id, 'clip-a')
})

check('toKeyframeOperation 写 localFrame；没 elementId 拒绝', () => {
  expectCode('FRAME_REF_NO_ELEMENT', () =>
    toKeyframeOperation({ ...base(), elementId: undefined },
      { property: 'opacity', value: 1 }, { replaceAll: true }))
  const op = toKeyframeOperation(base(), { property: 'transform.x', value: 8, easing: 'easeOut' },
    { replaceAll: true })
  assert.equal(op.op, 'set_element_keyframes')
  assert.equal(op.clipId, 'clip-a')
  assert.equal(op.elementId, 'title')
  assert.deepEqual(op.keyframes.map((row) => ({ ...row })), [
    { frame: 12, property: 'transform.x', value: 8, easing: 'easeOut' },
  ])
})

check('缺 options.keyframes 默认拒绝；replaceAll:true 才允许整组替换', () => {
  const error = expectCode('FRAME_REF_NO_EXISTING', () =>
    toKeyframeOperation(base(), { property: 'opacity', value: 0.8 }))
  assert.match(error.message, /replaceAll/)
  const op = toKeyframeOperation(base(), { property: 'opacity', value: 0.8 }, { replaceAll: true })
  assert.equal(op.keyframes.length, 1)
})

function titleKeyframes() {
  return [
    { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
    { frame: 12, property: 'opacity', value: 0.5, easing: 'easeOut' },
    { frame: 30, property: 'opacity', value: 1, easing: 'easeInOut' },
    { frame: 0, property: 'transform.x', value: -20, easing: 'linear' },
    { frame: 12, property: 'transform.x', value: 0, easing: 'easeOut' },
    { frame: 30, property: 'transform.x', value: 20, easing: 'easeIn' },
  ]
}

check('合并语义：两个属性 × 多帧，只改一帧，其余值与 easing/顺序完整保留', () => {
  const existing = titleKeyframes()
  const before = structuredClone(existing)
  const op = toKeyframeOperation(base(), { property: 'opacity', value: 0.8, easing: 'step' },
    { keyframes: existing })
  const rows = op.keyframes.map((row) => ({ ...row }))
  assert.equal(rows.length, before.length)
  assert.deepEqual(rows[1], { frame: 12, property: 'opacity', value: 0.8, easing: 'step' })
  for (const index of [0, 2, 3, 4, 5]) assert.deepEqual(rows[index], before[index])
  assert.deepEqual(existing, before, '不修改调用方传入的现有数组')
  const keptEasing = toKeyframeOperation(base(), { property: 'opacity', value: 0.7 },
    { keyframes: existing })
  assert.equal(keptEasing.keyframes[1].easing, 'easeOut', '未给 easing 时保留该帧原 easing')
})

// 真实命令层的 timeline fixture：SVG 素材登记了元素 ID，clip 上已有两个属性的元素动画。
function commandTimeline() {
  return {
    version: 2,
    width: 1280,
    height: 720,
    fps: 30,
    durationInFrames: 180,
    shots: [{
      id: 'svg-shot', name: '图表', recipeId: 'image', kind: 'image', file: 'chart.svg',
      sourceDurationFrames: 60,
      elements: [{ id: 'title', type: 'text' }, { id: 'bar', type: 'group' }],
    }],
    tracks: [{
      id: 'main', name: '主镜头', kind: 'video', role: 'main', locked: false,
      clips: [{
        id: 'clip-a', shotId: 'svg-shot', startFrame: 30, durationFrames: 60, inOffset: 0, opacity: 1,
        elementKeyframes: {
          title: titleKeyframes(),
          bar: [{ frame: 0, property: 'opacity', value: 1, easing: 'linear' }],
        },
      }],
    }],
    audio: [],
    subtitles: [],
    scenes: [],
  }
}

check('真实命令层：合并后 apply，只改目标帧，其余动画不丢', () => {
  const before = commandTimeline()
  const existing = before.tracks[0].clips[0].elementKeyframes.title
  const op = toKeyframeOperation(base(), { property: 'opacity', value: 0.8, easing: 'step' },
    { keyframes: existing })
  const result = applyTimelineCommands(before, [op])
  const rows = result.timeline.tracks[0].clips[0].elementKeyframes.title
  assert.equal(rows.length, 6)
  assert.deepEqual(rows[1], { frame: 12, property: 'opacity', value: 0.8, easing: 'step' })
  for (const index of [0, 2, 3, 4, 5]) {
    assert.deepEqual(rows[index], existing[index], '其余帧/属性被命令层原样保留')
  }
  assert.deepEqual(result.timeline.tracks[0].clips[0].elementKeyframes.bar,
    [{ frame: 0, property: 'opacity', value: 1, easing: 'linear' }], '其他元素动画不丢')
  assert.equal(result.applied[0].op, 'set_element_keyframes')
  assert.equal(result.applied[0].keyframeCount, 6)
  assert.equal(before.tracks[0].clips[0].elementKeyframes.title[1].value, 0.5, '输入 timeline 未被就地修改')
})

check('真实命令层：replaceAll:true 只替换目标元素整组，其他元素仍保留', () => {
  const before = commandTimeline()
  const op = toKeyframeOperation(base(), { property: 'opacity', value: 0.4 }, { replaceAll: true })
  const result = applyTimelineCommands(before, [op])
  assert.deepEqual(result.timeline.tracks[0].clips[0].elementKeyframes.title, [
    { frame: 12, property: 'opacity', value: 0.4, easing: 'linear' },
  ])
  assert.equal(result.timeline.tracks[0].clips[0].elementKeyframes.bar.length, 1)
})

check('parseFrameRef 对坏 JSON 与缺字段拒绝', () => {
  expectCode('FRAME_REF_BAD_JSON', () => parseFrameRef('not json'))
  expectCode('FRAME_REF_MISSING_FIELD', () => parseFrameRef('{"projectId":"doc-1"}'))
})

check('FRAME_REF_VERSION 保持 1', () => {
  assert.equal(FRAME_REF_VERSION, 1)
})

console.log('ALL PASS ' + passed)
