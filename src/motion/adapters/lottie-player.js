import lottie from 'lottie-web/build/player/lottie_light_canvas.js'
import { lottieFrame, validateLottie } from '../lottie.js'
import { pictureDensity } from '../source-adapters.js'

// Lottie mutates paths on initialization and owns its drawing context.
// Keep that state private, separate from the editor and all other instances.
export function createPlayer(canvas) {
  const buffer = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  let player, source, error
  function release() {
    player?.destroy()
    player = source = error = null
  }
  return {
    paint(clip, frame, plan) {
      const { width, height, fps } = plan
      const { graphic } = clip
      const factor = pictureDensity(plan)
      const w = Math.max(1, Math.round(width * factor)), h = Math.max(1, Math.round(height * factor))
      if (source !== graphic.animation) {
        release()
        source = validateLottie(graphic.animation)
        buffer.width = w
        buffer.height = h
        player = lottie.loadAnimation({
          animationData: structuredClone(source), renderer: 'canvas', loop: false, autoplay: false,
          rendererSettings: { context: buffer.getContext('2d'), clearCanvas: true, dpr: 1,
            preserveAspectRatio: 'xMidYMid meet', runExpressions: false },
        })
        if (!player.isLoaded) throw new Error('Lottie 矢量动画解析失败，请检查图层或路径数据')
        player.addEventListener('error', () => { error = new Error('Lottie 矢量动画绘制失败') })
        player.setSubframe(true)
      }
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
