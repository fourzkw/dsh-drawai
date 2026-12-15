// Portable numeric tracks. All stored fields are rechecked when a project is
// loaded, including projects created by an AI command rather than the importer.
import { attributeAt, validateVectorTrack } from './vector-attributes.js'
import { vectorChannels } from './web-vector.js'

const limits = { x: [-65536, 65536], y: [-65536, 65536], rotation: [-36000, 36000],
  xPercent: [-10000, 10000], yPercent: [-10000, 10000], rotationX: [-36000, 36000], rotationY: [-36000, 36000],
  skewX: [-36000, 36000], skewY: [-36000, 36000],
  scaleX: [-64, 64], scaleY: [-64, 64], opacity: [0, 1],
  strokeDashoffset: [-1e6, 1e6], strokeWidth: [0, 8192], fillOpacity: [0, 1], strokeOpacity: [0, 1] }
const fields = new Set(['layer', 'from', 'to', 'start', 'duration', 'ease', 'repeat', 'repeatDelay', 'yoyo', 'groupGap'])
const fail = (message) => { throw new Error('HTML 动画时间线' + message) }
const record = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const valid = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi

export const webChannels = Object.freeze(Object.keys(limits))
export const webEases = Object.freeze(['sine', 'power1', 'power2', 'power3', 'power4', 'back', 'elastic', 'bounce', 'circ', 'expo'])
export const webEaseNames = Object.freeze(['none', 'linear', 'power0',
  ...webEases.flatMap((kind) => [kind, kind + '.in', kind + '.out', kind + '.inOut'])])

// Only bounded numeric arguments. These strings never enter a JS evaluator.
export function webEaseOptions(name) {
  if (webEaseNames.includes(name)) {
    const [family, direction = 'out'] = name.split('.')
    return { family, direction, args: [] }
  }
  if (typeof name !== 'string' || name.length > 64) return null
  const spec = /^(back|elastic|steps)(?:\.(in|out|inOut))?\(\s*(\d*\.?\d+)\s*(?:,\s*(\d*\.?\d+)\s*)?\)$/.exec(name)
  if (!spec) return null
  const [, family, direction = 'out'] = spec
  const args = spec.slice(3).filter((s) => s != null).map(Number)
  if (family === 'steps') {
    if (spec[2] || args.length !== 1 || !Number.isInteger(args[0]) || !valid(args[0], 1, 120)) return null
  } else if (family === 'back') {
    if (args.length !== 1 || !valid(args[0], 0, 8)) return null
  } else if (!valid(args[0], .05, 4) || (args.length === 2 && !valid(args[1], .05, 4))) return null
  return { family, direction, args }
}

export function tweenSpan({ duration, repeat = 0, repeatDelay = 0, yoyo, groupGap }) {
  const [before = 0, after = 0] = groupGap || []
  return duration + repeat * (duration + before + after + repeatDelay) + (yoyo && repeat % 2 ? after - before : 0)
}

// First visible occurrence, in playback order. A clip may start in the
// middle of a cycle or stretch a held last frame across a long timeline.
// Intersect in source time, then quantize once onto the project frame grid.
export function tweenFrames(track, graphic, clip, fps) {
  const period = graphic.scene.duration
  const last = Math.max(0, period - 1 / fps)
  const left = track.start, right = Math.min(last, left + tweenSpan(track))
  const tick = (clip.speed || 1) * graphic.rate / fps
  if (right < left || !(tick > 0) || clip.durationFrames < 1) return null
  const low = graphic.reverse ? last - right : left
  const high = graphic.reverse ? last - left : right
  const start = (clip.inOffset || 0) * graphic.rate / fps
  if (last === 0) return Array(3).fill(clip.startFrame)
  // A short animation might be skipped entirely at high playback rates.
  // Never jump to a rounding neighbour in a different loop or clip.
  const until = start + tick * (clip.durationFrames - 1)
  const round = (value) => Math.round((value - start) / tick)
  for (let cursor = 0; cursor < clip.durationFrames;) {
    const offset = graphic.loop ? Math.floor((start + tick * cursor) / period + 1e-10) * period : 0
    const next = Math.max(cursor + 1, Math.ceil((offset + period - start) / tick - 1e-8))
    const first = Math.max(cursor, round(offset + low))
    const end = Math.min(clip.durationFrames - 1, round(offset + high), next - 1)
    if (first <= end && offset + high >= start - 1e-8 && offset + low <= until + 1e-8) {
      return [first, Math.round((first + end) / 2), end].map((local) => local + clip.startFrame)
    }
    if (!graphic.loop) break
    cursor = next
  }
  return null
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
        Object.keys(patch).some((key) => !fields.has(key) || key === 'layer' || key === 'groupGap')) fail('只能修改现有动画的时间、缓动或数值')
    const next = { ...track, ...patch }
    for (const key of ['from', 'to']) if (Object.hasOwn(patch, key)) {
      if (!record(patch[key]) || Object.keys(patch[key]).some((k) => !Object.hasOwn(track[key], k))) fail('不能添加新属性')
      next[key] = { ...track[key], ...patch[key] }
    }
    result[index] = next
  }
  return result
}

