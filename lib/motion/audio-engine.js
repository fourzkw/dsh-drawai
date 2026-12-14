import { cueGain, duckWindows } from './audio-plan.js'

// The transport supplies project frames. Each active cue owns one
// MediaElementSource, never a second transport or an independent timer.
export function createAudioMixer(urlOf, fail) {
  let context, voices = [], cues = [], fps
  const active = new Map()
  function release(item) {
    active.delete(item.cue.id)
    item.el.onerror = null
    item.el.pause()
    item.source.disconnect()
    item.gain.disconnect()
    item.el.removeAttribute('src')
    item.el.load()
  }
  function pause() {
    for (const item of active.values()) item.el.pause()
  }
  return {
    update(plan) {
      fps = plan.fps
      cues = plan.audio || []
      voices = duckWindows(cues)
      for (const item of active.values()) {
        const next = cues.find((c) => c.id === item.cue.id)
        if (!next || item.cue.file !== next.file) release(item)
        else item.cue = next
      }
    },
    start() {
      if (!cues.length) return
      if (!context) context = new AudioContext()
      context.resume().catch(fail)
    },
    // A suspended context does not advance. Hand the transport back to its
    // monotonic fallback until resume() has really completed.
    audioTime: () => cues.length && context?.state === 'running' ? context.currentTime : null,
    sync(frame, exact) {
      for (const item of active.values()) {
        if (frame < item.cue.from || frame >= item.cue.from + item.cue.durationInFrames) release(item)
      }
      for (const cue of cues) {
        const local = frame - cue.from
        if (local < 0 || local >= cue.durationInFrames) continue
        let item = active.get(cue.id)
        if (!item) {
          const el = new Audio(urlOf(cue.file))
          el.onerror = () => fail(new Error('音轨解码失败'))
          const source = context.createMediaElementSource(el)
          const gain = context.createGain()
          source.connect(gain).connect(context.destination)
          item = { cue, el, gain, source }
          active.set(cue.id, item)
        }
        const { el, gain } = item
        if (el.readyState < 1) continue
        const trim = Math.round(cue.trimStart * fps) / fps
        const length = el.duration - trim
        const t = local / fps
        if (length <= 0 || (!cue.loop && t >= length)) { el.pause(); continue }
        const target = trim + (cue.loop ? t % length : t)
        if (exact || (!el.seeking && Math.abs(el.currentTime - target) > 0.075)) el.currentTime = target
        gain.gain.setTargetAtTime(cueGain(cue, local, voices), context.currentTime, 0.005)
        if (el.paused) el.play().catch((error) => { if (error.name !== 'AbortError' && active.has(cue.id)) fail(error) })
      }
    },
    pause,
    dispose() {
      for (const item of active.values()) release(item)
      context?.close().catch(() => {})
    },
  }
}
