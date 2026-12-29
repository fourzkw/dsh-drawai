// 帧级锚点 frameRef：把工作台「点某一帧」变成可回灌给 motion_edit 的稳定坐标。
//
// 为什么单独做纯逻辑模块：
//   - 工作台（浏览器）和宿主（node）必须共用同一套口径，不能各算一遍；
//   - 锚点要跨对话传递，必须能离线校验，不能靠宿主 API 才能判断过期；
//   - revision 沿用 timelineRevision() 的短哈希，必须由锚点自带；currentRevision 只用于比对新鲜度。
//
// 稳定字段（顺序固定，Object.freeze）：
//   projectId, clipId, elementId?, cueId?, globalFrame, localFrame, revision
// globalFrame 是全片整数帧；localFrame = globalFrame - clip.startFrame。
// 本模块只读：不写时间线、不改工程、不渲染。

import { checkCodeKeys } from './code-scene.js'
import { animationElements } from './graphics.js'
import { KEYFRAME_PROPERTIES, isKeyframeEasing, keyframeProperties, normalizeKeyframes, putKeyframe } from './keyframes.js'

export const FRAME_REF_VERSION = 1

export class FrameRefError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'FrameRefError'
    this.code = code
    this.details = details
  }
}

export class FrameRefRevisionError extends FrameRefError {
  constructor(expected, actual) {
    super(
      'FRAME_REF_STALE',
      'frameRef 已过期：锚点 revision=' + expected + '，当前工程 revision=' + actual
        + '；请在剪辑工作台重新点选该帧后再试',
      { expected, actual },
    )
    this.name = 'FrameRefRevisionError'
  }
}

export class FrameRefProjectError extends FrameRefError {
  constructor(refProjectId, contextProjectId) {
    super(
      'FRAME_REF_WRONG_PROJECT',
      'frameRef 属于 projectId=' + refProjectId + '，当前画布持久 ID=' + contextProjectId
        + '；clipId / revision 相同也不代表同一画布，请重新点选该帧',
      { refProjectId, contextProjectId },
    )
    this.name = 'FrameRefProjectError'
  }
}

export class FrameRefNotFoundError extends FrameRefError {
  constructor(code, message, details) {
    super(code, message, details)
    this.name = 'FrameRefNotFoundError'
  }
}

function nonEmptyString(value, label) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) throw new FrameRefError('FRAME_REF_MISSING_FIELD', 'frameRef.' + label + ' 必须是非空字符串')
  return text
}

function nonNegativeInteger(value, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new FrameRefError('FRAME_REF_BAD_FRAME', 'frameRef.' + label + ' 必须是非负整数帧')
  }
  return value
}

function positiveInteger(value, label) {
  const result = nonNegativeInteger(value, label)
  if (result < 1) throw new FrameRefError('FRAME_REF_BAD_FRAME', 'frameRef.' + label + ' 必须大于 0')
  return result
}

function optionalString(value, label) {
  if (value === undefined || value === null) return undefined
  return nonEmptyString(value, label)
}

/**
 * 规范化锚点。options.clip 给出时可推导 localFrame 并做片段范围一致性校验。
 * revision 只认 input.revision；options.currentRevision 不参与规范化，只在 assertFresh 里比对。
 */
