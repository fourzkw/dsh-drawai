// S4 原生制作：60 秒镜头语义、旁白字幕词时间戳、元素级动画与人工可编辑回执。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  applyTimelineCommands,
  summarizeTimeline,
  validateProjectTimeline,
} from '../src/motion/commands.js'
import { normalizeElementKeyframesMap } from '../src/motion/native-production.js'
import {
  normalizeTimeline,
  serializeTimeline,
  splitClipAt,
  workbenchPlanOf,
} from '../src/motion/timeline-ops.js'
import { diffTimelines, queryTimeline } from '../src/motion/operation-loop.js'
import { planNarration } from '../src/motion/voice.js'

const FPS = 30
const SCENES = 10
const SCENE_FRAMES = 180
const TOTAL = SCENES * SCENE_FRAMES

function fixture() {
  const shots = Array.from({ length: SCENES }, (_, index) => ({
    id: 'shot-' + (index + 1),
    name: '第 ' + (index + 1) + ' 镜',
    recipeId: 'scene',
    file: 'scene-' + index + '.tsx',
    sourceDurationFrames: SCENE_FRAMES,
  }))
  shots.push({
    id: 'chart',
    name: '增长图表',
    recipeId: 'image',
    kind: 'image',
    file: 'chart.svg',
    sourceDurationFrames: 1,
    elements: [
      { id: 'chart-title', type: 'text', label: '标题' },
      { id: 'bar-a', type: 'shape', label: '柱 A' },
      { id: 'bar-b', type: 'shape', label: '柱 B' },
    ],
  })
  return {
    version: 2,
    width: 1280,
    height: 720,
    fps: FPS,
    durationInFrames: TOTAL,
    shots,
    tracks: [
      {
        id: 'main', name: '主镜头', kind: 'video', role: 'main',
        clips: shots.slice(0, SCENES).map((shot, index) => ({
          id: 'clip-' + (index + 1),
          shotId: shot.id,
          startFrame: index * SCENE_FRAMES,
          durationFrames: SCENE_FRAMES,
          inOffset: 0,
          opacity: 1,
        })),
      },
      {
        id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay',
        clips: [{
          id: 'chart-clip',
          shotId: 'chart',
          startFrame: 180,
          durationFrames: 360,
          inOffset: 0,
          opacity: 1,
        }],
      },
    ],
    audio: Array.from({ length: SCENES }, (_, index) => ({
      id: 'voice-' + (index + 1),
      file: 'voice/' + (index + 1) + '.mp3',
      role: 'voice',
      from: index * SCENE_FRAMES + 12,
      durationInFrames: 144,
      gainDb: 0,
      shotId: 'shot-' + (index + 1),
      captionId: 'caption-' + (index + 1),
    })),
    subtitles: [],
    scenes: [],
  }
}

function createAllScenes(operations) {
  for (let index = 0; index < SCENES; index += 1) {
    operations.push({
      op: 'create_scene',
      sceneId: 'scene-' + (index + 1),
      name: '镜头 ' + (index + 1),
      purpose: '讲解第 ' + (index + 1) + ' 个知识点',
      script: '这是第 ' + (index + 1) + ' 段旁白。',
      clipIds: ['clip-' + (index + 1)],
      styleSlug: index === 1 ? 'analytical-blue' : 'editorial',
    })
  }
}

