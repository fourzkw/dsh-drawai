import { createGainEvaluator, indexCues } from './audio-plan.js'
import { createAudioBufferPool } from './core/audio-buffer-pool.js'
import { synchronizedRate } from './core/transport-clock.js'

// Active voices are uncapped. The extra one-second lookahead is bounded and
// starts with the nearest cue, even on very long, randomly ordered timelines.
export function indexUpcoming(cues, fps, budget = 8) {
  const sorted = cues.slice().sort((a, b) => a.from - b.from)
  return (frame) => {
    let lo = 0, hi = sorted.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (sorted[mid].from <= frame) lo = mid + 1
      else hi = mid
    }
    const next = []
    for (; lo < sorted.length && next.length < budget && sorted[lo].from <= frame + fps; lo++) next.push(sorted[lo])
    return next
  }
}

// Anchor the first sample to project time, including the fractional frame
// carried by the transport. Schedule fades and voice ducking on the audio
// graph so that a late animation callback cannot erase a one-frame sound.
export function scheduleBuffer(context, buffer, cue, fps, position, gainAt) {
  const now = context.currentTime
  const local = Math.max(0, position - cue.from)
  const start = now + Math.max(0, cue.from - position) / fps
  const trim = Math.round(cue.trimStart * fps) / fps
  const length = buffer.duration - trim
  if (!(length > 0) || (!cue.loop && local / fps >= length) || local >= cue.durationInFrames) return null
  const offset = trim + (cue.loop ? (local / fps) % length : local / fps)
  const source = context.createBufferSource(), gain = context.createGain()
  source.buffer = buffer
  source.loop = cue.loop
  if (cue.loop) {
    source.loopStart = trim
    source.loopEnd = buffer.duration
  }
  source.connect(gain).connect(context.destination)
  const volume = gain.gain
  const first = Math.floor(local)
  const a = gainAt(cue, first), b = gainAt(cue, first + 1)
  volume.setValueAtTime(a + (b - a) * (local - first), start)
  if (cue.fadeIn || cue.fadeOut || cue.duck) {
    for (let i = first + 1; i <= cue.durationInFrames; i++)
      volume.linearRampToValueAtTime(gainAt(cue, i), start + (i - local) / fps)
  }
  source.start(start, offset)
  source.stop(start + (cue.durationInFrames - local) / fps)
  return () => {
    source.stop()
    source.disconnect()
    gain.disconnect()
  }
}

export function createAudioMixer(urlOf, fail, { buffers = createAudioBufferPool() } = {}) {
  let context, gainAt, cuesAt, upcoming, cues = [], fps, closed = false
  const items = new Map()
  function silence(item) {
    item.cancel?.()
    item.cancel = null
    item.scheduled = false
    item.el?.pause()
    item.started = false
  }
  function release(item) {
    items.delete(item.cue.id)
    silence(item)
    if (!item.el) return
    item.el.onerror = null
    item.source?.disconnect()
    item.gain?.disconnect()
    item.el.removeAttribute('src')
    item.el.load()
  }
  function pause() {
    for (const item of items.values()) silence(item)
  }
  function stream(item, position, live) {
    const { cue } = item
    if (!item.el) {
      const el = item.el = new Audio()
      el.preload = 'auto'
      el.onerror = () => { item.error = true }
      el.src = item.url
    }
    const el = item.el
    const local = position - cue.from
    if (item.error) {
      if (live && local >= 0) throw new Error('音轨解码失败 ' + cue.file)
      return
    }
    if (el.readyState < 1) return
    const trim = Math.round(cue.trimStart * fps) / fps
    const length = el.duration - trim
    const t = Math.max(0, local) / fps
    if (length <= 0 || (!cue.loop && t >= length)) { el.pause(); return }
    const target = trim + (cue.loop ? t % length : t)
    if (!live || local < 0) {
      if (!el.seeking && Math.abs(el.currentTime - target) > .001) el.currentTime = target
      return
    }
    if (!item.source) {
      item.source = context.createMediaElementSource(el)
      item.gain = context.createGain()
      item.source.connect(item.gain).connect(context.destination)
    }
    const gain = item.gain.gain
    if (!item.started) {
      gain.cancelScheduledValues(context.currentTime)
      gain.setValueAtTime(gainAt(cue, local), context.currentTime)
    } else gain.setTargetAtTime(gainAt(cue, local), context.currentTime, .005)
    const drift = target - el.currentTime
    const jump = Math.abs(drift) > (item.started ? .075 : .012)
    const rate = jump ? 1 : synchronizedRate(1, drift)
    if (el.playbackRate !== rate) el.playbackRate = rate
    if (!el.seeking && jump) el.currentTime = target
    if (el.paused) {
      item.started = true
      el.play().catch((error) => {
        if (error.name !== 'AbortError' && items.get(cue.id) === item && item.started) fail(error)
      })
    }
  }
  return {
    update(plan) {
      fps = plan.fps
      cues = plan.audio || []
      gainAt = createGainEvaluator(cues)
      cuesAt = indexCues(cues)
      upcoming = indexUpcoming(cues, fps)
      for (const item of items.values()) release(item)
    },
    start() {
      if (!cues.length) return
      if (!context) context = new AudioContext()
      context.resume().catch((error) => { if (!closed) fail(error) })
    },
    audioTime: () => cues.length && context?.state === 'running' ? context.currentTime : null,
    holdStreams() {
      // BufferSource start/stop times already follow this AudioContext.
      // Pausing them would lose a one-frame cue at the interruption point.
      for (const item of items.values()) if (item.el) {
        item.el.pause()
        item.started = false
      }
    },
    sync(frame, exact, position = frame, live = true) {
      if (closed) return
      if (exact) pause()
      const visible = [...cuesAt(frame), ...upcoming(frame)]
      const keep = new Set(visible.map((cue) => cue.id))
      for (const item of items.values()) if (!keep.has(item.cue.id)) release(item)
      const loading = new Set(), active = new Set()
      for (const cue of visible) {
        let item = items.get(cue.id)
        if (!item) {
          item = { cue, url: urlOf(cue.file) }
          items.set(cue.id, item)
        }
        if (item.scheduled) { active.add(item.url); continue }
        if (!item.el && cue.durationInFrames <= fps * 10 && cue.trimStart < 12) {
          const entry = buffers.request(item.url)
          if (entry?.controller) { loading.add(item.url); active.add(item.url); continue }
          if (entry?.buffer) {
            active.add(item.url)
            if (live && context.state === 'running') {
              item.cancel = scheduleBuffer(context, entry.buffer, cue, fps, position, gainAt)
              item.scheduled = true
            }
            continue
          }
          if (!entry && cue.from > frame) continue
        }
        stream(item, position, live)
      }
      buffers.cancelUnused(loading, active)
    },
    pause,
    dispose() {
      closed = true
      for (const item of items.values()) release(item)
      buffers.dispose()
      context?.close().catch(() => {})
    },
  }
}
