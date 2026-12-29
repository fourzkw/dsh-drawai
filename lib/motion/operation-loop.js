// AI 操作闭环的只读层：范围查询与事务影响面。
//
// 这里不读写磁盘，也不替代 commands.js。查询只基于规范化时间线，
// 影响面则在提交前后两份时间线之间比较，供事务回执和质量定位复用。

import {
  clipEnd,
  normalizeTimeline,
  recipeOfSource,
  serializeTimeline,
  sourceDurationOf,
} from './timeline.js'
import { resolveTimelineStyles } from './style-resolver.js'
import { sequenceInstances } from './sequence-instances.js'
import { transitionRowsOf } from './transitions.js'
import { placeholderRowsOf } from './placeholders.js'
import { lottieSummary } from './lottie.js'
import { codeFiles, codeSummary } from './code-scene.js'
import { animationElements } from './graphics.js'

const SELECTS = new Set([
  'project',
  'tracks',
  'clips',
  'instances',
  'assets',
  'code',
  'audio',
  'subtitles',
  'groups',
  'scenes',
  'placeholders',
  'transitions',
  'elements',
  'keyframes',
  'all',
])

const integer = (value, fallback = 0) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : fallback
}

const text = (value) => String(value ?? '')

function labelsOf(source, fallback = '') {
  return text(source?.name || source?.label || source?.file || fallback || source?.id)
}

export function normalizeQueryRange(raw) {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('query.range 必须是 {startFrame,endFrame}')
  const startFrame = Math.max(0, integer(raw.startFrame ?? raw.from ?? raw.start, 0))
  const endFrame = integer(raw.endFrame ?? raw.to ?? raw.end, NaN)
  if (!Number.isFinite(Number(raw.endFrame ?? raw.to ?? raw.end)) || endFrame <= startFrame) {
    throw new Error('query.range.endFrame 必须大于 startFrame')
  }
  return { startFrame, endFrame }
}

function overlaps(range, startFrame, endFrame) {
  if (!range) return true
  return endFrame > range.startFrame && startFrame < range.endFrame
}

function rangeUnion(current, next) {
  if (!current) return next
  return {
    startFrame: Math.min(current.startFrame, next.startFrame),
    endFrame: Math.max(current.endFrame, next.endFrame),
  }
}

function parseCursor(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return 0
  const value = typeof cursor === 'number' ? cursor : /^offset:(\d+)$/.exec(String(cursor))?.[1]
  const offset = Number(value)
  if (!Number.isInteger(offset) || offset < 0) throw new Error('query.cursor 无效')
  return offset
}

function paginate(items, cursor, limit) {
  const offset = parseCursor(cursor)
  if (offset > items.length) throw new Error('query.cursor 超出结果范围')
  const size = Math.max(1, Math.min(200, integer(limit, 50)))
  const page = items.slice(offset, offset + size)
  return {
    items: page,
    total: items.length,
    offset,
    limit: size,
    nextCursor: offset + page.length < items.length ? 'offset:' + (offset + page.length) : null,
  }
}

function clipView(timeline, track, clip) {
  const source = timeline.shots.find((item) => item.id === clip.shotId)
  return {
    id: clip.id,
    trackId: track.id,
    trackRole: track.role,
    shotId: clip.shotId,
    label: labelsOf(source, clip.shotId),
    ...(source?.graphic?.preset === 'code' && { parameters: clip.parameters || {} }),
    startFrame: clip.startFrame,
    endFrame: clipEnd(clip),
    durationFrames: clip.durationFrames,
    inOffset: clip.inOffset,
    opacity: clip.opacity,
    ...(clip.transform ? { transform: clip.transform } : {}),
    ...(clip.groupId ? { groupId: clip.groupId } : {}),
    ...(clip.sceneId ? { sceneId: clip.sceneId } : {}),
    ...(clip.styleSlug ? { styleSlug: clip.styleSlug } : {}),
    ...(clip.style ? { style: clip.style } : {}),
    ...(Array.isArray(clip.keyframes) && clip.keyframes.length ? { keyframeCount: clip.keyframes.length } : {}),
    ...(clip.elementKeyframes && Object.keys(clip.elementKeyframes).length
      ? { elementKeyframeIds: Object.keys(clip.elementKeyframes) }
      : {}),
    ...(clip.referenceSourceId ? { referenceSourceId: clip.referenceSourceId } : {}),
  }
}

