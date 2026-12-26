// 统一时间线命令层：工作台和 AI 最终都应通过这里修改同一份工程。
//
// 这一层刻意保持纯函数：读盘、版本锁、写盘由工具入口负责。批量操作要么全部
// 成功并返回新时间线，要么在中间任何一步失败时原样抛出，不留下半成品。

import { withMotionPath } from './spatial-path.js'
import { shiftKeyframes } from './keyframes.js'
import {
  addClipAtPlayhead,
  clipEnd,
  groupClips,
  isPlayableSource,
  mainClipsOf,
  maxClipDurationFor,
  moveClipAt,
  moveGroupAt,
  moveOverlayTrackLayer,
  newClipId,
  normalizeTimeline,
  addAudioCueAt,
  overwriteClipAt,
  recipeOfSource,
  reorderMainClip,
  removeAudioCueAt,
  replaceClipSource,
  removeClip,
  removeGroup,
  removeSource,
  serializeTimeline,
  setClipKeyframesAt,
  sourceDurationOf,
  splitClipAt,
  trimClipAt,
  trimProjectTail,
  ungroupClips,
  updateClipAt,
  updateAudioCue,
  updateTrackAt,
  validateTimeline,
  VIDEO_MIN_DURATION,
} from './timeline-ops.js'
import {
  addSubtitle,
  applyAnimationPreset,
  createScene,
  deleteScene,
  deleteSubtitle,
  newProductionId,
  setClipStyle,
  setElementKeyframes,
  setSceneStyle,
  syncSubtitles,
  updateScene,
  updateSubtitle,
} from './native-production.js'
import { changeTransition, deleteTransition, transitionRowsOf } from './transitions.js'
import { prepareSequenceEdit } from './sequence-instances.js'
import { captureSequence, sequenceTimeline } from './sequences.js'
import { lottieSummary } from './lottie.js'
import { codeSummary, updateCodeScene } from './code-scene.js'
import { animationElements, createGraphic } from './graphics.js'
import { glbSummary } from './glb.js'
import { readWorkbenchSpec } from './spec.js'
import { applyRenderSettingsPatch } from './render-settings.js'
import { normalizePlaceholders, placeholderRowsOf } from './placeholders.js'

export const TIMELINE_COMMANDS = Object.freeze([
  'create_graphic', 'update_code_scene', 'capture_sequence', 'edit_sequence', 'arrange_sources', 'transform_clip',
  'set_project_spec',
  'set_render_settings',
  'add_placeholder',
  'update_placeholder',
  'delete_placeholder',
  'fill_placeholder',
  'insert_clip',
  'split_clip',
  'trim_clip',
  'move_clip',
  'move_group',
  'reorder_main_clip',
  'update_clip',
  'replace_clip_asset',
  'group_clips',
  'ungroup_clips',
  'delete_clip',
  'delete_group',
  'delete_asset',
  'move_track_layer',
  'update_track',
  'overwrite_clip',
  'set_keyframes',
  'shift_keyframes',
  'set_motion_path',
  'add_audio',
  'update_audio',
  'delete_audio',
  'create_scene',
  'update_scene',
  'set_scene_style',
  'set_clip_style',
  'delete_scene',
  'add_transition',
  'update_transition',
  'delete_transition',
  'add_caption',
  'update_caption',
  'delete_caption',
  'sync_captions',
  'set_element_keyframes',
  'apply_animation_preset',
])

const ALIASES = Object.freeze({
  add_clip: 'insert_clip',
  create_caption: 'add_caption',
  create_transition: 'add_transition',
  replace_clip_source: 'replace_clip_asset',
  remove_clip: 'delete_clip',
  create_group: 'group_clips',
  remove_group: 'delete_group',
  remove_asset: 'delete_asset',
})

const UPDATE_KEYS = new Set([
  'speed', 'appearance', 'parameters',
  'durationFrames',
  'inOffset',
  'opacity',
  'transform',
  'referenceSourceId',
  'reference',
  'startFrame',
  'sceneId',
])

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

export function updateProjectSpec(timeline, patch) {
  const spec = readWorkbenchSpec(patch, timeline)
  if (spec.durationInFrames < timeline.durationInFrames) {
    const lastFrame = Math.max(0,
      ...timeline.tracks.flatMap((track) => track.clips.map(clipEnd)),
      ...(timeline.audio || []).map((cue) => cue.from + cue.durationInFrames),
      ...(timeline.subtitles || []).map((row) => row.endFrame),
      ...(timeline.scenes || []).map((scene) => scene.endFrame),
      ...(timeline.placeholders || []).map((row) => row.endFrame))
    if (spec.durationInFrames < lastFrame) {
      throw new Error('片长不能短于现有内容的结束帧 ' + lastFrame)
    }
  }
  return { ...timeline, ...spec }
}

// Return the same two ordinary commands a DSH client can submit as one
// transaction. Do not extend the permissions of a clip-only candidate.
export function withSoundShift(timeline, command, cueId) {
  if (command.op !== 'shift_keyframes' || !Number.isSafeInteger(command.deltaFrames) || command.copy)
    throw Error('只有平移已有关键帧时可以同时移动音效')
  const cue = timeline.audio?.find((v) => v.id === cueId)
  if (!cue || cue.role !== 'sfx') throw Error('请选择工程内音效')
  if (cueId === timeline.sync?.musicCueId || [...(timeline.sync?.anchors || []), ...(timeline.sync?.resolved || [])]
    .some((r) => r.sfx?.some((s) => s.cueId === cueId))) throw Error('音效位置已有卡点绑定，请调整绑定')
  if (timeline.subtitles?.some((s) => s.audioCueId === cueId)) throw Error('该音效已经与字幕关联，请一并调整字幕')
  const from = cue.from + command.deltaFrames
  if (from < 0 || from + cue.durationInFrames > timeline.durationInFrames) throw Error('同步移动将截断音效，请调整帧数')
  return [command, { op:'update_audio', cueId, patch:{ from } }]
}

function operationName(raw, index) {
  const name = typeof raw?.op === 'string' ? raw.op.trim() : ''
  if (!name) throw new Error('operations[' + index + '] 缺少 op')
  return ALIASES[name] || name
}

function stringField(raw, key, index, optional = false) {
  const value = raw?.[key]
  if ((value === undefined || value === null || value === '') && optional) return ''
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('operations[' + index + '] ' + (raw?.op || '') + ' 缺少 ' + key)
  }
  return value.trim()
}

