// Portable numeric tracks. All stored fields are rechecked when a project is
// loaded, including projects created by an AI command rather than the importer.
import { vectorChannels } from './web-vector.js'

const limits = { x: [-65536, 65536], y: [-65536, 65536], rotation: [-36000, 36000],
  xPercent: [-10000, 10000], yPercent: [-10000, 10000], rotationX: [-36000, 36000], rotationY: [-36000, 36000],
  skewX: [-36000, 36000], skewY: [-36000, 36000],
  scaleX: [-64, 64], scaleY: [-64, 64], opacity: [0, 1],
  strokeDashoffset: [-1e6, 1e6], strokeWidth: [0, 8192], fillOpacity: [0, 1], strokeOpacity: [0, 1] }
const fields = new Set(['layer', 'from', 'to', 'start', 'duration', 'ease', 'repeat', 'repeatDelay', 'yoyo'])
const fail = (message) => { throw new Error('HTML 动画时间线' + message) }
const record = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const valid = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi

export const webChannels = Object.freeze(Object.keys(limits))
export const webEases = Object.freeze(['sine', 'power1', 'power2', 'power3', 'power4', 'back', 'elastic', 'bounce', 'circ', 'expo'])
export const webEaseNames = Object.freeze(['none', 'linear', 'power0',
  ...webEases.flatMap((kind) => [kind, kind + '.in', kind + '.out', kind + '.inOut'])])

export function tweenSpan({ duration, repeat = 0, repeatDelay = 0 }) {
  return duration * (repeat + 1) + repeatDelay * repeat
}

// Only the clip keeps the differences. Sources and other instances retain
// their original tracks. The merged scene passes through validateWebScene.
export function applyTweenEdits(tracks, edits) {
  if (!tracks || !record(edits)) fail('缺少可编辑的动画，或覆盖值不是对象')
  const result = tracks.slice()
  for (const [id, patch] of Object.entries(edits)) {
    const index = Number(id)
    if (!Number.isInteger(index) || String(index) !== id || index < 0 || index >= tracks.length) fail('不存在第 ' + id + ' 段')
    const track = tracks[index]
    if (!record(patch) || !track.duration || patch.duration === 0 ||
        Object.keys(patch).some((key) => !fields.has(key) || key === 'layer')) fail('只能修改现有动画的时间、缓动或数值')
    const next = { ...track, ...patch }
    for (const key of ['from', 'to']) if (Object.hasOwn(patch, key)) {
      if (!record(patch[key]) || Object.keys(patch[key]).some((k) => !Object.hasOwn(track[key], k))) fail('不能添加新属性')
      next[key] = { ...track[key], ...patch[key] }
    }
    result[index] = next
  }
  return result
}

export function validateWebTweens(tracks, counts, vectorLayers = new Set()) {
  if (!Array.isArray(tracks) || !tracks.length || tracks.length > 256) fail('需要 1 到 256 段动画')
  const end = new Map()
  for (const track of tracks) {
    if (!record(track) || Object.keys(track).some((k) => !fields.has(k))) fail('包含未知字段')
    const { layer, from, to, start, duration, ease, repeat, repeatDelay = 0, yoyo } = track
    if (counts.get(layer) !== 1) fail('要求每个目标对应唯一元素')
    if (!valid(start, 0, 600) || !valid(duration, 0, 600) ||
      !Number.isInteger(repeat) || repeat < 0 || repeat > 100 || typeof yoyo !== 'boolean' ||
      !valid(repeatDelay, 0, 600) || (!duration && (start || repeat || repeatDelay || yoyo)) ||
      start + tweenSpan(track) > 600.000001) fail('时间参数无效')
    if (!webEaseNames.includes(ease)) fail('不支持此缓动，请选线性、幂次、正弦、回弹、弹性、弹跳、圆形或指数曲线')
    if (!record(from) || !record(to) || !Object.keys(to).length || Object.keys(to).length !== Object.keys(from).length)
      fail('必须明确给出相同属性的起点和终点')
    for (const key of Object.keys(to)) {
      if (vectorChannels.includes(key) && !vectorLayers.has(layer)) fail(key + ' 需要 SVG 图层')
      const bounds = Object.hasOwn(limits, key) && limits[key]
      if (!bounds || !valid(from[key], ...bounds) || !valid(to[key], ...bounds) ||
          (!duration && from[key] !== to[key])) fail('属性或取值无效')
      const channel = layer + ':' + key
      if ((end.get(channel) ?? 0) > start + 1e-7) fail('同一属性的动画应按时间顺序排列且不能重叠')
      end.set(channel, start + tweenSpan(track))
    }
  }
}

function bounceOut(t) {
  // A fall and three progressively smaller arcs with half the flight time.
  const u = t * 11
  if (u < 4) return u * u / 16
  if (u < 8) return .75 + (u - 6) ** 2 / 16
  if (u < 10) return .9375 + (u - 9) ** 2 / 16
  return .984375 + (u - 10.5) ** 2 / 16
}

function easeIn(family, t, both) {
  switch (family) {
    case 'sine': return 1 - Math.cos(Math.PI * t / 2)
    case 'back': return t ** 2 * (t - 1.70158 * (1 - t))
    case 'circ': return 1 - Math.sqrt(1 - t * t)
    case 'expo': return t * 2 ** (10 * (t - 1)) + (1 - t) * t ** 6
    case 'bounce': return 1 - bounceOut(1 - t)
    case 'elastic': return 2 ** (10 * (t - 1)) * Math.cos((1 - t) * 2 * Math.PI / (both ? .45 : .3))
    default: return t ** (1 + Number(family[5]))
  }
}

export function webEaseAt(ease, t) {
  if (t <= 0) return 0
  if (t >= 1) return 1
  if (ease === 'none' || ease === 'linear' || ease === 'power0') return t
  const [family, direction] = ease.split('.')
  if (direction === 'in') return easeIn(family, t, false)
  if (direction === 'inOut') return t < .5 ? easeIn(family, 2 * t, true) / 2
    : 1 - easeIn(family, 2 * (1 - t), true) / 2
  return 1 - easeIn(family, 1 - t, false)
}

function progress(track, time) {
  const { start, duration, ease, repeat, repeatDelay = 0, yoyo } = track
  if (!duration) return 1
  const elapsed = Math.min(tweenSpan(track), Math.max(0, time - start))
  const period = duration + repeatDelay
  // Hold the last value during the repeat pause, including its right edge.
  const cycle = Math.min(repeat, Math.max(0, Math.ceil(elapsed / period - 1e-10) - 1))
  const t = Math.min(1, Math.max(0, (elapsed - cycle * period) / duration))
  const fraction = t < 1e-10 ? 0 : t > 1 - 1e-10 ? 1 : t
  return webEaseAt(ease, yoyo && cycle % 2 ? 1 - fraction : fraction)
}

export function webTweenPose(tracks, time) {
  const pose = {}
  for (const track of tracks) {
    const t = progress(track, time)
    for (const field in track.to) {
      if (time < track.start && Object.hasOwn(pose, field)) continue
      pose[field] = track.from[field] + (track.to[field] - track.from[field]) * t
    }
  }
  return pose
}
