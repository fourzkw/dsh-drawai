// 片段级关键帧：时间使用片段局部帧，0 是片段第一帧；右端按半开区间处理。
// 这里保持纯函数，预览、导出、命令校验和工作台都复用同一套求值。

export const KEYFRAME_PROPERTIES = Object.freeze([
  'opacity',
  'transform.x',
  'transform.y',
  'transform.scale',
  'transform.rotation',
])

export const KEYFRAME_EASINGS = Object.freeze(['linear', 'step', 'easeIn', 'easeOut', 'easeInOut'])

// Camera center offsets are percentages of the original viewport. Zoom is
// applied during projection, before the frame is rasterized or composited.
export const CAMERA_FIELDS = Object.freeze({
  zoom: { label: '镜头倍率', min: .25, max: 8, step: .01, initial: 1, unit: '×' },
  centerX: { label: '取景中心 X', min: -50, max: 50, step: .1, initial: 0, unit: '%' },
  centerY: { label: '取景中心 Y', min: -50, max: 50, step: .1, initial: 0, unit: '%' },
})

export const THREE_KEYS = Object.freeze({
  ...Object.fromEntries(Object.entries(CAMERA_FIELDS).map(([field, spec]) => ['camera.' + field, spec])),
  'model.tilt': { label: '模型俯仰', min: -90, max: 90, step: .1, initial: 0 },
  'model.yaw': { label: '模型朝向', min: -1440, max: 1440, step: .1, initial: 0 },
  'model.roll': { label: '模型翻滚', min: -1440, max: 1440, step: .1, initial: 0 },
})
const GLB_PROPERTIES = Object.freeze([...KEYFRAME_PROPERTIES, ...Object.keys(THREE_KEYS)])
const THREE_PROPERTIES = Object.freeze(GLB_PROPERTIES.filter((key) => key !== 'model.yaw' && key !== 'model.roll'))
export function keyframeProperties(graphic) {
  if (graphic?.preset !== 'three') return KEYFRAME_PROPERTIES
  return graphic.model === 'glb' ? GLB_PROPERTIES : THREE_PROPERTIES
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

export const isKeyframeEasing = (easing) => EASING_SET.has(easing) || !!bezierPoints(easing)
const curved = (easing) => easing === 'easeIn' || easing === 'easeOut' || easing === 'easeInOut' || !!bezierPoints(easing)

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
  return PROPERTY_SET.has(value)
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
  if (left && right && curved(left.easing)) {
    const [a, b] = left.easingRange || [0, 1]
    const cut = a + (b - a) * ((frame - left.frame) / (right.frame - left.frame))
    if (cut > a && cut < b) {
      rows[rows.indexOf(left)] = { ...left, easingRange: [a, cut] }
      point.easingRange = [cut, b]
    }
  }
  rows.push(point)
  return rows
}

/** 取某个属性在片段局部帧上的值；没有该属性的关键帧时返回 fallback。 */
export function keyframeValueAt(keyframes, property, frame, fallback = 0) {
  if (!isKeyframeProperty(property)) return fallback
  const rows = (Array.isArray(keyframes) ? keyframes : []).filter((item) => item?.property === property)
  if (!rows.length) return fallback
  const rowsSorted = rows.slice().sort((a, b) => Number(a.frame) - Number(b.frame))
  const at = integer(frame, 0)
  if (at <= Number(rowsSorted[0].frame)) return Number(rowsSorted[0].value)
  if (at >= Number(rowsSorted[rowsSorted.length - 1].frame)) return Number(rowsSorted[rowsSorted.length - 1].value)
  for (let index = 0; index < rowsSorted.length - 1; index += 1) {
    const left = rowsSorted[index], right = rowsSorted[index + 1]
    if (at === Number(left.frame)) return Number(left.value)
    if (at < Number(right.frame)) {
      const span = Number(right.frame) - Number(left.frame)
      if (span <= 0) return Number(left.value)
      const t = segmentProgress((at - Number(left.frame)) / span, left)
      return Number(left.value) + (Number(right.value) - Number(left.value)) * t
    }
  }
  return Number(rowsSorted[rowsSorted.length - 1].value)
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
    if (from > first) rows = putKeyframe(rows, property, from, keyframeValueAt(source, property, from))
    if (to < last) rows = putKeyframe(rows, property, to, keyframeValueAt(source, property, to))
    for (const row of rows) {
      if (row.frame < from || row.frame > to) continue
      result.push({ ...row, frame: row.frame - from })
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
