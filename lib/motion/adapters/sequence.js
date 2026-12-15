import { createFrameSources } from '../core/engine-registry.js'
import { buildRenderGraph } from '../render-graph.js'
import { pictureFrame, frameRequests } from '../compositor/composition-planner.js'
import { createHybridCompositor } from '../compositor/hybrid-compositor.js'
import { createCaptionSurface } from '../compositor/captions.js'

// A child is an isolated picture group, with its own local clip identities.
// The parent owns its transform, opacity and transition. Only the top level
// opens WebGL contexts, keeping the budget bounded even at nesting depth 8.
export function registerSequenceSource(registry) {
  registry.register('sequence', {
    output: 'dom',
    create(_initial, { fail, invalidate, errorSurface }) {
      const element = document.createElement('div')
      element.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:hidden'
      const sources = createFrameSources(registry, { fail, invalidate, errorSurface })
      const compositor = createHybridCompositor({
        root: element, captions: createCaptionSurface(), maxGpuGroups: 0,
        onBackend(label) { element.dataset.drawaiChildBackend = label },
      })
      let graph, current, render, plan
      return {
        renderFrame({ clip, state }, time) {
          if (!clip.childPlan) throw new Error('子序列未编译 ' + clip.id)
          if (current !== clip.childPlan || render !== time.plan.render ||
            plan?.previewQuality !== time.plan.previewQuality || plan?.rasterScale !== time.plan.rasterScale) {
            current = clip.childPlan
            render = time.plan.render
            plan = { ...current, render, previewQuality: time.plan.previewQuality, rasterScale: time.plan.rasterScale }
            graph = buildRenderGraph(plan, time.preview === true)
            compositor.configure(plan)
          }
          const frame = state.sourceFrame
          const playing = time.playing && state.projectFrame === time.frame
          const picture = pictureFrame(graph, frame, time.preview === true)
          const surfaces = sources.prepare(frameRequests(picture), { ...time, frame, plan, playing })
          if (!surfaces) return null
          // Sequences are picture tracks. Independent cues and subtitles
          // belong to the root, and must not be played once per instance.
          compositor.paint(surfaces, [], frame)
          return element
        },
        present: compositor.present,
        suspend() { sources.pause() },
        cancel: sources.cancel,
        retry: sources.retry,
        dispose() {
          sources.dispose()
          compositor.dispose()
          element.remove()
        },
      }
    },
  })
}