const operations = []
createAllScenes(operations)
operations.push(
  { op: 'update_scene', sceneId: 'scene-2', patch: { purpose: '解释增长曲线', script: '第二镜从缓慢增长开始。' } },
  { op: 'set_scene_style', sceneId: 'scene-2', styleSlug: 'data-story', style: { accent: '#4f7cff', density: 'medium' }, replace: true },
)
for (let index = 0; index < SCENES; index += 1) {
  operations.push({
    op: 'add_caption',
    subtitleId: 'caption-' + (index + 1),
    text: '第 ' + (index + 1) + ' 句字幕',
    startFrame: index * SCENE_FRAMES + 20,
    endFrame: index * SCENE_FRAMES + 120,
    shotId: 'shot-' + (index + 1),
    sceneId: 'scene-' + (index + 1),
    audioCueId: 'voice-' + (index + 1),
    words: index === 0
      ? [
        { text: '第', offsetFrames: 0, durationFrames: 12 },
        { text: '1', offsetFrames: 12, durationFrames: 12 },
        { text: '句字幕', offsetFrames: 24, durationFrames: 30 },
      ]
      : undefined,
    wordTimingSource: index === 0 ? 'provider' : 'estimated',
  })
}
operations.push(
  {
    op: 'update_caption',
    subtitleId: 'caption-1',
    patch: { text: '第一句字幕（人工修订）', style: { fontSize: 48, highlightColor: '#ffe08a' } },
  },
  { op: 'sync_captions', subtitleId: 'caption-2', cueId: 'voice-2' },
  {
    op: 'set_element_keyframes',
    clipId: 'chart-clip',
    elementId: 'bar-b',
    keyframes: [
      { frame: 15, property: 'transform.scale', value: 0.3, easing: 'linear' },
      { frame: 60, property: 'transform.scale', value: 1, easing: 'easeOut' },
      { frame: 15, property: 'opacity', value: 0, easing: 'linear' },
      { frame: 45, property: 'opacity', value: 1, easing: 'easeOut' },
    ],
  },
  {
    op: 'apply_animation_preset',
    clipId: 'chart-clip',
    elementId: 'chart-title',
    preset: 'slide_in_left',
    delayFrames: 8,
    durationFrames: 24,
  },
)

const applied = applyTimelineCommands(fixture(), operations)
const timeline = applied.timeline
assert.equal(timeline.scenes.length, 10)
assert.deepEqual(timeline.scenes[1].clipIds, ['clip-2'])
assert.equal(timeline.scenes[1].styleSlug, 'data-story')
assert.equal(timeline.scenes[1].style.accent, '#4f7cff')
assert.equal(timeline.subtitles.length, 10)
assert.equal(timeline.subtitles[0].id, 'caption-1')
assert.equal(timeline.subtitles[0].text, '第一句字幕（人工修订）')
assert.equal(timeline.subtitles[0].style.fontSize, 48)
assert.equal(timeline.subtitles[0].words.length, 3)
assert.equal(timeline.subtitles[1].startFrame, 192)
assert.equal(timeline.subtitles[1].endFrame, 336)
assert.equal(timeline.subtitles[1].audioCueId, 'voice-2')
assert.equal(timeline.tracks[1].clips[0].sceneId, undefined)
assert.equal(timeline.tracks[1].clips[0].elementKeyframes['bar-b'].length, 4)
assert.equal(timeline.tracks[1].clips[0].elementKeyframes['chart-title'].length, 4)

const validation = validateProjectTimeline(timeline)
assert.deepEqual(validation.errors, [])
assert.equal(validateProjectTimeline({
  ...timeline,
  tracks: timeline.tracks.map((track) => track.id === 'main'
    ? { ...track, clips: track.clips.map((clip, index) => index === 0 ? { ...clip, sceneId: 'missing-scene' } : clip) }
    : track),
}).errors.some((error) => error.code === 'missing_clip_scene'), true)

const roundTrip = normalizeTimeline(JSON.parse(JSON.stringify(serializeTimeline(timeline))))
assert.equal(roundTrip.scenes.length, 10)
assert.equal(roundTrip.tracks[1].clips[0].elementKeyframes['bar-b'].length, 4)
assert.equal(roundTrip.subtitles[0].words[2].text, '句字幕')

const sceneQuery = queryTimeline(timeline, { select: 'scenes', ids: ['scene-2'] })
assert.equal(sceneQuery.total, 1)
assert.deepEqual(sceneQuery.items[0].range, { startFrame: 180, endFrame: 360 })
assert.deepEqual(sceneQuery.items[0].clipIds, ['clip-2'])

const captionQuery = queryTimeline(timeline, { select: 'subtitles', range: { startFrame: 180, endFrame: 360 } })
assert.equal(captionQuery.total, 1)
assert.equal(captionQuery.items[0].id, 'caption-2')
assert.equal(captionQuery.items[0].audioCueId, 'voice-2')

