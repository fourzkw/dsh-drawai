// 元素重叠检测：纯几何，不渲染。
//
// 为什么放在时间线审计里，而不是帧检里：
//   帧检看的是像素，只能证明"这一块糊了"，给不出 elementId，AI 无法定点修；
//   元素边界在画布导入时已经登记在 source.elements 里，逐帧采样就能算出是哪两个元素压住了。
// 坐标系：同一来源的元素共用导出 SVG 的用户坐标，对所有元素是同一个仿射变换，
//   所以"是否相交""交集占较小元素的比例"与画布像素尺寸无关，不需要知道导出图的宽高。
//
// 这不是"所有重叠都报"：卡片上的标签压在底板上是正常设计。
//   text 与 text 叠在一起 —— 字压字，报 error；
//   text 压进其它元素过半 —— 报 warning（多半是标签盖住了图形主体）；
//   非文字元素之间 —— 不报（装饰层叠放是常见手法）。

import { clipKeyframeValue, keyframeValueAt } from './keyframes.js'

export const OVERLAP_MIN_RATIO = 0.12 // 交集占较小元素面积的比例，低于它算擦边
export const OVERLAP_MIN_FRAMES = 2 // 连续采样命中帧数下限，单帧擦边不算问题
export const OVERLAP_DEEP_RATIO = 0.5 // 文字被其它元素盖住的比例，超过才算"埋了"

const SAMPLE_STEP = 6 // 每 6 帧采样一次；30fps 下 0.2s，够抓持续重叠
const MIN_AREA = 24 // 交集面积下限，忽略描边、阴影这类一两个像素级的误报
const MIN_OPACITY = 0.15 // 近乎透明的元素不参与判定

function boundsOf(element) {
  const bounds = element?.bounds
  if (!bounds) return null
  const values = [bounds.x, bounds.y, bounds.width, bounds.height].map(Number)
  if (!values.every(Number.isFinite)) return null
  if (values[2] <= 0 || values[3] <= 0) return null
  return { x: values[0], y: values[1], width: values[2], height: values[3] }
}

function allowsOverlap(element) {
  return element?.allowOverlap === true || element?.keys?.allowOverlap === true || element?.keys?.allowOverlap === 1
}

/** 元素在片段局部帧上的变换；和 structured-svg 的 elementTransform 保持同一套缺省值。 */
function elementState(clip, elementId, frame) {
  const rows = clip?.elementKeyframes && Object.hasOwn(clip.elementKeyframes, elementId)
    ? clip.elementKeyframes[elementId]
    : []
  return {
    x: keyframeValueAt(rows, 'transform.x', frame, 0),
    y: keyframeValueAt(rows, 'transform.y', frame, 0),
    scale: Math.max(0.01, keyframeValueAt(rows, 'transform.scale', frame, 1)),
    rotation: keyframeValueAt(rows, 'transform.rotation', frame, 0),
    opacity: Math.max(0, Math.min(1, keyframeValueAt(rows, 'opacity', frame, 1))),
  }
}

function rectCorners(bounds, state) {
  const centerX = bounds.x + bounds.width / 2 + state.x
  const centerY = bounds.y + bounds.height / 2 + state.y
  const halfWidth = (bounds.width * state.scale) / 2
  const halfHeight = (bounds.height * state.scale) / 2
  const angle = (state.rotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return [
    [-halfWidth, -halfHeight],
    [halfWidth, -halfHeight],
    [halfWidth, halfHeight],
    [-halfWidth, halfHeight],
  ].map(([dx, dy]) => ({
    x: centerX + dx * cos - dy * sin,
    y: centerY + dx * sin + dy * cos,
  }))
}

function polygonArea(points) {
  let sum = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    sum += current.x * next.y - next.x * current.y
  }
  return Math.abs(sum) / 2
}

function signedArea(points) {
  let sum = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    sum += current.x * next.y - next.x * current.y
  }
  return sum / 2
}

