// Browser + local service. Compare by persistent IDs. Treat individual clips,
// sources and cues as indivisible edits. Reconstruct order separately, so a
// reorder cannot discard an unrelated parameter change.
import { serializeTimeline } from './timeline-ops.js'

function equal(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]))
}

const collections = ['shots', 'tracks', 'audio', 'subtitles', 'scenes', 'placeholders', 'transitions']
const names = { tracks: '轨道', audio: '音频', subtitles: '字幕', shots: '素材', clips: '片段', scenes: '场景',
  placeholders: '占位', transitions: '转场', settings: '工程', order: '顺序' }
function idOf(row, kind) {
  if (row?.id) return row.id
  if (kind === 'transitions' && row?.fromClipId && row?.toClipId) return JSON.stringify([row.fromClipId, row.toClipId])
  return null
}
function records(items, kind) {
  const map = new Map()
  for (const row of items) {
    const id = idOf(row, kind)
    if (!id || map.has(id)) return null
    map.set(id, row)
  }
  return map
}

function layers(timeline) {
  const clips = []
  const tracks = timeline.tracks.map(({ clips: items, ...track }) => {
    for (const clip of items) clips.push({ id: clip.id, trackId: track.id, item: clip })
    if (track.role === 'overlay') delete track.name
    return track
  })
  return { clips, tracks }
}

function byOrder(selected, preferred, extra) {
  // Insert new records after the nearest retained predecessor. Preserve the
  // chosen branch's relative order. Clusters with no anchor belong in front.
  const order = new Set(preferred.filter((id) => selected.has(id)))
  const tail = new Map()
  let anchor = null
  for (const id of extra) {
    if (order.has(id)) anchor = id
    else if (selected.has(id)) {
      if (!tail.has(anchor)) tail.set(anchor, [])
      tail.get(anchor).push(id)
    }
  }
  const ids = new Set([...(tail.get(null) || []), ...[...order].flatMap((id) => [id, ...(tail.get(id) || [])]), ...selected.keys()])
  return [...ids].map((id) => selected.get(id))
}

export function compareTimelines(base, local, disk, choices = {}) {
  const changes = []
  const errors = []
  function choose(kind, id, before, mine, latest) {
    const changedHere = !equal(before, mine)
    const changedThere = !equal(before, latest)
    if (!changedHere && !changedThere) return latest
    const key = JSON.stringify([kind, id])
    const conflict = changedHere && changedThere && !equal(mine, latest)
    const resolution = Object.hasOwn(choices, key) && ['mine', 'latest'].includes(choices[key]) ? choices[key] : null
    const side = conflict ? resolution : changedHere && !changedThere ? 'mine' : 'latest'
    changes.push({ key, kind, id, label: names[kind], before, mine, latest, changedHere, changedThere, conflict, resolution })
    return side === 'mine' ? mine : latest
  }
  function order(kind, selected, [before, mine, latest]) {
    const common = new Set(before)
    const a = new Set(mine), b = new Set(latest)
    const retained = (id) => common.has(id) && a.has(id) && b.has(id) && selected.has(id)
    const localOrder = mine.filter(retained)
    const next = choose('order', kind, before.filter(retained), localOrder, latest.filter(retained))
    return next === localOrder ? byOrder(selected, mine, latest) : byOrder(selected, latest, mine)
  }
  function mergeRows(kind, lists) {
    const groups = lists.map((list) => records(list, kind))
    if (groups.some((group) => !group)) {
      if (kind === 'clips' || kind === 'tracks') throw new Error(names[kind] + '标识缺失或重复，请检查工程')
      return choose('settings', kind, ...lists)
    }
    const selected = new Map()
    const ids = groups.map((group) => [...group.keys()])
    for (const id of new Set(ids.flat())) {
      const value = choose(kind, id, ...groups.map((group) => group.get(id)))
      if (value !== undefined) selected.set(id, value)
    }
    return kind === 'clips' ? [...selected.values()] : order(kind, selected, ids)
  }

  let timeline = null
  try {
    const inputs = [base, local, disk].map((value) => serializeTimeline(value))
    const output = Object.create(null)
    for (const key of new Set(inputs.flatMap((t) => Object.keys(t)))) {
      if (collections.includes(key)) continue
      const selected = choose('settings', key, ...inputs.map((t) => t[key]))
      if (selected !== undefined) output[key] = selected
    }
    for (const key of collections) {
      if (key === 'tracks' || !inputs.some((t) => t[key] !== undefined)) continue
      const lists = inputs.map((t) => t[key] || [])
      if (key === 'shots') {
        // These times are projections from the main track, not source edits.
        const projection = (t) => new Set(t.tracks[0].clips.map((c) => c.shotId))
        const projected = inputs.map(projection)
        const shared = new Set([...projected[0]].filter((id) => projected.every((set) => set.has(id))))
        for (const items of lists) for (const item of items) if (shared.has(item.id)) {
          delete item.startFrame
          delete item.durationFrames
        }
      }
      const values = mergeRows(key, lists)
      if (values.length || disk[key] !== undefined || local[key] !== undefined) output[key] = values
    }
    const groups = inputs.map(layers)
    const trackRows = mergeRows('tracks', groups.map((v) => v.tracks))
    const tracks = new Map(trackRows.map((row) => [row.id, new Map()]))
    const clips = mergeRows('clips', groups.map((v) => v.clips))
    const sources = new Set(output.shots.map((v) => v.id))
    for (const { trackId, item } of clips) {
      if (!tracks.has(trackId)) throw new Error('片段 ' + item.id + ' 所在轨道已移除')
      if (!sources.has(item.shotId)) throw new Error('片段 ' + item.id + ' 缺少素材 ' + item.shotId)
      tracks.get(trackId).set(item.id, item)
    }
    let overlay = 0
    output.tracks = trackRows.map((row) => {
      const items = [...tracks.get(row.id).values()].sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))
      if (row.role === 'overlay') row.name = ++overlay === 1 ? '画面叠加' : '画面叠加 ' + overlay
      if (row.role === 'main') {
        for (let i = 1; i < items.length; i++) {
          if (items[i - 1].startFrame + items[i - 1].durationFrames > items[i].startFrame)
            throw new Error('主轨重叠，请先调整时间位置 ' + items[i - 1].id + ' / ' + items[i].id)
        }
      }
      return { ...row, clips: items }
    })
    if (output.tracks.filter((t) => t.role === 'main').length !== 1) throw new Error('主轨数量异常')
    const diskTracks = new Map(inputs[2].tracks.map((t) => [t.id, t]))
    for (const t of output.tracks) {
      const prior = diskTracks.get(t.id)
      if (prior?.locked && t.locked && !equal(t.clips, prior.clips)) throw new Error('轨道已锁定，无法保留该轨道的本地修改 ' + prior.name)
    }
    const normalized = serializeTimeline(output)
    if (!equal(normalized.tracks, output.tracks)) throw new Error('合并会改变片段、轨道或编组，请检查依赖的素材和片段')
    if (output.transitions && !equal(normalized.transitions, output.transitions)) throw new Error('合并会改变已有转场，请检查相邻镜头')
    timeline = normalized
  } catch (error) { errors.push(error.message || String(error)) }
  const conflicts = changes.filter((row) => row.conflict)
  const unresolved = conflicts.filter((row) => !row.resolution)
  return { changes, conflicts, unresolved, errors, timeline: unresolved.length ? null : timeline }
}
