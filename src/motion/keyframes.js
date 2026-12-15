// 片段级关键帧：时间使用片段局部帧，0 是片段第一帧；右端按半开区间处理。
// 这里保持纯函数，预览、导出、命令校验和工作台都复用同一套求值。

import { codeParameters } from './code-scene.js'

export const KEYFRAME_PROPERTIES = Object.freeze([
  'opacity',
  'transform.x',
  'transform.y',
  'transform.scale',
  'transform.rotation',
])

export const KEYFRAME_EASINGS = Object.freeze(['linear', 'step', 'easeIn', 'easeOut', 'easeInOut', 'inertia', 'spring'])

// Camera center offsets are percentages of the original viewport. Zoom is
// applied during projection, before the frame is rasterized or composited.
export const CAMERA_FIELDS = Object.freeze({
  zoom: { label: '镜头倍率', min: .25, max: 8, step: .01, initial: 1, unit: '×' },
  centerX: { label: '取景中心 X', min: -50, max: 50, step: .1, initial: 0, unit: '%' },
  centerY: { label: '取景中心 Y', min: -50, max: 50, step: .1, initial: 0, unit: '%' },
  focusDistance: { label: '对焦距离', min: .1, max: 40, step: .01, initial: 5.95 },
  focusBlur: { label: '最大弥散半径', min: 0, max: 16, step: .1, initial: 0, unit: 'px' },
})

// Keep these optional on disk. Missing controls reproduce the original
// light rig and retain the authored roughness and metalness of each mesh.
export const LIGHT_FIELDS = Object.freeze({
  keyAngle: { label: '主光方位', min: -720, max: 720, step: 1, initial: 0, unit: '°' },
  keyPower: { label: '主光强度', min: 0, max: 12, step: .01, initial: 2.8 },
  fillPower: { label: '补光强度', min: 0, max: 12, step: .01, initial: 2.1 },
  rimPower: { label: '轮廓光强度', min: 0, max: 12, step: .01, initial: 1.8 },
  ambientPower: { label: '环境光强度', min: 0, max: 5, step: .01, initial: .38 },
  reflection: { label: '环境反射', min: 0, max: 5, step: .01, initial: 1 },
})
export const MATERIAL_FIELDS = Object.freeze({
  roughnessBias: { label: '粗糙度偏移', min: -1, max: 1, step: .01, initial: 0 },
  metalnessBias: { label: '金属度偏移', min: -1, max: 1, step: .01, initial: 0 },
})
export const THREE_KEYS = Object.freeze({
  ...Object.fromEntries(Object.entries(LIGHT_FIELDS).map(([field, spec]) => ['light.' + field, spec])),
  ...Object.fromEntries(Object.entries(MATERIAL_FIELDS).map(([field, spec]) => ['material.' + field, spec])),
  ...Object.fromEntries(Object.entries(CAMERA_FIELDS).map(([field, spec]) => ['camera.' + field, spec])),
  'model.tilt': { label: '模型俯仰', min: -90, max: 90, step: .1, initial: 0 },
  'model.yaw': { label: '模型朝向', min: -1440, max: 1440, step: .1, initial: 0 },
  'model.roll': { label: '模型翻滚', min: -1440, max: 1440, step: .1, initial: 0 },
  'model.blend': { label: '动作混合 (%)', min: 0, max: 100, step: .1, initial: 0 },
  'model.progress': { label: '动作进度 (%)', min: 0, max: 100, step: .1, initial: 0 },
})
const GLB_PROPERTIES = Object.freeze([...KEYFRAME_PROPERTIES, ...Object.keys(THREE_KEYS)])
const RIGID_PROPERTIES = Object.freeze(GLB_PROPERTIES.filter((key) => key !== 'model.progress' && key !== 'model.blend'))
const THREE_PROPERTIES = Object.freeze(RIGID_PROPERTIES.filter((key) => key !== 'model.yaw' && key !== 'model.roll'))
export function keyframeProperties(graphic) {
  if (graphic?.preset === 'code') return [...KEYFRAME_PROPERTIES, ...Object.keys(codeParameters(graphic))]
  if (graphic?.preset !== 'three') return KEYFRAME_PROPERTIES
  if (graphic.model !== 'glb') return THREE_PROPERTIES
  return Number.isInteger(graphic.glbTake) ? GLB_PROPERTIES : RIGID_PROPERTIES
}

