// S4 原生制作领域层：镜头语义、独立字幕、结构化元素动画。
//
// 这些函数保持纯函数：时间轴仍是唯一播放事实，Scene 只通过稳定 ID 组织片段；
// 字幕和元素关键帧都写回 timeline，由统一命令层和提交器负责落盘。

import { keyframeValueAt, normalizeKeyframes, isKeyframeEasing, KEYFRAME_PROPERTIES } from './keyframes.js'
import { styleSelectionPatch } from './style-resolver.js'
import { animationElements } from './graphics.js'

export const SUBTITLE_DEFAULTS = Object.freeze({
  fontSize: 42,
  color: '#ffffff',
  backgroundColor: 'rgba(0,0,0,0.62)',
  bottom: 72,
  maxWidth: 1120,
  fontWeight: 600,
  align: 'center',
  highlightColor: '#ffd66b',
})

export const ANIMATION_PRESETS = Object.freeze([
  'fade_in',
  'slide_in_left',
  'slide_in_right',
  'rise_in',
  'pop_in',
  'pulse',
  'highlight',
])

const PRESET_SET = new Set(ANIMATION_PRESETS)
let sequence = 0

const integer = (value, fallback = 0) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : fallback
}

const text = (value, limit = 4000) => String(value ?? '').trim().slice(0, limit)
const finite = (value) => Number.isFinite(Number(value))

export function newProductionId(prefix) {
  sequence += 1
  return prefix + '-' + Date.now().toString(36) + '-' + sequence.toString(36) + '-' + Math.random().toString(36).slice(2, 6)
}

function normalizeSubtitleStyle(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const pickColor = (value, fallback) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : fallback
  return {
    fontSize: Math.max(12, Math.min(160, integer(source.fontSize, SUBTITLE_DEFAULTS.fontSize))),
    color: pickColor(source.color, SUBTITLE_DEFAULTS.color),
    backgroundColor: pickColor(source.backgroundColor, SUBTITLE_DEFAULTS.backgroundColor),
    bottom: Math.max(0, integer(source.bottom, SUBTITLE_DEFAULTS.bottom)),
    maxWidth: Math.max(120, Math.min(4096, integer(source.maxWidth, SUBTITLE_DEFAULTS.maxWidth))),
    fontWeight: Math.max(100, Math.min(900, integer(source.fontWeight, SUBTITLE_DEFAULTS.fontWeight))),
    align: ['left', 'center', 'right'].includes(source.align) ? source.align : SUBTITLE_DEFAULTS.align,
    highlightColor: pickColor(source.highlightColor, SUBTITLE_DEFAULTS.highlightColor),
  }
}

function normalizeWords(raw, durationFrames) {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 400).map((item) => {
    if (typeof item === 'string') return { text: text(item, 80), offsetFrames: 0, durationFrames: 1 }
    if (!item || typeof item !== 'object') return null
    const value = text(item.text, 80)
    if (!value) return null
    const offsetFrames = Math.max(0, Math.min(durationFrames - 1, integer(item.offsetFrames ?? item.startFrame ?? item.start, 0)))
    const duration = Math.max(1, Math.min(durationFrames - offsetFrames, integer(item.durationFrames ?? item.durFrames, 1)))
    return { text: value, offsetFrames, durationFrames: duration }
  }).filter(Boolean)
}

