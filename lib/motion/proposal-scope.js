// Candidate review and work allocation must agree on what can invalidate
// a clip. Unrelated edits elsewhere can advance the project revision.
import { decisionHash, rangeState } from './creative-guard.js'

export const proposalConflict = (reason) => Object.assign(new Error(reason), { code: 'candidate_conflict' })

export function proposalTarget(timeline, id) {
  for (const track of timeline.tracks) {
    const clip = track.clips.find((c) => c.id === id)
    if (clip) {
      if (track.locked) throw proposalConflict('目标轨道已锁定')
      return clip
    }
  }
  throw proposalConflict('目标片段已移除或移动至其他合成')
}

// Include media contents, nested graphics, audio, transitions and approvals.
// A disjoint edit is allowed. Changing the visible result inside the same
// interval, even on another layer, requires a new proposal.
export function proposalDependencies(dir, timeline, range) {
  const state = rangeState(dir, timeline, range)
  const rows = new Set(state.rows.map((v) => v.id))
  const layers = timeline.tracks.filter((t) => rows.has(t.id)).map(({ clips, ...rest }) => rest)
  return decisionHash({ state, layers, creative: timeline.creative, audioMix: timeline.audioMix })
}