const PROPERTY_SET = new Set(GLB_PROPERTIES)
const EASING_SET = new Set(KEYFRAME_EASINGS)
const curves = new Map()

// Bounded control points keep opacity, scale and camera limits intact.
// The serialized string can be used by both CSS and the timeline.
export function bezierPoints(easing) {
  if (typeof easing !== 'string' || !easing.startsWith('cubic-bezier(') || !easing.endsWith(')') || easing.length > 128) return null
  if (curves.has(easing)) return curves.get(easing)
  const fields = easing.slice(13, -1).split(',').map((value) => value.trim())
  if (fields.length !== 4 || !fields.every((v) => /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(v) && Number(v) <= 1)) return null
  const points = Object.freeze(fields.map(Number))
  if (curves.size >= 256) curves.delete(curves.keys().next().value)
  curves.set(easing, points)
  return points
}

// The response is evaluated analytically at a normalized time. It has no
// previous-frame state, so scrubbing backwards matches a sequential render.
const springCache = new Map()
export function springSettings(value) {
  if (value === 'spring') return [1.5, 6]
  if (typeof value !== 'string' || value.length > 72 || !value.startsWith('spring(')) return null
  if (springCache.has(value)) return springCache.get(value)
  const match = /^spring\(\s*(\d*\.?\d+)\s*,\s*(\d*\.?\d+)\s*\)$/.exec(value)
  if (!match) return null
  const cycles = +match[1], decay = +match[2]
  if (!(cycles >= .5 && cycles <= 5 && decay >= 3 && decay <= 16)) return null
  const pair = Object.freeze([cycles, decay])
  if (springCache.size >= 128) springCache.delete(springCache.keys().next().value)
  springCache.set(value, pair)
  return pair
}

function springProgress(t, [cycles, decay]) {
  if (t <= 0 || t >= 1) return t
  const omega = 2 * Math.PI * cycles
  const residual = (x) => Math.exp(-decay * x) * (Math.cos(omega * x) + decay / omega * Math.sin(omega * x))
  // Remove the small residual displacement and velocity at the end of the
  // interval with a cubic correction that keeps the start at rest.
  const velocity = Math.exp(-decay) * (omega + decay * decay / omega) * Math.sin(omega)
  return 1 - residual(t) + residual(1) * t * t * (3 - 2 * t) + velocity * t * t * (1 - t)
}

export const isKeyframeEasing = (easing) => EASING_SET.has(easing) || !!bezierPoints(easing) || !!springSettings(easing)
const curved = (easing) => easing !== 'linear' && easing !== 'step' && isKeyframeEasing(easing)

const xy = (key) => key === 'transform.x' || key === 'transform.y'
const lerp = (a, b, progress) => a + (b - a) * progress
const scalarPair = (v) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e7)
function cubicValue(start, controls, end, t) {
  if (!controls) return lerp(start, end, t)
  const [a, b] = controls
  const u = 1 - t
  return u * u * u * start + 3 * u * t * (u * a + t * b) + t * t * t * end
}
function splitCubic(start, [a, b], end, t) {
  const ab = lerp(a, b, t)
  const x = lerp(start, a, t), y = lerp(b, end, t)
  return [[x, lerp(x, ab, t)], [lerp(ab, y, t), y]]
}

function cubic(t, a, b) {
  const u = 1 - t
  return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t
}

