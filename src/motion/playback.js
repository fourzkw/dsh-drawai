import { pathHeading, putKeyframe } from './keyframes.js'

// UI playhead follows input immediately. At most one speculative seek per
// animation tick, then one unconditional exact seek when the pointer settles.
export function createSeekScheduler({ player, display, request = requestAnimationFrame, cancel = cancelAnimationFrame }) {
  let pending = null, target = null, last = null
  function flush() {
    pending = null
    if (target !== null && target !== last) {
      last = target
      player()?.seekTo(target)
    }
  }
  function reset() {
    if (pending !== null) cancel(pending)
    pending = last = target = null
  }
  return {
    move(frame) {
      if (target === null) player()?.pause()
      target = frame
      display(frame, false)
      if (pending === null) pending = request(flush)
    },
    settle(frame) {
      reset()
      display(frame, true)
      player()?.seekTo(frame)
    },
    accepts: (frame) => target === null || frame === target,
    dispose: reset,
  }
}

export function fitViewport(width, height, projectWidth, projectHeight) {
  const scale = Math.min(width / projectWidth, height / projectHeight)
  return { scale, left: (width - projectWidth * scale) / 2, top: (height - projectHeight * scale) / 2 }
}

// Move animated channels by inserting a key at the local time, preserving
// existing interpolation. Static channels remain static.
export function transformCommand(clip, local, changes) {
  let keys = clip.keyframes || []
  const transform = { ...clip.transform }
  let animated = false
  for (const [name, input] of Object.entries(changes)) {
    const value = name === 'rotation' ? input - pathHeading(keys, local) : input
    const property = 'transform.' + name
    const channel = keys.filter((k) => k.property === property)
    if (!channel.length) { transform[name] = value; continue }
    animated = true
    keys = putKeyframe(keys, property, local, value)
  }
  return { op: 'transform_clip', clipId: clip.id, transform, ...(animated ? { keyframes: keys } : {}) }
}
