// The decoder belongs to the clip. Reusing the same element for DOM and
// WebGL keeps its time, original audio and decoded frames across effects.
export function registerBrowserMedia(registry, urlOf) {
  for (const engine of ['video', 'image']) {
    registry.register(engine, {
      output: 'media',
      create({ resource }, { fail, signal }) {
        const video = engine === 'video'
        const el = document.createElement(video ? 'video' : 'img')
        let broken = false
        if (video) {
          el.playsInline = true
          el.preload = 'auto'
        }
        el.onerror = () => { broken = true }
        el.src = urlOf(resource)
        function suspend() { if (video && !el.paused) el.pause() }
        return {
          renderFrame({ clip, state, prewarmFrame }, { frame, playing, fps, exact }) {
            const warm = prewarmFrame != null
            if (broken) {
              if (warm) return null
              throw new Error('浏览器无法解码素材 ' + resource)
            }
            if (!video) return el.complete && el.naturalWidth ? el : null
            if (el.readyState < 1) return null
            const live = playing && !warm && frame === state.projectFrame
            if (!live) suspend()
            el.muted = warm || frame !== state.projectFrame
            const speed = clip.speed || 1
            if (el.playbackRate !== speed) el.playbackRate = speed
            // Stay just inside the target frame, avoiding a round down to the
            // previous microsecond at non-integral frame boundaries.
            const target = Math.min(el.duration, state.sourceFrame / fps + 0.0005)
            const tolerance = live && !exact ? 0.09 : 0.45 / fps
            if (Math.abs(target - el.currentTime) > tolerance && (!live || !el.seeking))
              el.currentTime = target
            if (live && el.paused && !el.seeking) el.play().catch((error) => {
              if (error.name !== 'AbortError' && !signal.aborted) fail(error)
            })
            return el.readyState >= 2 && !el.seeking ? el : null
          },
          suspend,
          dispose() {
            el.onerror = null
            suspend()
            el.removeAttribute('src')
            if (video) el.load()
            el.remove()
          },
        }
      },
    })
  }
}
