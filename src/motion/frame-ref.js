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

export const FRAME_REF_VERSION = 1

const EASINGS = new Set(['linear', 'step', 'easeIn', 'easeOut', 'easeInOut'])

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
  return typeof ref?.revision === 'string' && ref.revision === currentRevision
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

function findCue(timeline, cueId) {
  return (timeline?.subtitles || []).find((row) =>
    row?.id === cueId || row?.cueId === cueId || row?.audioCueId === cueId) || null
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

  let shot = null
  let cue = null
  if (ref.elementId) {
    shot = findShot(context.timeline, clip.shotId)
    const elements = Array.isArray(shot?.elements) ? shot.elements : []
    if (!elements.some((element) => element?.id === ref.elementId)) {
      throw new FrameRefNotFoundError(
        'FRAME_REF_ELEMENT_NOT_IN_CLIP',
        'elementId=' + ref.elementId + ' 不属于 clip=' + ref.clipId + ' 的 shot=' + clip.shotId,
        { clipId: ref.clipId, elementId: ref.elementId, shotId: clip.shotId },
      )
    }
  }
  if (ref.cueId) {
    cue = findCue(context.timeline, ref.cueId)
    if (!cue) {
      throw new FrameRefNotFoundError(
        'FRAME_REF_CUE_NOT_FOUND',
        'cueId=' + ref.cueId + ' 不在当前工程字幕/口播轨上',
        { cueId: ref.cueId },
      )
    }
    const start = Number(cue.startFrame)
    const end = Number(cue.endFrame)
    if (Number.isFinite(start) && Number.isFinite(end)
      && (ref.globalFrame < start || ref.globalFrame >= end)) {
      throw new FrameRefError(
        'FRAME_REF_CUE_OUT_OF_RANGE',
        'globalFrame=' + ref.globalFrame + ' 不在 cue=' + ref.cueId + ' 的 [' + start + ', ' + end + ') 范围内',
      )
    }
  }

  return Object.freeze({
    ref,
    track,
    clip,
    ...(shot ? { shot } : {}),
    ...(cue ? { cue } : {}),
  })
}

/** 单次定点查询：ids 锁定 clip，range 是 globalFrame 所在的 1 帧窗口。 */
export function toQueryArgs(ref, select = 'clips') {
  const canonical = normalizeFrameRef(ref)
  const name = nonEmptyString(select, 'select')
  return Object.freeze({
    select: name,
    ids: Object.freeze([canonical.clipId]),
    range: Object.freeze({ startFrame: canonical.globalFrame, endFrame: canonical.globalFrame + 1 }),
  })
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
  const property = nonEmptyString(patch.property, 'property')
  if (patch.value === undefined) {
    throw new FrameRefError('FRAME_REF_NO_VALUE', 'toKeyframeOperation 需要 patch.value')
  }
  const easing = patch.easing === undefined ? undefined : nonEmptyString(patch.easing, 'easing')
  if (easing && !EASINGS.has(easing)) {
    throw new FrameRefError('FRAME_REF_BAD_EASING', 'easing 必须是 linear/step/easeIn/easeOut/easeInOut')
  }
  const replaceAll = options?.replaceAll === true
  const existing = Array.isArray(options?.keyframes) ? options.keyframes : null
  if (!existing && !replaceAll) {
    throw new FrameRefError(
      'FRAME_REF_NO_EXISTING',
      '缺少 options.keyframes：set_element_keyframes 会替换整组关键帧，请传现有数组或显式 replaceAll:true',
    )
  }
  const keyframes = replaceAll ? [] : existing.map((row) => ({ ...row }))
  const index = keyframes.findIndex((row) => row?.property === property && row?.frame === target.frame)
  const mergedEasing = easing ?? (index >= 0 ? keyframes[index]?.easing : undefined)
  const keyframe = Object.freeze({
    frame: target.frame,
    property,
    value: patch.value,
    ...(mergedEasing ? { easing: mergedEasing } : {}),
  })
  if (index >= 0) keyframes[index] = { ...keyframe }
  else keyframes.push({ ...keyframe })
  return Object.freeze({
    op: 'set_element_keyframes',
    clipId: target.clipId,
    elementId: target.elementId,
    keyframes: Object.freeze(keyframes),
  })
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
