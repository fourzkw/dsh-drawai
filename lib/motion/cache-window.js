import { pictureSlice } from './scene-pack.js'

// Per-project limit for newly published range renders. Originals, exports,
// historical snapshots and active sessions are never candidates for eviction.
export function rangeBudgetBytes(profile) {
  return (profile === 'compact' ? 256 : profile === 'extended' ? 4096 : 1024) * 1024 * 1024
}

// Half-open interval. Include both sides of cuts even if one source is
// frozen outside its normal range. Captions and standalone audio stay live.
export function cacheWindow(plan, frame) {
  const size = Math.max(1, Math.round(plan.fps * 3))
  if (!Number.isInteger(frame) || frame < 0 || frame >= plan.durationFrames) throw new Error('缓存起点越界')
  const start = Math.floor(frame / size) * size
  return { start, end: Math.min(start + size, plan.durationFrames) }
}

export function cacheSignature(plan, { start, end }) {
  const { transitions, shots } = pictureSlice(plan, [[start, end]])
  return JSON.stringify([plan.width, plan.height, plan.fps, plan.render, start, end, transitions, shots],
    (key, value) => {
      if (key === 'sceneModule' && value?.revision) return value.revision
      return ['previewVideo', 'previewFile', 'previewUrl'].includes(key) ? undefined : value
    })
}
