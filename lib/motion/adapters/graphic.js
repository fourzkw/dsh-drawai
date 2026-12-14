import { particleSurface } from './particles.js'
import { createWebPlayer } from './web-scene.js'
import { pictureDensity } from '../source-adapters.js'

// Logical coordinates are relative to the shorter side of the composition.
// Nothing depends on playback speed, requestAnimationFrame or random numbers.
const tau = Math.PI * 2
const clamp = (t) => Math.max(0, Math.min(1, t))
const out = (t) => 1 - Math.pow(1 - clamp(t), 4)
const family = '"Noto Sans SC","Microsoft YaHei",sans-serif'

export function loadGraphicFonts() {
  return Promise.all([400, 700].map((weight) => document.fonts.load(weight + ' 16px "Noto Sans SC"')))
}

function drawing(ctx, accent, color) {
  function rect(x, y, width, height, fill, radius = 0) {
    if (width <= 0 || height <= 0) return
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.roundRect(x, y, width, height, radius)
    ctx.fill()
  }
  function text(value, x, y, size, maxWidth, { weight = 700, align = 'center', fill = color, alpha = 1 } = {}) {
    if (!value || alpha <= 0) return
    ctx.save()
    ctx.globalAlpha *= alpha
    ctx.fillStyle = fill
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.font = weight + ' ' + size + 'px ' + family
    const width = ctx.measureText(value).width
    if (width > maxWidth) ctx.font = weight + ' ' + size * maxWidth / width + 'px ' + family
    ctx.fillText(value, x, y)
    ctx.restore()
  }
  function arc(x, y, radius, start, sweep, lineWidth, stroke = accent) {
    if (sweep <= 0) return
    ctx.lineCap = 'round'
    ctx.lineWidth = lineWidth
    ctx.strokeStyle = stroke
    ctx.beginPath()
    ctx.arc(x, y, radius, start, start + sweep)
    ctx.stroke()
  }
  return { rect, text, arc }
}

function headline({ ctx, graphic, w, rect, text, t, enter }) {
  const { title, subtitle, accent } = graphic
  const width = w * .84
  const size = Math.min(142, width * .2)
  const line = Math.min(260, width * .27) * out(t * 2)
  const y = subtitle ? -22 : 0
  rect(-line / 2, y - size * .82, line, 8, accent, 4)
  ctx.save()
  ctx.beginPath()
  ctx.rect(-w / 2, y - size * .72, w, size * 1.38)
  ctx.clip()
  text(title, 0, y + (1 - enter) * size * .78, size, width, { alpha: .2 + enter * .8 })
  ctx.restore()
  const reveal = out((t - .17) * 1.1)
  text(subtitle, 0, y + size * .93 + (1 - reveal) * 24, 41, width, { weight: 400, alpha: reveal * .82 })
}

function lowerThird({ ctx, graphic, w, h, rect, text, t, enter }) {
  const { title, subtitle, accent } = graphic
  const x = -w * .435, y = h * .38
  const width = Math.min(w * .83, Math.max(560, Math.min(1040, 230 + Math.max(title.length * 67, subtitle.length * 34))))
  const height = subtitle ? 194 : 134
  ctx.save()
  ctx.translate(x, y - height + 22 * (1 - enter))
  ctx.beginPath()
  ctx.rect(0, 0, width * (.04 + .96 * enter), height)
  ctx.clip()
  rect(0, 0, width, height, '#0a1225ed', 14)
  rect(0, 0, 12, height, accent, 6)
  const reveal = out((t - .08) * 1.4)
  text(title, 44 + 40 * (1 - reveal), subtitle ? 65 : 64, 65, width - 88, { align: 'left', alpha: reveal })
  text(subtitle, 46, 139, 34, width - 88, { weight: 400, fill: accent, align: 'left', alpha: out((t - .25) * 1.5) })
  ctx.restore()
}

function counter({ graphic, w, arc, text, enter, t }) {
  const { title, subtitle, value, suffix, accent, color } = graphic
  const radius = 300
  const p = out(t * .66)
  const digits = Math.min(3, String(value).split('.')[1]?.length || 0)
  const number = (value * p).toFixed(digits)
  const sweep = suffix === '%' ? clamp(value / 100) : 1
  arc(0, 0, radius, 0, tau, 16, color + '24')
  arc(0, 0, radius, -Math.PI / 2, tau * sweep * p, 16)
  text(number + suffix, 0, -10, 150, 500, { alpha: enter })
  text(title, 0, 108, 38, 460, { weight: 400, alpha: enter })
  text(subtitle, 0, 398, 42, w * .8, { weight: 400, fill: accent, alpha: enter })
}

function bars({ ctx, graphic, w, rect, text, t, enter }) {
  const { title, subtitle, values, accent, color } = graphic
  const labels = subtitle.split(/[,，]/)
  const width = Math.min(1490, w * .82), left = -width / 2
  const baseline = 300, slot = width / values.length, bar = Math.min(124, slot * .65)
  const max = Math.max(...values, 1)
  text(title, left, -388, 70, width, { align: 'left', alpha: enter })
  for (let i = 0; i < 5; i++) rect(left, baseline - i * 133, width, 2, color + '24')
  values.forEach((value, i) => {
    const progress = out((t - .55 * i / values.length) * 1.08)
    const height = (value / max) * 532 * progress
    const x = left + slot * (i + .5)
    const fill = ctx.createLinearGradient(0, baseline - Math.max(20, height), 0, baseline)
    fill.addColorStop(0, accent)
    fill.addColorStop(1, accent + '8a')
    rect(x - bar / 2, baseline - height, bar, height, fill, Math.min(14, bar / 4))
    text(String(Math.round(value * progress * 100) / 100), x, baseline - height - 46, 44, slot * .9, { alpha: progress })
    text(labels[i]?.trim() || String(i + 1), x, baseline + 58, 32, slot * .92, { weight: 400, alpha: enter * .8 })
  })
}