function clipEntityView(timeline, track, clip) {
  return {
    ...clipView(timeline, track, clip),
    ...(Array.isArray(clip.keyframes) && clip.keyframes.length
      ? { keyframes: structuredClone(clip.keyframes) }
      : {}),
    ...(clip.elementKeyframes && Object.keys(clip.elementKeyframes).length
      ? { elementKeyframes: structuredClone(clip.elementKeyframes) }
      : {}),
  }
}

function allClipRows(timeline) {
  return timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ track, clip })))
}

function animationMetadata(point) {
  const result = {}
  for (const name of ['easingRange', 'spatial', 'orient', 'heading', 'springBasis']) {
    if (point[name] !== undefined) result[name] = structuredClone(point[name])
  }
  return result
}

function keyframeRows(timeline) {
  const rows = []
  for (const { track, clip } of allClipRows(timeline)) {
    const base = {
      clipId: clip.id,
      shotId: clip.shotId,
      trackId: track.id,
      sceneId: clip.sceneId || '',
      elementId: '',
    }
    for (const keyframe of clip.keyframes || []) {
      const localFrame = integer(keyframe.frame, 0)
      rows.push({
        id: clip.id + ':keyframe:' + keyframe.property + '@' + localFrame,
        ...base,
        scope: 'clip',
        localFrame,
        globalFrame: clip.startFrame + localFrame,
        property: keyframe.property,
        value: keyframe.value,
        easing: keyframe.easing || 'linear',
        ...animationMetadata(keyframe),
      })
    }
    for (const [elementId, keyframes] of Object.entries(clip.elementKeyframes || {})) {
      for (const keyframe of Array.isArray(keyframes) ? keyframes : []) {
        const localFrame = integer(keyframe.frame, 0)
        rows.push({
          id: clip.id + ':element:' + elementId + ':keyframe:' + keyframe.property + '@' + localFrame,
          ...base,
          elementId,
          scope: 'element',
          localFrame,
          globalFrame: clip.startFrame + localFrame,
          property: keyframe.property,
          value: keyframe.value,
          easing: keyframe.easing || 'linear',
          ...animationMetadata(keyframe),
        })
      }
    }
  }
  return rows.sort((left, right) => left.globalFrame - right.globalFrame
    || left.clipId.localeCompare(right.clipId)
    || left.elementId.localeCompare(right.elementId)
    || left.property.localeCompare(right.property)
    || left.localFrame - right.localFrame)
}

function groupRows(timeline) {
  const groups = new Map()
  for (const { track, clip } of allClipRows(timeline)) {
    if (!clip.groupId) continue
    const group = groups.get(clip.groupId) || {
      id: clip.groupId,
      clipIds: [],
      trackIds: [],
      startFrame: clip.startFrame,
      endFrame: clipEnd(clip),
      hasMain: false,
    }
    group.clipIds.push(clip.id)
    if (!group.trackIds.includes(track.id)) group.trackIds.push(track.id)
    group.startFrame = Math.min(group.startFrame, clip.startFrame)
    group.endFrame = Math.max(group.endFrame, clipEnd(clip))
    group.hasMain = group.hasMain || track.role === 'main'
    groups.set(clip.groupId, group)
  }
  return [...groups.values()]
}

function assetRows(timeline) {
  const clips = allClipRows(timeline)
  return timeline.shots.map((source) => {
    const uses = clips.filter(({ clip }) => clip.shotId === source.id)
    const clipIds = uses.map(({ clip }) => clip.id)
    let range = null
    for (const { clip } of uses) {
      range = rangeUnion(range, { startFrame: clip.startFrame, endFrame: clipEnd(clip) })
    }
    return {
      id: source.id,
      label: labelsOf(source, source.id),
      recipeId: recipeOfSource(source),
      kind: source.kind || recipeOfSource(source),
      file: source.file || '',
      sourceDurationFrames: sourceDurationOf(source),
      ...(source.graphic?.preset === 'code' && { graphic: codeSummary(source.graphic) }),
      ...(source.graphic?.preset === 'lottie' && { editable: lottieSummary(source.graphic.animation) }),
      usageCount: uses.length,
      clipIds,
      ...(range ? { range } : {}),
      ...(source.cardId ? { cardId: source.cardId, styleKey: source.styleKey || '' } : {}),
      ...(source.styleSlug ? { styleSlug: source.styleSlug } : {}),
      ...(animationElements(source).length
        ? { elementCount: animationElements(source).length }
        : {}),
    }
  })
}

