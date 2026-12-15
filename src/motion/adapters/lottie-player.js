import lottie from 'lottie-web/build/player/lottie_light_canvas.js'
import { lottieFrame, lottieInstance } from '../lottie.js'
import { pictureDensity } from '../source-adapters.js'

// Lottie mutates paths on initialization and owns its drawing context.
// Keep that state private, separate from the editor and all other instances.
export function createPlayer(canvas) {
  const buffer = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  let player, source, edits, error, pending, finish, timer
  function release() {
    clearTimeout(timer)
    finish?.()
    player?.destroy()
    pending = finish = player = source = edits = error = null
  }
  return {
    get pending() { return pending },
    paint(clip, frame, plan) {
      const { width, height, fps } = plan
      const { graphic } = clip
      const factor = pictureDensity(plan)
      const w = Math.max(1, Math.round(width * factor)), h = Math.max(1, Math.round(height * factor))
      if (source !== graphic.animation || edits !== graphic.layerEdits) {
        release()
        source = graphic.animation
        edits = graphic.layerEdits
        buffer.width = w
        buffer.height = h
        player = lottie.loadAnimation({
          animationData: lottieInstance(graphic), renderer: 'canvas', loop: false, autoplay: false,
          rendererSettings: { context: buffer.getContext('2d'), clearCanvas: true, dpr: 1,
            preserveAspectRatio: 'xMidYMid meet', runExpressions: false },
        })
        const owner = player
        const settle = (message) => {
          if (owner !== player) return
          clearTimeout(timer)
          if (message) error = new Error(message)
          finish?.()
          finish = pending = null
        }
        player.addEventListener('error', () => settle('Lottie 动画绘制失败'))
        player.setSubframe(true)
        if (!player.isLoaded) {
          if (!source.assets?.some((item) => item.p)) throw new Error('Lottie 矢量动画解析失败，请检查图层或路径数据')
          pending = new Promise((resolve) => { finish = resolve })
          timer = setTimeout(() => settle('Lottie 内嵌图片加载超时'), 4000)
          player.addEventListener('data_failed', () => settle('Lottie 数据解析失败'))
          player.addEventListener('DOMLoaded', () => {
            if (owner !== player) return
            // lottie-web substitutes a blank canvas for a broken image.
            // This must never count as a successful production frame.
            const missing = owner.imagePreloader.images.some((entry) => !entry.img?.naturalWidth)
            settle(missing ? 'Lottie 内嵌图片解码失败' : '')
          })
        }
      }
      if (error) throw error
      if (pending) return false
      if (w !== buffer.width || h !== buffer.height) player.resize(w, h)
      player.goToAndStop(lottieFrame(graphic, frame, fps), true)
      if (error) throw error
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      ctx.globalCompositeOperation = 'copy'
      ctx.drawImage(buffer, 0, 0)
      if (graphic.tint) {
        ctx.globalCompositeOperation = 'source-in'
        ctx.fillStyle = graphic.accent
        ctx.fillRect(0, 0, w, h)
      }
      if (graphic.background !== 'transparent') {
        ctx.globalCompositeOperation = 'destination-over'
        ctx.fillStyle = graphic.background
        ctx.fillRect(0, 0, w, h)
      }
      ctx.globalCompositeOperation = 'source-over'
    },
    dispose() { release(); buffer.width = buffer.height = 0 },
  }
}