function frameField(raw, key, index, optional = false) {
  const value = raw?.[key]
  if ((value === undefined || value === null || value === '') && optional) return undefined
  const number = Number(value)
  if (!Number.isFinite(number)) throw new Error('operations[' + index + '] ' + (raw?.op || '') + '.' + key + ' 必须是数字')
  return Math.round(number)
}

function optionalIdField(raw, key, index) {
  return stringField(raw, key, index, true) || undefined
}

function styleSlugField(raw, index) {
  return raw.styleSlug === undefined ? undefined : stringField(raw, 'styleSlug', index, true)
}

function clipIdsField(raw, index) {
  if (!Array.isArray(raw?.clipIds) || raw.clipIds.length < 2) {
    throw new Error('operations[' + index + '] group_clips.clipIds 至少需要 2 个片段')
  }
  return raw.clipIds.map((value) => {
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('operations[' + index + '] group_clips.clipIds 必须是非空片段 ID')
    }
    return value.trim()
  })
}

function rippleField(raw, index) {
  const value = raw?.ripple
  if (value === undefined || value === null || value === false || value === 'none') return 'none'
  if (value === true || value === 'all') return 'all'
  throw new Error('operations[' + index + '] ' + (raw?.op || '') + '.ripple 只能是 all 或 none')
}

function requireDuration(value, label) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < 1) throw new Error(label + ' 必须是不小于 1 的帧数')
  return Math.round(number)
}

// Accept the two CSS translation spellings at command input, before
// duplicate, per-target and lock checks. Always persist project pixel units.
function canonicalKeyPoints(rows) {
  if (!Array.isArray(rows)) return rows
  return rows.map(row => {
    if (row?.property === 'transform.translateX') return { ...row, property:'transform.x' }
    if (row?.property === 'transform.translateY') return { ...row, property:'transform.y' }
    return row
  })
}

