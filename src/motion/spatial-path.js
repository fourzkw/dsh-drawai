// Authoring API. Control points use project pixels, relative to the center of
// the frame (or the selected element's own origin). A path replaces only the
// position channels, so opacity, scale, camera and manual rotation survive.
import { keyframeValueAt, normalizeKeyframes, putKeyframe } from './keyframes.js'

const X = 'transform.x', Y = 'transform.y'
export const isPosition = (row) => row?.property === X || row?.property === Y
export const hasMotionPath = (keys) => keys?.some((row) => row.spatial || row.orient || row.heading !== undefined)
const coordinate = (n) => Number.isFinite(n) && Math.abs(n) <= 1e7
const pair = (p) => Array.isArray(p) && p.length === 2 && p.every(coordinate)
const interpolate = (a, b, fraction) => a + (b - a) * fraction
export const between = (a, b, fraction) => [interpolate(a.x, b.x, fraction), interpolate(a.y, b.y, fraction)]

export function withMotionPath(rows, points, duration, orient = false) {
  if (typeof orient !== 'boolean' || !Array.isArray(points) || points.length < 2 || points.length > 100) {
    throw Error('空间路径需要 2 至 100 个点，orient 必须为布尔值')
  }
  const keys = (rows || []).filter((k) => !isPosition(k))
  for (const [index, point] of points.entries()) {
    if (!Number.isSafeInteger(point?.frame) || point.frame < 0 || point.frame > duration ||
      (index && point.frame <= points[index - 1].frame)) throw Error('路径帧号必须在片段内并且严格递增')
    if (!coordinate(point.x) || !coordinate(point.y) || (point.in !== undefined && !pair(point.in)) ||
      (point.out !== undefined && !pair(point.out))) throw Error('路径需要 x、y 像素坐标，in 与 out 使用 [x,y] 控制点')
    if (point.orient !== undefined && typeof point.orient !== 'boolean') throw Error('沿路径朝向必须为布尔值')
  }
  for (const [i, p] of points.entries()) {
    const next = points[i + 1]
    const a = next && (p.out || between(p, next, 1 / 3))
    const b = next && (next.in || between(p, next, 2 / 3))
    for (const [axis, property] of [X, Y].entries()) {
      keys.push({ property, frame: p.frame, value: axis ? p.y : p.x, easing: p.easing || 'linear',
        ...(next && { spatial: [a[axis], b[axis]] }),
        ...(next && !axis && (p.orient ?? orient) && { orient: true }),
        ...(next && p.easingRange && { easingRange: p.easingRange }),
        ...(next && p.basis?.[axis] && { springBasis: p.basis[axis] }) })
    }
  }
  return normalizeKeyframes(keys)
}

// A split is evaluated on both channels before we convert the keys to knots.
// This preserves existing curves when inserting new points on the path.
export function readMotionPath(rows, frames = [], offset = { x: 0, y: 0 }) {
  const times = [...new Set([...frames, ...rows.filter(isPosition).map((v) => v.frame)])].sort((a, b) => a - b)
  let keys = rows
  for (const frame of times) {
    for (const property of [X, Y]) {
      if (keys.some((v) => v.property === property && v.frame === frame)) continue
      const value = keyframeValueAt(keys, property, frame, property === X ? offset.x : offset.y)
      keys = putKeyframe(keys, property, frame, value)
    }
  }
  const points = times.map((frame) => {
    const x = keys.find((v) => v.property === X && v.frame === frame)
    const y = keys.find((v) => v.property === Y && v.frame === frame)
    return { frame, x: x.value, y: y.value, orient: !!x.orient, easing: x.easing,
      ...(x.easingRange && { easingRange: [...x.easingRange] }),
      ...(x.springBasis && y.springBasis && { basis: [x.springBasis, y.springBasis] }) }
  })
  for (let i = 0; i + 1 < times.length; i++) {
    const p = points[i], q = points[i + 1]
    const x = keys.find((v) => v.property === X && v.frame === p.frame)
    const y = keys.find((v) => v.property === Y && v.frame === p.frame)
    const a = between(p, q, 1 / 3), b = between(p, q, 2 / 3)
    p.out = [x.spatial?.[0] ?? a[0], y.spatial?.[0] ?? a[1]]
    q.in = [x.spatial?.[1] ?? b[0], y.spatial?.[1] ?? b[1]]
  }
  return points
}
