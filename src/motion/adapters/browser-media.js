import { synchronizedRate } from '../core/transport-clock.js'
import { registerImageSequence } from './image-sequence.js'

// The decoder belongs to the clip. Reusing the same element for DOM and
// WebGL keeps its time, original audio and decoded frames across effects.
export function registerBrowserMedia(registry, urlOf, { svgUrl } = {}) {
  registerImageSequence(registry, urlOf)
  for (const engine of ['video', 'image']) {
    registry.register(engine, {
      output: 'media',
      fallback({ resource, clip }) {
        if (clip.preview && (resource === clip.previewVideo || resource === clip.previewFile)) return clip.file
      },
      create({ resource }, { fail, signal }) {
        const video = engine === 'video'
        const el = document.createElement(video ? 'video' : 'img')
        const proxy = video && /^__preview\/videos\/v-[^/]+-709-g15\.mp4$/i.test(resource)
        const owner = {}
        const url = urlOf(resource)
        let pool = null, decoder
        let broken = false
        if (video) {
          el.playsInline = true
          el.preload = 'auto'
        }
        el.onerror = () => { broken = true }
        if (!video && svgUrl && /\.svg$/i.test(resource)) {
          svgUrl(url, resource, signal).then((src) => {
            if (!signal.aborted) el.src = src
          }).catch(fail)
        } else if (!proxy) el.src = url
        function suspend() { if (video && !el.paused) el.pause() }
        function release() { pool?.release(owner); pool = null }
        return {
          get decoder() { return decoder },
          renderFrame({ clip, state, prewarmFrame }, { frame, playing, fps, exact, fraction = 0, proxyPool, proxyMode }) {
            decoder = ''
            const warm = prewarmFrame != null
            const seconds = state.sourceFrame / fps + 0.0005
            if (proxy && proxyPool && !playing && !warm && clip.preview && resource === clip.previewVideo) {
              suspend()
              if (pool !== proxyPool) { release(); pool = proxyPool }
              const decode = proxyMode === 'webcodecs'
              const result = pool.request(owner, url, seconds, decode)
              if (result !== false) {
                decoder = decode ? 'WebCodecs' : '帧缓存'
                return result
              }
            } else release()
            if (proxy && !el.hasAttribute('src')) el.src = url
            if (broken) {
              throw new Error('浏览器无法解码素材 ' + resource)
            }
            if (!video) return el.complete && el.naturalWidth ? el : null
            if (el.readyState < 1) return null
            const live = playing && !warm && frame === state.projectFrame
            if (!live) suspend()
            el.muted = warm || frame !== state.projectFrame
            const speed = clip.speed || 1
            // Stay just inside the target frame, avoiding a round down to the
            // previous microsecond at non-integral frame boundaries.
            const running = live && !exact
            const target = Math.min(el.duration, seconds + (running ? fraction * speed / fps : 0))
            const drift = target - el.currentTime
            const jump = Math.abs(drift) > (running ? .09 * speed : .0006)
            const rate = running && !jump ? synchronizedRate(speed, drift) : speed
            if (el.playbackRate !== rate) el.playbackRate = rate
            if (jump && (!live || !el.seeking))
              el.currentTime = target
            if (live && el.paused && !el.seeking) el.play().catch((error) => {
              if (error.name !== 'AbortError' && !signal.aborted) fail(error)
            })
            if (el.readyState < 2 || el.seeking) return null
            if (pool && proxyMode === 'auto') {
              const image = pool.capture(owner, url, el)
              if (image !== el) decoder = '帧缓存'
              return image
            }
            return el
          },
          suspend,
          dispose() {
            release()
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