function applyOne(timeline, raw, index) {
  if (!isObject(raw)) throw new Error('operations[' + index + '] 必须是对象')
  const op = operationName(raw, index)
  const where = 'operations[' + index + '] ' + op
  if (['set_keyframes','set_element_keyframes','transform_clip'].includes(op) && Array.isArray(raw.keyframes))
    raw = { ...raw, keyframes:canonicalKeyPoints(raw.keyframes) }
  if (op === 'shift_keyframes') raw = { ...raw, points:canonicalKeyPoints(raw.points) }

  switch (op) {
    case 'update_code_scene': {
      const sourceId = stringField(raw, 'sourceId', index)
      return { timeline: normalizeTimeline(updateCodeScene(timeline, raw)), detail: { sourceId } }
    }
    case 'create_graphic': {
      const sourceId = optionalIdField(raw, 'sourceId', index) || newClipId('graphic')
      return {
        timeline: createGraphic(timeline, { sourceId, name: typeof raw.name === 'string' ? raw.name.trim() : '',
          graphic: raw.graphic, durationFrames: frameField(raw, 'durationFrames', index, true) }),
        detail: { sourceId },
      }
    }
    case 'capture_sequence': {
      const sourceId = optionalIdField(raw, 'sourceId', index) || newClipId('sequence')
      if (!Array.isArray(raw.clipIds)) throw new Error('子序列需要 clipIds')
      return { timeline: captureSequence(timeline, { ...raw, sourceId, name: optionalIdField(raw, 'name', index) }), detail: { sourceId } }
    }
    case 'edit_sequence': {
      const prepared = prepareSequenceEdit(timeline, stringField(raw, 'sourceId', index), raw, newClipId)
      timeline = prepared.timeline
      const sourceId = prepared.sourceId
      const source = timeline.shots.find((s) => s.id === sourceId && s.recipeId === 'sequence')
      if (!source) throw new Error('找不到子序列 ' + sourceId)
      const allowed = ['insert_clip', 'delete_clip', 'split_clip', 'move_clip', 'trim_clip', 'update_clip', 'transform_clip', 'set_keyframes',
        'set_element_keyframes', 'shift_keyframes', 'set_motion_path', 'apply_animation_preset', 'overwrite_clip', 'replace_clip_asset',
        'move_track_layer', 'add_transition', 'delete_transition', 'update_transition']
      if (!Array.isArray(raw.operations) || raw.operations.some((row) => !allowed.includes(row?.op)))
        throw new Error('子序列只支持画面片段、关键帧和转场命令')
      const local = applyTimelineCommands(sequenceTimeline(timeline, source), raw.operations).timeline
      const updated = { ...source, sourceDurationFrames: local.durationInFrames,
        sequence: { tracks: local.tracks, transitions: local.transitions || [] } }
      return { timeline: { ...timeline, shots: timeline.shots.map((s) => s === source ? updated : s) },
        detail: { sourceId, ...(raw.instancePath && { instancePath: raw.instancePath, isolated: prepared.isolated }) } }
    }
    case 'arrange_sources': {
      if (!Array.isArray(raw.shotIds) || !raw.shotIds.length || raw.shotIds.length > 200) throw new Error('自动排布需要 1 到 200 个素材 ID')
      const start = frameField(raw, 'startFrame', index, true) ?? Math.max(0, ...timeline.tracks[0].clips.map(clipEnd))
      if (start < 0) throw new Error('自动排布起点不能小于 0')
      const length = frameField(raw, 'durationFrames', index, true)
      if (length !== undefined && length < 2) throw new Error('单镜头时长至少两帧')
      const prefix = optionalIdField(raw, 'idPrefix', index) || newClipId('arrange')
      let cursor = start, result = timeline
      const clipIds = []
      for (const [i, shotId] of raw.shotIds.entries()) {
        const shot = timeline.shots.find((s) => s.id === shotId)
        if (!shot) throw new Error('找不到素材 ' + shotId)
        const clipId = prefix + '-' + i
        const durationFrames = Math.min(length ?? sourceDurationOf(shot), maxClipDurationFor(shot))
        result = addClipAtPlayhead(result, { shotId, role: 'main', startFrame: cursor, durationFrames,
          clipId, splitRightClipId: prefix + '-split-' + i, ripple: rippleField(raw, index) })
        const added = result.tracks[0].clips.find((c) => c.id === clipId)
        cursor = clipEnd(added)
        clipIds.push(clipId)
      }
      return { timeline: result, detail: { clipIds, startFrame: start, endFrame: cursor } }
    }
    case 'transform_clip': {
      const clipId = stringField(raw, 'clipId', index)
      if (!isObject(raw.transform)) throw new Error('缺少变换参数')
      const changed = updateClipAt(timeline, clipId, { transform: raw.transform })
      return { timeline: raw.keyframes ? setClipKeyframesAt(changed, clipId, raw.keyframes) : changed, detail: { clipId } }
    }
    case 'set_project_spec': {
      if (!isObject(raw.spec)) throw new Error(where + '.spec 必须是对象')
      if (raw.trimTail !== undefined && typeof raw.trimTail !== 'boolean') throw Error(where + '.trimTail 必须是布尔值')
      if (raw.trimTail) {
        if (Object.keys(raw.spec).some((k) => k !== 'duration')) throw Error('裁短片尾时仅设置 spec.duration 秒数')
        const { durationInFrames } = readWorkbenchSpec(raw.spec, timeline)
        const { timeline: shorter, changes } = trimProjectTail(timeline, durationInFrames)
        return { timeline: shorter, detail: { spec:raw.spec, trimTail:true, changes } }
      }
      return { timeline: updateProjectSpec(timeline, raw.spec), detail: { spec: raw.spec } }
    }

    case 'set_render_settings': {
      if (!isObject(raw.patch) && !isObject(raw.render)) throw new Error(where + ' 缺少 patch 或 render 对象')
      const patch = isObject(raw.patch) ? raw.patch : raw.render
      return { timeline: applyRenderSettingsPatch(timeline, patch), detail: { render: patch } }
    }

    case 'add_placeholder': {
      const id = optionalIdField(raw, 'placeholderId', index) || newClipId('placeholder')
      const row = { ...raw, id, name: stringField(raw, 'name', index),
        startFrame: frameField(raw, 'startFrame', index), endFrame: frameField(raw, 'endFrame', index) }
      const placeholders = normalizePlaceholders([...(timeline.placeholders || []), row], timeline.durationInFrames)
      return { timeline: { ...timeline, placeholders }, detail: { placeholderId: id } }
    }

    case 'update_placeholder':
    case 'delete_placeholder': {
      const id = stringField(raw, 'placeholderId', index)
      const rows = timeline.placeholders || []
      if (!rows.some((row) => row.id === id)) throw new Error('找不到素材占位：' + id)
      if (op === 'update_placeholder' && !isObject(raw.patch)) throw new Error(where + '.patch 必须是对象')
      const placeholders = op === 'delete_placeholder' ? rows.filter((row) => row.id !== id)
        : normalizePlaceholders(rows.map((row) => row.id === id ? { ...row, ...raw.patch, id } : row), timeline.durationInFrames)
      return { timeline: { ...timeline, placeholders }, detail: { placeholderId: id } }
    }

    case 'fill_placeholder': {
      const id = stringField(raw, 'placeholderId', index)
      const shotId = stringField(raw, 'shotId', index)
      const clipId = optionalIdField(raw, 'clipId', index) || newClipId('clip')
      const placeholder = placeholderRowsOf(timeline).find((row) => row.id === id)
      if (!placeholder) throw new Error('找不到素材占位：' + id)
      const gap = placeholder.remaining.find((range) => range.endFrame - range.startFrame >= VIDEO_MIN_DURATION)
      if (!gap) throw new Error('该占位没有足够的主轨空档：' + placeholder.name)
      const source = timeline.shots.find((item) => item.id === shotId)
      if (!source || !isPlayableSource(source)) throw new Error('找不到可上轨素材：' + shotId)
      const inOffset = frameField(raw, 'inOffset', index, true) ?? 0
      if (inOffset < 0 || (recipeOfSource(source) === 'video' && sourceDurationOf(source) - inOffset < VIDEO_MIN_DURATION)) {
        throw new Error('素材裁入点之后没有足够帧数')
      }
      const durationFrames = Math.min(gap.endFrame - gap.startFrame, maxClipDurationFor(source, inOffset))
      return {
        timeline: overwriteClipAt(timeline, { shotId, clipId, startFrame: gap.startFrame, durationFrames, inOffset }),
        detail: { placeholderId: id, shotId, clipId, startFrame: gap.startFrame, durationFrames },
      }
    }

    case 'insert_clip': {
      const shotId = stringField(raw, 'shotId', index)
      if (shotId === raw.clipId && !timeline.shots.some(v => v.id === shotId)) {
        const recent = timeline.shots.slice(-6).map(s => s.id).join('、').slice(0, 320)
        throw Error('找不到素材来源：' + shotId + '。insert_clip.shotId 应填创建素材时的 sourceId，clipId 只用来命名新片段。近期来源 ' + recent)
      }
      const role = raw.role === undefined ? 'overlay' : raw.role
      if (!['main', 'overlay'].includes(role)) throw new Error(where + '.role 只能是 main 或 overlay')
      const opacity = raw.opacity === undefined ? 1 : Number(raw.opacity)
      if (!Number.isFinite(opacity)) throw new Error(where + '.opacity 必须是数字')
      const ripple = rippleField(raw, index)
      return {
        timeline: addClipAtPlayhead(timeline, {
          shotId,
          role,
          startFrame: frameField(raw, 'startFrame', index, true) ?? 0,
          durationFrames: raw.durationFrames === undefined ? undefined : requireDuration(raw.durationFrames, where + '.durationFrames'),
          inOffset: frameField(raw, 'inOffset', index, true) ?? 0,
          opacity,
          clipId: optionalIdField(raw, 'clipId', index),
          splitRightClipId: optionalIdField(raw, 'splitRightClipId', index),
          trackId: optionalIdField(raw, 'newTrackId', index),
          ripple,
        }),
        detail: { shotId, role, clipId: optionalIdField(raw, 'clipId', index), ripple },
      }
    }

    case 'overwrite_clip': {
      const shotId = stringField(raw, 'shotId', index)
      const role = raw.role === undefined ? 'main' : raw.role
      if (!['main', 'overlay'].includes(role)) throw new Error(where + '.role 只能是 main 或 overlay')
      const opacity = raw.opacity === undefined ? 1 : Number(raw.opacity)
      if (!Number.isFinite(opacity)) throw new Error(where + '.opacity 必须是数字')
      return {
        timeline: overwriteClipAt(timeline, {
          shotId,
          role,
          startFrame: frameField(raw, 'startFrame', index) ?? 0,
          durationFrames: raw.durationFrames === undefined ? undefined : requireDuration(raw.durationFrames, where + '.durationFrames'),
          inOffset: frameField(raw, 'inOffset', index, true) ?? 0,
          opacity,
          clipId: optionalIdField(raw, 'clipId', index),
          trackId: optionalIdField(raw, 'trackId', index),
        }),
        detail: { shotId, role, clipId: optionalIdField(raw, 'clipId', index), trackId: optionalIdField(raw, 'trackId', index) },
      }
    }

    case 'split_clip': {
      const clipId = stringField(raw, 'clipId', index)
      const frame = frameField(raw, 'frame', index)
      const rightClipId = optionalIdField(raw, 'rightClipId', index)
      const next = splitClipAt(timeline, clipId, frame, rightClipId)
      if (!next) throw new Error(where + ' 的播放头不在片段 ' + clipId + ' 内部')
      return { timeline: next, detail: { clipId, frame, rightClipId } }
    }

    case 'trim_clip': {
      const clipId = stringField(raw, 'clipId', index)
      const edge = raw.edge
      if (!['left', 'right'].includes(edge)) throw new Error(where + '.edge 只能是 left 或 right')
      const frame = frameField(raw, 'frame', index)
      return {
        timeline: trimClipAt(timeline, clipId, edge, frame, { newTrackId: optionalIdField(raw, 'newTrackId', index) }),
        detail: { clipId, edge, frame },
      }
    }

    case 'move_clip': {
      const clipId = stringField(raw, 'clipId', index)
      const startFrame = frameField(raw, 'startFrame', index)
      return {
        timeline: moveClipAt(timeline, clipId, startFrame, { newTrackId: optionalIdField(raw, 'newTrackId', index) }),
        detail: { clipId, startFrame },
      }
    }

    case 'move_group': {
      const groupId = stringField(raw, 'groupId', index)
      const anchorClipId = stringField(raw, 'anchorClipId', index)
      const startFrame = frameField(raw, 'startFrame', index)
      return {
        timeline: moveGroupAt(timeline, groupId, anchorClipId, startFrame),
        detail: { groupId, anchorClipId, startFrame },
      }
    }

    case 'reorder_main_clip': {
      const clipId = stringField(raw, 'clipId', index)
      const toIndex = frameField(raw, 'toIndex', index)
      if (toIndex < 0) throw new Error(where + '.toIndex 不能为负数')
      return { timeline: reorderMainClip(timeline, clipId, toIndex), detail: { clipId, toIndex } }
    }

    case 'update_clip': {
      const clipId = stringField(raw, 'clipId', index)
      if (!isObject(raw.patch)) throw new Error(where + '.patch 必须是对象')
      if (!Object.keys(raw.patch).length) throw new Error(where + '.patch 不能为空')
      const unknown = Object.keys(raw.patch).filter((key) => !UPDATE_KEYS.has(key))
      if (unknown.length) throw new Error(where + '.patch 不支持字段：' + unknown.join('、'))
      const patch = {}
      if (raw.patch.durationFrames !== undefined) patch.durationFrames = requireDuration(raw.patch.durationFrames, where + '.patch.durationFrames')
      if (raw.patch.inOffset !== undefined) patch.inOffset = frameField(raw.patch, 'inOffset', index)
      if (raw.patch.speed !== undefined) patch.speed = raw.patch.speed
      if (raw.patch.opacity !== undefined) {
        const opacity = Number(raw.patch.opacity)
        if (!Number.isFinite(opacity)) throw new Error(where + '.patch.opacity 必须是数字')
        patch.opacity = opacity
      }
      if (raw.patch.startFrame !== undefined) patch.startFrame = frameField(raw.patch, 'startFrame', index)
      for (const key of ['appearance', 'parameters']) {
        if (raw.patch[key] === undefined) continue
        if (raw.patch[key] !== null && !isObject(raw.patch[key])) throw new Error('属性需为对象 ' + key)
        patch[key] = raw.patch[key]
      }
      if (raw.patch.transform !== undefined) {
        if (!isObject(raw.patch.transform)) throw new Error(where + '.patch.transform 必须是对象')
        patch.transform = { ...raw.patch.transform }
      }
      if (raw.patch.referenceSourceId !== undefined) patch.referenceSourceId = String(raw.patch.referenceSourceId || '')
      if (raw.patch.reference !== undefined) {
        if (raw.patch.reference !== null && !isObject(raw.patch.reference)) throw new Error(where + '.patch.reference 必须是对象或 null')
        patch.reference = raw.patch.reference
      }
      if (raw.patch.sceneId !== undefined) patch.sceneId = String(raw.patch.sceneId || '')
      return {
        timeline: updateClipAt(timeline, clipId, patch, { newTrackId: optionalIdField(raw, 'newTrackId', index) }),
        detail: { clipId, patch: Object.keys(patch) },
      }
    }

    case 'replace_clip_asset': {
      const clipId = stringField(raw, 'clipId', index)
      const shotId = stringField(raw, 'shotId', index)
      return { timeline: replaceClipSource(timeline, clipId, shotId), detail: { clipId, shotId } }
    }

    case 'group_clips': {
      const clipIds = clipIdsField(raw, index)
      const groupId = optionalIdField(raw, 'groupId', index) || newClipId('group')
      return {
        timeline: groupClips(timeline, clipIds, groupId),
        detail: { groupId, clipIds },
      }
    }

    case 'ungroup_clips': {
      const groupId = stringField(raw, 'groupId', index)
      return { timeline: ungroupClips(timeline, groupId), detail: { groupId } }
    }

    case 'delete_clip': {
      const clipId = stringField(raw, 'clipId', index)
      if (!timeline.tracks.some((track) => track.clips.some((clip) => clip.id === clipId))) {
        throw new Error(where + ' 找不到片段：' + clipId)
      }
      const ripple = rippleField(raw, index)
      return { timeline: removeClip(timeline, clipId, { ripple }), detail: { clipId, ripple } }
    }

    case 'delete_group': {
      const groupId = stringField(raw, 'groupId', index)
      const ripple = rippleField(raw, index)
      return { timeline: removeGroup(timeline, groupId, { ripple }), detail: { groupId, ripple } }
    }

    case 'delete_asset': {
      const sourceId = stringField(raw, 'sourceId', index)
      const removed = removeSource(timeline, sourceId)
      return { timeline: removed.timeline, detail: { sourceId } }
    }

    case 'move_track_layer': {
      const trackId = stringField(raw, 'trackId', index)
      const direction = frameField(raw, 'direction', index)
      if (![1, -1].includes(direction)) throw new Error(where + '.direction 只能是 1 或 -1')
      return { timeline: moveOverlayTrackLayer(timeline, trackId, direction), detail: { trackId, direction } }
    }

    case 'update_track': {
      const trackId = stringField(raw, 'trackId', index)
      if (!isObject(raw.patch)) throw new Error(where + '.patch 必须是对象')
      if (!Object.keys(raw.patch).length) throw new Error(where + '.patch 不能为空')
      const unknown = Object.keys(raw.patch).filter((key) => key !== 'locked')
      if (unknown.length) throw new Error(where + '.patch 不支持字段：' + unknown.join('、'))
      if (typeof raw.patch.locked !== 'boolean') throw new Error(where + '.patch.locked 必须是布尔值')
      return {
        timeline: updateTrackAt(timeline, trackId, { locked: raw.patch.locked }),
        detail: { trackId, locked: raw.patch.locked },
      }
    }

    case 'set_motion_path': {
      const clipId = stringField(raw, 'clipId', index)
      const elementId = optionalIdField(raw, 'elementId', index)
      const clip = timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clipId)
      if (!clip) throw new Error('找不到片段 ' + clipId)
      const rows = elementId ? (Object.hasOwn(clip.elementKeyframes || {}, elementId) ? clip.elementKeyframes[elementId] : []) : clip.keyframes
      const keys = withMotionPath(rows, raw.points, clip.durationFrames, raw.orient)
      return {
        timeline: elementId ? setElementKeyframes(timeline, clipId, elementId, keys) : setClipKeyframesAt(timeline, clipId, keys),
        detail: { clipId, elementId, points: raw.points.length },
      }
    }
    case 'shift_keyframes': {
      const clipId = stringField(raw, 'clipId', index)
      const elementId = optionalIdField(raw, 'elementId', index)
      const clip = timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clipId)
      if (!clip) throw new Error('找不到片段 ' + clipId)
      if (elementId && !Object.hasOwn(clip.elementKeyframes || {}, elementId)) throw new Error('找不到元素关键帧 ' + elementId)
      const before = elementId ? clip.elementKeyframes[elementId] : clip.keyframes
      const next = shiftKeyframes(before, raw, clip.durationFrames)
      return {
        timeline: elementId ? setElementKeyframes(timeline, clipId, elementId, next) : setClipKeyframesAt(timeline, clipId, next),
        detail: { clipId, elementId, shifted: raw.points.length, deltaFrames: raw.deltaFrames, copy: raw.copy === true },
      }
    }

    case 'set_keyframes': {
      const clipId = stringField(raw, 'clipId', index)
      if (!Array.isArray(raw.keyframes)) throw new Error(where + '.keyframes 必须是数组')
      return {
        timeline: setClipKeyframesAt(timeline, clipId, raw.keyframes),
        detail: { clipId, keyframeCount: raw.keyframes.length },
      }
    }

    case 'update_audio': {
      const cueId = stringField(raw, 'cueId', index)
      if (!isObject(raw.patch)) throw new Error(where + '.patch 必须是对象')
      if (!Object.keys(raw.patch).length) throw new Error(where + '.patch 不能为空')
      return {
        timeline: updateAudioCue(timeline, cueId, raw.patch),
        detail: { cueId, patch: Object.keys(raw.patch) },
      }
    }

    case 'add_audio': {
      const file = stringField(raw, 'file', index)
      const added = addAudioCueAt(timeline, {
        cueId: optionalIdField(raw, 'cueId', index),
        file,
        role: raw.role,
        from: frameField(raw, 'from', index) ?? 0,
        durationInFrames: raw.durationInFrames === undefined ? undefined : requireDuration(raw.durationInFrames, where + '.durationInFrames'),
        gainDb: raw.gainDb,
        fadeIn: raw.fadeIn,
        fadeOut: raw.fadeOut,
        trimStart: raw.trimStart,
        loop: raw.loop,
        duck: raw.duck,
      })
      return {
        timeline: added.timeline,
        detail: { cueId: added.cue.id, file, role: added.cue.role, from: added.cue.from, durationInFrames: added.cue.durationInFrames },
      }
    }

    case 'delete_audio': {
      const cueId = stringField(raw, 'cueId', index)
      const removed = removeAudioCueAt(timeline, cueId)
      return { timeline: removed.timeline, detail: { cueId, file: removed.cue.file, role: removed.cue.role } }
    }

    case 'create_scene': {
      if (raw.clipIds !== undefined && !Array.isArray(raw.clipIds)) throw new Error(where + '.clipIds 必须是数组')
      if (raw.style !== undefined && raw.style !== null && !isObject(raw.style)) throw new Error(where + '.style 必须是对象')
      const created = createScene(timeline, {
        id: optionalIdField(raw, 'sceneId', index) || optionalIdField(raw, 'id', index),
        name: raw.name,
        purpose: raw.purpose,
        script: raw.script,
        sourceCardId: optionalIdField(raw, 'sourceCardId', index),
        sourceAssetId: optionalIdField(raw, 'sourceAssetId', index),
        styleSlug: optionalIdField(raw, 'styleSlug', index),
        style: raw.style,
        clipIds: raw.clipIds,
        startFrame: frameField(raw, 'startFrame', index, true),
        endFrame: frameField(raw, 'endFrame', index, true),
      })
      return { timeline: created.timeline, detail: { sceneId: created.scene.id, clipIds: created.scene.clipIds } }
    }

    case 'update_scene': {
      const sceneId = stringField(raw, 'sceneId', index)
      if (!isObject(raw.patch)) throw new Error(where + '.patch 必须是对象')
      const updated = updateScene(timeline, sceneId, raw.patch)
      return { timeline: updated.timeline, detail: { sceneId, patch: Object.keys(raw.patch) } }
    }

    case 'set_scene_style': {
      const sceneId = stringField(raw, 'sceneId', index)
      if (raw.style !== undefined && raw.style !== null && !isObject(raw.style)) throw new Error(where + '.style 必须是对象')
      const updated = setSceneStyle(timeline, sceneId, raw.style, {
        styleSlug: styleSlugField(raw, index),
        replace: raw.replace === true || raw.style === null,
      })
      return { timeline: updated.timeline, detail: { sceneId, styleSlug: updated.scene.styleSlug || '', styleKeys: Object.keys(updated.scene.style || {}) } }
    }

    case 'set_clip_style': {
      const clipId = stringField(raw, 'clipId', index)
      if (raw.style !== undefined && raw.style !== null && !isObject(raw.style)) throw new Error(where + '.style 必须是对象')
      const updated = setClipStyle(timeline, clipId, raw.style, {
        styleSlug: styleSlugField(raw, index),
        replace: raw.replace === true || raw.style === null,
      })
      return { timeline: updated.timeline, detail: { clipId, styleSlug: updated.clip.styleSlug || '', styleKeys: Object.keys(updated.clip.style || {}) } }
    }

    case 'delete_scene': {
      const sceneId = stringField(raw, 'sceneId', index)
      return { timeline: deleteScene(timeline, sceneId), detail: { sceneId } }
    }

    case 'add_transition': {
      const transitionId = optionalIdField(raw, 'transitionId', index) || newProductionId('transition')
      const { fromClipId, toClipId, type, durationFrames, easing, direction, elements } = raw
      const added = changeTransition(timeline, transitionId, { fromClipId, toClipId, type, durationFrames, easing, direction, elements })
      return { timeline: added.timeline, detail: { transitionId, ...added.transition } }
    }

    case 'update_transition': {
      const transitionId = stringField(raw, 'transitionId', index)
      if (!isObject(raw.patch)) throw new Error(where + '.patch 必须是对象')
      const updated = changeTransition(timeline, transitionId, raw.patch, true)
      return { timeline: updated.timeline, detail: { transitionId, ...updated.transition } }
    }

    case 'delete_transition': {
      const transitionId = stringField(raw, 'transitionId', index)
      return { timeline: deleteTransition(timeline, transitionId), detail: { transitionId } }
    }

    case 'add_caption': {
      if (raw.style !== undefined && raw.style !== null && !isObject(raw.style)) throw new Error(where + '.style 必须是对象')
      if (raw.words !== undefined && !Array.isArray(raw.words)) throw new Error(where + '.words 必须是数组')
      const added = addSubtitle(timeline, {
        id: optionalIdField(raw, 'subtitleId', index) || optionalIdField(raw, 'captionId', index),
        text: raw.text,
        startFrame: frameField(raw, 'startFrame', index, true),
        endFrame: frameField(raw, 'endFrame', index, true),
        durationFrames: raw.durationFrames === undefined ? undefined : requireDuration(raw.durationFrames, where + '.durationFrames'),
        shotId: optionalIdField(raw, 'shotId', index),
        sceneId: optionalIdField(raw, 'sceneId', index),
        audioCueId: optionalIdField(raw, 'audioCueId', index),
        style: raw.style,
        words: raw.words,
        wordTimingSource: optionalIdField(raw, 'wordTimingSource', index),
      })
      return { timeline: added.timeline, detail: { subtitleId: added.subtitle.id, startFrame: added.subtitle.startFrame, endFrame: added.subtitle.endFrame } }
    }

    case 'update_caption': {
      const subtitleId = stringField(raw, 'subtitleId', index)
      if (!isObject(raw.patch)) throw new Error(where + '.patch 必须是对象')
      return { timeline: updateSubtitle(timeline, subtitleId, raw.patch), detail: { subtitleId, patch: Object.keys(raw.patch) } }
    }

    case 'delete_caption': {
      const subtitleId = stringField(raw, 'subtitleId', index)
      return { timeline: deleteSubtitle(timeline, subtitleId), detail: { subtitleId } }
    }

    case 'sync_captions': {
      const synced = syncSubtitles(timeline, {
        subtitleId: optionalIdField(raw, 'subtitleId', index),
        cueId: optionalIdField(raw, 'cueId', index),
        shotId: optionalIdField(raw, 'shotId', index),
      })
      return { timeline: synced.timeline, detail: { changed: synced.changed } }
    }

    case 'set_element_keyframes': {
      const clipId = stringField(raw, 'clipId', index)
      const elementId = stringField(raw, 'elementId', index)
      if (!Array.isArray(raw.keyframes)) throw new Error(where + '.keyframes 必须是数组')
      return {
        timeline: setElementKeyframes(timeline, clipId, elementId, raw.keyframes),
        detail: { clipId, elementId, keyframeCount: raw.keyframes.length },
      }
    }

    case 'apply_animation_preset': {
      const clipId = stringField(raw, 'clipId', index)
      if (raw.elementIds !== undefined && !Array.isArray(raw.elementIds)) throw new Error(where + '.elementIds 必须是数组')
      const applied = applyAnimationPreset(timeline, {
        clipId,
        elementId: optionalIdField(raw, 'elementId', index),
        elementIds: raw.elementIds,
        preset: raw.preset,
        durationFrames: raw.durationFrames === undefined ? undefined : requireDuration(raw.durationFrames, where + '.durationFrames'),
        delayFrames: raw.delayFrames === undefined ? 0 : frameField(raw, 'delayFrames', index),
        staggerFrames: raw.staggerFrames === undefined ? 0 : frameField(raw, 'staggerFrames', index),
        easing: raw.easing,
      })
      return { timeline: applied.timeline, detail: { clipId, applied: applied.applied } }
    }

    default:
      throw new Error('operations[' + index + '] 不支持 op：' + op + '（支持：' + TIMELINE_COMMANDS.join('、') + '）')
  }
}