function normalizeSubtitles(raw, fps, durationFrames) {
  if (!Array.isArray(raw)) return []
  const used = new Set()
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('字幕第 ' + (index + 1) + ' 条不是对象')
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : 'caption-' + (index + 1)
    if (used.has(id)) {
      const base = id
      let suffix = 2
      while (used.has(base + '-' + suffix)) suffix += 1
      id = base + '-' + suffix
    }
    used.add(id)
    const startFrame = Math.max(0, integer(item.startFrame ?? item.from, 0))
    const fallbackEnd = startFrame + Math.max(1, Math.round((Number(fps) || 30) * 2.5))
    const endFrame = Math.max(startFrame + 1, integer(item.endFrame ?? item.to, fallbackEnd))
    const duration = Math.max(1, endFrame - startFrame)
    return {
      id,
      startFrame,
      endFrame,
      text: text(item.text ?? item.copy, 1000),
      ...(typeof item.shot === 'string' && item.shot ? { shot: item.shot } : {}),
      ...(typeof item.shotId === 'string' && item.shotId ? { shot: item.shotId } : {}),
      ...(typeof item.sceneId === 'string' && item.sceneId ? { sceneId: item.sceneId } : {}),
      ...(typeof item.audioCueId === 'string' && item.audioCueId ? { audioCueId: item.audioCueId } : {}),
      ...(typeof item.narrationId === 'string' && item.narrationId ? { narrationId: item.narrationId } : {}),
      style: normalizeSubtitleStyle(item.style),
      words: normalizeWords(item.words, duration),
      ...(typeof item.wordTimingSource === 'string' ? { wordTimingSource: item.wordTimingSource.slice(0, 40) } : {}),
    }
  }).sort((left, right) => left.startFrame - right.startFrame || left.id.localeCompare(right.id))
}

function sceneClipIds(timeline, sceneId) {
  return timeline.tracks.flatMap((track) => track.clips.filter((clip) => clip.sceneId === sceneId).map((clip) => clip.id))
}

function normalizeScenes(raw, timeline) {
  if (!Array.isArray(raw)) return []
  const used = new Set()
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Scene 第 ' + (index + 1) + ' 项不是对象')
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : 'scene-' + (index + 1)
    if (used.has(id)) {
      const base = id
      let suffix = 2
      while (used.has(base + '-' + suffix)) suffix += 1
      id = base + '-' + suffix
    }
    used.add(id)
    const clipIds = sceneClipIds(timeline, id)
    const clips = timeline.tracks.flatMap((track) => track.clips).filter((clip) => clipIds.includes(clip.id))
    const startFrame = clips.length ? Math.min(...clips.map((clip) => clip.startFrame)) : Math.max(0, integer(item.startFrame, 0))
    const endFrame = clips.length ? Math.max(...clips.map((clip) => clip.startFrame + clip.durationFrames))
      : Math.max(startFrame + 1, integer(item.endFrame, startFrame + 1))
    return {
      id,
      name: text(item.name ?? item.title, 200) || id,
      purpose: text(item.purpose ?? item.intent, 4000),
      script: text(item.script ?? item.narration, 12000),
      ...(typeof item.sourceCardId === 'string' && item.sourceCardId ? { sourceCardId: item.sourceCardId } : {}),
      ...(typeof item.sourceAssetId === 'string' && item.sourceAssetId ? { sourceAssetId: item.sourceAssetId } : {}),
      ...(typeof item.styleSlug === 'string' && item.styleSlug ? { styleSlug: item.styleSlug.trim().slice(0, 120) } : {}),
      style: item.style && typeof item.style === 'object' && !Array.isArray(item.style) ? structuredClone(item.style) : {},
      startFrame,
      endFrame,
      clipIds,
    }
  }).sort((left, right) => left.startFrame - right.startFrame || left.id.localeCompare(right.id))
}

export function normalizeNativeProduction(timeline) {
  if (!Array.isArray(timeline.subtitles)) timeline.subtitles = []
  timeline.subtitles = normalizeSubtitles(timeline.subtitles, timeline.fps, timeline.durationInFrames)
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (clip.sceneId !== undefined && (typeof clip.sceneId !== 'string' || !clip.sceneId.trim())) delete clip.sceneId
      if (clip.elementKeyframes !== undefined) {
        clip.elementKeyframes = normalizeElementKeyframesMap(clip.elementKeyframes, clip.durationFrames)
        if (!Object.keys(clip.elementKeyframes).length) delete clip.elementKeyframes
      }
    }
  }
  timeline.scenes = normalizeScenes(timeline.scenes, timeline)
  if (timeline.narration !== undefined && (!timeline.narration || typeof timeline.narration !== 'object' || Array.isArray(timeline.narration))) {
    delete timeline.narration
  }
  return timeline
}

