import { startSandbox } from './code-scene.js'
import { codeWorker } from './code-worker.js'
import { layerStyles } from '../compositor/layer-style.js'

// The worker cannot be trusted, including its serialized React result.
// Parse in an inert template, then build a new, limited fragment. Never
// insert project HTML, CSS rules, links, events or arbitrary resource URLs.
const html = new Set('div span p em i b u small strong br hr s sub sup section header footer main aside article ul ol li h1 h2 h3 h4 h5 h6 pre code img'.split(' '))
const vector = new Set(('svg g defs mask clipPath path rect circle ellipse line polyline polygon text tspan ' +
  'linearGradient radialGradient stop pattern filter feGaussianBlur feColorMatrix feOffset feMerge feMergeNode feBlend ' +
  'feDropShadow feFlood feComposite title desc').split(' '))
const attributes = new Set(('id x y x1 x2 y1 y2 width height cx cy r rx ry d points viewBox preserveAspectRatio ' +
  'opacity transform fill fill-opacity fill-rule stroke stroke-width stroke-linejoin stroke-linecap stroke-dasharray ' +
  'stroke-dashoffset stroke-opacity clip-path clip-rule mask maskUnits maskContentUnits filter filterUnits color ' +
  'gradientUnits gradientTransform spreadMethod offset stop-color stop-opacity fx fy fr pathLength font-size ' +
  'font-weight font-family text-anchor dominant-baseline alignment-baseline letter-spacing word-spacing dx dy ' +
  'patternUnits patternTransform vector-effect stdDeviation flood-color flood-opacity in in2 result type values mode ' +
  'operator k1 k2 k3 k4').split(' '))
const SVG = 'http://www.w3.org/2000/svg'
function localValue(value) {
  const plain = value.replace(/url\(\s*["']?#[a-z_][\w:.-]*["']?\s*\)/gi, '')
  if (/\\|\/\*|@|(?:url|src|image(?:-set)?|paint|element|expression|cross-fade|attr)\s*\(|(?:https?|javascript|data|file|blob):/i.test(plain) ||
    /(?:^|;)\s*(?:-webkit-)?(?:animation|transition|behavior|view-transition|scroll-timeline|container-name)\b/i.test(plain))
    throw new Error('只支持本层引用和由工程时间控制的样式')
  return value
}

async function fragment(markup, images, urlOf) {
  if (typeof markup !== 'string' || markup.length > 2097152) throw new Error('无效的场景布局')
  const inert = document.createElement('template')
  inert.innerHTML = markup
  const out = document.createDocumentFragment()
  let count = 0
  const pending = []
  function copy(node, host, depth) {
    if (depth > 80 || ++count > 12000) throw new Error('场景过于复杂，请拆分图层')
    if (node.nodeType === 3) { host.append(document.createTextNode(node.data)); return }
    if (node.nodeType !== 1) return
    const name = node.localName
    if (name === 'link' && node.getAttribute('rel') === 'preload') return
    const svg = node.namespaceURI === SVG
    if (!(svg ? vector : html).has(name)) throw new Error('隔离场景不支持元素 ' + name)
    const el = svg ? document.createElementNS(SVG, name) : document.createElement(name)
    for (const { name: key, value } of node.attributes) {
      if (/^on/i.test(key)) throw new Error('隔离场景不支持事件属性')
      if (key === 'style') el.style.cssText = localValue(value)
      else if (attributes.has(key)) el.setAttribute(key, localValue(value))
    }
    if (name === 'img') {
      const key = node.getAttribute('src') || ''
      const file = Object.hasOwn(images, key) ? images[key] : Object.values(images).find((v) => v === key)
      if (!file || pending.length >= 32) throw new Error('请使用已登记的场景图片 ID，单层最多 32 张')
      el.src = urlOf(file)
      pending.push(el.decode())
    }
    host.append(el)
    for (const child of node.childNodes) copy(child, el, depth + 1)
  }
  for (const node of inert.content.childNodes) copy(node, out, 0)
  await Promise.all(pending)
  return out
}

function frameInput({ clip, state, effect, palette }, plan) {
  const { sceneModule, sceneImages = {} } = clip
  const data = Object.fromEntries(['clipId', 'sourceId', 'startFrame', 'inOffset', 'sourceDurationFrames',
    'trackId', 'trackRole', 'transform', 'opacity', 'parameters', 'anchors', 'referenceIds', 'keyframes',
    'sceneId', 'appearance', 'motionCards'].filter((key) => clip[key] != null).map((key) => [key, clip[key]]))
  const style = layerStyles(clip, state, effect, palette).style
  const durationInFrames = clip.sceneDurationFrames || clip.sourceDurationFrames || clip.durationFrames
  const shot = { ...data, id: clip.sourceId, durationFrames: durationInFrames,
    clipDurationFrames: clip.durationFrames, resolvedStyle: style }
  return {
    entry: sceneModule.entry, frame: state.sourceFrame, time: state.sourceFrame / plan.fps,
    config: { width: plan.width, height: plan.height, fps: plan.fps, durationInFrames },
    props: { shot, style, assets: sceneImages, anchors: clip.anchors || {}, parameters: clip.parameters || {},
      render: { ...plan.render, samples: 1, scale: plan.rasterScale || 1 } },
  }
}

export function registerTsxSource(registry, urlOf) {
  registry.register('tsx', {
    output: 'dom',
    create(initial, { signal }) {
      const mod = initial.clip.sceneModule
      const element = document.createElement('div')
      const root = element.attachShadow({ mode: 'closed' })
      const holder = document.createElement('div')
      holder.style.cssText = 'position:absolute;inset:0;overflow:hidden;contain:strict;pointer-events:none;isolation:isolate'
      root.append(holder)
      let session, starting, task, ready, shown, failed, generation = 0
      async function start(plan, version) {
        const { source } = await import('./tsx-player.js')
        if (signal.aborted || generation !== version) return
        const preamble = source + '\n;(' + codeWorker.toString() + ')()(\n'
        const script = { layout: true, sourceLine: preamble.split('\n').length - 1,
          code: preamble + mod.body + '\n);\n//# sourceURL=drawai-scene.js\n' }
        const worker = session = startSandbox(script, plan.width * plan.height)
        await worker.init({ runtime: 'tsx', assets: {}, sourceLine: script.sourceLine, seed: 1979 })
        return worker
      }
      function dispose() {
        generation++
        session?.stop()
        session = starting = task = ready = null
      }
      return {
        renderFrame(row, { plan, playing }) {
          const frame = row.state.sourceFrame
          const prefix = mod.entry + ' · ' + row.clip.id + ' · 帧 ' + frame + ' · '
          if (mod.error) throw new Error(prefix + mod.error)
          if (failed) throw failed
          const input = frameInput(row, plan)
          const key = JSON.stringify(input)
          if (ready && (ready.key === key || playing)) {
            holder.replaceChildren(ready.dom)
            shown = ready.key
            ready = null
          }
          if (key === shown) return element
          if (!task) {
            const version = generation
            starting ??= start(plan, version)
            task = starting.then(async (worker) => {
              if (!worker || generation !== version) return
              const layout = await worker.draw(input)
              if (generation !== version) return
              const dom = await fragment(layout, row.clip.sceneImages || {}, urlOf)
              if (generation === version) ready = { key, dom }
            }).catch((error) => {
              if (generation === version) failed = new Error(prefix + String(error?.message || error).slice(0, 650))
            }).finally(() => { if (generation === version) task = null })
          }
          return playing && shown != null ? element : null
        },
        cancel() { if (task) dispose() },
        dispose() { dispose(); element.remove() },
      }
    },
  })
}