/** 顺序执行一组 L1 时间线命令；任何一项失败都不返回半成品。 */
export function applyTimelineCommands(timeline, operations) {
  if (!Array.isArray(operations) || operations.length === 0) throw new Error('operations 必须是非空数组')
  if (operations.length > 200) throw new Error('一次最多执行 200 个时间线操作')
  let next = normalizeTimeline(timeline)
  const applied = []
  for (const [index, raw] of operations.entries()) {
    const result = applyOne(next, raw, index)
    next = normalizeTimeline(result.timeline)
    applied.push({ index, op: ALIASES[raw?.op] || raw.op, ...result.detail })
  }
  const validation = validateProjectTimeline(next)
  if (validation.errors.length) {
    throw new Error('操作后的工程校验失败：' + validation.errors.map((item) => item.message).join('；'))
  }
  return { timeline: next, applied, warnings: validation.warnings }
}

/** 比 validateTimeline 多检查素材引用、视频源时长、音轨和字幕范围。 */
export function validateProjectTimeline(input) {
  const errors = []
  const warnings = []
  let timeline
  try {
    timeline = normalizeTimeline(input)
  } catch (error) {
    return {
      errors: [{ code: 'invalid_timeline', message: error?.message || String(error) }],
      warnings,
    }
  }

  for (const message of validateTimeline(timeline)) errors.push({ code: 'timeline', message })

  const sourceIds = new Set()
  for (const [index, source] of timeline.shots.entries()) {
    if (sourceIds.has(source.id)) errors.push({ code: 'duplicate_source', message: '素材 id 重复：' + source.id })
    sourceIds.add(source.id)
    const recipe = recipeOfSource(source)
    if (['scene', 'image', 'video'].includes(recipe) && !source.file) {
      errors.push({ code: 'missing_source_file', message: '素材 ' + source.id + ' 缺少 file' })
    }
  }

  const trackIds = new Set()
  const clipIds = new Set()
  const mainTracks = timeline.tracks.filter((track) => track.role === 'main')
  if (mainTracks.length !== 1) errors.push({ code: 'main_track_count', message: '必须恰好有一条主镜头轨，当前 ' + mainTracks.length + ' 条' })
  if (timeline.tracks[0]?.role !== 'main') errors.push({ code: 'main_track_order', message: '主镜头轨必须是 tracks[0]' })

  for (const track of timeline.tracks) {
    if (trackIds.has(track.id)) errors.push({ code: 'duplicate_track', message: '轨道 id 重复：' + track.id })
    trackIds.add(track.id)
    if (track.kind !== 'video') warnings.push({ code: 'unsupported_track_kind', message: '轨道 ' + track.id + ' 当前只有视频语义' })
    for (const clip of track.clips) {
      if (clipIds.has(clip.id)) errors.push({ code: 'duplicate_clip', message: '片段 id 重复：' + clip.id })
      clipIds.add(clip.id)
      const source = timeline.shots.find((item) => item.id === clip.shotId)
      if (!source) {
        errors.push({ code: 'missing_clip_source', message: '片段 ' + clip.id + ' 引用了不存在的素材 ' + clip.shotId })
        continue
      }
      if (clip.startFrame < 0) errors.push({ code: 'negative_clip_start', message: '片段 ' + clip.id + ' 起点为负' })
      if (clipEnd(clip) > timeline.durationInFrames) {
        errors.push({ code: 'clip_out_of_range', message: '片段 ' + clip.id + ' 超出片长' })
      }
      if (!Number.isFinite(sourceDurationOf(source)) || sourceDurationOf(source) < 1) {
        errors.push({ code: 'invalid_source_duration', message: '素材 ' + source.id + ' 的时长无效' })
      }
      if (recipeOfSource(source) === 'video' && clip.durationFrames > maxClipDurationFor(source, clip.inOffset, clip.speed)) {
        errors.push({ code: 'video_clip_too_long', message: '视频片段 ' + clip.id + ' 超出素材剩余时长' })
      }
    }
  }

  const sceneIds = new Set()
  for (const [index, scene] of (timeline.scenes || []).entries()) {
    if (sceneIds.has(scene.id)) errors.push({ code: 'duplicate_scene', message: 'Scene id 重复：' + scene.id })
    sceneIds.add(scene.id)
    if (scene.startFrame < 0 || scene.endFrame <= scene.startFrame || scene.endFrame > timeline.durationInFrames) {
      errors.push({ code: 'invalid_scene_range', message: 'Scene ' + scene.id + ' 的时间范围无效' })
    }
    for (const clipId of scene.clipIds || []) {
      if (!clipIds.has(clipId)) errors.push({ code: 'missing_scene_clip', message: 'Scene ' + scene.id + ' 引用了不存在的片段 ' + clipId })
    }
    if (scene.sourceCardId && !timeline.shots.some((source) => source.cardId === scene.sourceCardId || source.id === scene.sourceCardId)) {
      warnings.push({ code: 'missing_scene_card', message: 'Scene ' + scene.id + ' 的镜头卡来源不在工程素材里：' + scene.sourceCardId })
    }
  }
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (clip.sceneId && !sceneIds.has(clip.sceneId)) {
        errors.push({ code: 'missing_clip_scene', message: '片段 ' + clip.id + ' 引用了不存在的 Scene ' + clip.sceneId })
      }
      if (clip.elementKeyframes) {
        const source = timeline.shots.find((item) => item.id === clip.shotId)
        const elementIds = new Set(animationElements(source).map((item) => item.id))
        for (const elementId of Object.keys(clip.elementKeyframes)) {
          if (!elementIds.has(elementId)) {
            errors.push({ code: 'missing_clip_element', message: '片段 ' + clip.id + ' 引用了不存在的元素 ' + elementId })
          }
          if (!Array.isArray(clip.elementKeyframes[elementId]) || !clip.elementKeyframes[elementId].length) {
            errors.push({ code: 'empty_element_keyframes', message: '片段 ' + clip.id + ' 的元素 ' + elementId + ' 没有关键帧' })
          }
        }
      }
    }
  }

  const audioIds = new Set()
  for (const cue of timeline.audio || []) {
    if (audioIds.has(cue.id)) errors.push({ code: 'duplicate_audio', message: '音频 id 重复：' + cue.id })
    audioIds.add(cue.id)
    if (typeof cue.file !== 'string' || !cue.file) errors.push({ code: 'missing_audio_file', message: '音频 ' + cue.id + ' 缺少 file' })
    if (!Number.isFinite(Number(cue.from)) || Number(cue.from) < 0) errors.push({ code: 'invalid_audio_start', message: '音频 ' + cue.id + ' 起点无效' })
    if (!Number.isFinite(Number(cue.durationInFrames)) || Number(cue.durationInFrames) < 1) {
      errors.push({ code: 'invalid_audio_duration', message: '音频 ' + cue.id + ' 时长无效' })
    } else if (Number(cue.from) + Number(cue.durationInFrames) > timeline.durationInFrames) {
      warnings.push({ code: 'audio_out_of_range', message: '音频 ' + cue.id + ' 超出片长，导出时会被裁掉' })
    }
  }

  const subtitles = Array.isArray(timeline.subtitles) ? timeline.subtitles : []
  let previousEnd = -1
  const subtitleIds = new Set()
  for (const [index, row] of subtitles.entries()) {
    const start = Number(row?.startFrame)
    const end = Number(row?.endFrame)
    if (subtitleIds.has(row?.id)) errors.push({ code: 'duplicate_subtitle', message: '字幕 id 重复：' + row.id })
    subtitleIds.add(row?.id)
    if (!String(row?.text || '').trim()) errors.push({ code: 'empty_subtitle', message: '字幕第 ' + (index + 1) + ' 条没有文字' })
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > timeline.durationInFrames) {
      errors.push({ code: 'invalid_subtitle', message: '字幕第 ' + (index + 1) + ' 条时间范围无效' })
      continue
    }
    for (const word of row.words || []) {
      if (word.offsetFrames < 0 || word.durationFrames < 1 || word.offsetFrames + word.durationFrames > end - start) {
        errors.push({ code: 'invalid_subtitle_word', message: '字幕 ' + row.id + ' 的词时间戳超出字幕范围' })
        break
      }
    }
    if (start < previousEnd) warnings.push({ code: 'subtitle_overlap', message: '字幕第 ' + (index + 1) + ' 条与前一条重叠' })
    previousEnd = Math.max(previousEnd, end)
  }

  for (const transition of transitionRowsOf(timeline)) {
    if (transition.problem) warnings.push({ code: 'inactive_transition', transitionId: transition.id,
      message: '转场 ' + transition.id + ' 暂停应用：' + transition.problem })
  }
  if (!mainClipsOf(timeline).length) warnings.push({ code: 'empty_main_track', message: '主镜头轨还没有片段' })
  return { errors, warnings }
}

