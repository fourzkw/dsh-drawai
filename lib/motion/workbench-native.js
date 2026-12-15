// Standalone browser entry for installations without the React video
// runtime. Explicit code graphics use opaque workers, never host scripts.
import { createEngineRegistry } from './core/engine-registry.js'
import { registerBrowserMedia } from './adapters/browser-media.js'
import { registerSequenceSource } from './adapters/sequence.js'
import { registerTsxSource } from './adapters/tsx-scene.js'
import { registerGraphicSource } from './adapters/graphic.js'
import { registerDrawingSources } from './adapters/structured-svg.js'
import { createCaptionSurface } from './compositor/captions.js'
import { createMediaPlayer } from './media-engine.js'

const host = window.__DRAWAI_WORKBENCH_PREVIEW__
const registry = createEngineRegistry()
const urlOf = (file) => host.assetBase + '/' + file.split('/').map(encodeURIComponent).join('/')
registerBrowserMedia(registry, urlOf)
registerSequenceSource(registry)
registerGraphicSource(registry, urlOf)
registerTsxSource(registry, urlOf)
registerDrawingSources(registry, urlOf)
registry.register('remotion', {
  output: 'dom',
  create() {
    const node = document.createElement('div')
    node.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;background:#17191ee8;color:white;font:20px sans-serif;padding:8%;text-align:center'
    node.dataset.drawaiUnavailable = 'true'
    return {
      renderFrame({ clip }) {
        node.textContent = '「' + clip.id + '」需要兼容预览。请先通过 motion_setup 安装视频运行时，再重新打开工作台。'
        return node
      },
      dispose() { node.remove() },
    }
  },
})
const fonts = document.createElement('style')
document.head.appendChild(fonts)
let closed = false
const player = createMediaPlayer({
  root: document.body, urlOf, registry, captions: createCaptionSurface(),
  host, fallback(error) { player.pause(); host.error(error) },
})
function dispose() {
  if (closed) return
  closed = true
  player.dispose()
  fonts.remove()
}
window.addEventListener('pagehide', dispose, { once: true })
host.connect({
  ...player, dispose,
  render(inputs, initial) {
    const { plan } = inputs.inputProps
    const css = (plan.fontFaces || []).map((face) =>
      '@font-face{font-family:' + JSON.stringify(face.family) + ';src:url(' + JSON.stringify(urlOf('fonts/' + face.file)) +
      ') format("truetype");font-weight:' + face.weight + ';font-style:normal;font-display:block}').join('\n')
    if (css !== fonts.textContent) fonts.textContent = css
    player.render(inputs, initial)
  },
})
function ready() {
  if (closed) return
  if (document.querySelector('[data-drawai-frame]') && document.fonts.status !== 'loading') requestAnimationFrame(host.ready)
  else requestAnimationFrame(ready)
}
requestAnimationFrame(ready)