/** 保留有向边 p1→p2 左侧的部分（用于凸多边形裁剪）。 */
function clipHalfPlane(points, p1, p2) {
  const side = (point) => (p2.x - p1.x) * (point.y - p1.y) - (p2.y - p1.y) * (point.x - p1.x)
  const output = []
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    const currentSide = side(current)
    const nextSide = side(next)
    if (currentSide >= 0) output.push(current)
    if ((currentSide >= 0) !== (nextSide >= 0)) {
      const delta = currentSide - nextSide
      const t = delta === 0 ? 0 : currentSide / delta
      output.push({ x: current.x + (next.x - current.x) * t, y: current.y + (next.y - current.y) * t })
    }
  }
  return output
}

/** 两个（可旋转）矩形的交集面积：把 A 依次裁到 B 的四条内半平面上。 */
export function intersectionArea(a, b) {
  if (a.length < 3 || b.length < 3) return 0
  const clipRect = signedArea(b) < 0 ? [...b].reverse() : b
  let polygon = a
  for (let index = 0; index < clipRect.length && polygon.length >= 3; index += 1) {
    polygon = clipHalfPlane(polygon, clipRect[index], clipRect[(index + 1) % clipRect.length])
  }
  return polygon.length < 3 ? 0 : polygonArea(polygon)
}

/** 采样帧：关键帧本身 + 每个关键帧的后一帧（缓动的折点）+ 固定步长 + 片段首尾。 */
export function sampleFrames(clip, elements) {
  const duration = Math.max(1, Number(clip.durationFrames) || 1)
  const frames = new Set([0, duration - 1])
  for (let frame = 0; frame < duration; frame += SAMPLE_STEP) frames.add(frame)
  function addKeyframes(rows, property) {
    if (!Array.isArray(rows)) return
    for (const row of rows) {
      if (property && row.property !== property) continue
      const frame = Math.round(Number(row.frame))
      if (!Number.isFinite(frame)) continue
      if (frame >= 0 && frame < duration) frames.add(frame)
      if (frame + 1 >= 0 && frame + 1 < duration) frames.add(frame + 1)
    }
  }
  addKeyframes(clip.keyframes, 'opacity')
  for (const element of elements) addKeyframes(clip.elementKeyframes?.[element.id])
  return [...frames].sort((left, right) => left - right)
}

function elementType(element) {
  const type = String(element?.type || '').toLowerCase()
  return type === 'text' || type === 'image' ? type : 'shape'
}

function formatSeconds(frame, fps) {
  return (Math.max(0, frame) / (Number(fps) > 0 ? Number(fps) : 30)).toFixed(2) + 's'
}

/**
 * 输出可直接并入 auditTimelineQuality 的问题项。
 * 只读：不改时间线，不改元素，返回的 range 是全局帧。
 */
