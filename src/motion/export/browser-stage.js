// Loaded only in the private export page. No player, wall clock or proxy
// selection: the caller explicitly requests one project frame at a time.
import { createEngineRegistry, createFrameSources } from '../core/engine-registry.js'
import { outputFrame } from '../core/transport-clock.js'
import { registerBrowserMedia } from '../adapters/browser-media.js'
import { registerSequenceSource } from '../adapters/sequence.js'
import { registerTsxSource } from '../adapters/tsx-scene.js'
import { registerGraphicSource } from '../adapters/graphic.js'
import { registerDrawingSources, staticSvgUrl } from '../adapters/structured-svg.js'
import { buildRenderGraph } from '../render-graph.js'
import { createCaptionSurface } from '../compositor/captions.js'
import { indexCaptions, frameRequests, pictureFrame } from '../compositor/composition-planner.js'
import { createHybridCompositor } from '../compositor/hybrid-compositor.js'

const nextPaint = () => new Promise((resolve) => requestAnimationFrame(resolve))

async function start() {
  const response = await fetch('./plan.json')
  if (!response.ok) throw new Error('无法读取导出工程')
  const { plan, resources, fonts } = await response.json()
  // CSS and SVG follow the emulated pixel ratio automatically. Give the
  // raster backends the same backing-store density without changing layout.
  plan.rasterScale = window.devicePixelRatio
  for (const { family, weight, style, url } of fonts) {
    document.fonts.add(new FontFace(family, 'url(' + url + ')', { weight: String(weight), style }))
  }
  const registry = createEngineRegistry()
  registerSequenceSource(registry)
  const urls = new Map(resources)
  const urlOf = (file) => {
    if (!urls.has(file)) throw new Error('未登记的导出素材 ' + file)
    return urls.get(file)
  }
  registerGraphicSource(registry, urlOf)
  registerTsxSource(registry, urlOf)
  registerBrowserMedia(registry, urlOf, { svgUrl: staticSvgUrl })
  registerDrawingSources(registry, urlOf)
  const graph = buildRenderGraph(plan)
  const captionsAt = indexCaptions(plan.subtitles)
  let error, backend, invalidated
  const sources = createFrameSources(registry, { fail(reason) { error = reason } })
  const compositor = createHybridCompositor({
    root: document.body, captions: createCaptionSurface(), background: '#000',
    invalidate() { invalidated = true },
    onBackend(label) { backend = label },
  })
  compositor.configure(plan)
  window.addEventListener('pagehide', () => { sources.dispose(); compositor.dispose() }, { once: true })

  window.drawFrame = async (index, offset = 0, sampleCaptions = false) => {
    outputFrame(index, plan.durationFrames)
    if (!Number.isFinite(offset) || offset < 0 || offset >= 1) throw new Error('无效的快门偏移')
    const frame = index + offset
    const rows = frameRequests(pictureFrame(graph, frame, false))
    const time = { frame, playing: false, exact: true, plan, assets: {}, fps: plan.fps }
    const start = performance.now()
    do {
      if (error) throw error
      if (performance.now() - start > 30000) throw new Error('等待媒体解码超时，工程帧 ' + frame)
      const surfaces = sources.prepare(rows, time)
      if (!surfaces) { await nextPaint(); continue }
      invalidated = false
      const captions = captionsAt(sampleCaptions ? frame : index)
      compositor.paint(surfaces, captions, frame)
      if (captions.length || fonts.length && document.querySelector('[data-drawai-surface="svg"],[data-drawai-surface="html"],[data-drawai-surface="tsx"]')) {
        // Trigger layout before waiting, so newly visible glyphs participate.
        void document.body.offsetHeight
        await document.fonts.ready
        for (const font of document.fonts) if (font.status === 'error') throw new Error('画面字体加载失败 ' + font.family)
      }
      await nextPaint()
      if (!invalidated) return backend
    } while (true)
  }
}

start().catch((error) => { window.stageError = error.message || String(error) })