const elementQuery = queryTimeline(timeline, { select: 'elements', ids: ['bar-b'] })
assert.equal(elementQuery.total, 1)
assert.equal(elementQuery.items[0].assetId, 'chart')
assert.equal(elementQuery.items[0].animations[0].clipId, 'chart-clip')

const summary = summarizeTimeline(timeline)
assert.equal(summary.sceneCount, 10)
assert.equal(summary.subtitleCount, 10)
assert.deepEqual(summary.tracks[0].clips[0].sceneId, 'scene-1')
assert.deepEqual(summary.tracks[1].clips[0].elementKeyframeIds.sort(), ['bar-b', 'chart-title'])

const plan = workbenchPlanOf(timeline)
assert.equal(plan.subtitles.length, 10)
assert.equal(plan.scenes.length, 10)
assert.equal(plan.shots.find((shot) => shot.id === 'chart-clip').elementKeyframes['bar-b'].length, 4)
assert.equal(plan.shots.find((shot) => shot.id === 'clip-2').sceneId, 'scene-2')

const split = splitClipAt(timeline, 'chart-clip', 360)
const left = split.tracks[1].clips.find((clip) => clip.id === 'chart-clip')
const right = split.tracks[1].clips.find((clip) => clip.id !== 'chart-clip')
assert.equal(left.elementKeyframes['bar-b'].length >= 2, true)
assert.equal(right.elementKeyframes['bar-b'].length >= 2, true)
assert.equal(right.elementKeyframes['bar-b'].some((row) => row.frame === 0), true)

const narration = planNarration(timeline, [{
  shotId: 'shot-1',
  lines: [{
    index: 0,
    text: '旁白带词级时间戳',
    frames: 60,
    words: [
      { text: '旁白', offsetMs: 0, durMs: 300 },
      { text: '词级', offsetMs: 300, durMs: 300 },
      { text: '时间戳', offsetMs: 600, durMs: 500 },
    ],
  }],
}], { fit: 'none' })
const plannedCaption = narration.timeline.subtitles.find((row) => row.shot === 'shot-1')
assert.equal(plannedCaption.id, 'caption-shot-1-1')
assert.equal(plannedCaption.audioCueId, 'voice-shot-1-1')
assert.equal(plannedCaption.words.length, 3)
assert.equal(plannedCaption.wordTimingSource, 'provider')
assert.equal(narration.timeline.audio.find((cue) => cue.id === 'voice-shot-1-1').shotId, 'shot-1')

const estimated = planNarration(timeline, [{
  shotId: 'shot-1',
  lines: [{ index: 0, text: '没有词时间戳时按字估算', frames: 60 }],
}], { fit: 'none' })
const estimatedCaption = estimated.timeline.subtitles.find((row) => row.shot === 'shot-1')
assert.equal(estimatedCaption.words.length > 3, true)
assert.equal(estimatedCaption.wordTimingSource, 'estimated')

assert.equal(normalizeElementKeyframesMap({
  'bar-a': [
    { frame: 0, property: 'opacity', value: 0 },
    { frame: 999, property: 'opacity', value: 1 },
  ],
}, 60)['bar-a'].length, 1)

assert.equal(TOTAL, 1800, '验收样例必须是 60 秒 / 30fps')
assert.equal(new Set(timeline.scenes.map((scene) => scene.id)).size, 10)
assert.equal(timeline.tracks[0].clips.reduce((sum, clip) => sum + clip.durationFrames, 0), TOTAL)

const entrySource = readFileSync(new URL('../src/motion/entry.jsx', import.meta.url), 'utf8')
const subtitleStart = entrySource.indexOf('function SubtitleText')
const subtitleEnd = entrySource.indexOf('function SubtitleTrack', subtitleStart)
assert.ok(subtitleStart >= 0 && subtitleEnd > subtitleStart, 'subtitle renderer not found')
const subtitleSource = entrySource.slice(subtitleStart, subtitleEnd)
assert.match(subtitleSource, /<div style=\{boxStyle\}>/, 'subtitle must not inherit AbsoluteFill height')
assert.doesNotMatch(subtitleSource, /<AbsoluteFill style=\{boxStyle\}>/, 'subtitle bottom is overridden by AbsoluteFill height')