export function normalizeFrameRef(input, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new FrameRefError('FRAME_REF_BAD_INPUT', 'frameRef 必须是对象')
  }
  const projectId = nonEmptyString(input.projectId, 'projectId')
  const clipId = nonEmptyString(input.clipId, 'clipId')
  const globalFrame = nonNegativeInteger(input.globalFrame, 'globalFrame')
  const revision = nonEmptyString(input.revision, 'revision')
  const elementId = optionalString(input.elementId, 'elementId')
  const cueId = optionalString(input.cueId, 'cueId')

  let localFrame
  if (input.localFrame === undefined || input.localFrame === null) {
    if (!options.clip) {
      throw new FrameRefError('FRAME_REF_MISSING_FIELD', 'frameRef.localFrame 缺失；请提供 localFrame 或 options.clip')
    }
    const startFrame = nonNegativeInteger(options.clip.startFrame, 'clip.startFrame')
    localFrame = globalFrame - startFrame
    if (localFrame < 0) {
      throw new FrameRefError('FRAME_REF_BAD_FRAME', 'globalFrame 早于片段起点，无法换算 localFrame')
    }
  } else {
    localFrame = nonNegativeInteger(input.localFrame, 'localFrame')
  }

  if (options.clip) {
    if (options.clip.id != null && options.clip.id !== clipId)
      throw new FrameRefError('FRAME_REF_CLIP_MISMATCH', 'frameRef.clipId 与提供的片段不一致')
    const startFrame = nonNegativeInteger(options.clip.startFrame, 'clip.startFrame')
    const durationFrames = positiveInteger(options.clip.durationFrames, 'clip.durationFrames')
    if (globalFrame < startFrame || globalFrame >= startFrame + durationFrames) {
      throw new FrameRefError(
        'FRAME_REF_OUT_OF_CLIP',
        'globalFrame=' + globalFrame + ' 不在 clip=' + clipId + ' 的 [' + startFrame + ', '
          + (startFrame + durationFrames) + ') 范围内',
      )
    }
    if (localFrame !== globalFrame - startFrame) {
      throw new FrameRefError(
        'FRAME_REF_LOCAL_MISMATCH',
        'localFrame=' + localFrame + ' 与 globalFrame-clip.startFrame=' + (globalFrame - startFrame) + ' 不一致',
      )
    }
  }

  return Object.freeze({
    projectId,
    clipId,
    ...(elementId ? { elementId } : {}),
    ...(cueId ? { cueId } : {}),
    globalFrame,
    localFrame,
    revision,
  })
}

/** revision 一致性判断；currentRevision 缺失视为无效输入，不静默放行。 */
export function assertFresh(ref, currentRevision) {
  const expected = nonEmptyString(ref?.revision, 'revision')
  const actual = nonEmptyString(currentRevision, 'currentRevision')
  if (expected !== actual) throw new FrameRefRevisionError(expected, actual)
  return true
}

export function isFresh(ref, currentRevision) {
  return typeof ref?.revision === 'string' && !!ref.revision.trim() &&
    typeof currentRevision === 'string' && ref.revision.trim() === currentRevision.trim()
}

function findClipContext(timeline, clipId) {
  for (const track of timeline?.tracks || []) {
    for (const clip of track.clips || []) {
      if (clip?.id === clipId) return { track, clip }
    }
  }
  return null
}

function findShot(timeline, shotId) {
  return (timeline?.shots || []).find((shot) => shot?.id === shotId) || null
}

function findCue(timeline, clip, { cueId, globalFrame }) {
  const rows = timeline.subtitles || []
  // 字幕 ID 最精确。一条旁白可以关联多段字幕，不能直接取第一条。
  const exact = rows.find(row => row.id === cueId)
  const matches = exact ? [exact] : rows.filter(row => row.cueId === cueId || row.audioCueId === cueId)
  if (!matches.length)
    throw new FrameRefNotFoundError('FRAME_REF_CUE_NOT_FOUND', '找不到字幕或关联的口播：' + cueId, { cueId })
  const active = matches.filter(row => {
    const start = row.startFrame ?? row.from, end = row.endFrame ?? row.to
    return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= globalFrame && globalFrame < end
  })
  if (!active.length)
    throw new FrameRefError('FRAME_REF_CUE_OUT_OF_RANGE', '第 ' + globalFrame + ' 帧不在字幕时段内：' + cueId)
  const related = active.filter(row => !(row.shot || row.shotId) || (row.shot || row.shotId) === clip.shotId)
  if (!related.length)
    throw new FrameRefError('FRAME_REF_CUE_NOT_IN_CLIP', '字幕不属于当前片段的镜头：' + cueId)
  if (related.length > 1)
    throw new FrameRefError('FRAME_REF_AMBIGUOUS_CUE', '同一帧有多条字幕，请指定字幕 ID：' + cueId)
  return related[0]
}

/** 仅工作台创建新锚点时用当前工程补全坐标。外部传来的锚点须直接 validateFrameRef。 */
export function createFrameRef(input, context = {}) {
  const { clipId, globalFrame, elementId, cueId } = input || {}
  const clip = findClipContext(context.timeline, nonEmptyString(clipId, 'clipId'))?.clip
  if (!clip) throw new FrameRefNotFoundError('FRAME_REF_CLIP_NOT_FOUND', '请选择当前帧的片段', { clipId })
  const ref = normalizeFrameRef({
    projectId: input.projectId ?? context.projectId,
    clipId, elementId, cueId, globalFrame, localFrame: input.localFrame,
    revision: input.revision ?? context.currentRevision,
  }, { clip })
  return validateFrameRef(ref, context).ref
}