function bezierProgress(x, [x1, y1, x2, y2]) {
  if (x <= 0 || x >= 1 || (x1 === y1 && x2 === y2)) return x
  // The input is elapsed time, i.e. the X coordinate, not the curve
  // parameter. Bisection also handles a zero derivative at the midpoint.
  let a = 0, b = 1
  for (let i = 0; i < 44; i++) {
    const at = (a + b) / 2
    const value = cubic(at, x1, x2)
    if (value === x) return cubic(at, y1, y2)
    if (value < x) a = at
    else b = at
  }
  return cubic((a + b) / 2, y1, y2)
}

const integer = (value, fallback = 0) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : fallback
}

export function isKeyframeProperty(value) {
  return PROPERTY_SET.has(value) || typeof value === 'string' && /^param\.[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(value)
}

function normalizeOne(raw, propertyFallback = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('关键帧必须是对象')
  const property = typeof raw.property === 'string' && raw.property.trim() ? raw.property.trim() : propertyFallback
  if (!isKeyframeProperty(property)) throw new Error('不支持的关键帧属性：' + (property || '（空）'))
  const frame = integer(raw.frame, NaN)
  if (!Number.isInteger(frame) || !Number.isFinite(Number(raw.frame)) || frame < 0) {
    throw new Error('关键帧 ' + property + ' 的 frame 必须是不小于 0 的整数')
  }
  const value = Number(raw.value)
  if (!Number.isFinite(value)) throw new Error('关键帧 ' + property + '@' + frame + ' 的 value 必须是数字')
  if (property === 'transform.scale' && value <= 0) throw new Error('关键帧 transform.scale 必须大于 0')
  const spec = THREE_KEYS[property]
  if (spec && (value < spec.min || value > spec.max)) throw new Error(spec.label + '应在 ' + spec.min + ' 到 ' + spec.max + ' 之间')
  const easing = raw.easing === undefined ? 'linear' : String(raw.easing).trim()
  if (!isKeyframeEasing(easing)) throw new Error('关键帧 ' + property + '@' + frame + ' 的 easing 不支持：' + easing)
  const point = { frame, property, value, easing }
  if (raw.easingRange !== undefined) {
    const range = raw.easingRange
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) ||
      !(range[0] >= 0 && range[0] < range[1] && range[1] <= 1))
      throw new Error('关键帧 ' + property + '@' + frame + ' 的 easingRange 应为 0 到 1 内的递增区间')
    if (curved(easing) && (range[0] !== 0 || range[1] !== 1)) point.easingRange = [...range]
  }
  if (raw.spatial !== undefined) {
    if (!xy(property) || !scalarPair(raw.spatial)) throw new Error('空间曲线仅支持 X/Y 位置的两个有限控制坐标')
    point.spatial = [...raw.spatial]
  }
  if (raw.orient !== undefined) {
    if (property !== 'transform.x' || typeof raw.orient !== 'boolean') throw new Error('沿路径朝向只可设置在 X 位置关键帧上')
    if (raw.orient) point.orient = true
  }
  if (raw.heading !== undefined) {
    if (property !== 'transform.x' || !Number.isFinite(raw.heading)) throw new Error('无效的路径终点朝向')
    point.heading = raw.heading
  }
  if (raw.springBasis !== undefined) {
    if (!scalarPair(raw.springBasis) || !springSettings(easing) || !point.easingRange) throw new Error('弹性截取区间无效')
    point.springBasis = [...raw.springBasis]
  }
  return point
}

/** 只做语法与重复项校验；调用方按片段时长决定是否再裁掉区间外的帧。 */
export function normalizeKeyframes(raw, allowed) {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error('keyframes 必须是数组')
  if (raw.length > 200) throw new Error('单个片段最多 200 个关键帧')
  const seen = new Set()
  const rows = raw.map((item) => normalizeOne(item))
  for (const row of rows) {
    if (allowed && !allowed.includes(row.property)) throw new Error('此目标不支持关键帧属性：' + row.property)
    const key = row.property + '\n' + row.frame
    if (seen.has(key)) throw new Error('关键帧重复：' + row.property + '@' + row.frame)
    seen.add(key)
  }
  rows.sort((a, b) => a.property.localeCompare(b.property) || a.frame - b.frame)
  return rows
}