export function normalizeElementKeyframesMap(raw, durationFrames) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const duration = Math.max(1, integer(durationFrames, 1))
  const result = {}
  for (const [key, rows] of Object.entries(raw)) {
    const elementId = text(key, 160)
    if (!elementId) continue
    const normalized = normalizeKeyframes(rows, KEYFRAME_PROPERTIES).filter((row) => row.frame <= duration)
    if (normalized.length) result[elementId] = normalized
  }
  return result
}

function assertRange(startFrame, endFrame, timeline) {
  const start = integer(startFrame, 0)
  const end = integer(endFrame, 0)
  if (!finite(startFrame) || !finite(endFrame) || start < 0 || end <= start) throw new Error('字幕时间范围无效')
  if (end > timeline.durationInFrames) throw new Error('字幕超出片长：' + end + ' > ' + timeline.durationInFrames)
  return { start, end }
}

export function addSubtitle(timeline, params = {}) {
  const next = structuredClone(timeline)
  const value = text(params.text, 1000)
  if (!value) throw new Error('add_caption 需要 text')
  const startFrame = params.startFrame === undefined ? 0 : params.startFrame
  const endFrame = params.endFrame === undefined
    ? integer(startFrame, 0) + Math.max(1, integer(params.durationFrames, Math.round((Number(next.fps) || 30) * 2.5)))
    : params.endFrame
  const range = assertRange(startFrame, endFrame, next)
  const id = typeof params.id === 'string' && params.id.trim() ? params.id.trim() : newProductionId('caption')
  if ((next.subtitles || []).some((row) => row.id === id)) throw new Error('字幕 ID 已存在：' + id)
  const row = normalizeSubtitles([{
    id, startFrame: range.start, endFrame: range.end, text: value, shot: params.shotId || params.shot, sceneId: params.sceneId,
    audioCueId: params.audioCueId, style: params.style, words: params.words,
    wordTimingSource: params.wordTimingSource,
  }], next.fps, next.durationInFrames)[0]
  next.subtitles = [...(next.subtitles || []), row]
    .sort((left, right) => left.startFrame - right.startFrame || left.id.localeCompare(right.id))
  return { timeline: normalizeNativeProduction(next), subtitle: row }
}

const CAPTION_PATCH_KEYS = new Set(['text', 'startFrame', 'endFrame', 'durationFrames', 'shotId', 'sceneId', 'audioCueId', 'style', 'words', 'wordTimingSource'])

export function updateSubtitle(timeline, subtitleId, patch = {}) {
  const id = text(subtitleId, 160)
  if (!id) throw new Error('update_caption 需要 subtitleId')
  const next = structuredClone(timeline)
  const row = (next.subtitles || []).find((item) => item.id === id)
  if (!row) throw new Error('找不到字幕：' + id)
  const unknown = Object.keys(patch).filter((key) => !CAPTION_PATCH_KEYS.has(key))
  if (unknown.length) throw new Error('update_caption.patch 不支持字段：' + unknown.join('、'))
  if (!Object.keys(patch).length) throw new Error('update_caption.patch 不能为空')
  if (patch.style !== undefined && patch.style !== null && (typeof patch.style !== 'object' || Array.isArray(patch.style))) {
    throw new Error('update_caption.patch.style 必须是对象或 null')
  }
  const startFrame = patch.startFrame === undefined ? row.startFrame : patch.startFrame
  const endFrame = patch.endFrame === undefined
    ? (patch.durationFrames === undefined ? row.endFrame : integer(startFrame, 0) + integer(patch.durationFrames, 1))
    : patch.endFrame
  const range = assertRange(startFrame, endFrame, next)
  const merged = {
    ...row,
    startFrame: range.start,
    endFrame: range.end,
    ...(patch.text === undefined ? {} : { text: patch.text }),
    ...(patch.shotId === undefined ? {} : { shot: patch.shotId }),
    ...(patch.sceneId === undefined ? {} : { sceneId: patch.sceneId }),
    ...(patch.audioCueId === undefined ? {} : { audioCueId: patch.audioCueId }),
    ...(patch.style === undefined ? {} : { style: { ...row.style, ...(patch.style || {}) } }),
    ...(patch.words === undefined ? {} : { words: patch.words }),
    ...(patch.wordTimingSource === undefined ? {} : { wordTimingSource: patch.wordTimingSource }),
  }
  if (!text(merged.text, 1000)) throw new Error('字幕文字不能为空')
  next.subtitles = (next.subtitles || []).map((item) => item.id === id ? merged : item)
  return normalizeNativeProduction(next)
}