/**
 * 全量校验：必须提供 context.projectId（当前画布持久 ID）与 timeline；
 * revision 过期优先拒绝，随后比对 projectId，再查 clip、帧范围、element、cue。
 * currentRevision 只经 assertFresh 比对，不会补进锚点。
 */
export function validateFrameRef(input, context = {}) {
  if (!context.timeline || typeof context.timeline !== 'object') {
    throw new FrameRefError('FRAME_REF_TIMELINE_REQUIRED', '校验 frameRef 需要 context.timeline')
  }
  if (!('projectId' in context) || context.projectId === undefined || context.projectId === null) {
    throw new FrameRefError('FRAME_REF_MISSING_CONTEXT', '校验 frameRef 需要 context.projectId（当前画布持久 ID）')
  }
  const contextProjectId = nonEmptyString(context.projectId, 'projectId')
  const ref = normalizeFrameRef(input, { clip: context.clip })
  const revision = context.currentRevision
    ?? (typeof context.revisionOf === 'function' ? context.revisionOf(context.timeline) : undefined)
  assertFresh(ref, revision)
  if (ref.projectId !== contextProjectId) throw new FrameRefProjectError(ref.projectId, contextProjectId)

  const hit = findClipContext(context.timeline, ref.clipId)
  if (!hit) {
    throw new FrameRefNotFoundError(
      'FRAME_REF_CLIP_NOT_FOUND',
      'clipId=' + ref.clipId + ' 不在当前工程的任何轨道上；请重新点选该帧',
      { clipId: ref.clipId },
    )
  }
  const { track, clip } = hit
  normalizeFrameRef(ref, { clip }) // 复用片段范围 / localFrame 一致性校验

  if (context.timeline.durationInFrames != null && ref.globalFrame >= context.timeline.durationInFrames)
    throw new FrameRefError('FRAME_REF_OUT_OF_TIMELINE', '锚点超出工程时长')
  const shot = findShot(context.timeline, clip.shotId)
  if (!shot) throw new FrameRefNotFoundError('FRAME_REF_SHOT_NOT_FOUND', '片段来源不存在：' + clip.shotId)
  if (ref.elementId) {
    if (!animationElements(shot).some(element => element.id === ref.elementId)) {
      throw new FrameRefNotFoundError(
        'FRAME_REF_ELEMENT_NOT_IN_CLIP',
        'elementId=' + ref.elementId + ' 不属于 clip=' + ref.clipId + ' 的 shot=' + clip.shotId,
        { clipId: ref.clipId, elementId: ref.elementId, shotId: clip.shotId },
      )
    }
  }
  return Object.freeze({
    ref, track, clip, shot,
    ...(ref.cueId && { cue: findCue(context.timeline, clip, ref) }),
  })
}

// 各查询的 ids 并非都表示片段。单帧窗口只约束时间，仍需区分同名图层及重叠片段。
function queryFor({ ref, track, shot, cue }, select) {
  const name = nonEmptyString(select, 'select')
  let id, scope
  switch (name) {
    case 'clips': id = ref.clipId; break
    case 'assets': id = shot?.id; break
    case 'tracks': id = track?.id; break
    case 'elements':
      id = ref.elementId
      scope = { elementId: id, ...(shot && { assetId: shot.id, clipId: ref.clipId }) }
      break
    case 'keyframes':
      id = ref.clipId
      scope = { clipId: ref.clipId, ...(ref.elementId && { elementId: ref.elementId }) }
      break
    case 'subtitles': id = cue ? cue.id : ref.cueId; break
    case 'audio': id = cue ? cue.audioCueId : ref.cueId; break
    default: throw new FrameRefError('FRAME_REF_BAD_SELECT', '不支持的帧锚点查询：' + name)
  }
  if (!id) throw new FrameRefError('FRAME_REF_NO_TARGET', '锚点缺少对应的查询目标：' + name)
  return Object.freeze({
    select: name, ...scope,
    ids: Object.freeze([id]),
    range: Object.freeze({ startFrame: ref.globalFrame, endFrame: ref.globalFrame + 1 }),
  })
}

export function toQueryArgs(ref, select = 'clips') {
  return queryFor({ ref: normalizeFrameRef(ref) }, select)
}

export function frameRefQuery(validated, select = 'clips') {
  return queryFor(validated, select)
}