// Multi-selection is a set of (property, local frame) pairs. The destination
// is checked after lifting every selected point, so an atomic slide can land
// on the previous position of another point in the group.
export function linkedKeyframes(rows, group) {
  if (!rows.some((v) => v.spatial || v.orient)) return group
  const selected = new Set(group)
  const times = new Set(group.filter((v) => xy(v.property)).map((v) => v.frame))
  return rows.filter((v) => selected.has(v) || (times.has(v.frame) && xy(v.property)))
}

export function shiftKeyframes(rows, { points, deltaFrames, copy = false }, durationFrames) {
  const identity = (v) => v.property + '@' + v.frame
  if (!Array.isArray(points) || !points.length || points.length > 200) throw new Error('请指定 1 到 200 个关键帧')
  if (!Number.isSafeInteger(deltaFrames) || !deltaFrames) throw new Error('偏移量必须是非零整数帧')
  if (typeof copy !== 'boolean') throw new Error('copy 必须是布尔值')
  const picked = new Set()
  for (const point of points) {
    if (!point || !isKeyframeProperty(point.property) || !Number.isSafeInteger(point.frame)) throw new Error('需要关键帧属性和原始帧号')
    picked.add(identity(point))
  }
  if (picked.size !== points.length) throw new Error('选中了重复的关键帧')
  const chosen = (rows || []).filter((row) => picked.has(identity(row)))
  if (chosen.length !== picked.size) throw new Error('关键帧已变化，请重新选择')
  for (const row of linkedKeyframes(rows, chosen)) picked.add(identity(row))
  const moving = [], retained = []
  for (const row of rows || []) {
    if (picked.has(identity(row))) {
      const frame = row.frame + deltaFrames
      if (frame < 0 || frame > durationFrames) throw new Error('移出片段的关键帧不能保留，请减小偏移量')
      moving.push({ ...row, frame })
    } else retained.push(row)
  }
  if (moving.length !== picked.size) throw new Error('关键帧已变化，请重新选择')
  const fixed = copy ? rows : retained
  const occupied = new Set(fixed.map(identity))
  const collision = moving.find((row) => occupied.has(identity(row)))
  if (collision) throw new Error('第 ' + collision.frame + ' 帧已有相同属性，请更改偏移量')
  return normalizeKeyframes([...fixed, ...moving])
}

export function easeProgress(t, easing) {
  if (easing === 'step') return t < 1 ? 0 : 1
  if (easing === 'easeIn') return t * t
  if (easing === 'easeOut') return 1 - (1 - t) * (1 - t)
  if (easing === 'easeInOut') return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
  if (easing === 'inertia') return 1 - Math.pow(1 - t, 4)
  const spring = springSettings(easing)
  if (spring) return springProgress(t, spring)
  const curve = bezierPoints(easing)
  return curve ? bezierProgress(t, curve) : t
}

// A cut keeps a subinterval of the original curve. Normalize its output
// to the values at the two new endpoints, including after repeated edits.
function segmentProgress(t, left) {
  if (!left.easingRange || !curved(left.easing)) return easeProgress(t, left.easing)
  const [a, b] = left.easingRange
  const start = easeProgress(a, left.easing)
  const span = easeProgress(b, left.easing) - start
  if (span <= 0) return t
  const fraction = (easeProgress(a + (b - a) * t, left.easing) - start) / span
  return Math.min(1, Math.max(0, fraction))
}