function sceneRows(timeline) {
  return (Array.isArray(timeline.scenes) ? timeline.scenes : []).map((scene) => {
    const clips = allClipRows(timeline)
      .filter(({ clip }) => clip.sceneId === scene.id)
      .map(({ track, clip }) => clipView(timeline, track, clip))
    const startFrame = clips.length ? Math.min(...clips.map((clip) => clip.startFrame)) : scene.startFrame
    const endFrame = clips.length ? Math.max(...clips.map((clip) => clip.endFrame)) : scene.endFrame
    return {
      ...structuredClone(scene),
      clipIds: clips.map((clip) => clip.id),
      ...(Number.isFinite(Number(startFrame)) && Number.isFinite(Number(endFrame))
        ? { range: { startFrame: Math.round(Number(startFrame)), endFrame: Math.round(Number(endFrame)) } }
        : {}),
    }
  })
}

/**
 * 查询规范化时间线。查询对象可用：
 *   { select, range:{startFrame,endFrame}, ids:[], limit, cursor }
 * select 默认为 overview（项目概览）；all 会返回各集合的一页。
 */
export function queryTimeline(input, query = {}, legacyTheme) {
  const timeline = normalizeTimeline(input)
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {}
  const select = text(source.select || 'overview').trim() || 'overview'
  const range = normalizeQueryRange(source.range)
  const ids = new Set((Array.isArray(source.ids) ? source.ids : []).map(text).filter(Boolean))
  const idMatches = (id) => !ids.size || ids.has(text(id))

  const styles = resolveTimelineStyles(timeline, legacyTheme)
  const clips = allClipRows(timeline)
    .map(({ track, clip }) => ({ ...clipView(timeline, track, clip), ...styles.clip(clip) }))
    .filter((clip) => overlaps(range, clip.startFrame, clip.endFrame) && idMatches(clip.id))
  const tracks = timeline.tracks.map((track) => ({
    id: track.id,
    name: track.name,
    kind: track.kind,
    role: track.role,
    locked: track.locked === true,
    clipCount: track.clips.length,
    startFrame: track.clips.length ? Math.min(...track.clips.map((clip) => clip.startFrame)) : null,
    endFrame: track.clips.length ? Math.max(...track.clips.map((clip) => clipEnd(clip))) : null,
  })).filter((track) => idMatches(track.id))
  const assets = assetRows(timeline)
    .filter((asset) => idMatches(asset.id) && (!range || !asset.range || overlaps(range, asset.range.startFrame, asset.range.endFrame)))
  const audio = (timeline.audio || []).map((cue) => ({
    id: cue.id,
    role: cue.role,
    file: cue.file,
    label: cue.label || cue.file,
    startFrame: integer(cue.from, 0),
    endFrame: integer(cue.from, 0) + Math.max(1, integer(cue.durationInFrames, 1)),
    durationInFrames: Math.max(1, integer(cue.durationInFrames, 1)),
    gainDb: cue.gainDb,
    fadeIn: cue.fadeIn,
    fadeOut: cue.fadeOut,
    trimStart: cue.trimStart,
    loop: cue.loop === true,
    duck: cue.duck === true,
  })).filter((cue) => idMatches(cue.id) && overlaps(range, cue.startFrame, cue.endFrame))
  const subtitles = (timeline.subtitles || []).map((row, index) => ({
    id: row.id || 'subtitle-' + index,
    startFrame: integer(row.startFrame, 0),
    endFrame: integer(row.endFrame, 0),
    text: text(row.text),
    ...(row.shot ? { shotId: row.shot } : {}),
    ...(row.sceneId ? { sceneId: row.sceneId } : {}),
    ...(row.audioCueId ? { audioCueId: row.audioCueId } : {}),
    ...(row.narrationId ? { narrationId: row.narrationId } : {}),
    ...(row.style ? { style: structuredClone(row.style) } : {}),
    ...(Array.isArray(row.words) && row.words.length ? { wordCount: row.words.length, words: structuredClone(row.words) } : {}),
    ...(row.wordTimingSource ? { wordTimingSource: row.wordTimingSource } : {}),
  })).filter((row) => idMatches(row.id) && overlaps(range, row.startFrame, row.endFrame))
  const groups = groupRows(timeline)
    .filter((group) => idMatches(group.id) && overlaps(range, group.startFrame, group.endFrame))
  const scenes = sceneRows(timeline)
    .filter((scene) => idMatches(scene.id) && (!range || !scene.range || overlaps(range, scene.range.startFrame, scene.range.endFrame)))
    .map((scene) => ({ ...scene, resolvedStyle: styles.scene(scene.id) }))
  const placeholders = placeholderRowsOf(timeline)
    .filter((row) => idMatches(row.id) && overlaps(range, row.startFrame, row.endFrame))
  const transitions = transitionRowsOf(timeline)
    .filter((row) => (idMatches(row.id) || idMatches(row.fromClipId) || idMatches(row.toClipId))
      && (!range || (row.cutFrame != null && overlaps(range, row.startFrame ?? row.cutFrame, row.endFrame ?? (row.cutFrame + 1)))))
  const elementClips = new Map()
  for (const { track, clip } of allClipRows(timeline)) {
    if (source.clipId && source.clipId !== clip.id) continue
    for (const elementId of Object.keys(clip.elementKeyframes || {})) {
      if (!elementClips.has(clip.shotId)) elementClips.set(clip.shotId, new Map())
      const assetClips = elementClips.get(clip.shotId)
      const rows = assetClips.get(elementId) || []
      rows.push({
        clipId: clip.id,
        trackId: track.id,
        sceneId: clip.sceneId || '',
        keyframeCount: clip.elementKeyframes[elementId].length,
      })
      assetClips.set(elementId, rows)
    }
  }
  const elements = timeline.shots.flatMap((asset) => {
    const assetClips = elementClips.get(asset.id) || new Map()
    const registered = animationElements(asset)
    const listed = registered.length ? registered : [...assetClips.keys()].map((id) => ({ id }))
    return listed.map((element) => ({
      assetId: asset.id,
      ...structuredClone(element),
      ...(asset.graphic?.scene?.motion && { tweens: asset.graphic.scene.motion.flatMap((track, index) =>
        track.layer === element.id && track.duration ? [{ index, ...structuredClone(track) }] : []) }),
      ...(assetClips.has(element.id) ? { animations: assetClips.get(element.id) } : {}),
    }))
  })
    .filter((element) => (idMatches(element.id) || idMatches(element.assetId))
      && (!source.assetId || source.assetId === element.assetId)
      && (!source.elementId || source.elementId === element.id))
  const keyframes = keyframeRows(timeline)
    .filter((row) => (!range || (row.globalFrame >= range.startFrame && row.globalFrame < range.endFrame))
      && (!source.clipId || source.clipId === row.clipId)
      && (!source.elementId || source.elementId === row.elementId)
      && (!ids.size || ids.has(row.id) || ids.has(row.clipId) || (row.elementId && ids.has(row.elementId))))

  const project = {
    width: timeline.width,
    height: timeline.height,
    fps: timeline.fps,
    durationFrames: timeline.durationInFrames,
    durationSeconds: Math.round((timeline.durationInFrames / timeline.fps) * 1000) / 1000,
    style: styles.project,
    counts: {
      tracks: timeline.tracks.length,
      clips: clips.length,
      assets: timeline.shots.length,
      audio: (timeline.audio || []).length,
      subtitles: (timeline.subtitles || []).length,
      groups: groups.length,
      scenes: scenes.length,
      placeholders: placeholders.length,
      transitions: transitions.length,
      elements: elements.length,
      keyframes: keyframes.length,
    },
  }

  const page = (rows) => paginate(rows, source.cursor, source.limit)
  if (select === 'overview' || select === 'project') {
    return { select: 'project', range, project, ...page([project]) }
  }
  if (!SELECTS.has(select)) {
    throw new Error('query.select 不支持：' + select + '（支持：' + [...SELECTS].join('、') + '）')
  }
  if (select === 'tracks') return { select, range, project, ...page(tracks) }
  if (select === 'instances') {
    const entries = sequenceInstances(timeline).filter((row) => (idMatches(row.sourceId) || idMatches(row.clipId)) &&
      (!range || row.visible && overlaps(range, row.startFrame, row.endFrame)))
    return { select, range, project, ...page(entries) }
  }
  if (select === 'clips') return { select, range, project, ...page(clips) }
  if (select === 'code') {
    if (ids.size !== 1) throw new Error('查询代码需要在 ids 指定一个代码场景来源 ID')
    const shot = timeline.shots.find((s) => ids.has(s.id) && s.graphic?.preset === 'code')
    if (!shot) throw new Error('找不到代码场景来源')
    const entry = codeFiles(shot.graphic.program).find(({ file }) => file === (source.file ?? 'source'))
    if (!entry) throw Error('找不到指定的代码模块或 Shader 通道')
    const lines = entry.source.split('\n').map((text, index) => ({ line: index + 1, text }))
    return { select, sourceId: shot.id, file: entry.file, graphic: codeSummary(shot.graphic), ...page(lines) }
  }
  if (select === 'assets') return { select, range, project, ...page(assets) }
  if (select === 'audio') return { select, range, project, ...page(audio) }
  if (select === 'subtitles') return { select, range, project, ...page(subtitles) }
  if (select === 'groups') return { select, range, project, ...page(groups) }
  if (select === 'scenes') return { select, range, project, ...page(scenes) }
  if (select === 'placeholders') return { select, range, project, ...page(placeholders) }
  if (select === 'transitions') return { select, range, project, ...page(transitions) }
  if (select === 'elements') return { select, range, project, ...page(elements) }
  if (select === 'keyframes') return { select, range, project, ...page(keyframes) }
  return {
    select: 'all',
    range,
    project,
    tracks: paginate(tracks, source.cursor, source.limit),
    clips: paginate(clips, source.cursor, source.limit),
    assets: paginate(assets, source.cursor, source.limit),
    audio: paginate(audio, source.cursor, source.limit),
    subtitles: paginate(subtitles, source.cursor, source.limit),
    groups: paginate(groups, source.cursor, source.limit),
    scenes: paginate(scenes, source.cursor, source.limit),
    placeholders: paginate(placeholders, source.cursor, source.limit),
    transitions: paginate(transitions, source.cursor, source.limit),
    elements: paginate(elements, source.cursor, source.limit),
    keyframes: paginate(keyframes, source.cursor, source.limit),
  }
}