export function deleteSubtitle(timeline, subtitleId) {
  const id = text(subtitleId, 160)
  const next = structuredClone(timeline)
  if (!(next.subtitles || []).some((row) => row.id === id)) throw new Error('找不到字幕：' + id)
  next.subtitles = next.subtitles.filter((row) => row.id !== id)
  return next
}

/**
 * 把字幕重新对齐到旁白音轨。默认只更新已有 audioCueId 的字幕；
 * 传 shotId 时按该镜头旁白的时间顺序配对；也可显式给 subtitleId/cueId。
 */
export function syncSubtitles(timeline, options = {}) {
  const next = structuredClone(timeline)
  const subtitles = next.subtitles || []
  const voice = (next.audio || []).filter((cue) => cue.role === 'voice')
  const changed = []
  const subtitleId = text(options.subtitleId, 160)
  const cueId = text(options.cueId, 160)
  let rows = subtitles
  if (subtitleId) rows = subtitles.filter((row) => row.id === subtitleId)
  else if (options.shotId) rows = subtitles.filter((row) => row.shot === text(options.shotId, 160))
  let candidates = voice
  if (cueId) candidates = voice.filter((cue) => cue.id === cueId)
  if (subtitleId && !rows.length) throw new Error('找不到字幕：' + subtitleId)
  if (cueId && !candidates.length) throw new Error('找不到旁白音轨：' + cueId)
  for (const row of rows) {
    let cue = row.audioCueId ? candidates.find((item) => item.id === row.audioCueId) : null
    if (!cue && candidates.length === 1) cue = candidates[0]
    if (!cue && row.shot) {
      const own = candidates.filter((item) => item.shotId === row.shot)
      if (own.length) cue = own[Math.max(0, rows.indexOf(row))] || own[0]
    }
    if (!cue) continue
    const startFrame = Math.max(0, integer(cue.from, 0))
    const endFrame = Math.min(next.durationInFrames, startFrame + Math.max(1, integer(cue.durationInFrames, 1)))
    if (!endFrame || endFrame <= startFrame) continue
    if (row.startFrame === startFrame && row.endFrame === endFrame && row.audioCueId === cue.id) continue
    row.startFrame = startFrame
    row.endFrame = endFrame
    row.audioCueId = cue.id
    changed.push({ id: row.id, audioCueId: cue.id, startFrame, endFrame })
  }
  next.subtitles = subtitles.slice().sort((left, right) => left.startFrame - right.startFrame || left.id.localeCompare(right.id))
  return { timeline: normalizeNativeProduction(next), changed }
}

function findClip(timeline, clipId) {
  for (const track of timeline.tracks) {
    const clip = track.clips.find((item) => item.id === clipId)
    if (clip) return clip
  }
  return null
}

function validateSceneClipIds(timeline, clipIds) {
  const unique = [...new Set((Array.isArray(clipIds) ? clipIds : []).map((value) => text(value, 160)).filter(Boolean))]
  for (const clipId of unique) if (!findClip(timeline, clipId)) throw new Error('Scene 引用了不存在的片段：' + clipId)
  return unique
}

function bindSceneClips(timeline, sceneId, clipIds) {
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (clipIds.includes(clip.id)) clip.sceneId = sceneId
      else if (clip.sceneId === sceneId) delete clip.sceneId
    }
  }
}

