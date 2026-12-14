// 多轨时间轴的剪辑语义与旧工程兼容。
//
// 这些断言固定首版规则：主镜头轨同轨不重叠、分割连续、左裁改源偏移、右裁缩短、
// 重排从 0 帧连续排布、裁剪不 ripple、叠加轨独立。另一个重点是旧 timeline 只映射
// 不改写，保存后才升级成 version 2。
import assert from 'node:assert/strict'
import { KEYFRAME_EASINGS, bezierPoints, easeProgress, putKeyframe } from '../src/motion/keyframes.js'
import { transformCommand } from '../src/motion/playback.js'
import { queryTimeline } from '../src/motion/operation-loop.js'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  normalizeTimeline, splitClipAt, trimClipAt, reorderMainClip, addOverlayClip,
  addClipAtPlayhead, replaceClipSource, removeClip, removeSource, removeSourceLinks, moveClipAt, updateClipAt, editShotsOf, timelineRevision, serializeTimeline,
  mainClipsOf, overlayTracksOf, cueBindingsOf, workbenchPlanOf, validateTimeline,
  maxClipDurationFor, moveOverlayTrackLayer, recipeOfSource,
  groupClips, ungroupClips, moveGroupAt, removeGroup,
  clipRangeOf, clipSourceRangeOf, containsProjectFrame, projectFrameAt, sourceFrameAt,
  overwriteClipAt, setClipKeyframesAt, updateAudioCue, snapTargetsOf, snapFrameToTargets, snapClipStart,
  keyframeValueAt, keyframesForRange, normalizeKeyframes, clipKeyframeValue, audioLanesOf,
} from '../src/motion/timeline.js'
import { readTimeline, writeTimeline, buildComposition } from '../src/motion/project.js'
import { commitTimeline } from '../src/motion/timeline-commit.js'
import { resolveSync } from '../src/motion/sync.js'
import { prepareMotionProject } from '../src/motion-project.js'
import { prepareWorkbenchEntry, prepareWorkbenchSources, workbenchBundleKey } from '../src/motion/workbench.js'
import { planNarration } from '../src/motion/voice.js'
import { addCue } from '../src/motion/audio.js'

