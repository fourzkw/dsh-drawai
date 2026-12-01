import { KEYFRAME_EASINGS } from './keyframes.js'
import { clipRangeOf } from './timeline-time.js'

export const TRANSITION_TYPES = Object.freeze(['crossfade', 'wipe', 'color_morph', 'shared_element'])
export const WIPE_DIRECTIONS = Object.freeze(['left', 'right', 'up', 'down'])
const EDITABLE_FIELDS = ['fromClipId', 'toClipId', 'type', 'durationFrames', 'easing', 'direction', 'elements']

function requiredId(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label + ' 需要非空 ID')
  return value.trim()
}

function normalizeTransition(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('转场必须是对象')
  const { type, durationFrames, easing = 'linear', direction = 'left' } = row
  if (!TRANSITION_TYPES.includes(type)) throw new Error('不支持的转场类型：' + type)
  if (!Number.isInteger(durationFrames) || durationFrames < 2) throw new Error('转场 durationFrames 必须是不小于 2 的整数')
  if (!KEYFRAME_EASINGS.includes(easing)) throw new Error('不支持的转场缓动：' + easing)
  const result = {
    id: requiredId(row.id, '转场'),
    fromClipId: requiredId(row.fromClipId, 'fromClipId'),
    toClipId: requiredId(row.toClipId, 'toClipId'),
    type, durationFrames, easing,
  }
  if (type === 'wipe') {
    if (!WIPE_DIRECTIONS.includes(direction)) throw new Error('不支持的遮罩方向：' + direction)
    result.direction = direction
  }
  if (type === 'shared_element') {
    if (!Array.isArray(row.elements) || !row.elements.length) throw new Error('共享元素转场需要 elements 元素配对')
    result.elements = row.elements.map((item) => ({
      fromElementId: requiredId(item?.fromElementId, 'fromElementId'),
      toElementId: requiredId(item?.toElementId, 'toElementId'),
    }))
    for (const key of ['fromElementId', 'toElementId']) {
      if (new Set(result.elements.map((item) => item[key])).size !== result.elements.length) {
        throw new Error('共享元素转场的配对不能重复使用同一个元素')
      }
    }
  }
  return result
}

export function normalizeTransitions(raw, timeline) {
  if (!Array.isArray(raw)) throw new Error('transitions 必须是数组')
  const mainIds = new Set(timeline.tracks[0].clips.map((clip) => clip.id))
  const ids = new Set()
  const cuts = new Set()
  return raw.map(normalizeTransition).filter((transition) => {
    const { id, fromClipId, toClipId } = transition
    if (!mainIds.has(fromClipId) || !mainIds.has(toClipId)) return false
    const cut = JSON.stringify([fromClipId, toClipId])
    if (ids.has(id)) throw new Error('转场 ID 重复：' + id)
    if (cuts.has(cut)) throw new Error('同一切点只能有一个转场：' + fromClipId + ' → ' + toClipId)
    ids.add(id)
    cuts.add(cut)
    return true
  })
}

export function sharedElementBounds(source, elementId) {
  if (source?.recipeId !== 'image' || !/\.svg$/i.test(source.file)) return null
  const bounds = (Array.isArray(source.elements) ? source.elements : []).find((element) => element.id === elementId)?.bounds
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
    || bounds.width <= 0 || bounds.height <= 0) return null
  return bounds
}

/** 半开区间以原切点为中心，奇数时长多出的 1 帧在右侧。 */
export function transitionWindow(from, to, durationFrames) {
  if (!from || !to || clipRangeOf(from).endFrame !== to.startFrame) return null
  const cutFrame = to.startFrame
  const startFrame = cutFrame - Math.floor(durationFrames / 2)
  const endFrame = startFrame + durationFrames
  if (startFrame < from.startFrame || endFrame > clipRangeOf(to).endFrame) return null
  return { startFrame, cutFrame, endFrame }
}

/** 保留移动或裁剪后暂不可用的设置，过渡窗口从当前主轨重新推导。 */
export function transitionRowsOf(timeline) {
  const transitions = timeline.transitions || []
  if (!transitions.length) return []
  const main = timeline.tracks[0]
  const indexes = new Map(main.clips.map((clip, index) => [clip.id, index]))
  const sources = new Map(timeline.shots.map((source) => [source.id, source]))
  const rows = transitions.map((transition) => {
    const fromIndex = indexes.get(transition.fromClipId)
    const from = main.clips[fromIndex]
    const to = main.clips[indexes.get(transition.toClipId)]
    const cutFrame = from && to ? clipRangeOf(from).endFrame : null
    if (main.kind !== 'video' || !from || !to || main.clips[fromIndex + 1] !== to || cutFrame !== to.startFrame) {
      return { ...transition, cutFrame, problem: '两段主轨片段必须相邻且首尾相接' }
    }
    const window = transitionWindow(from, to, transition.durationFrames)
    if (!window) return { ...transition, cutFrame, problem: '转场时长超出切点两侧片段的范围' }
    if (transition.type === 'shared_element' && transition.elements.some((pair) => (
      !sharedElementBounds(sources.get(from.shotId), pair.fromElementId)
      || !sharedElementBounds(sources.get(to.shotId), pair.toElementId)
    ))) {
      return { ...transition, ...window, problem: '两侧必须是登记了对应元素及其边界的 SVG 素材' }
    }
    return { ...transition, ...window }
  })
  const windows = rows.filter((row) => !row.problem).sort((a, b) => a.startFrame - b.startFrame)
  for (let index = 1; index < windows.length; index += 1) {
    const left = windows[index - 1]
    const right = windows[index]
    if (left.endFrame > right.startFrame) {
      left.problem = right.problem = '相邻转场的渲染区间不能重叠'
    }
  }
  return rows
}

export function changeTransition(timeline, id, patch, edit = false) {
  if (timeline.tracks[0].locked) throw new Error('主镜头轨已锁定，不能修改转场')
  const transitions = timeline.transitions || []
  const current = transitions.find((row) => row.id === id)
  if (edit && !current) throw new Error('找不到转场：' + id)
  if (!edit && current) throw new Error('转场 ID 已存在：' + id)
  if (!Object.keys(patch).length || Object.keys(patch).some((key) => !EDITABLE_FIELDS.includes(key))) {
    throw new Error('转场可修改字段：' + EDITABLE_FIELDS.join('、'))
  }
  const row = normalizeTransition({ ...current, ...patch, id })
  const next = { ...timeline, transitions: current ? transitions.map((item) => item === current ? row : item) : [...transitions, row] }
  const normalized = normalizeTransitions(next.transitions, next)
  if (!normalized.some((item) => item.id === id)) throw new Error('转场两端都必须引用主轨片段')
  const detail = transitionRowsOf(next).find((item) => item.id === id)
  if (detail.problem) throw new Error('转场 ' + id + '：' + detail.problem)
  return { timeline: next, transition: detail }
}

export function deleteTransition(timeline, id) {
  if (timeline.tracks[0].locked) throw new Error('主镜头轨已锁定，不能删除转场')
  if (!timeline.transitions?.some((row) => row.id === id)) throw new Error('找不到转场：' + id)
  return { ...timeline, transitions: timeline.transitions.filter((row) => row.id !== id) }
}

export function moveOutgoingTransitions(timeline, fromClipId, toClipId) {
  for (const transition of timeline.transitions || []) {
    if (transition.fromClipId === fromClipId) transition.fromClipId = toClipId
  }
}