export function createScene(timeline, params = {}) {
  const next = structuredClone(timeline)
  const id = text(params.id ?? params.sceneId, 160) || newProductionId('scene')
  if ((next.scenes || []).some((scene) => scene.id === id)) throw new Error('Scene ID 已存在：' + id)
  let clipIds = validateSceneClipIds(next, params.clipIds)
  if (!clipIds.length && finite(params.startFrame) && finite(params.endFrame)) {
    const start = Math.max(0, integer(params.startFrame, 0))
    const end = Math.max(start + 1, integer(params.endFrame, start + 1))
    clipIds = next.tracks.flatMap((track) => track.clips)
      .filter((clip) => clip.startFrame < end && clip.startFrame + clip.durationFrames > start)
      .map((clip) => clip.id)
  }
  bindSceneClips(next, id, clipIds)
  const scene = {
    id,
    name: text(params.name ?? params.title, 200) || id,
    purpose: text(params.purpose ?? params.intent, 4000),
    script: text(params.script, 12000),
    ...(text(params.sourceCardId, 160) ? { sourceCardId: text(params.sourceCardId, 160) } : {}),
    ...(text(params.sourceAssetId, 160) ? { sourceAssetId: text(params.sourceAssetId, 160) } : {}),
    ...(text(params.styleSlug, 120) ? { styleSlug: text(params.styleSlug, 120) } : {}),
    style: params.style && typeof params.style === 'object' ? structuredClone(params.style) : {},
    startFrame: Math.max(0, integer(params.startFrame, 0)),
    endFrame: Math.max(integer(params.startFrame, 0) + 1, integer(params.endFrame, integer(params.startFrame, 0) + 1)),
  }
  next.scenes = [...(next.scenes || []), scene]
  const normalized = normalizeNativeProduction(next)
  return { timeline: normalized, scene: normalized.scenes.find((item) => item.id === id) }
}

const SCENE_PATCH_KEYS = new Set(['name', 'purpose', 'script', 'sourceCardId', 'sourceAssetId', 'styleSlug', 'style', 'clipIds', 'startFrame', 'endFrame'])

export function updateScene(timeline, sceneId, patch = {}) {
  const id = text(sceneId, 160)
  const next = structuredClone(timeline)
  const scene = (next.scenes || []).find((item) => item.id === id)
  if (!scene) throw new Error('找不到 Scene：' + id)
  const unknown = Object.keys(patch).filter((key) => !SCENE_PATCH_KEYS.has(key))
  if (unknown.length) throw new Error('update_scene.patch 不支持字段：' + unknown.join('、'))
  if (!Object.keys(patch).length) throw new Error('update_scene.patch 不能为空')
  if ((patch.styleSlug !== undefined || patch.style !== undefined) && next.tracks.some((track) =>
    track.locked && track.clips.some((clip) => clip.sceneId === id))) {
    throw new Error('Scene 关联的轨道已锁定，不能修改场景风格')
  }
  if (patch.clipIds !== undefined) bindSceneClips(next, id, validateSceneClipIds(next, patch.clipIds))
  if (patch.name !== undefined) scene.name = text(patch.name, 200) || id
  if (patch.purpose !== undefined) scene.purpose = text(patch.purpose, 4000)
  if (patch.script !== undefined) scene.script = text(patch.script, 12000)
  if (patch.sourceCardId !== undefined) {
    if (text(patch.sourceCardId, 160)) scene.sourceCardId = text(patch.sourceCardId, 160)
    else delete scene.sourceCardId
  }
  if (patch.sourceAssetId !== undefined) {
    if (text(patch.sourceAssetId, 160)) scene.sourceAssetId = text(patch.sourceAssetId, 160)
    else delete scene.sourceAssetId
  }
  if (patch.styleSlug !== undefined) {
    if (text(patch.styleSlug, 120)) scene.styleSlug = text(patch.styleSlug, 120)
    else delete scene.styleSlug
  }
  if (patch.style !== undefined) {
    if (patch.style !== null && (typeof patch.style !== 'object' || Array.isArray(patch.style))) throw new Error('update_scene.patch.style 必须是对象或 null')
    scene.style = patch.style ? structuredClone(patch.style) : {}
  }
  if (patch.startFrame !== undefined) scene.startFrame = Math.max(0, integer(patch.startFrame, 0))
  if (patch.endFrame !== undefined) scene.endFrame = Math.max(scene.startFrame + 1, integer(patch.endFrame, scene.startFrame + 1))
  const normalized = normalizeNativeProduction(next)
  return { timeline: normalized, scene: normalized.scenes.find((item) => item.id === id) }
}