export function validateWebTweens(tracks, counts, vectorLayers = new Map()) {
  let coordinates = 0
  if (!Array.isArray(tracks) || !tracks.length || tracks.length > 256) fail('需要 1 到 256 段动画')
  const end = new Map()
  for (const track of tracks) {
    if (!record(track) || Object.keys(track).some((k) => !fields.has(k))) fail('包含未知字段')
    const { layer, from, to, start, duration, ease, repeat, repeatDelay = 0, yoyo } = track
    if (counts.get(layer) !== 1) fail('要求每个目标对应唯一元素')
    if (track.groupGap !== undefined && (!duration || !Array.isArray(track.groupGap) || track.groupGap.length !== 2 ||
        !valid(track.groupGap[0], 0, 600) || !valid(track.groupGap[1], 0, 600))) fail('错峰循环间隔无效')
    if (!valid(start, 0, 600) || !valid(duration, 0, 600) ||
      !Number.isInteger(repeat) || repeat < 0 || repeat > 100 || typeof yoyo !== 'boolean' ||
      !valid(repeatDelay, 0, 600) || (!duration && (start || repeat || repeatDelay || yoyo)) ||
      start + tweenSpan(track) > 600.000001) fail('时间参数无效')
    if (!webEaseOptions(ease)) fail('缓动名称或参数无效，请检查回弹、弹性或阶梯参数')
    if (!record(from) || !record(to) || !Object.keys(to).length || Object.keys(to).length !== Object.keys(from).length)
      fail('必须明确给出相同属性的起点和终点')
    for (const key of Object.keys(to)) {
      if (vectorChannels.includes(key) && !vectorLayers.has(layer)) fail(key + ' 需要 SVG 图层')
      if (key.startsWith('attr.')) {
        if (!Object.hasOwn(from, key)) fail('SVG 属性需要同名的起点和终点')
        coordinates += validateVectorTrack(track, key, vectorLayers.get(layer))
        if (coordinates > 8192) fail('SVG 动画每个画面最多 8192 个数值')
      } else {
        const bounds = Object.hasOwn(limits, key) && limits[key]
        if (!bounds || !valid(from[key], ...bounds) || !valid(to[key], ...bounds) ||
            (!duration && from[key] !== to[key])) fail('属性或取值无效')
      }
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

function easeIn(family, t, both, args) {
  switch (family) {
    case 'sine': return 1 - Math.cos(Math.PI * t / 2)
    case 'back': return t ** 2 * (t - (args[0] ?? 1.70158) * (1 - t))
    case 'circ': return 1 - Math.sqrt(1 - t * t)
    case 'expo': return t * 2 ** (10 * (t - 1)) + (1 - t) * t ** 6
    case 'bounce': return 1 - bounceOut(1 - t)
    case 'elastic': {
      const [amplitude = 1, period = both ? .45 : .3] = args
      const angle = (1 - t) * 2 * Math.PI * Math.min(1, amplitude) / period
      const phase = Math.sqrt(Math.max(0, amplitude ** 2 - 1))
      return 2 ** (10 * (t - 1)) * (Math.cos(angle) - phase * Math.sin(angle))
    }
    default: return t ** (1 + Number(family[5]))
  }
}

export function webEaseAt(ease, t) {
  if (t <= 0) return 0
  if (t >= 1) return 1
  if (ease === 'none' || ease === 'linear' || ease === 'power0') return t
  const { family, direction, args } = webEaseOptions(ease)
  if (family === 'steps') return Math.floor((args[0] + 1) * t) / args[0]
  if (direction === 'in') return easeIn(family, t, false, args)
  if (direction === 'inOut') return t < .5 ? easeIn(family, 2 * t, true, args) / 2
    : 1 - easeIn(family, 2 * (1 - t), true, args) / 2
  return 1 - easeIn(family, 1 - t, false, args)
}

function progress(track, time) {
  const { start, duration, ease, repeat, repeatDelay = 0, yoyo } = track
  if (!duration) return 1
  // A stagger repeats as a single group. Reverse the group clock before
  // subtracting this child's offset, including the hold at both ends.
  const [before = 0, after = 0] = track.groupGap || []
  const width = before + duration + after
  const elapsed = Math.max(0, time - start + before)
  const period = width + repeatDelay
  // Hold the last value during the repeat pause, including its right edge.
  const cycle = Math.min(repeat, Math.max(0, Math.ceil(elapsed / period - 1e-10) - 1))
  const clock = Math.min(width, elapsed - cycle * period)
  const local = yoyo && cycle % 2 ? width - clock : clock
  const t = Math.min(1, Math.max(0, (local - before) / duration))
  const fraction = t < 1e-10 ? 0 : t > 1 - 1e-10 ? 1 : t
  return webEaseAt(ease, fraction)
}

export function webTweenPose(tracks, time) {
  const pose = {}
  for (const track of tracks) {
    const t = progress(track, time)
    for (const field in track.to) {
      if (time < track.start && Object.hasOwn(pose, field)) continue
      pose[field] = field.startsWith('attr.') ? attributeAt(track, field, t)
        : track.from[field] + (track.to[field] - track.from[field]) * t
    }
  }
  return pose
}
