import { budgetSurfaces, groupSurfaces } from './composition-planner.js'
import { createCompositor } from './gpu-compositor.js'
import { layerStyles } from './layer-style.js'
import { pictureDensity } from '../source-adapters.js'

const fill = { position: 'absolute', inset: '0', width: '100%', height: '100%' }
const bitmap = (value) => typeof ImageBitmap === 'function' && value instanceof ImageBitmap

function box(parent, style = fill) {
  const el = document.createElement('div')
  Object.assign(el.style, style)
  parent?.appendChild(el)
  return el
}

function applyStyle(element, style) {
  // Removing a mask or changing the style must also remove obsolete CSS
  // variables. Assigning undefined to CSSStyleDeclaration leaves stale values.
  element.style.cssText = ''
  Object.assign(element.style, fill)
  for (const [key, value] of Object.entries(style)) {
    if (value == null) continue
    if (key.startsWith('--')) element.style.setProperty(key, value)
    else element.style[key] = value
  }
}

function domLayer(element, engine) {
  const outer = box()
  const opacity = box(outer), transform = box(opacity), crop = box(transform)
  // Direct <video> composition can pick a different colour conversion from
  // texture upload for untagged YUV. Copy decoded video to an sRGB canvas
  // for the DOM path too, while leaving playback and audio on the decoder.
  const picture = element.tagName === 'VIDEO' || bitmap(element) ? document.createElement('canvas') : element
  const ctx = picture !== element ? picture.getContext('2d') : null
  if (picture !== element && !ctx) throw new Error('无法创建视频图层画布')
  outer.dataset.drawaiSurface = ['sequence', 'remotion', 'svg', 'shared-svg', 'html'].includes(engine) ? engine : 'dom'
  crop.appendChild(picture)
  return { outer, element, update({ clip, state, effect, palette }) {
    if (engine === 'shared-svg') {
      Object.assign(picture.style, fill)
      return
    }
    if (engine === 'remotion') {
      // The embedded composition owns its transforms. Blending needs the
      // surrounding siblings, so it belongs on the host surface.
      applyStyle(outer, { mixBlendMode: clip.appearance?.blendMode, ...effect })
      return
    }
    const styles = layerStyles(clip, state, effect, palette)
    applyStyle(outer, styles.outer)
    applyStyle(opacity, styles.opacity)
    applyStyle(transform, styles.transform)
    applyStyle(crop, styles.crop)
    if (ctx) {
      const width = element.videoWidth || element.width, height = element.videoHeight || element.height
      if (picture.width !== width) picture.width = width
      if (picture.height !== height) picture.height = height
      ctx.globalCompositeOperation = 'copy'
      ctx.drawImage(element, 0, 0)
    }
    Object.assign(picture.style, fill, { display: 'block', objectFit: state.transform.fit })
  } }
}

function reorder(parent, ordered) {
  let next = parent.firstChild
  for (const node of ordered) {
    if (next === node) next = node.nextSibling
    else parent.insertBefore(node, next)
  }
  while (next) {
    const stale = next
    next = next.nextSibling
    stale.remove()
  }
}

