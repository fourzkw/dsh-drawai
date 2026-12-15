// A sequence can occur many times, including several repeats of a parent.
// Clip ids are local to their owner. An ordered clip path names one use.
function step(parent, track, clip, source) {
  const origin = parent.origin + clip.startFrame - (clip.inOffset || 0)
  const startFrame = Math.max(parent.startFrame, parent.origin + clip.startFrame)
  const endFrame = Math.min(parent.endFrame, parent.origin + clip.startFrame + clip.durationFrames)
  const visible = parent.visible && startFrame < endFrame
  return { instancePath: [...parent.instancePath, clip.id], sourceId: source.id, clipId: clip.id,
    trackId: track.id, name: source.name || source.label || source.id, locked: parent.locked || track.locked === true,
    origin, visible, startFrame, endFrame: visible ? endFrame : startFrame,
    localStart: visible ? startFrame-origin : 0, localEnd: visible ? endFrame-origin : 0 }
}

const root = (timeline) => ({ instancePath: [], visible: true, startFrame: 0, endFrame: timeline.durationInFrames, origin: 0, locked: false })

export function sequenceInstances(timeline) {
  const pool = new Map(timeline.shots.filter((s) => s.recipeId === 'sequence').map((s) => [s.id, s]))
  const results = []
  if (!pool.size) return results
  function walk(parent, tracks) {
    for (const track of tracks) for (const clip of track.clips) {
      const source = pool.get(clip.shotId)
      if (!source) continue
      if (parent.instancePath.length >= 8 || results.length >= 30000) throw new Error('子序列路径超过工程上限')
      const item = step(parent, track, clip, source)
      results.push(item)
      walk(item, source.sequence.tracks)
    }
  }
  walk(root(timeline), timeline.tracks)
  return results
}

export function sequenceTrail(timeline, instancePath) {
  if (!Array.isArray(instancePath) || !instancePath.length || instancePath.length > 8 ||
    instancePath.some((id) => typeof id !== 'string' || !id)) throw new Error('instancePath 需要从主合成开始的 1–8 个片段 ID')
  const entries = []
  let parent = root(timeline), tracks = timeline.tracks
  for (const id of instancePath) {
    const track = tracks.find((t) => t.clips.some((clip) => clip.id === id))
    const clip = track?.clips.find((item) => item.id === id)
    const source = clip && timeline.shots.find((s) => s.id === clip.shotId && s.recipeId === 'sequence')
    if (!source) throw new Error('当前引用路径不存在子序列片段 ' + id)
    parent = step(parent, track, clip, source)
    entries.push(parent)
    tracks = source.sequence.tracks
  }
  return entries
}

export function globalSequenceFrame(entry, localFrame) {
  if (!entry?.visible || localFrame < entry.localStart || localFrame >= entry.localEnd) return null
  return entry.origin + localFrame
}

export function localSequenceFrame(entry, globalFrame) {
  if (!entry?.visible) return 0
  return (globalFrame >= entry.startFrame && globalFrame < entry.endFrame ? globalFrame : entry.startFrame) - entry.origin
}

function rewire(tracks, clipId, sourceId) {
  return tracks.map((track) => ({ ...track, clips: track.clips.map((clip) =>
    clip.id === clipId ? { ...clip, shotId: sourceId } : clip) }))
}

// Copy on first write only, starting at the first shared ancestor. The
// original sources, unrelated branches, media bytes and transforms survive.
export function prepareSequenceEdit(timeline, sourceId, options, createId) {
  if (options.instancePath === undefined) {
    if (sequenceInstances(timeline).some((entry) => entry.sourceId === sourceId && entry.locked))
      throw new Error('母版被锁定轨道引用，请选择未锁定的实例或先解锁')
    return { timeline, sourceId, isolated: [] }
  }
  const trail = sequenceTrail(timeline, options.instancePath)
  if (trail.at(-1).sourceId !== sourceId) throw new Error('当前片段引用已变化，请重新查询子序列路径')
  if (trail.at(-1).locked) throw new Error('当前引用位于锁定轨道中')
  const counts = new Map()
  for (const holder of [timeline, ...timeline.shots.map((s) => s.sequence).filter(Boolean)]) {
    for (const t of holder.tracks) for (const clip of t.clips) counts.set(clip.shotId, (counts.get(clip.shotId) || 0) + 1)
  }
  for (const rule of timeline.creative?.brief?.rules || []) {
    if (rule.check === 'template') counts.set(rule.sourceId, (counts.get(rule.sourceId) || 0) + 1)
  }
  const start = trail.findIndex((entry) => counts.get(entry.sourceId) > 1)
  if (start < 0) return { timeline, sourceId, isolated: [] }
  const ids = options.instanceSourceIds ?? trail.map(() => createId('instance'))
  if (!Array.isArray(ids) || ids.length !== trail.length || ids.some((id) => typeof id !== 'string' ||
    !id.trim() || id.length > 180 || timeline.shots.some((s) => s.id === id)) || new Set(ids).size !== ids.length)
    throw new Error('instanceSourceIds 应与引用路径等长且 ID 唯一')
  let { tracks } = timeline
  const shots = timeline.shots.slice()
  const isolated = []
  for (let i = start; i < trail.length; i++) {
    const entry = trail[i], id = ids[i]
    const original = shots.find((s) => s.id === entry.sourceId)
    const next = { ...original, id, name: (original.name || original.id) + ' · 独立',
      sequence: { ...original.sequence } }
    if (i === 0) tracks = rewire(tracks, entry.clipId, id)
    else {
      const owner = i === start ? trail[i-1].sourceId : ids[i-1]
      const index = shots.findIndex((s) => s.id === owner)
      const parent = shots[index]
      shots[index] = { ...parent, sequence: { ...parent.sequence, tracks: rewire(parent.sequence.tracks, entry.clipId, id) } }
    }
    shots.push(next)
    isolated.push({ original: entry.sourceId, sourceId: id })
  }
  return { timeline: { ...timeline, tracks, shots }, sourceId: ids.at(-1), isolated }
}
