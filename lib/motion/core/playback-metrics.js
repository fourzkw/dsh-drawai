// Small, bounded playback measurements. No timeline content, media paths,
// callbacks or frame buffers escape the player. Time spent waiting for a
// source and time between browser callbacks can overlap and are not summed.
export function createPlaybackMetrics() {
  let last, lastTick, sample, worst, skips, intervals, stalls
  let delay, retry, retries, held, preparing
  const rounded = (v) => Math.round(v * 10) / 10
  function boundary() {
    last = null
    lastTick = null
    delay = retries = preparing = 0
    retry = null
    held = false
  }
  function reset() {
    boundary()
    sample = worst = null
    skips = intervals = stalls = 0
  }
  reset()
  return {
    reset, boundary,
    tick(now) {
      if (lastTick !== null) delay = Math.max(delay, now - lastTick)
      lastTick = now
    },
    hold() { held = true },
    prepare(cost) { preparing = Math.max(preparing, cost) },
    wait(now) {
      retry ??= now
      retries++
    },
    submit(frame, fps, time, paintCost) {
      if (last && frame > last.frame) {
        const gap = time - last.time
        const dropped = frame - last.frame - 1
        const slow = gap >= Math.max(90, 2000 / fps)
        sample = { frame, previous: last.frame, skipped: dropped, gapMs: rounded(gap),
          callbackMs: rounded(delay), retries, waitMs: retry === null ? 0 : rounded(time - retry),
          prepareMs: rounded(preparing), paintMs: rounded(paintCost), held }
        if (!worst || sample.gapMs > worst.gapMs) worst = sample
        intervals++
        skips += dropped
        if (slow) stalls++
      }
      last = { frame, time }
      delay = retries = preparing = 0
      retry = null
      held = false
    },
    snapshot: () => ({ intervals, skips, stalls, last: sample && { ...sample }, worst: worst && { ...worst } }),
  }
}
