// Portable numeric tracks. All stored fields are rechecked when a project is
// loaded, including projects created by an AI command rather than the importer.
const limits = { x: [-65536, 65536], y: [-65536, 65536], rotation: [-36000, 36000],
  scaleX: [-64, 64], scaleY: [-64, 64], opacity: [0, 1] }
const fields = new Set(['layer', 'from', 'to', 'start', 'duration', 'ease', 'repeat', 'yoyo'])
const fail = (message) => { throw new Error('HTML 动画时间线' + message) }
const record = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const valid = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi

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

export function validateWebTweens(tracks, counts) {
  if (!Array.isArray(tracks) || !tracks.length || tracks.length > 256) fail('需要 1 到 256 段动画')
  const end = new Map()
  for (const track of tracks) {
    if (!record(track) || Object.keys(track).some((k) => !fields.has(k))) fail('包含未知字段')
    const { layer, from, to, start, duration, ease, repeat, yoyo } = track
    if (counts.get(layer) !== 1) fail('要求每个目标对应唯一元素')
    if (!valid(start, 0, 600) || !valid(duration, 0, 600) ||
      !Number.isInteger(repeat) || repeat < 0 || repeat > 100 || typeof yoyo !== 'boolean' ||
      (!duration && (start || repeat || yoyo)) || start + duration * (repeat + 1) > 600.000001) fail('时间参数无效')
    if (typeof ease !== 'string' || !/^(?:none|linear|power0|(?:sine|power[1-4])(?:\.in|\.out|\.inOut)?)$/.test(ease))
      fail('只支持 none、linear、power0 到 power4 与 sine 缓动')
    if (!record(from) || !record(to) || !Object.keys(to).length || Object.keys(to).length !== Object.keys(from).length)
      fail('必须明确给出相同属性的起点和终点')
    for (const key of Object.keys(to)) {
      const bounds = Object.hasOwn(limits, key) && limits[key]
      if (!bounds || !valid(from[key], ...bounds) || !valid(to[key], ...bounds) ||
          (!duration && from[key] !== to[key])) fail('属性或取值无效')
      const channel = layer + ':' + key
      if ((end.get(channel) ?? 0) > start + 1e-8) fail('同一属性的动画应按时间顺序排列且不能重叠')
      end.set(channel, start + duration * (repeat + 1))
    }
  }
}

function progress(track, time) {
  const { start, duration, ease, repeat, yoyo } = track
  if (!duration) return 1
  const elapsed = Math.min(repeat + 1, Math.max(0, (time - start) / duration))
  // Exactly on a repeat boundary GSAP still shows the preceding end.
  const cycle = Math.max(0, Math.ceil(elapsed - 1e-10) - 1)
  let t = Math.min(1, elapsed - cycle)
  if (yoyo && cycle % 2) t = 1 - t
  if (ease === 'none' || ease === 'linear' || ease === 'power0') return t
  const sine = ease.startsWith('sine')
  const power = sine ? 0 : 1 + Number(ease[5])
  if (ease.endsWith('.inOut')) return sine ? .5 - .5 * Math.cos(Math.PI * t)
    : t < .5 ? (2 * t) ** power / 2 : 1 - (2 * (1 - t)) ** power / 2
  if (ease.endsWith('.in')) return sine ? 1 - Math.cos(Math.PI * t / 2) : t ** power
  return sine ? Math.sin(Math.PI * t / 2) : 1 - (1 - t) ** power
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