// Preserve the outgoing interpolation of both halves. Used by trims,
// splits, the keyframe inspector, and recording a transform on the canvas.
export function putKeyframe(keys, property, frame, value) {
  const rows = [...keys]
  let left, right
  for (const [i, key] of rows.entries()) {
    if (key.property !== property) continue
    if (key.frame === frame) {
      rows[i] = { ...key, value }
      return rows
    }
    if (key.frame < frame && (!left || key.frame > left.frame)) left = key
    if (key.frame > frame && (!right || key.frame < right.frame)) right = key
  }
  const point = { frame, property, value, easing: left?.easing || 'linear' }
  if (left && right && left.orient) point.orient = true
  if (left && right && left.spatial && !springSettings(left.easing)) {
    const t = segmentProgress((frame - left.frame) / (right.frame - left.frame), left)
    const [before, after] = splitCubic(left.value, left.spatial, right.value, t)
    const index = rows.indexOf(left)
    rows[index] = left = { ...left, spatial: before }
    point.spatial = after
  }
  if (left && right && curved(left.easing)) {
    const [a, b] = left.easingRange || [0, 1]
    const cut = a + (b - a) * ((frame - left.frame) / (right.frame - left.frame))
    if (cut > a && cut < b) {
      const firstHalf = { ...left, easingRange: [a, cut] }
      rows[rows.indexOf(left)] = firstHalf
      point.easingRange = [cut, b]
      if (springSettings(left.easing)) {
        const values = left.springBasis || [left.value, right.value]
        firstHalf.springBasis = [...values]
        point.springBasis = [...values]
        if (left.spatial) point.spatial = [...left.spatial]
      }
    }
  }
  rows.push(point)
  return rows
}

// Preserve a clipped spring in its original domain. Normalizing by the
// difference of its endpoints would lose an entire bounce when they agree.
function bounded(value, property) {
  if (property === 'opacity') return Math.max(0, Math.min(1, value))
  if (property === 'transform.scale') return Math.max(.01, value)
  const limit = THREE_KEYS[property]
  return limit ? Math.max(limit.min, Math.min(limit.max, value)) : value
}
function sample(left, right, t) {
  if (left.springBasis) {
    const [a, b] = left.easingRange
    const [start, end] = left.springBasis
    const at = (fraction) => bounded(cubicValue(start, left.spatial, end, easeProgress(fraction, left.easing)), left.property)
    return bounded(at(lerp(a, b, t)) + lerp(left.value - at(a), right.value - at(b), t), left.property)
  }
  const value = cubicValue(Number(left.value), left.spatial, Number(right.value), segmentProgress(t, left))
  return springSettings(left.easing) ? bounded(value, left.property) : value
}
const channel = (keys, property) => keys.filter((key) => key?.property === property).sort((a, b) => a.frame - b.frame)

// Angle follows the geometric tangent, including at rest on either end of
// an ease. An explicit rotation channel is an additional artistic offset.
export function pathHeading(keys, frame) {
  if (!keys?.some((k) => k.orient || k.heading !== undefined)) return 0
  const xs = channel(keys, 'transform.x')
  if (!xs.length || frame < xs[0].frame) return 0
  const index = xs.findIndex((k) => k.frame > frame)
  if (index < 0 && xs.at(-1).heading !== undefined) return xs.at(-1).heading
  const end = index < 0 ? xs.length - 1 : index
  const x0 = xs[end - 1], x1 = xs[end]
  if (!x0?.orient || x0.easing === 'step') return 0
  const ys = channel(keys, 'transform.y')
  const y = ys.findIndex((row) => row.frame === x0.frame)
  const y0 = ys[y], y1 = ys[y + 1]
  if (!y0 || y1?.frame !== x1.frame) return 0
  const time = Math.max(0, Math.min(1, (frame - x0.frame) / (x1.frame - x0.frame)))
  function slope(left, right) {
    const [a, b] = left.springBasis || [left.value, right.value]
    if (!left.spatial) return b - a
    const [p, q] = left.spatial
    const t = left.springBasis ? easeProgress(lerp(...left.easingRange, time), left.easing) : segmentProgress(time, left)
    const u = 1 - t
    return 3 * (u * u * (p - a) + 2 * u * t * (q - p) + t * t * (b - q))
  }
  let dx = slope(x0, x1), dy = slope(y0, y1)
  if (Math.hypot(dx, dy) < 1e-8) {
    // Coincident handles at a cusp have no derivative. Use the nearest
    // forward chord, or the incoming chord at the very end.
    const t = time < .9999 ? time + .0001 : time - .0001
    dx = (sample(x0, x1, t) - sample(x0, x1, time)) * Math.sign(t - time)
    dy = (sample(y0, y1, t) - sample(y0, y1, time)) * Math.sign(t - time)
  }
  return Math.atan2(dy, dx) * 180 / Math.PI
}