export function setSceneStyle(timeline, sceneId, style = {}, options = {}) {
  const scene = (timeline.scenes || []).find((item) => item.id === sceneId)
  return updateScene(timeline, sceneId, {
    ...(options.styleSlug === undefined ? {} : { styleSlug: options.styleSlug }),
    style: styleSelectionPatch(scene, style, options),
  })
}

export function setClipStyle(timeline, clipId, style, options = {}) {
  const next = structuredClone(timeline)
  const track = next.tracks.find((item) => item.clips.some((clip) => clip.id === clipId))
  if (!track) throw new Error('找不到片段：' + clipId)
  if (track.locked) throw new Error('轨道「' + track.name + '」已锁定，不能修改片段风格')
  const clip = track.clips.find((item) => item.id === clipId)
  clip.style = styleSelectionPatch(clip, style, options)
  if (options.styleSlug !== undefined) {
    if (options.styleSlug) clip.styleSlug = options.styleSlug
    else delete clip.styleSlug
  }
  if (!Object.keys(clip.style).length) delete clip.style
  return { timeline: next, clip }
}

export function deleteScene(timeline, sceneId) {
  const id = text(sceneId, 160)
  const next = structuredClone(timeline)
  if (!(next.scenes || []).some((scene) => scene.id === id)) throw new Error('找不到 Scene：' + id)
  bindSceneClips(next, id, [])
  next.scenes = next.scenes.filter((scene) => scene.id !== id)
  return normalizeNativeProduction(next)
}

function sourceElementIds(source) {
  return new Set(animationElements(source).map((element) => text(element?.id, 160)).filter(Boolean))
}

export function setElementKeyframes(timeline, clipId, elementId, keyframes) {
  return setElementGroup(timeline, clipId, [{ elementId, keys: keyframes }])
}

function setElementGroup(timeline, clipId, records) {
  const next = structuredClone(timeline)
  const clip = findClip(next, text(clipId, 160))
  if (!clip) throw new Error('找不到片段：' + clipId)
  const source = next.shots.find((item) => item.id === clip.shotId)
  if (next.tracks.some((track) => track.locked && track.clips.includes(clip))) throw new Error('轨道已锁定，不能修改元素动画')
  const structured = source?.recipeId === 'graphic' && (source.graphic?.preset === 'html' || source.graphic?.model === 'glb')
  if (!source || (!/\.svg$/i.test(text(source.file, 500)) && !structured))
    throw new Error('元素级动画只支持 SVG 图片素材、HTML 动画和 GLB 模型：' + clip.shotId)
  const ids = sourceElementIds(source)
  if (!ids.size) throw new Error('素材没有登记结构化元素 ID，请导入含元素的 SVG 或声明 data-layer 的 HTML：' + source.id)
  clip.elementKeyframes = clip.elementKeyframes || {}
  for (const { elementId, keys } of records) {
    const element = text(elementId, 160)
    if (!ids.has(element)) throw new Error('素材 ' + source.id + ' 没有元素：' + element)
    const rows = normalizeKeyframes(keys, KEYFRAME_PROPERTIES).filter((row) => row.frame <= clip.durationFrames)
    if (rows.length) Object.defineProperty(clip.elementKeyframes, element, { value: rows, writable: true, enumerable: true, configurable: true })
    else delete clip.elementKeyframes[element]
  }
  if (!Object.keys(clip.elementKeyframes).length) delete clip.elementKeyframes
  return normalizeNativeProduction(next)
}

