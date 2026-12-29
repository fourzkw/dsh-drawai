// 帧级锚点回归：规范化、revision/projectId 校验、关键帧合并语义与真实命令层写回。
// 纯 node:assert/strict；命令层测试只作用于内存 timeline fixture，不读盘、不改工程。

import assert from 'node:assert/strict'
import { parseFragment } from 'parse5'
import {
  FRAME_REF_VERSION,
  assertFresh,
  createFrameRef,
  frameRefOperation,
  frameRefQuery,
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
import { normalizeTimeline, timelineRevision } from '../src/motion/timeline.js'
import { queryTimeline } from '../src/motion/operation-loop.js'
import { keyframeValueAt } from '../src/motion/keyframes.js'
import { compileWebScene } from '../src/motion/web-scene.js'
import { importGlb } from '../src/motion/glb.js'
import { movingScene } from './motion-html-fixture.mjs'
import { glbFixture } from './motion-glb-fixture.mjs'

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
  assert.equal(isFresh({ revision: '' }, ''), false)
  assert.equal(isFresh({ revision: '  ' }, '  '), false)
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

function project(input = commandTimeline()) {
  const timeline = normalizeTimeline(input)
  return { timeline, currentRevision: timelineRevision(timeline), projectId: PROJECT }
}

function at(ctx, globalFrame, options = {}) {
  const ref = createFrameRef({ clipId: 'clip-a', globalFrame, ...options }, ctx)
  return validateFrameRef(parseFrameRef(serializeFrameRef(ref)), ctx)
}

check('工作台生成与宿主消费共用工程版本，帧范围为左闭右开', () => {
  const ctx = project()
  const target = at(ctx, 42)
  assert.equal(target.ref.localFrame, 12)
  assert.equal(at(ctx, 89).ref.localFrame, 59)
  expectCode('FRAME_REF_OUT_OF_CLIP', () => at(ctx, 90))
  expectCode('FRAME_REF_LOCAL_MISMATCH', () => at(ctx, 42, { localFrame: 0 }))
  expectCode('FRAME_REF_WRONG_PROJECT', () => at(ctx, 42, { projectId: 'other' }))
  expectCode('FRAME_REF_STALE', () => at(ctx, 42, { revision: 'stale' }))
  expectCode('FRAME_REF_WRONG_PROJECT', () => validateFrameRef(target.ref, { ...ctx, projectId: 'other' }))
  const op = frameRefOperation(target, { property: 'opacity', value: .7 })
  const next = project(applyTimelineCommands(ctx.timeline, [op]).timeline)
  assert.equal(op.op, 'set_keyframes')
  assert.deepEqual(next.timeline.tracks[0].clips[0].keyframes, [
    { frame: 12, property: 'opacity', value: .7, easing: 'linear' },
  ])
  assert.deepEqual(next.timeline.tracks[0].clips[0].elementKeyframes, target.clip.elementKeyframes)
  expectCode('FRAME_REF_STALE', () => validateFrameRef(target.ref, next))
})

check('曲线原值写回与中间插点都保持原轨迹、朝向和其他属性', () => {
  const input = commandTimeline(), property = 'transform.x'
  const keys = [
    { frame: 0, property, value: 0, spatial: [100, 100], orient: true, easing: 'linear' },
    { frame: 20, property, value: 100, heading: 90, easing: 'linear' },
    { frame: 7, property: 'opacity', value: .4, easing: 'spring' },
  ]
  input.tracks[0].clips[0].elementKeyframes.title = keys
  const ctx = project(input)
  const before = structuredClone(ctx.timeline)
  assert.equal(keyframeValueAt(keys, property, 10), 87.5)
  for (const frame of [0, 10, 20]) {
    const target = at(ctx, frame + 30, { elementId: 'title' })
    const op = frameRefOperation(target, { property, value: keyframeValueAt(keys, property, frame) })
    const next = applyTimelineCommands(ctx.timeline, [op]).timeline
    const actual = next.tracks[0].clips[0].elementKeyframes.title
    for (let i = 0; i <= 20; i++)
      assert.ok(Math.abs(keyframeValueAt(keys, property, i) - keyframeValueAt(actual, property, i)) < 1e-9)
    assert.ok(actual.find(row => row.frame === 0).orient)
    assert.equal(actual.find(row => row.frame === 20).heading, 90)
    assert.deepEqual(actual.find(row => row.frame === 7), keys[2])
  }
  assert.deepEqual(ctx.timeline, before)
})

check('片段关键帧沿用已有弹簧区间和缓动校验，显式换缓动清理旧区间', () => {
  const input = commandTimeline()
  const point = { frame: 12, property: 'transform.y', value: 5, easing: 'spring',
    easingRange: [.25, .75], springBasis: [0, 10] }
  input.tracks[0].clips[0].keyframes = [point]
  const ctx = project(input), target = at(ctx, 42)
  for (const easing of [undefined, 'spring', 'inertia', 'spring(1,6)', 'cubic-bezier(0.4,0,0.2,1)']) {
    const op = frameRefOperation(target, { property: point.property, value: 6, easing })
    const result = applyTimelineCommands(ctx.timeline, [op]).timeline.tracks[0].clips[0].keyframes[0]
    if (!easing || easing === point.easing) assert.deepEqual(result, { ...point, value: 6 })
    else assert.deepEqual(result, { frame: 12, property: point.property, value: 6, easing })
  }
})

check('拒绝错误属性、坏值、无效缓动及试图改目标、替换整组的字段', () => {
  const ctx = project(), target = at(ctx, 42, { elementId: 'title' })
  const patch = { property: 'opacity', value: .5 }
  for (const invalid of [null, [], {}, { value: 1 }, { property: 'opacity' },
    { ...patch, property: 'param.unknown' }, { ...patch, property: 'camera.zoom' },
    { ...patch, easing: 'bogus' }, { ...patch, value: 2 }, { ...patch, value: NaN },
    { ...patch, value: false }, { property: 'transform.scale', value: 0 },
    { ...patch, frame: 0 }, { ...patch, elementId: 'bar' }, { ...patch, replaceAll: true }, { ...patch, keyframes: [] }])
    assert.throws(() => frameRefOperation(target, invalid))
  expectCode('FRAME_REF_BAD_SELECT', () => frameRefQuery(target, 'all'))
  expectCode('FRAME_REF_NO_TARGET', () => frameRefQuery(target, 'subtitles'))
})

check('多条字幕关联同一条旁白，按帧和镜头消歧，精确字幕 ID 优先', () => {
  const input = commandTimeline()
  input.subtitles = [
    { id: 'first', startFrame: 30, endFrame: 50, text: 'a', audioCueId: 'voice' },
    { id: 'second', startFrame: 50, endFrame: 70, text: 'b', audioCueId: 'voice' },
    { id: 'foreign', startFrame: 50, endFrame: 70, text: 'c', shot: 'other', audioCueId: 'voice' },
  ]
  input.audio = [{ id: 'voice', from: 30, durationInFrames: 40, file: 'voice.wav', role: 'voice' }]
  const ctx = project(input), target = at(ctx, 50, { cueId: 'voice' })
  assert.equal(target.cue.id, 'second')
  assert.equal(queryTimeline(ctx.timeline, frameRefQuery(target, 'subtitles')).items[0].id, 'second')
  const exact = at(ctx, 50, { cueId: 'second' })
  assert.equal(queryTimeline(ctx.timeline, frameRefQuery(exact, 'audio')).items[0].id, 'voice')
  expectCode('FRAME_REF_CUE_NOT_IN_CLIP', () => at(ctx, 50, { cueId: 'foreign' }))
  expectCode('FRAME_REF_CUE_OUT_OF_RANGE', () => at(ctx, 50, { cueId: 'first' }))
  input.subtitles.push({ ...input.subtitles[1], id: 'third' })
  expectCode('FRAME_REF_AMBIGUOUS_CUE', () => at(project(input), 50, { cueId: 'voice' }))
  input.subtitles.push({ ...input.subtitles[1], id: 'voice', audioCueId: undefined })
  assert.equal(at(project(input), 50, { cueId: 'voice' }).cue.id, 'voice')
})

check('同名元素和重叠片段按目标精确查询，普通查询保留原来的所有匹配项', () => {
  const input = commandTimeline()
  input.shots.push({ ...input.shots[0], id: 'other', file: 'other.svg' })
  const first = input.tracks[0].clips[0]
  first.keyframes = [{ property: 'opacity', value: .7, frame: 12 }]
  input.tracks.push({ id: 'top', role: 'overlay', kind: 'video',
    clips: [{ ...structuredClone(first), id: 'clip-b', shotId: 'other' }] })
  const ctx = project(input), target = at(ctx, 42, { elementId: 'title' })
  const lookup = select => queryTimeline(ctx.timeline, frameRefQuery(target, select)).items
  assert.equal(lookup('clips')[0].id, 'clip-a')
  assert.equal(lookup('assets')[0].id, 'svg-shot')
  assert.equal(lookup('tracks')[0].id, 'main')
  assert.equal(queryTimeline(ctx.timeline, { select: 'elements', ids: ['title'] }).total, 2)
  assert.deepEqual(lookup('elements').map(row => row.assetId), ['svg-shot'])
  const keys = lookup('keyframes')
  assert.equal(keys.length, 2)
  assert.ok(keys.every(row => row.clipId === 'clip-a' && row.elementId === 'title' && row.globalFrame === 42))
})

check('同一素材重复使用时，锚点只列出本片段的元素动画', () => {
  const input = commandTimeline()
  const clips = input.tracks[0].clips
  clips.push({ ...structuredClone(clips[0]), id: 'clip-b', startFrame: 100 })
  const ctx = project(input), target = at(ctx, 42, { elementId: 'title' })
  const animations = query => queryTimeline(ctx.timeline, query).items[0].animations.map(row => row.clipId)
  assert.deepEqual(animations({ select: 'elements', ids: ['title'] }), ['clip-a', 'clip-b'])
  assert.deepEqual(animations(frameRefQuery(target, 'elements')), ['clip-a'])
})

check('HTML data-layer 与 GLB 节点使用工作台同一套元素校验和写入逻辑', () => {
  for (const [graphic, elementId] of [[compileWebScene(parseFragment(movingScene)), 'product'], [importGlb(glbFixture()), 'node-0']]) {
    const base = normalizeTimeline({ version: 2, width: 480, height: 270, fps: 24, durationInFrames: 96,
      shots: [], tracks: [{ id: 'main', role: 'main', clips: [] }] })
    const ctx = project(applyTimelineCommands(base, [
      { op: 'create_graphic', sourceId: 'card', graphic },
      { op: 'insert_clip', clipId: 'clip-a', role: 'main', shotId: 'card', startFrame: 0, durationFrames: 48 },
    ]).timeline)
    const target = at(ctx, 8, { elementId })
    assert.equal(queryTimeline(ctx.timeline, frameRefQuery(target, 'elements')).items[0].id, elementId)
    const op = frameRefOperation(target, { property: 'transform.x', value: 4, easing: 'inertia' })
    const next = applyTimelineCommands(ctx.timeline, [op]).timeline
    assert.deepEqual(next.tracks[0].clips[0].elementKeyframes[elementId], [
      { frame: 8, property: 'transform.x', value: 4, easing: 'inertia' },
    ])
  }
})

console.log('ALL PASS ' + passed)
