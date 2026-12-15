import { structuredDrawing } from './source-adapters.js'

// A sequence is a reusable picture source. Its tracks address the same asset
// pool, with their own local frame coordinates and clip IDs.
export function sequenceTimeline(parent, source) {
  return {
    width: parent.width, height: parent.height, fps: parent.fps, version: parent.version,
    style: parent.style, durationInFrames: source.sourceDurationFrames, shots: parent.shots,
    tracks: source.sequence.tracks, transitions: source.sequence.transitions || [],
  }
}

export function captureSequence(timeline, { clipIds, name, sourceId }) {
  if (!sourceId || timeline.shots.some((s) => s.id === sourceId)) throw new Error('子序列需要唯一 sourceId')
  const ids = new Set(clipIds)
  const selected = timeline.tracks.flatMap((track) => track.clips.filter((clip) => ids.has(clip.id)))
  if (!ids.size || selected.length !== ids.size) throw new Error('子序列需要有效的画面片段')
  const start = Math.min(...selected.map((c) => c.startFrame))
  const duration = Math.max(...selected.map((c) => c.startFrame + c.durationFrames)) - start
  const tracks = timeline.tracks.map((track) => ({
    ...track, locked: false, clips: track.clips.filter((clip) => ids.has(clip.id)).map(({ sceneId, groupId, ...clip }) =>
      ({ ...clip, startFrame: clip.startFrame - start })),
  }))
  const transitions = (timeline.transitions || []).filter((t) => ids.has(t.fromClipId) && ids.has(t.toClipId))
  const source = { id: sourceId, name: name || '子序列', recipeId: 'sequence', file: '',
    sourceDurationFrames: duration, sequence: { tracks, transitions } }
  return { ...timeline, shots: [...timeline.shots, source] }
}

export function validateSequences(timeline, normalizeTrack, normalizeTransitions) {
  const sources = new Map(timeline.shots.map((s) => [s.id, s]))
  const sequences = timeline.shots.filter((s) => s.recipeId === 'sequence')
  if (!sequences.length) return
  for (const source of sequences) {
    const tracks = source.sequence?.tracks
    if (!Array.isArray(tracks) || !tracks.length || tracks[0].role !== 'main') throw new Error('子序列缺少主轨')
    const local = sequenceTimeline(timeline, source)
    const ids = new Set()
    local.tracks = tracks.map((row, i) => {
      const track = normalizeTrack(row, local, i)
      if ((i > 0 && track.role !== 'overlay') || track.kind !== 'video') throw new Error('子序列包含无效轨道')
      let end = 0
      for (const clip of track.clips) {
        if (ids.has(clip.id)) throw new Error('子序列片段 ID 重复')
        ids.add(clip.id)
        if (!i && clip.startFrame < end) throw new Error('子序列主轨片段重叠')
        end = clip.startFrame + clip.durationFrames
        if (end > local.durationInFrames) throw new Error('子序列片段越界')
        const child = sources.get(clip.shotId)
        if (['video', 'sequence'].includes(child.recipeId) && clip.inOffset + (clip.durationFrames - 1) * (clip.speed || 1) >= child.sourceDurationFrames)
          throw new Error('子序列引用超出素材时长')
      }
      return track
    })
    source.sequence = { tracks: local.tracks, transitions: normalizeTransitions(local.transitions, local) }
  }
  let count = 0
  const visit = (tracks, parents) => {
    for (const track of tracks) for (const clip of track.clips) {
      if (++count > 30000) throw new Error('子序列展开的片段过多')
      const shot = sources.get(clip.shotId)
      if (shot.recipeId !== 'sequence') continue
      if (parents.includes(shot.id)) throw new Error('子序列循环引用')
      if (parents.length >= 8) throw new Error('子序列嵌套超过 8 层')
      if (clip.inOffset + clip.durationFrames > shot.sourceDurationFrames) throw new Error('片段超出子序列时长')
      visit(shot.sequence.tracks, [...parents, shot.id])
    }
  }
  visit(timeline.tracks, [])
  for (const s of sequences) visit(s.sequence.tracks, [s.id])
}

export function pictureNeedsFonts(plan) {
  if (plan.subtitles?.length) return true
  for (const clip of allPlanClips(plan)) {
    if (clip.recipeId === 'scene' || structuredDrawing(clip) || (clip.recipeId === 'graphic' && !['three', 'lottie'].includes(clip.graphic?.preset))) return true
  }
  return false
}

export function* allPlanClips(plan) {
  for (const clip of plan.shots) {
    yield clip
    if (clip.recipeId === 'sequence' && clip.childPlan) yield* allPlanClips(clip.childPlan)
  }
}
