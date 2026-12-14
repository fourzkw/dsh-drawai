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
  if (!EASING_SET.has(easing)) throw new Error('关键帧 ' + property + '@' + frame + ' 的 easing 不支持：' + easing)
  return { frame, property, value, easing }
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

export function easeProgress(t, easing) {
  if (easing === 'step') return t < 1 ? 0 : 1
  if (easing === 'easeIn') return t * t
  if (easing === 'easeOut') return 1 - (1 - t) * (1 - t)
  if (easing === 'easeInOut') return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
  return t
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
      const t = easeProgress((at - Number(left.frame)) / span, left.easing || 'linear')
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
  const from = Math.max(0, integer(fromFrame, 0))
  const duration = Math.max(1, integer(durationFrames, 1))
  const to = from + duration
  const properties = [...new Set(source.map((item) => item.property))]
  const result = []
  for (const property of properties) {
    const rows = source.filter((item) => item.property === property)
    const hasStart = rows.some((item) => Number(item.frame) === from)
    const hasEnd = rows.some((item) => Number(item.frame) === to)
    if (!hasStart) result.push({ frame: 0, property, value: keyframeValueAt(source, property, from, 0), easing: 'linear' })
    for (const row of rows) {
      if (Number(row.frame) < from || Number(row.frame) > to) continue
      result.push({ ...row, frame: Number(row.frame) - from })
    }
    if (!hasEnd) result.push({ frame: duration, property, value: keyframeValueAt(source, property, to, 0), easing: 'linear' })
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