export function createHybridCompositor({ root, captions, invalidate, onBackend, maxGpuGroups = 4, background = 'transparent', recoverGpu = false }) {
  const viewport = box(root, { ...fill, overflow: 'hidden' })
  const stage = box(viewport, { position: 'absolute', transformOrigin: '0 0', overflow: 'hidden', isolation: 'isolate', background })
  const main = box(stage, { ...fill, isolation: 'isolate' })
  const overlays = box(stage)
  const text = box(stage)
  const slots = [], dom = new Map()
  let plan, disabled = '', lastLabel, disposed = false
  let limits, bytes = 0, limited = 0, activeGroups = 0
  let retryTimer, recovering = false, losses = 0, recoveries = 0
  const attempts = []
  // A rejected texture is a property of a live input, not a context loss.
  // Weak ownership allows a replaced decoder to try the GPU again.
  let rejected = new WeakSet(), textureFailures = 0, refusedLayers = 0
  let pending = []

  // A newly painted nested stage can still be detached. Its parent calls
  // present after insertion so layout-dependent effects see the right size.
  function present() {
    if (!pending.length || !viewport.isConnected) return
    const callbacks = pending
    pending = []
    for (const callback of callbacks) callback()
  }

  function resize() {
    if (!plan || disposed) return
    // A newly allocated child group is detached until every layer is ready.
    const w = viewport.clientWidth || plan.width, h = viewport.clientHeight || plan.height
    const factor = Math.min(w / plan.width, h / plan.height)
    Object.assign(stage.style, {
      width: plan.width + 'px', height: plan.height + 'px',
      left: (w - plan.width * factor) / 2 + 'px', top: (h - plan.height * factor) / 2 + 'px',
      transform: 'scale(' + factor + ')',
    })
  }
  const observer = new ResizeObserver(resize)
  observer.observe(viewport)

  function releaseGpu(from = 0) {
    for (const { canvas, gpu, lost } of slots.splice(from)) {
      canvas.removeEventListener('webglcontextlost', lost)
      gpu.dispose()
      canvas.remove()
    }
  }
  // Keep presenting via DOM while a real context loss settles. Rebuild from
  // current source instances, never replay a frame captured before a seek.
  // An unsupported GPU or a bad texture should not trigger a retry loop.
  function disableGpu(reason, lost) {
    disabled = reason
    recovering = false
    releaseGpu()
    if (!lost) return
    losses++
    if (!recoverGpu || disposed || retryTimer != null) return
    const now = performance.now()
    while (attempts.length && attempts[0] < now - 60000) attempts.shift()
    if (attempts.length >= 2) return
    attempts.push(now)
    retryTimer = setTimeout(() => {
      retryTimer = null
      if (disposed) return
      recovering = true
      disabled = ''
      invalidate()
    }, attempts.length === 1 ? 1800 : 5000)
  }
  function gpuLayer(group) {
    const { slot, layers } = group
    if (!slots[slot]) {
      const canvas = document.createElement('canvas')
      canvas.dataset.drawaiSurface = 'webgl2'
      Object.assign(canvas.style, fill)
      const gpu = createCompositor(canvas)
      const lost = (event) => {
        event.preventDefault()
        disableGpu('GPU 连接中断', gpu.isLost())
        invalidate()
      }
      canvas.addEventListener('webglcontextlost', lost)
      slots.push({ canvas, gpu, lost })
    }
    const { canvas, gpu } = slots[slot]
    const scale = pictureDensity(plan)
    const w = Math.max(1, Math.round(plan.width * scale)), h = Math.max(1, Math.round(plan.height * scale))
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    gpu.paint(plan, layers)
    return canvas
  }

  function paint(surfaces, subtitles, frame) {
    refusedLayers = 0
    const candidates = surfaces.map((surface) => {
      if (!rejected.has(surface.element)) return surface
      refusedLayers++
      return { ...surface, output: 'dom' }
    })
    const planned = groupSurfaces(candidates, disabled ? 0 : maxGpuGroups)
    const admission = limits ? budgetSurfaces(planned, plan, limits) : null
    const groups = admission?.groups || planned
    bytes = admission?.bytes || 0
    limited = admission?.limited || 0
    const live = new Set()
    const ordered = { main: [], overlay: [] }
    let count = 0
    for (const group of groups) {
      if (group.kind === 'gpu') {
        try {
          ordered[group.role].push(gpuLayer(group))
          count++
        } catch (error) {
          // Keep the same decoder instances and the same transport.
          if (error.texture && !rejected.has(error.texture) && refusedLayers < 8) {
            rejected.add(error.texture)
            textureFailures++
          } else disableGpu(error.message || 'GPU 不可用', slots.some(({ gpu }) => gpu.isLost()))
          return paint(surfaces, subtitles, frame)
        }
      } else {
        const { row, element } = group.layers[0]
        let node = dom.get(row.id)
        if (node?.element !== element) {
          node = domLayer(element, row.engine)
          dom.set(row.id, node)
        }
        live.add(row.id)
        node.update(row)
        ordered[group.role].push(node.outer)
      }
    }
    for (const key of dom.keys()) if (!live.has(key)) dom.delete(key)
    activeGroups = count
    if (recovering && count) { recovering = false; recoveries++ }
    for (let i = count; i < slots.length; i++) {
      const { canvas, gpu } = slots[i]
      gpu.idle()
      if (canvas.width !== 1 || canvas.height !== 1) canvas.width = canvas.height = 1
    }
    reorder(main, ordered.main)
    reorder(overlays, ordered.overlay)
    pending = surfaces.filter((surface) => surface.present).map((surface) => surface.present)
    present()
    captions.paint(text, subtitles)
    stage.dataset.drawaiFrame = String(frame)
    const hasDom = live.size > 0 || subtitles.length > 0
    const base = count ? hasDom ? 'WebGL 2 + DOM' : 'WebGL 2' : disabled ? 'DOM · ' + disabled : 'DOM'
    const embedded = surfaces.some(({ row, element }) => row.engine === 'remotion' ||
      (row.engine === 'sequence' && element.dataset.drawaiChildBackend?.includes('Remotion')))
    const unavailable = surfaces.some(({ element }) => element.dataset?.drawaiUnavailable ||
      element.dataset?.drawaiChildBackend?.includes('需视频运行时'))
    const decoder = ['WebCodecs', '帧缓存'].find((name) => surfaces.some((surface) =>
      surface.decoder === name || surface.element.dataset?.drawaiChildBackend?.includes(name)))
    const codeNames = { canvas: 'Canvas JS', pixi: 'PixiJS', gsap: 'GSAP', three: 'Three.js', shader: 'GLSL' }
    const codeLabel = [...new Set(surfaces.filter(({ row }) => row.engine === 'code')
      .map(({ row }) => codeNames[row.clip.graphic.program.runtime]))].join(' · ')
    const engines = [['tsx', 'TSX'], ['three', 'Three.js'], ['lottie', 'Lottie'], ['html', 'HTML']].filter(([id, display]) =>
      surfaces.some(({ row, element }) => row.engine === id || element.dataset?.drawaiChildBackend?.includes(display)))
    const label = [base, codeLabel, ...engines.map(([, display]) => display), decoder, limited ? '纹理预算' : '',
      refusedLayers ? '局部 DOM 回退' : '', surfaces.some((s) => s.fault) ? '图层异常' : '',
      unavailable ? '需视频运行时' : embedded ? 'Remotion' : ''].filter(Boolean).join(' · ')
    if (lastLabel !== label) { lastLabel = label; onBackend?.(label) }
  }

  return {
    configure(next, budget) {
      // The previous pixels may stay on screen while workers prepare, but
      // they are not proof that this revision has presented the same frame.
      delete stage.dataset.drawaiFrame
      plan = next
      limits = budget
      if (limits && slots.length > limits.groups) releaseGpu(limits.groups)
      resize()
    },
    stats: () => ({ bytes, limit: limits?.gpuBytes, groups: activeGroups, contexts: slots.length, limited,
      textureFailures, refusedLayers, losses, recoveries, pending: retryTimer != null || recovering }),
    retryLayers() { rejected = new WeakSet() },
    clearIdle() { releaseGpu(activeGroups) },
    present,
    paint,
    dispose() {
      disposed = true
      clearTimeout(retryTimer)
      retryTimer = null
      recovering = false
      pending = []
      observer.disconnect()
      captions.dispose()
      releaseGpu()
      bytes = limited = activeGroups = 0
      dom.clear()
      viewport.remove()
    },
  }
}