function sourceElementSummary(source) {
  const targets = animationElements(source)
  return targets.length ? { elementIds: targets.map((element) => element.id) } : {}
}

function graphicSummary(graphic) {
  if (graphic.preset === 'code') return codeSummary(graphic)
  if (graphic.preset === 'three' && graphic.model === 'glb') {
    const { glb, ...options } = graphic
    return { ...options, geometry: glbSummary(glb) }
  }
  if (graphic.preset === 'html') {
    const { scene, ...options } = graphic
    return { ...options, width: scene.width, height: scene.height, duration: scene.duration,
      ...(scene.motion && { tweenCount: scene.motion.length }) }
  }
  if (graphic.preset !== 'lottie') return graphic
  const { animation, ...options } = graphic
  return { ...options, width: animation.w, height: animation.h, fps: animation.fr, layers: animation.layers.length,
    editable: lottieSummary(animation) }
}

/** 给 AI 和诊断接口用的轻量时间线视图，不把整份 timeline 塞回上下文。 */
export function summarizeTimeline(input) {
  const timeline = normalizeTimeline(input)
  const sources = new Map(timeline.shots.map((source) => [source.id, source]))
  const groups = new Map()
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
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
  }
  return {
    width: timeline.width,
    height: timeline.height,
    fps: timeline.fps,
    durationFrames: timeline.durationInFrames,
    durationSeconds: Math.round((timeline.durationInFrames / timeline.fps) * 1000) / 1000,
    trackCount: timeline.tracks.length,
    clipCount: timeline.tracks.reduce((sum, track) => sum + track.clips.length, 0),
    sourceCount: timeline.shots.length,
    audioCount: Array.isArray(timeline.audio) ? timeline.audio.length : 0,
    subtitleCount: Array.isArray(timeline.subtitles) ? timeline.subtitles.length : 0,
    sceneCount: Array.isArray(timeline.scenes) ? timeline.scenes.length : 0,
    placeholderCount: timeline.placeholders?.length || 0,
    transitionCount: timeline.transitions?.length || 0,
    styleSlug: timeline.style?.slug || '',
    tracks: timeline.tracks.map((track) => ({
      id: track.id,
      name: track.name,
      role: track.role,
      locked: track.locked === true,
      clips: track.clips.map((clip) => {
        const source = sources.get(clip.shotId)
        return {
          id: clip.id,
          shotId: clip.shotId,
          label: source?.name || source?.label || source?.file || clip.shotId,
          startFrame: clip.startFrame,
          endFrame: clipEnd(clip),
          durationFrames: clip.durationFrames,
          inOffset: clip.inOffset,
          ...(clip.speed ? { speed: clip.speed } : {}),
          opacity: clip.opacity,
          ...(clip.transform ? { transform: clip.transform } : {}),
          ...(clip.appearance ? { appearance: clip.appearance } : {}),
          ...(clip.parameters ? { parameters: clip.parameters } : {}),
          ...(Array.isArray(clip.keyframes) && clip.keyframes.length ? { keyframes: clip.keyframes } : {}),
          ...(clip.groupId ? { groupId: clip.groupId } : {}),
          ...(clip.sceneId ? { sceneId: clip.sceneId } : {}),
          ...(clip.styleSlug ? { styleSlug: clip.styleSlug } : {}),
          ...(clip.style ? { style: clip.style } : {}),
          ...(clip.elementKeyframes && Object.keys(clip.elementKeyframes).length
            ? { elementKeyframeIds: Object.keys(clip.elementKeyframes) }
            : {}),
        }
      }),
    })),
    groups: [...groups.values()],
    transitions: transitionRowsOf(timeline),
    sources: timeline.shots.map((source) => ({
      id: source.id,
      label: source.name || source.label || source.file || source.id,
      recipeId: recipeOfSource(source),
      ...(source.generator ? { generator: source.generator } : {}),
      ...(source.recipeId === 'sequence' ? { sequence: source.sequence } : {}),
      ...(source.recipeId === 'graphic' ? { graphic: graphicSummary(source.graphic) } : {}),
      file: source.file || '',
      sourceDurationFrames: sourceDurationOf(source),
      ...sourceElementSummary(source),
    })),
    scenes: (timeline.scenes || []).map((scene) => ({
      id: scene.id,
      name: scene.name,
      purpose: scene.purpose,
      styleSlug: scene.styleSlug || '',
      sourceCardId: scene.sourceCardId || '',
      startFrame: scene.startFrame,
      endFrame: scene.endFrame,
      clipIds: scene.clipIds,
    })),
    subtitles: (timeline.subtitles || []).map((row) => ({
      id: row.id,
      startFrame: row.startFrame,
      endFrame: row.endFrame,
      text: row.text,
      shotId: row.shot || '',
      sceneId: row.sceneId || '',
      audioCueId: row.audioCueId || '',
      wordCount: Array.isArray(row.words) ? row.words.length : 0,
    })),
    audio: (timeline.audio || []).map((cue) => ({
      id: cue.id,
      role: cue.role,
      file: cue.file,
      from: cue.from,
      durationInFrames: cue.durationInFrames,
      gainDb: cue.gainDb,
      fadeIn: cue.fadeIn,
      fadeOut: cue.fadeOut,
      trimStart: cue.trimStart,
      loop: cue.loop === true,
      duck: cue.duck === true,
    })),
  }
}

/** 写盘前去掉派生字段，并返回规范化后的纯数据。 */
export function commandTimelineData(timeline) {
  return serializeTimeline(timeline)
}

/** 只用于错误信息：带操作序号的路径。 */
export function commandCatalog() {
  return TIMELINE_COMMANDS.slice()
}