/** motion_edit apply 用的定点参数：关键帧是片段局部帧，别把全局帧写进去。 */
export function toEditTarget(ref) {
  const canonical = normalizeFrameRef(ref)
  return Object.freeze({
    clipId: canonical.clipId,
    frame: canonical.localFrame,
    globalFrame: canonical.globalFrame,
    ...(canonical.elementId ? { elementId: canonical.elementId } : {}),
    ...(canonical.cueId ? { cueId: canonical.cueId } : {}),
    revision: canonical.revision,
  })
}

/**
 * 生成 set_element_keyframes 操作。命令层会替换该元素的整组关键帧，
 * 所以默认按 (property, localFrame) 合并进 options.keyframes 并传回完整数组；
 * 只有显式 replaceAll:true 才允许整组替换，缺现有数组则拒绝，避免静默丢动画。
 */
export function toKeyframeOperation(ref, patch = {}, options = {}) {
  const target = toEditTarget(ref)
  if (!target.elementId) {
    throw new FrameRefError('FRAME_REF_NO_ELEMENT', '锚点没有 elementId，不能生成元素关键帧操作')
  }
  const replaceAll = options?.replaceAll === true
  const existing = Array.isArray(options?.keyframes) ? options.keyframes : null
  if (!existing && !replaceAll) {
    throw new FrameRefError(
      'FRAME_REF_NO_EXISTING',
      '缺少 options.keyframes：set_element_keyframes 会替换整组关键帧，请传现有数组或显式 replaceAll:true',
    )
  }
  return mergeKeyframe(target, patch, replaceAll ? [] : existing)
}

function mergeKeyframe({ clipId, elementId, frame }, patch, existing, graphic) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
      Object.keys(patch).some(k => !['property', 'value', 'easing'].includes(k)))
    throw new FrameRefError('FRAME_REF_BAD_PATCH', '帧锚点修改只支持 property、value、easing')
  const property = nonEmptyString(patch.property, 'property')
  const allowed = elementId ? KEYFRAME_PROPERTIES : keyframeProperties(graphic)
  if (!allowed.includes(property)) throw new FrameRefError('FRAME_REF_BAD_PROPERTY', '此目标不支持关键帧属性：' + property)
  if (patch.value === undefined) throw new FrameRefError('FRAME_REF_NO_VALUE', '帧锚点修改需要 patch.value')
  if (!Number.isFinite(patch.value) || (property === 'opacity' && (patch.value < 0 || patch.value > 1)))
    throw new FrameRefError('FRAME_REF_BAD_VALUE', '关键帧需要有限数值，透明度范围为 0 到 1')
  const easing = patch.easing === undefined ? undefined : nonEmptyString(patch.easing, 'easing')
  if (easing && !isKeyframeEasing(easing)) throw new FrameRefError('FRAME_REF_BAD_EASING', '不支持的缓动：' + easing)
  // 与工作台编辑器共用曲线切分逻辑。只有显式更换缓动时才重置该段旧的插值区间。
  const rows = putKeyframe(existing, property, frame, patch.value)
  const point = rows.find(row => row.property === property && row.frame === frame)
  if (easing && easing !== point.easing) {
    point.easing = easing
    delete point.easingRange
    delete point.springBasis
  }
  const keyframes = normalizeKeyframes(rows, allowed)
  if (!elementId) checkCodeKeys(graphic, keyframes)
  return Object.freeze({
    op: elementId ? 'set_element_keyframes' : 'set_keyframes',
    clipId, ...(elementId && { elementId }), keyframes: Object.freeze(keyframes),
  })
}

/** 宿主从已校验片段读当前关键帧，外部 patch 不能指定目标或替换整组动画。 */
export function frameRefOperation({ ref, clip, shot }, patch) {
  const target = toEditTarget(ref)
  if (target.elementId) {
    const groups = clip.elementKeyframes || {}
    const keyframes = Object.hasOwn(groups, target.elementId) ? groups[target.elementId] : []
    return mergeKeyframe(target, patch, keyframes)
  }
  return mergeKeyframe(target, patch, clip.keyframes || [], shot.recipeId === 'graphic' ? shot.graphic : null)
}

/** 稳定序列化 / 反序列化：字段顺序固定，可直接粘进对话来回传递。 */
export function serializeFrameRef(ref) {
  return JSON.stringify(normalizeFrameRef(ref))
}

export function parseFrameRef(text) {
  let data
  try {
    data = JSON.parse(nonEmptyString(text, 'text'))
  } catch (error) {
    if (error instanceof FrameRefError) throw error
    throw new FrameRefError('FRAME_REF_BAD_JSON', 'frameRef 不是合法 JSON 文本')
  }
  return normalizeFrameRef(data)
}
