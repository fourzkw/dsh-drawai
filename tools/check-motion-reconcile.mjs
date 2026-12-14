import assert from 'node:assert/strict'
import { compareTimelines } from '../lib/motion/timeline-reconcile.js'
import { normalizeTimeline } from '../lib/motion/timeline-ops.js'
import { applyTimelineCommands } from '../lib/motion/commands.js'

const clip = (id, startFrame) => ({ id, shotId: id, startFrame, durationFrames: 36 })
const base = normalizeTimeline({
  version: 2, width: 640, height: 360, fps: 24, durationInFrames: 96,
  shots: ['radio', 'sign', 'city'].map((id) => ({ id, recipeId: 'graphic', graphic: { preset: 'title', title: id }, sourceDurationFrames: 48 })),
  tracks: [{ id: 'main', role: 'main', clips: [clip('radio', 0), clip('sign', 48)] }],
})
function change(timeline, clipId, opacity) {
  const next = structuredClone(timeline)
  next.tracks[0].clips.find((v) => v.id === clipId).opacity = opacity
  return next
}
const mine = change(base, 'radio', .2)
const latest = change(base, 'sign', .35)
const disjoint = compareTimelines(base, mine, latest)
assert.deepEqual(disjoint.errors, [])
assert.deepEqual(disjoint.timeline, change(latest, 'radio', .2))
assert.deepEqual(disjoint.changes.map((v) => v.id), ['radio', 'sign'])
assert.deepEqual(compareTimelines(base, mine, mine).timeline, mine)
const rival = change(latest, 'radio', .8)
const conflict = compareTimelines(base, mine, rival)
assert.equal(conflict.timeline, null)
assert.equal(conflict.conflicts.length, 1)
assert.equal(conflict.conflicts[0].id, 'radio')
const { key } = conflict.conflicts[0]
assert.deepEqual(compareTimelines(base, mine, rival, { [key]: 'mine' }).timeline, change(latest, 'radio', .2))
assert.deepEqual(compareTimelines(base, mine, rival, { [key]: 'latest' }).timeline, rival)
const removed = structuredClone(base)
removed.tracks[0].clips.shift()
assert.equal(compareTimelines(base, mine, removed).conflicts.length, 1)
const lock = structuredClone(base)
lock.tracks[0].locked = true
assert.match(compareTimelines(base, mine, lock).errors[0], /锁定/)
const left = structuredClone(base), right = structuredClone(base)
left.tracks[0].clips[0].durationFrames = 46
right.tracks[0].clips[1].startFrame = 40
assert.match(compareTimelines(base, left, right).errors[0], /重叠/)
assert.equal(compareTimelines(base, left, right).timeline, null)
const insert = (clipId, startFrame) => applyTimelineCommands(base, [{
  op: 'insert_clip', clipId, role: 'overlay', shotId: 'city', startFrame, durationFrames: 8,
}]).timeline
const overlay = compareTimelines(base, insert('detail', 50), insert('before', 12))
assert.deepEqual(overlay.errors, [])
assert.deepEqual(overlay.timeline.tracks.flatMap((t) => t.clips.map((v) => v.id)).sort(), ['before', 'detail', 'radio', 'sign'])
assert.equal(mine.tracks[0].clips[0].opacity, .2)
assert.equal(base.tracks[0].clips[0].opacity, 1)
console.log('PASS 按 ID 合并独立片段、并发插入、冲突选择、删除冲突、锁和重叠保护')