export function inspectElementLayout(timeline) {
  const issues = []
  const clips = []
  const fps = Number(timeline?.fps) > 0 ? Number(timeline.fps) : 30
  const sources = new Map((timeline?.shots || []).map((source) => [source.id, source]))
  for (const track of timeline?.tracks || []) {
    for (const clip of track.clips || []) {
      const source = sources.get(clip.shotId)
      if (track.kind !== 'video') continue
      const candidates = (Array.isArray(source?.elements) ? source.elements : [])
        .filter((element) => !allowsOverlap(element))
        .map((element) => ({ element, bounds: boundsOf(element) }))
      const elements = candidates.filter(({ bounds }) => bounds)
        .map(({ element, bounds }) => ({ id: String(element.id), type: elementType(element), bounds }))
      const canCheck = elements.length >= 2 && elements.some((element) => element.type === 'text')
      clips.push({
        clipId: clip.id,
        status: canCheck ? (elements.length < candidates.length ? 'partial' : 'sampled') : 'unverified',
        boundedElements: elements.length,
        missingBounds: candidates.length - elements.length,
      })
      if (!canCheck) continue
      const frames = sampleFrames(clip, elements)
      const baseOpacity = Number.isFinite(Number(clip.opacity)) ? Number(clip.opacity) : 1
      const latest = new Map()
      const runs = []
      for (const [sampleIndex, frame] of frames.entries()) {
        // 与 ClipPicture 一致，片段的不透明度作用于整个 SVG。
        const clipOpacity = Math.max(0, Math.min(1, clipKeyframeValue(clip, 'opacity', frame, baseOpacity)))
        if (clipOpacity < MIN_OPACITY) continue
        const states = elements.map((element) => {
          const state = elementState(clip, element.id, frame)
          const corners = rectCorners(element.bounds, state)
          return { ...element, state, corners, area: polygonArea(corners) }
        })
        for (let left = 0; left < states.length; left += 1) {
          for (let right = left + 1; right < states.length; right += 1) {
            const a = states[left]
            const b = states[right]
            if (a.state.opacity * clipOpacity < MIN_OPACITY || b.state.opacity * clipOpacity < MIN_OPACITY) continue
            const overlap = intersectionArea(a.corners, b.corners)
            if (overlap < MIN_AREA) continue
            const area = Math.min(a.area, b.area)
            if (area <= 0) continue
            const ratio = overlap / area
            const bothText = a.type === 'text' && b.type === 'text'
            const oneText = (a.type === 'text') !== (b.type === 'text')
            if ((!bothText && !oneText) || ratio < (bothText ? OVERLAP_MIN_RATIO : OVERLAP_DEEP_RATIO)) continue
            const key = left + ':' + right
            let run = latest.get(key)
            if (!run || run.lastSample + 1 !== sampleIndex) {
              const [first, second] = a.id < b.id ? [a, b] : [b, a]
              run = { pair: [first.id, second.id], types: [first.type, second.type], first: frame, frames: 0, ratio: 0 }
              runs.push(run)
              latest.set(key, run)
            }
            run.last = frame
            run.lastSample = sampleIndex
            run.frames += 1
            run.ratio = Math.max(run.ratio, ratio)
          }
        }
      }
      for (const run of runs) {
        if (run.frames < OVERLAP_MIN_FRAMES) continue
        const [firstType, secondType] = run.types
        const bothText = firstType === 'text' && secondType === 'text'
        const startFrame = Math.max(0, Number(clip.startFrame) + run.first)
        const endFrame = Math.max(startFrame + 1, Number(clip.startFrame) + run.last + 1)
        const percent = Math.round(run.ratio * 100)
        issues.push({
          severity: bothText ? 'error' : 'warning',
          code: bothText ? 'element_overlap_text' : 'element_overlap',
          message: '元素 ' + run.pair[0] + '（' + firstType + '）与 ' + run.pair[1] + '（' + secondType + '）重叠 '
            + percent + '%，在工程时间 ' + formatSeconds(startFrame, fps) + '–' + formatSeconds(endFrame, fps) + ' 的连续采样中命中'
            + (bothText ? '——文字压字' : '——标签盖住了图形主体'),
          detector: 'layout',
          objectType: 'clip',
          objectId: clip.id,
          clipId: clip.id,
          ...(clip.sceneId ? { sceneId: clip.sceneId } : {}),
          trackId: track.id,
          elementId: run.pair[0],
          elementIds: run.pair,
          range: { startFrame, endFrame },
          evidence: {
            elementIds: run.pair,
            elementTypes: run.types,
            overlapRatio: Number(run.ratio.toFixed(3)),
            sampledFrames: run.frames,
            localRange: { startFrame: run.first, endFrame: run.last + 1 },
          },
          confidence: bothText ? 0.92 : 0.78,
        })
      }
    }
  }
  return {
    issues,
    coverage: {
      scope: 'same-clip-geometry',
      crossTrack: 'unverified',
      clips,
    },
  }
}

export function detectElementOverlaps(timeline) {
  return inspectElementLayout(timeline).issues
}