function orbit({ ctx, graphic, w, arc, rect, text, phase, enter }) {
  const { title, subtitle, accent, color } = graphic
  for (let i = 0; i < 5; i++) {
    const radius = 310 + 31 * i
    const angle = phase * (i % 2 ? -1 : 1) + i * 2.4
    arc(0, 0, radius, 0, tau, 1.8, accent + '42')
    arc(0, 0, radius, angle, (.23 + i * .12) * enter, 3 + i, i % 2 ? color : accent)
    ctx.save()
    ctx.rotate(angle)
    rect(radius - 8, -8, 16, 16, i % 2 ? color : accent, 8)
    ctx.restore()
  }
  for (let i = 0; i < 72; i++) {
    const angle = i * tau / 72 + phase
    const radius = 466 + 9 * Math.sin(phase * 2 + i / 6)
    ctx.save()
    ctx.rotate(angle)
    rect(radius, -1, i % 6 ? 8 : 22, 2.5, i % 6 ? accent + '65' : accent)
    ctx.restore()
  }
  text(title, 0, subtitle ? -25 : 0, 112, Math.min(525, .68 * w), { alpha: .4 + enter * .6 })
  text(subtitle, 0, 76, 36, 480, { fill: accent, weight: 400, alpha: enter })
}

const painters = { title: headline, lowerThird, counter, bars, orbit, particles: particleSurface }

export function paintGraphic(canvas, clip, frame, plan) {
  const { width, height, fps } = plan
  const scale = pictureDensity(plan)
  const px = Math.max(1, Math.round(width * scale)), py = Math.max(1, Math.round(height * scale))
  if (canvas.width !== px || canvas.height !== py) { canvas.width = px; canvas.height = py }
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('缺少 Canvas 2D 绘制环境')
  const graphic = clip.graphic
  ctx.clearRect(0, 0, px, py)
  if (graphic.background !== 'transparent') {
    ctx.fillStyle = graphic.background
    ctx.fillRect(0, 0, px, py)
  }
  const factor = Math.min(px, py) / 1080
  // Preserve a stable source period even when extending and then splitting a clip.
  const duration = Math.max(1, clip.sourceDurationFrames || clip.durationFrames)
  const t = (frame + 1) / Math.max(1, Math.min(duration * .46, fps * .95))
  ctx.save()
  ctx.translate(px / 2, py / 2)
  ctx.scale(factor, factor)
  painters[graphic.preset]({
    ctx, graphic, w: px / factor, h: py / factor, t, enter: out(t),
    phase: tau * frame / duration, ...drawing(ctx, graphic.accent, graphic.color),
  })
  ctx.restore()
}

const players = {
  graphic: { output: 'canvas', load: async () => {
    await loadGraphicFonts()
    return (element) => ({ paint: (clip, frame, plan) => paintGraphic(element, clip, frame, plan) })
  } },
  three: { output: 'canvas', load: async () => (await import('./three-player.js')).createPlayer },
  lottie: { output: 'canvas', load: async () => (await import('./lottie-player.js')).createPlayer },
  html: { output: 'dom', load: async () => { await loadGraphicFonts(); return createWebPlayer } },
}

export const graphicTag = (engine) => players[engine].output === 'dom' ? 'div' : 'canvas'

// All entry points, including thumbnails and the compatibility renderer,
// share these factories. Pending imports cannot resurrect a discarded clip.
export function mountGraphic(element, engine) {
  let player, closed = false
  const ready = players[engine].load().then((factory) => {
    if (!closed) player = factory(element)
  })
  return {
    ready,
    present() { player?.present?.() },
    paint(clip, frame, plan, localFrame = frame, playbackSignal, prewarm) {
      if (!player || closed) return null
      if (player.paint(clip, frame, plan, localFrame, playbackSignal, prewarm) === false) return null
      return element
    },
    dispose() {
      if (closed) return
      closed = true
      player?.dispose?.()
      player = null
    },
  }
}

export function registerGraphicSource(registry) {
  for (const [engine, { output }] of Object.entries(players)) registry.register(engine, {
    output,
    create() {
      const element = document.createElement(graphicTag(engine))
      const instance = mountGraphic(element, engine)
      let primed, loadError
      instance.ready.catch((error) => { loadError = error })
      return {
        present: output === 'dom' ? instance.present : undefined,
        renderFrame({ clip, state, prewarmFrame }, { plan, playbackSignal }) {
          // A speculative import must never stop the current shot. Do not
          // re-render a hidden mesh on every tick of the previous shot.
          if (loadError) {
            if (prewarmFrame == null) throw loadError
            return null
          }
          if (primed?.clip === clip && primed.plan === plan && primed.frame === state.frame) return element
          primed = null
          try {
            const result = instance.paint(clip, state.sourceFrame, plan, state.frame, playbackSignal, prewarmFrame != null)
            if (result && prewarmFrame != null) primed = { clip, plan, frame: state.frame }
            return result
          } catch (error) {
            if (prewarmFrame == null) throw error
            loadError = error
            return null
          }
        },
        dispose() {
          instance.dispose()
          element.remove()
          if (output === 'canvas') element.width = element.height = 0
        },
      }
    },
  })
}