function channelValue(keyframes, property, frame, fallback) {
  const rows = channel(keyframes, property)
  if (!rows.length) return fallback
  if (frame <= rows[0].frame) return Number(rows[0].value)
  for (let i = 1; i < rows.length; i++) {
    const left = rows[i - 1], right = rows[i]
    if (frame === right.frame) return Number(right.value)
    if (frame < right.frame) return sample(left, right, (frame - left.frame) / (right.frame - left.frame))
  }
  return Number(rows.at(-1).value)
}

export function keyframeValueAt(keyframes, property, frame, fallback = 0) {
  if (!isKeyframeProperty(property) || !Array.isArray(keyframes) || !keyframes.length) return fallback
  const at = Number.isFinite(Number(frame)) ? Number(frame) : 0
  const value = channelValue(keyframes, property, at, fallback)
  return property === 'transform.rotation' ? value + pathHeading(keyframes, at) : value
}

// A spring can cross the same position more than once. Sample the
// continuous trajectory for its overlay, including after multiple splits.
export function positionOnCurve(keys, frame) {
  return [channelValue(keys, 'transform.x', frame, 0), channelValue(keys, 'transform.y', frame, 0)]
}

/**
 * 截取片段的一段动画，并把关键帧坐标平移到新片段局部帧。
 * 边界没有恰好落在关键帧上时补一个采样点，保证分割/裁剪前后同一帧的值不变。
 */
export function keyframesForRange(raw, fromFrame, durationFrames) {
  const source = normalizeKeyframes(raw)
  if (!source.length) return []
  const from = integer(fromFrame, 0)
  const duration = Math.max(1, integer(durationFrames, 1))
  const to = from + duration
  const properties = [...new Set(source.map((item) => item.property))]
  const result = []
  for (const property of properties) {
    let rows = source.filter((item) => item.property === property)
    const first = rows[0].frame, last = rows.at(-1).frame
    // Outside the authored keys the evaluator already holds the nearest
    // value. Only replace points removed by a cut, respecting the 200 cap.
    if (from > first) rows = putKeyframe(rows, property, from, channelValue(source, property, from, 0))
    if (to < last) rows = putKeyframe(rows, property, to, channelValue(source, property, to, 0))
    for (const row of rows) {
      if (row.frame < from || row.frame > to) continue
      const item = { ...row, frame: row.frame - from }
      if (property === 'transform.x' && row.frame === from && from >= last && source.some((k) => k.orient || k.heading !== undefined)) {
        item.heading = pathHeading(source, from)
      }
      result.push(item)
    }
  }
  return normalizeKeyframes(result)
}

export function elementTransform(clip, id, frame) {
  const rows = Object.hasOwn(clip.elementKeyframes || {}, id) ? clip.elementKeyframes[id] : []
  return {
    x: keyframeValueAt(rows, 'transform.x', frame, 0),
    y: keyframeValueAt(rows, 'transform.y', frame, 0),
    scale: Math.max(0.01, keyframeValueAt(rows, 'transform.scale', frame, 1)),
    rotation: keyframeValueAt(rows, 'transform.rotation', frame, 0),
    opacity: Math.max(0, Math.min(1, keyframeValueAt(rows, 'opacity', frame, 1))),
  }
}

export function clipKeyframeValue(clip, property, localFrame, fallback = 0) {
  return keyframeValueAt(clip?.keyframes, property, localFrame, fallback)
}