function entityMap(timeline, select) {
  const map = new Map()
  if (select === 'assets') {
    for (const asset of assetRows(timeline)) map.set(asset.id, asset)
  } else if (select === 'tracks') {
    for (const track of timeline.tracks) {
      map.set(track.id, {
        id: track.id,
        name: track.name,
        role: track.role,
        kind: track.kind,
        locked: track.locked === true,
        clipIds: track.clips.map((clip) => clip.id),
      })
    }
  } else if (select === 'clips') {
    for (const { track, clip } of allClipRows(timeline)) {
      map.set(clip.id, clipEntityView(timeline, track, clip))
    }
  } else if (select === 'audio') {
    for (const cue of timeline.audio || []) {
      map.set(cue.id, {
        id: cue.id,
        role: cue.role,
        file: cue.file,
        startFrame: integer(cue.from, 0),
        endFrame: integer(cue.from, 0) + Math.max(1, integer(cue.durationInFrames, 1)),
        durationInFrames: cue.durationInFrames,
        gainDb: cue.gainDb,
        fadeIn: cue.fadeIn,
        fadeOut: cue.fadeOut,
        trimStart: cue.trimStart,
        loop: cue.loop === true,
        duck: cue.duck === true,
      })
    }
  } else if (select === 'subtitles') {
    for (const [index, row] of (timeline.subtitles || []).entries()) {
      map.set(row.id || 'subtitle-' + index, {
        id: row.id || 'subtitle-' + index,
        startFrame: integer(row.startFrame, 0),
        endFrame: integer(row.endFrame, 0),
        text: row.text,
        shotId: row.shot || '',
        sceneId: row.sceneId || '',
        audioCueId: row.audioCueId || '',
        wordCount: Array.isArray(row.words) ? row.words.length : 0,
        style: row.style || {},
      })
    }
  } else if (select === 'groups') {
    for (const group of groupRows(timeline)) map.set(group.id, group)
  } else if (select === 'scenes') {
    for (const scene of sceneRows(timeline)) map.set(scene.id, scene)
  } else if (select === 'placeholders') {
    for (const row of placeholderRowsOf(timeline)) map.set(row.id, row)
  } else if (select === 'transitions') {
    for (const transition of transitionRowsOf(timeline)) map.set(transition.id, transition)
  } else if (select === 'render') {
    for (const [key, value] of Object.entries(timeline.render || {})) map.set(key, value)
  } else if (select === 'elements') {
    for (const element of timeline.shots.flatMap((asset) => animationElements(asset)
      .map((item) => ({ assetId: asset.id, ...structuredClone(item) })))) {
      map.set(element.assetId + ':' + element.id, element)
    }
  }
  return map
}