export function animationPresetKeyframes(preset, options = {}) {
  const name = text(preset, 40)
  if (!PRESET_SET.has(name)) throw new Error('不支持的动画预设：' + (name || '（空）') + '（支持：' + ANIMATION_PRESETS.join('、') + '）')
  const duration = Math.max(1, integer(options.durationFrames, 20))
  const delay = Math.max(0, integer(options.delayFrames, 0))
  const end = delay + duration
  const easing = isKeyframeEasing(options.easing) ? options.easing : 'easeOut'
  const rows = []
  const add = (frame, property, value, ease = easing) => rows.push({ frame, property, value, easing: ease })
  if (name === 'fade_in') {
    add(delay, 'opacity', 0)
    add(end, 'opacity', 1)
  } else if (name === 'slide_in_left' || name === 'slide_in_right') {
    add(delay, 'opacity', 0)
    add(delay, 'transform.x', name === 'slide_in_left' ? -96 : 96)
    add(end, 'opacity', 1)
    add(end, 'transform.x', 0)
  } else if (name === 'rise_in') {
    add(delay, 'opacity', 0)
    add(delay, 'transform.y', 56)
    add(end, 'opacity', 1)
    add(end, 'transform.y', 0)
  } else if (name === 'pop_in') {
    const mid = delay + Math.max(1, Math.round(duration * 0.65))
    add(delay, 'opacity', 0)
    add(delay, 'transform.scale', 0.72)
    add(mid, 'opacity', 1)
    add(mid, 'transform.scale', 1.06)
    add(end, 'transform.scale', 1)
  } else if (name === 'pulse') {
    const mid = delay + Math.max(1, Math.round(duration / 2))
    add(delay, 'transform.scale', 1)
    add(mid, 'transform.scale', 1.08)
    add(end, 'transform.scale', 1)
  } else {
    add(delay, 'transform.scale', 0.92)
    add(delay, 'opacity', 0.72)
    add(end, 'transform.scale', 1)
    add(end, 'opacity', 1)
  }
  return normalizeKeyframes(rows)
}

// Schedule the whole group first and validate all IDs before mutating any
// channel. A large GLB should be cloned once, not once per selected node.
export function scheduleElements(count, duration, { durationFrames = Math.min(30, duration), delayFrames = 0, staggerFrames = 0 }) {
  if (!Number.isSafeInteger(staggerFrames) || staggerFrames < 0 || staggerFrames > 600) throw Error('元素错峰间隔应为 0 至 600 帧')
  if (!Number.isSafeInteger(delayFrames) || delayFrames < 0 || delayFrames >= duration) throw Error('元素动画起点必须在片段内')
  if (!Number.isSafeInteger(durationFrames) || durationFrames < 1) throw Error('请指定正整数动画时长')
  if (!Number.isInteger(count) || count < 1 || count > 200) throw Error('一次可选择 1 至 200 个元素')
  if (staggerFrames && duration - delayFrames < 2) throw Error('片段剩余时长不足以错峰入场')
  const spacing = staggerFrames ? Math.min(staggerFrames, Math.max(0, (duration - delayFrames - 2) / Math.max(count - 1, 1))) : 0
  const length = staggerFrames ? Math.min(durationFrames, duration - delayFrames - Math.round(spacing * (count - 1))) : durationFrames
  return Array.from({ length: count }, (_, i) => ({
    delayFrames: delayFrames + Math.round(spacing * i), durationFrames: length,
  }))
}

export function applyAnimationPreset(timeline, params = {}) {
  const clipId = text(params.clipId, 160)
  const clip = findClip(timeline, clipId)
  if (!clip) throw new Error('找不到片段：' + clipId)
  const ids = Array.isArray(params.elementIds) ? params.elementIds
    : params.elementId ? [params.elementId] : []
  if (!ids.length) throw new Error('apply_animation_preset 需要 elementId 或 elementIds')
  if (new Set(ids).size !== ids.length) throw Error('元素列表中存在重复的 ID')
  const schedule = scheduleElements(ids.length, clip.durationFrames, params)
  const records = ids.map((elementId, i) => ({ elementId, ...schedule[i],
    keys: animationPresetKeyframes(params.preset, { ...schedule[i], easing: params.easing }) }))
  const next = setElementGroup(timeline, clipId, records)
  return { timeline: next, applied: records.map(({ elementId, keys, delayFrames, durationFrames }) => ({
    elementId, preset: params.preset, keyframeCount: keys.length, delayFrames, durationFrames,
  })) }
}

export function elementValueAt(rows, property, frame, fallback) {
  return keyframeValueAt(rows, property, frame, fallback)
}