let passed = 0
const check = (name, fn) => {
  try { fn(); passed += 1; console.log('PASS ' + name) }
  catch (error) { console.error('FAIL ' + name); throw error }
}
mkdirSync('.tmp', { recursive: true })
const root = mkdtempSync(resolve('.tmp/motion-timeline-'))
try {
  mkdirSync(join(root, 'assets'), { recursive: true })
  writeFileSync(join(root, 'scene-0.tsx'), 'export default function Scene(){return null}')
  writeFileSync(join(root, 'scene-1.tsx'), 'export default function Scene(){return null}')
  writeFileSync(join(root, 'scene-2.tsx'), 'export default function Scene(){return null}')
  const legacy = {
    version: 1, width: 1280, height: 720, fps: 30, durationInFrames: 180,
    shots: [
      { id: 'shot-1', file: 'scene-0.tsx', startFrame: 0, durationFrames: 90, anchors: { hit: 20 } },
      { id: 'shot-2', file: 'scene-1.tsx', startFrame: 90, durationFrames: 90, anchors: {} },
    ],
    audio: [{ id: 'bgm', file: 'music.mp3', role: 'bgm', from: 0, durationInFrames: 180, gainDb: -10 }],
  }
  const normalized = normalizeTimeline(legacy)
  check('重叠音效自动分轨，首尾相邻的片段复用空轨', () => {
    const cues = [
      { id: 'next', from: 30, durationInFrames: 6 },
      { id: 'long', from: 0, durationInFrames: 30 },
      { id: 'hit', from: 5, durationInFrames: 3 },
      { id: 'double', from: 5, durationInFrames: 3 },
      { id: 'tail', from: 8, durationInFrames: 9 },
    ]
    const laneIds = (clips) => audioLanesOf(clips).map((lane) => lane.map((cue) => cue.id))
    assert.deepEqual(laneIds(cues), [['long', 'next'], ['hit', 'tail'], ['double']])
    assert.equal(cues[0].id, 'next', '排轨不能修改工程中的素材顺序')
    assert.deepEqual(laneIds(cues.filter((cue) => cue.id !== 'double')), [['long', 'next'], ['hit', 'tail']])
    assert.deepEqual(audioLanesOf([]), [[]])
  })
  check('旧工程映射成主镜头轨 + 空叠加轨，不动来源时长', () => {
    assert.equal(normalized.version, 2)
    assert.equal(normalized.tracks.length, 2)
    assert.equal(normalized.tracks[0].role, 'main')
    assert.equal(normalized.tracks[0].clips.length, 2)
    assert.equal(normalized.tracks[1].role, 'overlay')
    assert.equal(normalized.shots[0].sourceDurationFrames, 90)
    assert.equal(normalized.shots[0].anchors.hit, 20)
  })
  check('工程时间与来源时间映射可逆，区间端点按开区间处理', () => {
    const clip = { startFrame: 30, durationFrames: 20, inOffset: 7 }
    assert.deepEqual(clipRangeOf(clip), { startFrame: 30, endFrame: 50, durationFrames: 20 })
    assert.deepEqual(clipSourceRangeOf(clip), { startFrame: 7, endFrame: 27, durationFrames: 20 })
    assert.equal(sourceFrameAt(clip, 30), 7)
    assert.equal(sourceFrameAt(clip, 49), 26)
    assert.equal(sourceFrameAt(clip, 20), -3)
    assert.equal(projectFrameAt(clip, 7), 30)
    assert.equal(projectFrameAt(clip, 26), 49)
    assert.equal(containsProjectFrame(clip, 30), true)
    assert.equal(containsProjectFrame(clip, 49), true)
    assert.equal(containsProjectFrame(clip, 50), false)
    assert.equal(sourceFrameAt(clip, 50, { staticSource: true }), 0)
    assert.equal(projectFrameAt(clip, 999, { staticSource: true }), 30)
  })
  check('关键帧支持线性、阶梯与常用缓动求值', () => {
    const linear = [
      { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
      { frame: 10, property: 'opacity', value: 10, easing: 'linear' },
    ]
    assert.equal(keyframeValueAt(linear, 'opacity', 5), 5)
    assert.equal(keyframeValueAt([{ ...linear[0], easing: 'step' }, linear[1]], 'opacity', 5), 0)
    assert.equal(keyframeValueAt([{ ...linear[0], easing: 'easeIn' }, linear[1]], 'opacity', 5), 2.5)
    assert.equal(keyframeValueAt([{ ...linear[0], easing: 'easeOut' }, linear[1]], 'opacity', 5), 7.5)
    assert.equal(keyframeValueAt([{ ...linear[0], easing: 'easeInOut' }, linear[1]], 'opacity', 5), 5)
    assert.equal(keyframeValueAt(linear, 'opacity', -3), 0)
    assert.equal(keyframeValueAt(linear, 'opacity', 99), 10)
    assert.equal(keyframeValueAt([], 'opacity', 5, 0.7), 0.7)
  })
  check('关键帧拒绝重复、越界、非法属性与非法缩放', () => {
    assert.throws(() => normalizeKeyframes([{ frame: 0, property: 'opacity', value: 1 },
      { frame: 0, property: 'opacity', value: 0 }]), /关键帧重复/)
    assert.throws(() => normalizeKeyframes([{ frame: -1, property: 'opacity', value: 1 }]), /frame 必须/)
    assert.throws(() => normalizeKeyframes([{ frame: 0, property: 'blur', value: 1 }]), /不支持的关键帧属性/)
    assert.throws(() => normalizeKeyframes([{ frame: 0, property: 'transform.scale', value: 0 }]), /必须大于 0/)
  })

  const animated = normalizeTimeline({
    version: 2, width: 1280, height: 720, fps: 30, durationInFrames: 90,
    shots: [{ id: 'anim', recipeId: 'scene', file: 'scene-0.tsx', sourceDurationFrames: 90 }],
    tracks: [{
      id: 'main', name: '主镜头', kind: 'video', role: 'main',
      clips: [{
        id: 'anim-clip', shotId: 'anim', startFrame: 0, durationFrames: 60, inOffset: 0, opacity: 1,
        transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'contain' },
        keyframes: [
          { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
          { frame: 20, property: 'opacity', value: 1, easing: 'linear' },
          { frame: 60, property: 'opacity', value: 0, easing: 'linear' },
          { frame: 0, property: 'transform.x', value: 0, easing: 'linear' },
          { frame: 60, property: 'transform.x', value: 60, easing: 'linear' },
        ],
      }],
    }, { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', clips: [] }],
    audio: [],
  })
  const animatedValue = (timeline, clipId, property, globalFrame) => {
    const clip = timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clipId)
    return clipKeyframeValue(clip, property, globalFrame - clip.startFrame)
  }
  const sameValue = (actual, expected, label) => {
    assert.ok(Math.abs(actual - expected) < 1e-9, label + '：' + actual + ' !== ' + expected)
  }
  check('三次贝塞尔按曲线横坐标求时间，支持平坦斜率和带空格的小数', () => {
    const easing = 'cubic-bezier(.4, 0, .2, 1)'
    assert.deepEqual(bezierPoints(easing), [.4, 0, .2, 1])
    // Independent parametrization at u=.5 gives x=.35 and y=.5.
    sameValue(easeProgress(.35, easing), .5, '反解横坐标')
    sameValue(easeProgress(.5, 'cubic-bezier(1,0,0,1)'), .5, '中点斜率为零')
    sameValue(easeProgress(.2265625, 'cubic-bezier(0.25,1,0.75,0)'), .4375, '交错控制点')
    for (const invalid of ['0, 0, 1', '1.3, 0, 0, 1', '1, NaN, 0, 1', '0, -1, 1, 1', '0, 0, ,1', '0,0,1,1)url(x']) {
      const value = 'cubic-bezier(' + invalid + ')'
      assert.equal(bezierPoints(value), null)
      assert.throws(() => normalizeKeyframes([{ frame: 0, property: 'opacity', value: .5, easing: value }]), /easing/)
    }
  })
  check('常用插值与贝塞尔曲线在分割、二次裁剪、扩边和补录后逐帧保留原轨迹', () => {
    for (const easing of [...KEYFRAME_EASINGS, 'cubic-bezier(0.17, 0.64, 0.24, 1)', 'cubic-bezier(1,0,0,1)']) {
      const property = 'transform.x'
      const input = structuredClone(animated), clip = input.tracks[0].clips[0]
      clip.keyframes = [
        { frame: 0, value: 0, property, easing }, { frame: 37, value: 600, property, easing },
        { frame: 60, value: -80, property, easing },
      ]
      const saved = normalizeTimeline(JSON.parse(JSON.stringify(splitClipAt(input, clip.id, 16, 'after'))))
      const narrowed = trimClipAt(trimClipAt(saved, 'after', 'left', 23), 'after', 'right', 52)
      const wider = trimClipAt(narrowed, 'after', 'left', 19)
      const segment = keyframesForRange(keyframesForRange(clip.keyframes, 3, 30), 6, 12)
      const current = clipKeyframeValue(clip, property, 21)
      const cmd = transformCommand(clip, 21, { x: current })
      const recorded = putKeyframe(cmd.keyframes, property, 10, clipKeyframeValue(clip, property, 10))
      const query = queryTimeline(saved, { select: 'keyframes' })
      const head = query.items.find((k) => k.clipId === 'after' && k.localFrame === 0)
      assert.equal(head.easing, easing)
      if (easing.startsWith('ease') || bezierPoints(easing)) assert.deepEqual(head.easingRange, [16 / 37, 1])
      for (let frame = 0; frame < 60; frame++) {
        const value = clipKeyframeValue(clip, property, frame)
        const label = easing + '@' + frame
        sameValue(animatedValue(saved, frame < 16 ? clip.id : 'after', property, frame), value, label)
        sameValue(keyframeValueAt(recorded, property, frame), value, label + ' 录制')
        if (frame >= 9 && frame < 21) sameValue(keyframeValueAt(segment, property, frame - 9), value, label + ' 二次截取')
        if (frame >= 23 && frame < 52) {
          sameValue(animatedValue(narrowed, 'after', property, frame), value, label + ' 左右裁')
          sameValue(animatedValue(wider, 'after', property, frame), value, label + ' 扩边')
        }
      }
      assert.equal(clip.keyframes.length, 3)
    }
    const dense = Array.from({ length: 200 }, (_, frame) => ({ frame: frame + 2, property: 'opacity', value: frame / 200 }))
    assert.equal(keyframesForRange(dense, 0, 204).length, 200)
    for (const easingRange of [[0], '0,1', [1, 0], [-1, 1], [0, 0], [0, 2], [0, NaN], ['0', 1]])
      assert.throws(() => normalizeKeyframes([{ ...dense[0], easing: 'easeIn', easingRange }]), /easingRange/)
  })
  check('分割会重映射关键帧且两段在切点保持原全局值', () => {
    const splitAnimated = splitClipAt(animated, 'anim-clip', 30)
    const [left, right] = splitAnimated.tracks[0].clips
    assert.equal(left.durationFrames, 30)
    assert.equal(right.startFrame, 30)
    for (const frame of [0, 5, 19, 20, 29]) {
      sameValue(animatedValue(splitAnimated, left.id, 'opacity', frame),
        animatedValue(animated, 'anim-clip', 'opacity', frame), '分割左段 ' + frame)
      sameValue(animatedValue(splitAnimated, left.id, 'transform.x', frame),
        animatedValue(animated, 'anim-clip', 'transform.x', frame), '分割左段 X ' + frame)
    }
    for (const frame of [30, 31, 44, 59]) {
      sameValue(animatedValue(splitAnimated, right.id, 'opacity', frame),
        animatedValue(animated, 'anim-clip', 'opacity', frame), '分割右段 ' + frame)
      sameValue(animatedValue(splitAnimated, right.id, 'transform.x', frame),
        animatedValue(animated, 'anim-clip', 'transform.x', frame), '分割右段 X ' + frame)
    }
  })
  check('左裁和右裁保留裁剪范围内同一帧的关键帧值', () => {
    const leftTrimmed = trimClipAt(animated, 'anim-clip', 'left', 12)
    const leftClip = leftTrimmed.tracks[0].clips[0]
    for (const frame of [12, 19, 20, 30, 59]) {
      sameValue(animatedValue(leftTrimmed, leftClip.id, 'opacity', frame),
        animatedValue(animated, 'anim-clip', 'opacity', frame), '左裁 ' + frame)
    }
    const rightTrimmed = trimClipAt(animated, 'anim-clip', 'right', 48)
    const rightClip = rightTrimmed.tracks[0].clips[0]
    for (const frame of [0, 10, 20, 39, 47]) {
      sameValue(animatedValue(rightTrimmed, rightClip.id, 'opacity', frame),
        animatedValue(animated, 'anim-clip', 'opacity', frame), '右裁 ' + frame)
    }
    assert.equal(rightClip.keyframes.some((row) => row.frame === 48), true, '右裁要补尾端采样点')
  })

  const rippleAnimated = normalizeTimeline({
    version: 2, width: 1280, height: 720, fps: 30, durationInFrames: 120,
    shots: [{ id: 'anim', recipeId: 'scene', file: 'scene-0.tsx', sourceDurationFrames: 120 }],
    tracks: [
      { id: 'main', name: '主镜头', kind: 'video', role: 'main', clips: [
        { id: 'ra', shotId: 'anim', startFrame: 0, durationFrames: 40, inOffset: 0 },
        { id: 'rb', shotId: 'anim', startFrame: 40, durationFrames: 40, inOffset: 40 },
        { id: 'rc', shotId: 'anim', startFrame: 80, durationFrames: 40, inOffset: 80 },
      ] },
      { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', clips: [{
        id: 'anim-overlay', shotId: 'anim', startFrame: 20, durationFrames: 80, inOffset: 0,
        keyframes: [
          { frame: 0, property: 'transform.x', value: 0, easing: 'linear' },
          { frame: 80, property: 'transform.x', value: 80, easing: 'linear' },
        ],
      }] },
    ],
    audio: [],
  })
  check('跨关键帧区间的 ripple 删除会拆分并平移动画值', () => {
    const rippled = removeClip(rippleAnimated, 'rb', { ripple: 'all' })
    const overlayClips = rippled.tracks.find((track) => track.role === 'overlay').clips
    const left = overlayClips.find((clip) => clip.id === 'anim-overlay')
    const right = overlayClips.find((clip) => clip.id === 'anim-overlay--ripple-delete-80')
    assert.deepEqual([left.startFrame, left.durationFrames], [20, 20])
    assert.deepEqual([right.startFrame, right.durationFrames], [40, 20])
    assert.equal(animatedValue(rippled, left.id, 'transform.x', 30), 10)
    assert.equal(animatedValue(rippled, right.id, 'transform.x', 50), 70)
  })
  check('覆盖主轨只替换目标区间并重映射两侧关键帧', () => {
    const overwritten = overwriteClipAt(animated, {
      shotId: 'anim', startFrame: 30, durationFrames: 20, opacity: 0, clipId: 'overwrite-new',
    })
    const clips = overwritten.tracks[0].clips
    assert.deepEqual(clips.map((clip) => [clip.startFrame, clip.durationFrames]), [
      [0, 30], [30, 20], [50, 10],
    ])
    const right = clips.find((clip) => clip.id === 'anim-clip--overwrite-30-50')
    assert.ok(right)
    assert.equal(clips.find((clip) => clip.id === 'overwrite-new').opacity, 0, '覆盖透明度 0 不能被当成缺省值')
    sameValue(animatedValue(overwritten, right.id, 'opacity', 50),
      animatedValue(animated, 'anim-clip', 'opacity', 50))
    sameValue(animatedValue(overwritten, right.id, 'transform.x', 50),
      animatedValue(animated, 'anim-clip', 'transform.x', 50))
  })
  check('覆盖叠加轨只拆分同轨内容，关键帧连续且不动其它轨', () => {
    const withOverlayAnimation = structuredClone(animated)
    const overlay = withOverlayAnimation.tracks[1]
    overlay.clips = [{
      id: 'overlay-anim', shotId: 'anim', startFrame: 10, durationFrames: 40, inOffset: 0, opacity: 1,
      keyframes: [
        { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
        { frame: 40, property: 'opacity', value: 1, easing: 'linear' },
      ],
    }]
    const overwritten = overwriteClipAt(withOverlayAnimation, {
      shotId: 'anim', role: 'overlay', trackId: 'overlay-1',
      startFrame: 20, durationFrames: 10, clipId: 'overlay-new',
    })
    assert.equal(overwritten.tracks[0].clips.length, 1, '主轨不能被叠加覆盖影响')
    const clips = overwritten.tracks[1].clips
    assert.deepEqual(clips.map((clip) => [clip.id, clip.startFrame, clip.durationFrames]), [
      ['overlay-anim', 10, 10],
      ['overlay-new', 20, 10],
      ['overlay-anim--overwrite-20-30', 30, 20],
    ])
    sameValue(animatedValue(overwritten, 'overlay-anim--overwrite-20-30', 'opacity', 30), 0.5)
  })
  check('时间轴吸附覆盖片段、音频、字幕与播放头并可排除自身', () => {
    const snapTimeline = normalizeTimeline({
      version: 2, width: 1280, height: 720, fps: 30, durationInFrames: 100,
      shots: [{ id: 'still', recipeId: 'image', kind: 'image', file: 'still.svg', sourceDurationFrames: 1 }],
      tracks: [
        { id: 'main', name: '主镜头', kind: 'video', role: 'main', clips: [
          { id: 'snap-a', shotId: 'still', startFrame: 0, durationFrames: 20 },
          { id: 'snap-b', shotId: 'still', startFrame: 50, durationFrames: 20 },
        ] },
        { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', clips: [] },
      ],
      audio: [{ id: 'snap-audio', file: 'hit.wav', role: 'sfx', from: 30, durationInFrames: 10 }],
      subtitles: [{ startFrame: 70, endFrame: 80, text: '吸附' }],
    })
    const targets = snapTargetsOf(snapTimeline, { excludeClipId: 'snap-a', playhead: 44 })
    assert.equal(targets.includes(20), false, '排除片段不能提供自身边界')
    for (const frame of [30, 40, 44, 50, 70, 80, 100]) assert.ok(targets.includes(frame), '缺少吸附点 ' + frame)
    assert.deepEqual(snapFrameToTargets(35, [30, 40], 5), { frame: 30, target: 30, distance: 5, snapped: true })
    assert.deepEqual(snapFrameToTargets(47, [50], 1), { frame: 47, target: null, distance: Infinity, snapped: false })
    assert.equal(snapClipStart(47, 20, [50], 4).frame, 50)
    assert.deepEqual(snapClipStart(50, 20, [70], 4), { frame: 50, target: 70, distance: 0, snapped: true, edge: 'end' })
  })
  check('预览计划与导出 composition 使用同一份关键帧数据', () => {
    const plan = workbenchPlanOf(animated)
    const composition = buildCompositionIn(root, animated)
    assert.deepEqual(plan.shots[0].keyframes, animated.tracks[0].clips[0].keyframes)
    assert.deepEqual(composition.shots[0].keyframes, animated.tracks[0].clips[0].keyframes)
    assert.deepEqual(plan.shots[0].keyframes, composition.shots[0].keyframes)
  })

  const split = splitClipAt(normalized, 'clip-shot-1', 30)
  check('90 帧场景在第 30 帧分割，右段从源第 30 帧接着播', () => {
    const clips = mainClipsOf(split)
    assert.equal(clips.length, 3)
    assert.equal(clips[0].durationFrames, 30)
    assert.equal(clips[1].startFrame, 30)
    assert.equal(clips[1].durationFrames, 60)
    assert.equal(clips[1].inOffset, 30)
  })
  check('分割不改变场景来源，两段仍指向同一个 shot/file', () => {
    const [left, right] = mainClipsOf(split)
    assert.equal(left.shotId, 'shot-1')
    assert.equal(right.shotId, 'shot-1')
    assert.notEqual(left.id, right.id)
    const composition = buildCompositionIn(root, split)
    assert.equal(composition.shots[0].sceneFile, 'scene-0.tsx')
    assert.equal(composition.shots[1].sceneFile, 'scene-0.tsx')
    assert.equal(composition.shots[1].sourceId, 'shot-1')
    assert.equal(composition.shots[0].sceneDurationFrames, 90)
    assert.equal(composition.shots[1].sceneDurationFrames, 90)
  })
  const rightTrimmed = trimClipAt(split, mainClipsOf(split)[1].id, 'right', 70)
  check('右裁后场景仍按源时长计算收尾动画', () => {
    const composition = buildCompositionIn(root, rightTrimmed)
    assert.equal(composition.shots[1].durationFrames, 40)
    assert.equal(composition.shots[1].sceneDurationFrames, 90)
  })

  const leftTrim = trimClipAt(split, mainClipsOf(split)[1].id, 'left', 45)
  check('左裁改变源帧偏移，右端保持不变', () => {
    const clip = mainClipsOf(leftTrim)[1]
    assert.equal(clip.startFrame, 45)
    assert.equal(clip.inOffset, 45)
    assert.equal(clip.startFrame + clip.durationFrames, 90)
  })
  check('分割和左裁共用同一套源时间映射', () => {
    const original = mainClipsOf(normalized)[0]
    const right = mainClipsOf(split)[1]
    const trimmed = mainClipsOf(leftTrim)[1]
    assert.equal(right.inOffset, sourceFrameAt(original, right.startFrame))
    assert.equal(trimmed.inOffset, sourceFrameAt(right, trimmed.startFrame))
    assert.equal(projectFrameAt(trimmed, trimmed.inOffset), trimmed.startFrame)
  })
  const rightTrim = trimClipAt(split, mainClipsOf(split)[1].id, 'right', 70)
  check('右裁缩短片段，左端与源偏移不动', () => {
    const clip = mainClipsOf(rightTrim)[1]
    assert.equal(clip.startFrame, 30)
    assert.equal(clip.inOffset, 30)
    assert.equal(clip.durationFrames, 40)
  })
  check('右裁遇到下一片段边界会夹住，不允许同轨重叠', () => {
    const clipped = trimClipAt(split, mainClipsOf(split)[0].id, 'right', 45)
    const clips = mainClipsOf(clipped)
    assert.equal(clips[0].durationFrames, 30)
    assert.ok(clips[0].startFrame + clips[0].durationFrames <= clips[1].startFrame)
  })

  const reordered = reorderMainClip(split, mainClipsOf(split)[2].id, 0)
  check('重排后主镜头从 0 帧连续排布，总长不变', () => {
    const clips = mainClipsOf(reordered)
    assert.deepEqual(clips.map((clip) => clip.shotId), ['shot-2', 'shot-1', 'shot-1'])
    assert.deepEqual(clips.map((clip) => clip.startFrame), [0, 90, 120])
    assert.equal(clips.reduce((sum, clip) => sum + clip.durationFrames, 0), 180)
  })

  const withOverlay = addOverlayClip(normalized, { shotId: 'shot-2', startFrame: 15, durationFrames: 30, opacity: 0.5 })
  check('叠加片段独立落点、时长和透明度', () => {
    const overlay = overlayTracksOf(withOverlay)[0]
    assert.equal(overlay.clips.length, 1)
    assert.equal(overlay.clips[0].startFrame, 15)
    assert.equal(overlay.clips[0].durationFrames, 30)
    assert.equal(overlay.clips[0].opacity, 0.5)
    assert.equal(moveClipAt(withOverlay, overlay.clips[0].id, 60).tracks[1].clips[0].startFrame, 60)
    assert.equal(updateClipAt(withOverlay, overlay.clips[0].id, { opacity: 0.25 }).tracks[1].clips[0].opacity, 0.25)
  })
  const extendedMain = updateClipAt(normalized, 'clip-shot-1', { durationFrames: 120 })
  check('属性面板拉长主轨片段会顺延后段，不再制造同轨重叠', () => {
    const clips = mainClipsOf(extendedMain)
    assert.deepEqual(clips.map((clip) => [clip.startFrame, clip.durationFrames]), [[0, 120], [120, 90]])
    assert.equal(extendedMain.durationInFrames, 210)
    assert.deepEqual(validateTimeline(extendedMain), [])
  })

  const legacyOverlap = {
    ...legacy,
    tracks: [{
      id: 'main', name: '主镜头', kind: 'video', role: 'main',
      clips: [
        { id: 'old-long', shotId: 'shot-1', startFrame: 0, durationFrames: 180, inOffset: 0 },
        { id: 'old-next', shotId: 'shot-2', startFrame: 90, durationFrames: 60, inOffset: 0 },
        { id: 'old-gap', shotId: 'shot-2', startFrame: 180, durationFrames: 30, inOffset: 0 },
      ],
    }],
  }
  check('读取旧属性面板写坏的主轨重叠工程时，后段顺延且保留空隙', () => {
    const repaired = normalizeTimeline(legacyOverlap)
    assert.deepEqual(mainClipsOf(repaired).map((clip) => [clip.id, clip.startFrame, clip.durationFrames]), [
      ['old-long', 0, 180], ['old-next', 180, 60], ['old-gap', 270, 30],
    ])
    assert.equal(repaired.durationInFrames, 300)
    assert.deepEqual(validateTimeline(repaired), [])
  })

  const staticTimeline = normalizeTimeline({
    ...legacy,
    durationInFrames: 30,
    shots: [{ id: 'still', recipeId: 'image', kind: 'static', file: 'still.svg', sourceDurationFrames: 30 }],
    tracks: [{
      id: 'main', name: '主镜头', kind: 'video', role: 'main',
      clips: [{ id: 'still-clip', shotId: 'still', startFrame: 0, durationFrames: 30, inOffset: 0 }],
    }],
    audio: [],
  })
  const stretchedStill = updateClipAt(staticTimeline, 'still-clip', { durationFrames: 150 })
  const trimmedStill = trimClipAt(stretchedStill, 'still-clip', 'right', 180)
  const splitStill = splitClipAt(trimmedStill, 'still-clip', 150)
  check('静态图片和 SVG 不受源时长限制，仍可连续拉长、右裁和分割', () => {
    assert.equal(recipeOfSource({ kind: 'static' }), 'image')
    assert.equal(maxClipDurationFor(staticTimeline.shots[0]), Infinity)
    assert.equal(mainClipsOf(stretchedStill)[0].durationFrames, 150)
    assert.equal(mainClipsOf(trimmedStill)[0].durationFrames, 180)
    assert.deepEqual(mainClipsOf(splitStill).map((clip) => [clip.startFrame, clip.durationFrames, clip.inOffset]), [
      [0, 150, 0], [150, 30, 0],
    ])
  })
  check('主轨插入静态素材时，拆出的右段仍从源第 0 帧开始', () => {
    const base = normalizeTimeline({
      ...staticTimeline,
      durationInFrames: 60,
      tracks: [{
        id: 'main', name: '主镜头', kind: 'video', role: 'main',
        clips: [{ id: 'still-clip', shotId: 'still', startFrame: 0, durationFrames: 60, inOffset: 0 }],
      }],
    })
    const inserted = addClipAtPlayhead(base, { shotId: 'still', role: 'main', startFrame: 20, durationFrames: 10 })
    assert.deepEqual(mainClipsOf(inserted).map((clip) => [clip.startFrame, clip.durationFrames, clip.inOffset]), [
      [0, 20, 0], [20, 10, 0], [30, 40, 0],
    ])
  })

  let stacked = normalized
  for (const [startFrame, durationFrames] of [[0, 30], [10, 30], [20, 30]]) {
    stacked = addOverlayClip(stacked, { shotId: 'shot-2', startFrame, durationFrames })
  }
  check('同位置叠加素材会自动分轨，轨道 ID/名称唯一且有空位时复用', () => {
    const overlays = overlayTracksOf(stacked)
    assert.equal(overlays.length, 3)
    assert.equal(new Set(overlays.map((track) => track.id)).size, 3)
    assert.equal(new Set(overlays.map((track) => track.name)).size, 3)
    assert.deepEqual(overlays.map((track) => track.clips.map((clip) => clip.startFrame)), [[0], [10], [20]])
    const reused = addOverlayClip(stacked, { shotId: 'shot-1', startFrame: 50, durationFrames: 10 })
    assert.equal(overlayTracksOf(reused).length, 3)
    assert.equal(overlayTracksOf(reused)[0].clips.length, 2)
  })

  const movingCollision = addOverlayClip(
    addOverlayClip(normalized, { shotId: 'shot-1', startFrame: 0, durationFrames: 30 }),
    { shotId: 'shot-2', startFrame: 50, durationFrames: 30 },
  )
  const movingClip = overlayTracksOf(movingCollision)[0].clips.find((clip) => clip.startFrame === 50)
  const movedCollision = moveClipAt(movingCollision, movingClip.id, 10)
  check('叠加片段拖到冲突位置时自动换到空轨，必要时新建一条', () => {
    const overlays = overlayTracksOf(movedCollision)
    assert.equal(overlays.length, 2)
    assert.deepEqual(overlays.map((track) => track.clips.length), [1, 1])
    assert.equal(overlays[1].clips[0].id, movingClip.id)
    assert.equal(overlays[1].clips[0].startFrame, 10)
  })

  const layered = moveOverlayTrackLayer(stacked, overlayTracksOf(stacked)[0].id, 1)
  check('叠加轨上移/下移按整轨交换层级，片段本身不变', () => {
    const before = overlayTracksOf(stacked)
    const after = overlayTracksOf(layered)
    assert.deepEqual(after.map((track) => track.id), [before[1].id, before[0].id, before[2].id])
    assert.deepEqual(after.map((track) => track.name), ['画面叠加', '画面叠加 2', '画面叠加 3'])
    assert.equal(after[1].clips[0].id, before[0].clips[0].id)
    assert.deepEqual(workbenchPlanOf(layered).shots
      .filter((shot) => shot.trackRole === 'overlay')
      .map((shot) => [shot.layer, shot.trackId]), [[1, before[1].id], [2, before[0].id], [3, before[2].id]])
  })
  const inserted = addClipAtPlayhead(normalized, {
    shotId: 'shot-2', role: 'main', startFrame: 30, durationFrames: 30, inOffset: 7,
  })
  check('主轨在播放头插入会拆开跨点片段并后移后续内容', () => {
    const clips = mainClipsOf(inserted)
    assert.deepEqual(clips.map((clip) => [clip.shotId, clip.startFrame, clip.durationFrames, clip.inOffset]), [
      ['shot-1', 0, 30, 0],
      ['shot-2', 30, 30, 7],
      ['shot-1', 60, 60, 30],
      ['shot-2', 120, 90, 0],
    ])
    assert.equal(inserted.durationInFrames, 210)
  })

  const rippleBase = addOverlayClip(
    addOverlayClip(normalizeTimeline({
      version: 2, width: 1280, height: 720, fps: 30, durationInFrames: 180,
      shots: [
        { id: 'ripple-a', recipeId: 'scene', file: 'scene-0.tsx', sourceDurationFrames: 90 },
        { id: 'ripple-b', recipeId: 'scene', file: 'scene-1.tsx', sourceDurationFrames: 90 },
      ],
      tracks: [{
        id: 'main', name: '主镜头', kind: 'video', role: 'main',
        clips: [
          { id: 'ripple-clip-a', shotId: 'ripple-a', startFrame: 0, durationFrames: 90, inOffset: 0, opacity: 1 },
          { id: 'ripple-clip-b', shotId: 'ripple-b', startFrame: 90, durationFrames: 90, inOffset: 0, opacity: 1 },
        ],
      }],
      audio: [
        { id: 'ripple-voice', file: 'voice.wav', role: 'voice', from: 20, durationInFrames: 30 },
        { id: 'ripple-sfx', file: 'hit.wav', role: 'sfx', from: 120, durationInFrames: 30 },
        { id: 'ripple-bgm', file: 'music.wav', role: 'bgm', from: 0, durationInFrames: 180 },
      ],
      subtitles: [
        { startFrame: 20, endFrame: 40, text: '跨越插入点' },
        { startFrame: 100, endFrame: 120, text: '后续字幕' },
      ],
    }), { shotId: 'ripple-b', startFrame: 15, durationFrames: 30 }),
    { shotId: 'ripple-b', startFrame: 120, durationFrames: 30 },
  )
  const rippledInsert = addClipAtPlayhead(rippleBase, {
    shotId: 'ripple-b', role: 'main', startFrame: 30, durationFrames: 30, ripple: 'all',
  })
  check('主轨插入 ripple:all 会同步移动编辑点之后的叠加、声音和字幕', () => {
    assert.deepEqual(overlayTracksOf(rippledInsert)[0].clips.map((clip) => [clip.startFrame, clip.durationFrames]),
      [[15, 30], [150, 30]], '跨越插入点的叠加保持锚定，后续叠加整体后移')
    assert.equal(rippledInsert.audio.find((cue) => cue.id === 'ripple-voice').from, 20,
      '跨越插入点的旁白保持锚定')
    assert.equal(rippledInsert.audio.find((cue) => cue.id === 'ripple-sfx').from, 150,
      '后续音效必须后移')
    assert.equal(rippledInsert.audio.find((cue) => cue.id === 'ripple-bgm').from, 0)
    assert.deepEqual(rippledInsert.subtitles.map((row) => [row.startFrame, row.endFrame]),
      [[20, 40], [130, 150]], '后续字幕必须后移，跨越插入点的字幕保持锚定')
    assert.equal(rippledInsert.durationInFrames, 210)
  })

  check('主轨删除 ripple:all 会压缩后续内容并处理删除区间内的跨轨对象', () => {
    const removed = removeClip(rippleBase, 'ripple-clip-a', { ripple: 'all' })
    assert.deepEqual(mainClipsOf(removed).map((clip) => [clip.id, clip.startFrame, clip.durationFrames]),
      [['ripple-clip-b', 0, 90]])
    assert.deepEqual(overlayTracksOf(removed)[0].clips.map((clip) => [clip.startFrame, clip.durationFrames]),
      [[30, 30]], '删除区间内的叠加被移除，区间后的叠加左移')
    assert.ok(!removed.audio.some((cue) => cue.id === 'ripple-voice'), '删除区间内的旁白一并移除')
    assert.equal(removed.audio.find((cue) => cue.id === 'ripple-sfx').from, 30)
    const bgm = removed.audio.find((cue) => cue.id === 'ripple-bgm')
    assert.deepEqual([bgm.from, bgm.durationInFrames, bgm.trimStart], [0, 90, 3],
      '跨越整段删除范围的背景音乐跳到删除区间之后')
    assert.deepEqual(removed.subtitles.map((row) => [row.startFrame, row.endFrame]), [[10, 30]])
    assert.equal(removed.durationInFrames, 90)
  })

  const rippleMiddle = normalizeTimeline({
    version: 2, width: 1280, height: 720, fps: 30, durationInFrames: 180,
    shots: [{
      id: 'ripple-long', recipeId: 'image', kind: 'image', file: 'still.svg', sourceDurationFrames: 1,
    }],
    tracks: [
      {
        id: 'main', name: '主镜头', kind: 'video', role: 'main',
        clips: [
          { id: 'rm-a', shotId: 'ripple-long', startFrame: 0, durationFrames: 60, inOffset: 0, opacity: 1 },
          { id: 'rm-b', shotId: 'ripple-long', startFrame: 60, durationFrames: 60, inOffset: 0, opacity: 1 },
          { id: 'rm-c', shotId: 'ripple-long', startFrame: 120, durationFrames: 60, inOffset: 0, opacity: 1 },
        ],
      },
      {
        id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay',
        clips: [{ id: 'rm-overlay', shotId: 'ripple-long', startFrame: 30, durationFrames: 120, inOffset: 0, opacity: 1 }],
      },
    ],
    audio: [{ id: 'rm-audio', file: 'music.wav', role: 'bgm', from: 0, durationInFrames: 180 }],
  })
  check('跨轨 ripple 删除会稳定拆分跨越删除区间的片段与音频', () => {
    const once = removeClip(rippleMiddle, 'rm-b', { ripple: 'all' })
    const twice = removeClip(rippleMiddle, 'rm-b', { ripple: 'all' })
    assert.deepEqual(once, twice, '拆分产生的稳定 ID 必须可重放')
    assert.deepEqual(overlayTracksOf(once)[0].clips.map((clip) => [clip.id, clip.startFrame, clip.durationFrames]), [
      ['rm-overlay', 30, 30],
      ['rm-overlay--ripple-delete-120', 60, 30],
    ])
    assert.deepEqual(once.audio.map((cue) => [cue.id, cue.from, cue.durationInFrames, cue.trimStart]), [
      ['rm-audio', 0, 60, 0],
      ['rm-audio--ripple-delete-120', 60, 60, 4],
    ])
    assert.deepEqual(mainClipsOf(once).map((clip) => [clip.id, clip.startFrame]), [['rm-a', 0], ['rm-c', 60]])
    assert.equal(once.durationInFrames, 120)
  })

  const rippleVideoOverlay = normalizeTimeline({
    version: 2, width: 1280, height: 720, fps: 30, durationInFrames: 180,
    shots: [{
      id: 'ripple-video', recipeId: 'video', kind: 'video', file: 'clip.mp4', sourceDurationFrames: 240,
    }],
    tracks: [
      {
        id: 'main', name: '主镜头', kind: 'video', role: 'main',
        clips: [
          { id: 'rv-main-a', shotId: 'ripple-video', startFrame: 0, durationFrames: 60, inOffset: 0, opacity: 1 },
          { id: 'rv-main-b', shotId: 'ripple-video', startFrame: 60, durationFrames: 60, inOffset: 60, opacity: 1 },
          { id: 'rv-main-c', shotId: 'ripple-video', startFrame: 120, durationFrames: 60, inOffset: 120, opacity: 1 },
        ],
      },
      {
        id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay',
        clips: [{
          id: 'rv-overlay', shotId: 'ripple-video', startFrame: 90, durationFrames: 90, inOffset: 12, opacity: 1,
        }],
      },
    ],
    audio: [],
  })
  check('ripple 删除前缘片段时右段按原工程帧保持源时间', () => {
    const removed = removeClip(rippleVideoOverlay, 'rv-main-b', { ripple: 'all' })
    const right = overlayTracksOf(removed)[0].clips.find((clip) => clip.id === 'rv-overlay')
    assert.deepEqual([right.startFrame, right.durationFrames, right.inOffset], [60, 60, 42],
      '删除 [60,120) 后，右段从原 120 帧继续，源帧应为 12 + 30')
    assert.equal(sourceFrameAt(right, 60), 42)
  })

  const groupedMiddle = groupClips(rippleMiddle, ['rm-b', 'rm-overlay'], 'group-middle')
  check('片段分组会持久保存，分割后两段仍留在同一组', () => {
    assert.equal(groupedMiddle.tracks[0].clips.find((clip) => clip.id === 'rm-b').groupId, 'group-middle')
    assert.equal(overlayTracksOf(groupedMiddle)[0].clips.find((clip) => clip.id === 'rm-overlay').groupId, 'group-middle')
    const splitGrouped = splitClipAt(groupedMiddle, 'rm-b', 90)
    const parts = mainClipsOf(splitGrouped).filter((clip) => clip.groupId === 'group-middle')
    assert.equal(parts.length, 2, '分割后的左右两段都继承组 ID')
    const reloaded = normalizeTimeline(serializeTimeline(splitGrouped))
    assert.equal(mainClipsOf(reloaded).filter((clip) => clip.groupId === 'group-middle').length, 2)
    const ungrouped = ungroupClips(groupedMiddle, 'group-middle')
    assert.equal(ungrouped.tracks.flatMap((track) => track.clips).some((clip) => clip.groupId === 'group-middle'), false)
  })

  check('纯叠加轨分组可保持相对间距整体平移，主轨分组拒绝自由移动', () => {
    const moveBase = addOverlayClip(rippleMiddle, {
      shotId: 'ripple-long', startFrame: 160, durationFrames: 20, clipId: 'move-overlay',
    })
    const grouped = groupClips(moveBase, ['rm-overlay', 'move-overlay'], 'group-overlay')
    const moved = moveGroupAt(grouped, 'group-overlay', 'rm-overlay', 40)
    const clips = moved.tracks.flatMap((track) => track.clips)
    assert.deepEqual(clips.filter((clip) => clip.groupId === 'group-overlay').map((clip) => [clip.id, clip.startFrame]), [
      ['rm-overlay', 40],
      ['move-overlay', 170],
    ])
    assert.throws(() => moveGroupAt(groupedMiddle, 'group-middle', 'rm-b', 30), /不能自由移动/)
  })

  check('分组删除会移除全部成员，并按主轨删除区间处理其它跨轨内容', () => {
    const deleteBase = addOverlayClip(groupedMiddle, {
      shotId: 'ripple-long', startFrame: 30, durationFrames: 120, clipId: 'outside-overlay',
    })
    const removed = removeGroup(deleteBase, 'group-middle', { ripple: 'all' })
    const clips = removed.tracks.flatMap((track) => track.clips)
    assert.ok(!clips.some((clip) => clip.id === 'rm-b' || clip.id === 'rm-overlay'))
    assert.deepEqual(mainClipsOf(removed).map((clip) => [clip.id, clip.startFrame]), [['rm-a', 0], ['rm-c', 60]])
    assert.deepEqual(clips.filter((clip) => clip.id.startsWith('outside-overlay')).map((clip) => [clip.id, clip.startFrame, clip.durationFrames]), [
      ['outside-overlay', 30, 30],
      ['outside-overlay--ripple-delete-120', 60, 30],
    ])
    assert.equal(removed.durationInFrames, 120)
  })

  check('分组含多个主轨片段时按区间倒序联动删除', () => {
    const multiRange = normalizeTimeline({
      version: 2, width: 1280, height: 720, fps: 30, durationInFrames: 120,
      shots: [{
        id: 'multi-source', recipeId: 'video', kind: 'video', file: 'clip.mp4', sourceDurationFrames: 240,
      }],
      tracks: [
        {
          id: 'main', name: '主镜头', kind: 'video', role: 'main',
          clips: [
            { id: 'multi-a', shotId: 'multi-source', startFrame: 0, durationFrames: 30, inOffset: 0, opacity: 1, groupId: 'multi-main' },
            { id: 'multi-keep', shotId: 'multi-source', startFrame: 30, durationFrames: 30, inOffset: 30, opacity: 1 },
            { id: 'multi-b', shotId: 'multi-source', startFrame: 60, durationFrames: 30, inOffset: 60, opacity: 1, groupId: 'multi-main' },
            { id: 'multi-tail', shotId: 'multi-source', startFrame: 90, durationFrames: 30, inOffset: 90, opacity: 1 },
          ],
        },
        {
          id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay',
          clips: [
            { id: 'multi-overlay', shotId: 'multi-source', startFrame: 0, durationFrames: 120, inOffset: 0, opacity: 1 },
          ],
        },
      ],
      audio: [],
    })
    const removed = removeGroup(multiRange, 'multi-main', { ripple: 'all' })
    assert.deepEqual(mainClipsOf(removed).map((clip) => [clip.id, clip.startFrame, clip.durationFrames]), [
      ['multi-keep', 0, 30],
      ['multi-tail', 30, 30],
    ])
    assert.deepEqual(overlayTracksOf(removed)[0].clips.map((clip) => [
      clip.id, clip.startFrame, clip.durationFrames, clip.inOffset,
    ]), [
      ['multi-overlay', 0, 30, 30],
      ['multi-overlay--ripple-delete-90', 30, 30, 90],
    ])
    assert.equal(removed.durationInFrames, 60)
  })

  const extended = addClipAtPlayhead(normalized, {
    shotId: 'shot-1', role: 'overlay', startFrame: 170, durationFrames: 40, opacity: 0.6,
  })
  const repeated = addClipAtPlayhead(extended, {
    shotId: 'shot-1', role: 'overlay', startFrame: 12, durationFrames: 18, inOffset: 4,
  })
  check('叠加轨可延长时间轴，同一素材可重复上轨且各自保留参数', () => {
    const clips = overlayTracksOf(repeated)[0].clips
    assert.equal(repeated.durationInFrames, 210)
    assert.equal(clips.filter((clip) => clip.shotId === 'shot-1').length, 2)
    assert.deepEqual(clips.map((clip) => [clip.startFrame, clip.durationFrames, clip.inOffset, clip.opacity]), [
      [12, 18, 4, 1],
      [170, 40, 0, 0.6],
    ])
  })
  check('主轨插入保留显式透明度 0', () => {
    const insertedAtZero = addClipAtPlayhead(normalized, {
      shotId: 'shot-1', role: 'main', startFrame: 30, durationFrames: 15, opacity: 0,
    })
    assert.equal(mainClipsOf(insertedAtZero).find((clip) => clip.startFrame === 30).opacity, 0)
  })
  const sourceBeforeReplace = repeated.tracks[1].clips[1]
  const retargeted = replaceClipSource(repeated, sourceBeforeReplace.id, 'shot-2')
  const sourceAfterReplace = retargeted.tracks[1].clips.find((clip) => clip.id === sourceBeforeReplace.id)
  check('主动替换片段来源只改 shotId，位置/长度/裁入点/变换保持不变', () => {
    assert.equal(sourceAfterReplace.shotId, 'shot-2')
    assert.deepEqual({
      startFrame: sourceAfterReplace.startFrame,
      durationFrames: sourceAfterReplace.durationFrames,
      inOffset: sourceAfterReplace.inOffset,
      opacity: sourceAfterReplace.opacity,
      transform: sourceAfterReplace.transform,
    }, {
      startFrame: sourceBeforeReplace.startFrame,
      durationFrames: sourceBeforeReplace.durationFrames,
      inOffset: sourceBeforeReplace.inOffset,
      opacity: sourceBeforeReplace.opacity,
      transform: sourceBeforeReplace.transform,
    })
  })
  const replaceBounds = normalizeTimeline({
    version: 2, width: 1280, height: 720, fps: 30, durationInFrames: 260,
    shots: [
      { id: 'replace-long', recipeId: 'video', kind: 'video', file: 'long.mp4', sourceDurationFrames: 300 },
      { id: 'replace-short', recipeId: 'video', kind: 'video', file: 'short.mp4', sourceDurationFrames: 45 },
      { id: 'replace-edge', recipeId: 'video', kind: 'video', file: 'edge.mp4', sourceDurationFrames: 20 },
      { id: 'replace-still', recipeId: 'image', kind: 'image', file: 'still.svg', sourceDurationFrames: 1 },
    ],
    tracks: [
      {
        id: 'main', name: '主镜头', kind: 'video', role: 'main',
        clips: [
          {
            id: 'replace-main', shotId: 'replace-long', startFrame: 30, durationFrames: 180, inOffset: 12, opacity: 1,
            transform: { x: 4, y: -3, scale: 1.2, rotation: 6, fit: 'cover' },
          },
          { id: 'replace-next', shotId: 'replace-long', startFrame: 210, durationFrames: 50, inOffset: 0, opacity: 1 },
        ],
      },
      {
        id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay',
        clips: [{ id: 'replace-overlay', shotId: 'replace-long', startFrame: 20, durationFrames: 150, inOffset: 40, opacity: 0.65 }],
      },
    ],
    audio: [],
  })
  check('替换为较短视频时把主轨与叠加片段夹在素材可用范围内', () => {
    const mainReplaced = replaceClipSource(replaceBounds, 'replace-main', 'replace-short')
    const mainReplacement = mainReplaced.tracks[0].clips.find((clip) => clip.id === 'replace-main')
    assert.deepEqual({
      shotId: mainReplacement.shotId,
      startFrame: mainReplacement.startFrame,
      durationFrames: mainReplacement.durationFrames,
      inOffset: mainReplacement.inOffset,
      transform: mainReplacement.transform,
    }, {
      shotId: 'replace-short',
      startFrame: 30,
      durationFrames: 33,
      inOffset: 12,
      transform: { x: 4, y: -3, scale: 1.2, rotation: 6, fit: 'cover' },
    })
    assert.ok(mainReplacement.inOffset + mainReplacement.durationFrames <= 45, '主轨替换后不能读到新素材范围之外')
    assert.equal(mainReplaced.tracks[0].clips.find((clip) => clip.id === 'replace-next').startFrame, 210,
      '替换变短后保留后续片段的原位置')

    const overlayReplaced = replaceClipSource(replaceBounds, 'replace-overlay', 'replace-short')
    const overlayReplacement = overlayReplaced.tracks[1].clips.find((clip) => clip.id === 'replace-overlay')
    assert.deepEqual([overlayReplacement.startFrame, overlayReplacement.durationFrames, overlayReplacement.inOffset,
      overlayReplacement.opacity], [20, 5, 40, 0.65])

    const edgeReplaced = replaceClipSource(replaceBounds, 'replace-overlay', 'replace-edge')
    const edgeReplacement = edgeReplaced.tracks[1].clips.find((clip) => clip.id === 'replace-overlay')
    assert.equal(edgeReplacement.inOffset + edgeReplacement.durationFrames <= 20, true,
      '裁入点夹紧后仍要为新素材留下最短片段所需帧数')

    const staticReplaced = replaceClipSource(replaceBounds, 'replace-main', 'replace-still')
    const staticReplacement = staticReplaced.tracks[0].clips.find((clip) => clip.id === 'replace-main')
    assert.deepEqual([staticReplacement.durationFrames, staticReplacement.inOffset], [180, 0],
      '静态素材可保持片段长度，并把视频裁入点归零')
  })
  check('删除片段与 editShots 视图', () => {
    const id = mainClipsOf(split)[1].id
    assert.equal(mainClipsOf(removeClip(split, id)).length, 2)
    assert.deepEqual(editShotsOf(normalized).map((shot) => [shot.id, shot.startFrame, shot.durationFrames]),
      [['clip-shot-1', 0, 90], ['clip-shot-2', 90, 90]])
  })

  // 落盘：旧工程打开不改写；保存升级到 v2；再次打开保持多轨。
  writeFileSync(join(root, 'timeline.json'), JSON.stringify(legacy, null, 2) + '\n')
  const before = readFileSync(join(root, 'timeline.json'), 'utf8')
  const opened = readTimeline(root)
  check('旧工程打开本身不写盘', () => {
    assert.equal(readFileSync(join(root, 'timeline.json'), 'utf8'), before)
    assert.equal(opened.tracks[0].clips.length, 2)
  })
  const saved = writeTimeline(root, withOverlay)
  check('保存写入 version 2、tracks 与 revision', () => {
    const disk = JSON.parse(readFileSync(join(root, 'timeline.json'), 'utf8'))
    assert.equal(disk.version, 2)
    assert.equal(disk.tracks[0].clips.length, 2)
    assert.equal(disk.tracks[1].clips.length, 1)
    assert.equal(typeof disk.revision, 'string')
    assert.equal(disk.revision, timelineRevision(saved))
    assert.equal(timelineRevision(JSON.parse(readFileSync(join(root, 'timeline.json'), 'utf8'))), disk.revision)
  })
  check('重新打开仍回到同一个多轨工程', () => {
    const again = readTimeline(root)
    assert.equal(again.tracks[1].clips[0].startFrame, 15)
    assert.equal(again.tracks[1].clips[0].opacity, 0.5)
  })

  const currentRevision = timelineRevision(readTimeline(root))
  const draft = readTimeline(root)
  draft.tracks[1].clips[0].startFrame = 40
  const snapshot = readFileSync(join(root, 'timeline.json'), 'utf8')
  const conflict = await commitTimeline(root, { timeline: draft, baseRevision: 'stale-revision' })
  check('版本冲突不写盘，草稿由调用方保留', () => {
    assert.equal(conflict.conflict, true)
    assert.equal(conflict.revision, currentRevision)
    assert.equal(readFileSync(join(root, 'timeline.json'), 'utf8'), snapshot)
  })
  const forced = await commitTimeline(root, { timeline: draft, baseRevision: 'stale-revision', force: true })
  check('显式覆盖保存成功并更新 revision', () => {
    assert.equal(forced.conflict, false)
    assert.notEqual(forced.revision, currentRevision)
    assert.equal(readTimeline(root).tracks[1].clips[0].startFrame, 40)
  })

  // 卡点：切点绑定只移动绑定片段及相邻边界，未绑定的裁剪保持。
  const bound = normalizeTimeline({
    width: 640, height: 360, fps: 30, durationInFrames: 180, audio: [
      { id: 'music', file: 'music.mp3', role: 'bgm', from: 0, durationInFrames: 180, trimStart: 0 },
      { id: 'hit', file: 'hit.wav', role: 'sfx', from: 0, durationInFrames: 9, trimStart: 0 },
    ],
    shots: [
      { id: 'shot-1', file: 'scene-0.tsx', startFrame: 0, durationFrames: 60, anchors: {} },
      { id: 'shot-2', file: 'scene-1.tsx', startFrame: 60, durationFrames: 60, anchors: {} },
      { id: 'shot-3', file: 'scene-2.tsx', startFrame: 120, durationFrames: 60, anchors: {} },
    ],
    sync: { musicCueId: 'music', anchors: [{ id: 'cut-2', type: 'cut', shotId: 'shot-2', at: 1.5 }] },
  })
  bound.tracks[0].clips[2].durationFrames = 30 // 未绑定的右裁（留空隙）
  const boundWithOverlay = addOverlayClip(bound, { shotId: 'shot-1', startFrame: 7, durationFrames: 20, opacity: 0.6 })
  const resolved = resolveSync(boundWithOverlay)
  check('切点绑定落在片段边界，未绑定裁剪保留', () => {
    const clips = mainClipsOf(resolved)
    assert.equal(clips[1].startFrame, 45)
    assert.equal(clips[0].durationFrames, 45)
    assert.equal(clips[2].durationFrames, 30)
    assert.equal(resolved.sync.resolved[0].frame, 45)
    assert.equal(resolved.tracks[1].clips[0].startFrame, 7)
    assert.equal(resolved.tracks[1].clips[0].opacity, 0.6)
  })
  check('工作台绑定回执是 Map/Set，画面和音效绑定都能直接查', () => {
    const index = cueBindingsOf({
      cuts: [{ id: 'cut-2', frame: 45, shotId: 'shot-2', clipId: 'clip-shot-2' }],
      sfxCueIds: ['hit'], musicCueId: 'music',
    })
    assert.ok(index.cuts instanceof Map)
    assert.equal(index.cuts.get(45).id, 'cut-2')
    assert.deepEqual([...index.cuts.values()].map((cut) => cut.frame), [45])
    assert.ok(index.sfx instanceof Set)
    assert.equal(index.sfx.has('hit'), true)
    assert.equal(index.musicCueId, 'music')
  })
  check('工作台预览计划与成片 composition 的轨道、裁点和音轨一致', () => {
    const plan = workbenchPlanOf(resolved, [])
    const composition = buildCompositionIn(root, resolved)
    const contract = (shot) => ({
      id: shot.id, sourceId: shot.sourceId, file: shot.sceneFile || shot.file,
      startFrame: shot.startFrame, durationFrames: shot.durationFrames,
      sourceDurationFrames: shot.sourceDurationFrames, sceneDurationFrames: shot.sceneDurationFrames,
      inOffset: shot.inOffset, opacity: shot.opacity ?? 1, trackRole: shot.trackRole, layer: shot.layer,
      keyframes: shot.keyframes || [],
    })
    const audioContract = (cue) => ({
      id: cue.id, file: cue.file, role: cue.role, from: cue.from, durationInFrames: cue.durationInFrames,
      gainDb: cue.gainDb, fadeIn: cue.fadeIn, fadeOut: cue.fadeOut, trimStart: cue.trimStart,
      loop: cue.loop === true, duck: cue.duck === true,
    })
    assert.deepEqual(plan.shots.map(contract), composition.shots.map(contract))
    assert.deepEqual(plan.audio.map(audioContract), composition.audio.map(audioContract))
    assert.equal(plan.shots.find((shot) => shot.trackRole === 'overlay').opacity, 0.6)
  })
  check('工作台预览计划带图片缩略图与视频代理，导出数据不被预览资源替换', () => {
    const previewTimeline = normalizeTimeline({
      ...resolved,
      shots: resolved.shots.map((source, index) => index === 0
        ? { ...source, kind: 'image', recipeId: 'image', file: 'photo.jpg', previewFile: 'thumb-photo.png' }
        : source),
    })
    const plan = workbenchPlanOf(previewTimeline)
    assert.ok(plan.shots.every((shot) => shot.preview === true), '预览 plan 的每个镜头都要声明预览模式')
    assert.equal(plan.shots[0].previewFile, 'thumb-photo.png')
    assert.equal(plan.shots[0].file, 'photo.jpg', '预览缩略图不能替换原始文件字段')
    const videoTimeline = normalizeTimeline({
      ...resolved,
      shots: resolved.shots.map((source, index) => index === 0
        ? { ...source, kind: 'video', recipeId: 'video', file: 'clip.mp4',
          previewVideo: '__preview/videos/v-cover.mp4' }
        : source),
    })
    const videoPlan = workbenchPlanOf(videoTimeline)
    assert.equal(videoPlan.shots[0].previewVideo, '__preview/videos/v-cover.mp4')
    assert.equal(videoPlan.shots[0].file, 'clip.mp4', '视频代理不能替换正式渲染文件')
  })

  // 24fps：同样的整数帧规则，不出现秒转帧的累计误差。
  const palette = normalizeTimeline({ ...legacy, fps: 24, durationInFrames: 144, shots: [
    { id: 'shot-1', file: 'scene-0.tsx', startFrame: 0, durationFrames: 72, anchors: {} },
    { id: 'shot-2', file: 'scene-1.tsx', startFrame: 72, durationFrames: 72, anchors: {} },
  ] })
  const split24 = splitClipAt(palette, 'clip-shot-1', 17)
  check('24fps 分割点仍是整数帧，源偏移一致', () => {
    const clips = mainClipsOf(split24)
    assert.equal(clips[0].durationFrames, 17)
    assert.equal(clips[1].startFrame, 17)
    assert.equal(clips[1].inOffset, 17)
  })
  check('24fps 分割前后按源局部帧连续推进，收尾动画长度不变', () => {
    const plan = workbenchPlanOf(split24)
    const [left, right] = plan.shots.filter((shot) => shot.sourceId === 'shot-1')
    const local = (frame, shot) => frame - shot.startFrame + shot.inOffset
    assert.equal(local(16, left), 16)
    assert.equal(local(17, right), 17)
    assert.equal(left.sceneDurationFrames, 72)
    assert.equal(right.sceneDurationFrames, 72)
  })

  // prepareMotionProject：同一场景出现多次时只 import 一次，入口按片段 id 映射。
  const duplicate = buildCompositionIn(root, split)
  const prepared = prepareMotionProject(duplicate, root, { preserveSources: true })
  const entry = readFileSync(prepared.entryPoint, 'utf8')
  check('重排/分割后场景入口按稳定来源去重，不按下标导错文件', () => {
    assert.equal((entry.match(/from '\.\/scene-0\.tsx'/g) || []).length, 1)
    assert.ok(entry.includes('"shot-1":Scene0'))
    assert.ok(entry.includes('"shot-2":Scene1'))
    assert.ok(!entry.includes('scene-1.tsx') || entry.includes('Scene1'))
    const workbenchEntry = readFileSync(prepareWorkbenchEntry(root, duplicate), 'utf8')
    assert.equal((workbenchEntry.match(/from "\.\/scene-0\.tsx"/g) || []).length, 1)
    assert.ok(workbenchEntry.includes('"shot-1":Scene0'))
    assert.ok(workbenchEntry.includes('"shot-2":Scene1'))
    prepareWorkbenchSources(root, duplicate)
    assert.ok(existsSync(join(root, 'workbench-preview.gen.jsx')))
    assert.ok(existsSync(join(root, 'keyframes.js')))
    assert.ok(existsSync(join(root, 'timeline-time.js')))
    assert.match(readFileSync(join(root, 'keyframes.js'), 'utf8'), /keyframesForRange/)
    assert.ok(existsSync(join(root, 'workbench-entry.gen.jsx')))
    assert.ok(readFileSync(join(root, 'workbench-entry.gen.jsx'), 'utf8').includes('registerWorkbenchPreview'))
  })

  // 预览 bundle key：片段时序无关，场景源码变化必须触发重打包。
  const previewTimeline = readTimeline(root)
  const previewKey = workbenchBundleKey(root, previewTimeline)
  const firstPreview = mainClipsOf(previewTimeline)[0]
  const splitPreview = splitClipAt(previewTimeline, firstPreview.id, firstPreview.startFrame + Math.floor(firstPreview.durationFrames / 2))
  check('预览 bundle key 不包含片段时序', () => assert.equal(workbenchBundleKey(root, splitPreview), previewKey))
  const timelineFile = join(root, 'timeline.json')
  const timelineBefore = readFileSync(timelineFile, 'utf8')
  writeFileSync(timelineFile, JSON.stringify(splitPreview))
  check('写盘的片段时序也不影响预览 bundle key', () => assert.equal(workbenchBundleKey(root, readTimeline(root)), previewKey))
  writeFileSync(timelineFile, timelineBefore)
  const sceneBefore = readFileSync(join(root, 'scene-0.tsx'), 'utf8')
  writeFileSync(join(root, 'scene-0.tsx'), sceneBefore + '\n// changed')
  check('场景源码变化会触发预览重打包', () => assert.notEqual(workbenchBundleKey(root, previewTimeline), previewKey))
  writeFileSync(join(root, 'scene-0.tsx'), sceneBefore)

  // AI 修改音频 / 旁白时保留工作台新增的轨道与字段。
  const withOverlayForAi = addOverlayClip(normalized, { shotId: 'shot-2', startFrame: 20, durationFrames: 24, opacity: 0.4 })
  const withCueAgain = addCue(withOverlayForAi, { file: 'hit.wav', role: 'sfx', from: 12, durationInFrames: 9 })
  check('motion_audio 加音轨保留主轨与叠加轨', () => {
    assert.equal(withCueAgain.tracks[0].clips.length, 2)
    assert.equal(withCueAgain.tracks[1].clips[0].opacity, 0.4)
  })
  const narrated = planNarration(withCueAgain, [{ shotId: 'shot-1', lines: [{ index: 0, text: '这是一句旁白。' }] }], { fit: 'grow' }).timeline
  check('motion_voice 重排主轨时保留叠加轨、透明度与音效', () => {
    assert.equal(narrated.tracks[1].clips[0].shotId, 'shot-2')
    assert.equal(narrated.tracks[1].clips[0].startFrame, 20)
    assert.equal(narrated.tracks[1].clips[0].opacity, 0.4)
    assert.ok(narrated.audio.some((cue) => cue.id === 'bgm'))
    assert.ok(narrated.audio.some((cue) => cue.role === 'voice'))
  })

  const withDisposable = structuredClone(normalized)
  withDisposable.shots.push({ id: 'disposable', recipeId: 'image', kind: 'image', file: 'unused.png', sourceDurationFrames: 30 })
  check('未引用素材可删除，轨道和旧版本保持不变', () => {
    const removed = removeSource(withDisposable, 'disposable')
    assert.equal(removed.removed.id, 'disposable')
    assert.ok(!removed.timeline.shots.some((source) => source.id === 'disposable'))
    assert.deepEqual(removed.timeline.tracks, normalizeTimeline(withDisposable).tracks)
  })
  check('上轨中的素材不能被删除', () => {
    assert.throws(() => removeSource(normalized, 'shot-1'), /时间轴/)
  })
  const withCardReference = structuredClone(normalized)
  withCardReference.shots.push({ id: 'ref-card', recipeId: 'shotcard', kind: 'shotcard', file: 'ref.svg', sourceDurationFrames: 1 })
  withCardReference.tracks[0].clips[0].referenceSourceId = 'ref-card'
  check('仍作为镜头参考的素材不能被删除', () => {
    assert.throws(() => removeSource(withCardReference, 'ref-card'), /动效参考/)
  })
  const historyWithDeletedSource = structuredClone(normalized)
  historyWithDeletedSource.shots.push(
    { id: 'dependent', recipeId: 'image', kind: 'image', file: 'dependent.png', sourceDurationFrames: 30, referenceIds: ['doomed', 'shot-1'] },
  )
  historyWithDeletedSource.tracks[0].clips[0].referenceSourceId = 'doomed'
  historyWithDeletedSource.tracks[0].clips[0].reference = { sourceId: 'doomed', label: '已删除素材' }
  historyWithDeletedSource.tracks[1].clips.push({ id: 'clip-doomed', shotId: 'doomed', startFrame: 0, durationFrames: 30 })
  check('删除素材后清掉撤销快照中的片段与参考，不留下断引用', () => {
    const cleaned = removeSourceLinks(historyWithDeletedSource, 'doomed')
    assert.ok(!cleaned.tracks.flatMap((track) => track.clips).some((clip) => clip.shotId === 'doomed'))
    assert.equal(cleaned.tracks[0].clips[0].referenceSourceId, undefined)
    assert.equal(cleaned.tracks[0].clips[0].reference, undefined)
    assert.deepEqual(cleaned.shots.find((source) => source.id === 'dependent').referenceIds, ['shot-1'])
  })

  // 序列化剔除派生字段：工作台回传的 timeline 不带 sync.resolved。
  const bareSync = { ...normalized, sync: { musicCueId: 'bgm' } }
  const withResolved = { ...normalized, sync: { musicCueId: 'bgm', resolved: [{ id: 'x' }] } }
  check('serializeTimeline 去掉 sync.resolved，revision 不受派生字段影响', () => {
    assert.equal(serializeTimeline(withResolved).sync.resolved, undefined)
    assert.equal(timelineRevision(withResolved), timelineRevision(bareSync))
  })
} finally {
  try { rmSync(root, { recursive: true, force: true }) } catch { /* Windows 上偶发占用，测试结果不依赖清理 */ }
}
console.log('Motion timeline checks passed: ' + passed)

function buildCompositionIn(dir, timeline) {
  // buildComposition 读磁盘 timeline；这里先写一份临时文件，再读回 composition。
  writeTimeline(dir, timeline)
  return buildComposition(dir)
}