function changed(select, before, after) {
  const left = entityMap(before, select)
  const right = entityMap(after, select)
  const rows = []
  for (const [id, value] of left) {
    if (!right.has(id)) rows.push({ id, change: 'removed', value })
    else if (JSON.stringify(value) !== JSON.stringify(right.get(id))) rows.push({ id, change: 'updated', before: value, after: right.get(id) })
  }
  for (const [id, value] of right) {
    if (!left.has(id)) rows.push({ id, change: 'added', value })
  }
  return rows
}

/** 比较提交前后时间线，返回稳定 ID、变更类型与受影响时间范围。 */
export function diffTimelines(beforeInput, afterInput) {
  const before = normalizeTimeline(beforeInput)
  const after = normalizeTimeline(afterInput)
  const result = {
    clips: changed('clips', before, after),
    tracks: changed('tracks', before, after),
    assets: changed('assets', before, after),
    audio: changed('audio', before, after),
    subtitles: changed('subtitles', before, after),
    groups: changed('groups', before, after),
    scenes: changed('scenes', before, after),
    placeholders: changed('placeholders', before, after),
    transitions: changed('transitions', before, after),
    elements: changed('elements', before, after),
  }
  const render = changed('render', before, after)
  if (render.length) result.render = render
  let timeRange = null
  const include = (startFrame, endFrame) => {
    if (!Number.isFinite(Number(startFrame)) || !Number.isFinite(Number(endFrame))) return
    timeRange = rangeUnion(timeRange, {
      startFrame: Math.max(0, integer(startFrame, 0)),
      endFrame: Math.max(0, integer(endFrame, 0)),
    })
  }
  for (const row of result.clips) {
    if (row.before) include(row.before.startFrame, row.before.endFrame)
    if (row.after) include(row.after.startFrame, row.after.endFrame)
    if (row.value) include(row.value.startFrame, row.value.endFrame)
  }
  for (const row of result.audio) {
    if (row.before) include(row.before.startFrame, row.before.endFrame)
    if (row.after) include(row.after.startFrame, row.after.endFrame)
    if (row.value) include(row.value.startFrame, row.value.endFrame)
  }
  for (const row of result.subtitles) {
    if (row.before) include(row.before.startFrame, row.before.endFrame)
    if (row.after) include(row.after.startFrame, row.after.endFrame)
    if (row.value) include(row.value.startFrame, row.value.endFrame)
  }
  for (const row of [...result.scenes, ...result.transitions, ...result.placeholders]) {
    for (const value of [row.before, row.after, row.value].filter(Boolean)) {
      const start = value.startFrame ?? value.range?.startFrame ?? value.cutFrame
      const end = value.endFrame ?? value.range?.endFrame ?? (value.cutFrame != null ? value.cutFrame + 1 : null)
      if (start != null && end != null) include(start, end)
    }
  }
  const changedCount = Object.values(result).reduce((sum, rows) => sum + rows.length, 0)
  return {
    changed: changedCount > 0,
    changedCount,
    timeRange,
    ...result,
  }
}

export function compactTimelineSnapshot(timeline) {
  return serializeTimeline(timeline)
}