const styled = applyTimelineCommands({ ...fixture(), style: { slug: '03-isometric' } }, [
  { op: 'create_scene', sceneId: 'scene-styled', clipIds: ['clip-1', 'clip-2'], styleSlug: '23-ink-wash' },
  { op: 'set_scene_style', sceneId: 'scene-styled', style: { palette: { background: '#F5F0E6' } } },
  { op: 'set_clip_style', clipId: 'clip-1', style: { palette: { accent: '#202020' }, fonts: { mono: 'monospace' } } },
  { op: 'set_clip_style', clipId: 'clip-1', style: { palette: { text: '#123456' } } },
]).timeline
const resolved = queryTimeline(styled, { select: 'clips', ids: ['clip-1', 'clip-2', 'clip-3'] }).items
assert.equal(resolved[0].styleScope, 'clip')
assert.equal(resolved[0].resolvedStyle.palette.page, '#F5F0E6')
assert.equal(resolved[0].resolvedStyle.palette.accent, '#202020')
assert.equal(resolved[0].resolvedStyle.palette.text, '#123456')
assert.equal(resolved[0].resolvedStyle.fonts.mono, 'monospace')
assert.deepEqual(resolved[1].resolvedStyle.engines, ['canvas2d'])
assert.deepEqual(resolved[2].resolvedStyle.engines, ['three'])
const inherited = applyTimelineCommands(styled, [
  { op: 'set_clip_style', clipId: 'clip-1', styleSlug: null, replace: true },
  { op: 'set_scene_style', sceneId: 'scene-styled', styleSlug: null, replace: true },
]).timeline
assert.ok(workbenchPlanOf(inherited).shots.slice(0, 3).every((clip) => clip.resolvedStyle.slug === '03-isometric'))

const addTransition = { op: 'add_transition', transitionId: 'cut-1', fromClipId: 'clip-1', toClipId: 'clip-2',
  type: 'crossfade', durationFrames: 24 }
const withTransition = applyTimelineCommands(styled, [addTransition]).timeline
const transition = queryTimeline(withTransition, { select: 'transitions', range: { startFrame: 175, endFrame: 185 } }).items[0]
assert.equal(transition.cutFrame, 180)
assert.deepEqual([transition.startFrame, transition.endFrame], [168, 192])
assert.deepEqual(withTransition.tracks, styled.tracks)
assert.deepEqual(serializeTimeline(withTransition).transitions, withTransition.transitions)
assert.deepEqual(diffTimelines(styled, withTransition).timeRange, { startFrame: 168, endFrame: 192 })
assert.throws(() => applyTimelineCommands(styled, [{ ...addTransition, toClipId: 'clip-3' }]), /相邻/)
assert.throws(() => applyTimelineCommands(styled, [
  { ...addTransition, durationFrames: 300 },
  { ...addTransition, transitionId: 'cut-2', fromClipId: 'clip-2', toClipId: 'clip-3', durationFrames: 300 },
]), /不能重叠/)
assert.throws(() => applyTimelineCommands(styled, [{ ...addTransition, type: 'shared_element',
  elements: [{ fromElementId: 'a', toElementId: 'b' }],
}]), /对应元素及其边界/)

const updated = applyTimelineCommands(withTransition, [
  { op: 'update_transition', transitionId: 'cut-1', patch: { type: 'wipe', direction: 'right' } },
  { op: 'split_clip', clipId: 'clip-1', rightClipId: 'clip-1-right', frame: 90 },
]).timeline
assert.equal(updated.transitions[0].fromClipId, 'clip-1-right')
assert.equal(workbenchPlanOf(updated).transitions[0].direction, 'right')
const trimmed = applyTimelineCommands(updated, [
  { op: 'trim_clip', clipId: 'clip-1-right', edge: 'right', frame: 170 },
]).timeline
assert.ok(queryTimeline(trimmed, { select: 'transitions' }).items[0].problem)
assert.equal(workbenchPlanOf(trimmed).transitions.length, 0)
assert.equal(applyTimelineCommands(trimmed, [{ op: 'delete_transition', transitionId: 'cut-1' }]).timeline.transitions.length, 0)

console.log('Motion native production checks passed: 60s / 10-scene structure, scenes, captions, word timings, element animation, presets, split remapping and query views')
