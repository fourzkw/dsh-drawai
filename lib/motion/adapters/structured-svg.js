import { animateGroup, aspectRatio, prepareElements, sharedBox, stageGeometry, svgElements } from '../compositor/svg-model.js'
import { pictureAt } from '../render-graph.js'

// The live DOM adapter is for DrawAI's declarative, self-contained drawing
// format. Never insert arbitrary HTML, scripts, network links or SMIL nodes.
const tags = new Set(('svg g defs symbol title desc path rect circle ellipse line polyline polygon text tspan textPath ' +
  'image use marker pattern mask clipPath linearGradient radialGradient stop filter feGaussianBlur feOffset ' +
  'feDropShadow feColorMatrix feMerge feMergeNode feBlend feComposite feFlood').split(' '))

function parseDrawing(markup, file, imageOnly = false) {
  const invalid = (part) => { throw new Error('结构化 SVG 含不支持的内容 ' + part + ' · ' + file) }
  if (/<!DOCTYPE|<!ENTITY/i.test(markup)) invalid('DOCTYPE')
  const root = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement
  if (root.localName !== 'svg') invalid('SVG')
  for (const node of [root, ...root.querySelectorAll('*')]) {
    const style = imageOnly && node.localName === 'style'
    if (node.namespaceURI !== 'http://www.w3.org/2000/svg' || (!tags.has(node.localName) && !style)) invalid(node.localName)
    if (style && /@|\\|\/\*|url\s*\(|animation|transition|behavior|image-set/i.test(node.textContent)) invalid('style')
    for (const attr of node.attributes) {
      const name = attr.localName.toLowerCase(), value = attr.value.trim()
      if (/^on/.test(name) || ['base', 'src', 'srcset', 'is'].includes(name)) invalid(name)
      if (name === 'href') {
        if (/^#[^\s]+$/.test(value)) continue
        if (node.localName === 'image' && /^data:image\/(?:png|jpeg|webp);base64,/i.test(value)) {
          if (imageOnly && !/^data:image\/jpeg;/i.test(value)) invalid('内嵌图片可能包含动画')
          continue
        }
        invalid('href')
      }
      if (name === 'style' && /@|animation|transition|behavior|image-set/i.test(value)) invalid('style')
      if (/\\|\/\*|url\s*\(/i.test(value.replace(/url\(\s*['"]?#[\w.:-]+['"]?\s*\)/gi, ''))) invalid(name)
    }
  }
  return root
}

// Unregistered logos retain the intrinsic size and aspect ratio of an
// image. Validate the exact bytes we paint. No inline nodes or autonomous
// SMIL / CSS timelines are added to the frame-stepped export page.
export async function staticSvgUrl(url, file, signal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('无法读取 SVG ' + file + ' · ' + response.status)
  const root = parseDrawing(await response.text(), file, true)
  const xml = new XMLSerializer().serializeToString(root)
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml)
}

// Visible instances own independent trees. A pair moving across a cut and
// its two background drawings can share the same parsed, detached original.
function drawingPool(urlOf) {
  const entries = new Map()
  return function acquire(file) {
    let entry = entries.get(file)
    if (!entry) {
      const controller = new AbortController()
      const ready = fetch(urlOf(file), { signal: controller.signal }).then((response) => {
        if (!response.ok) throw new Error('无法读取 SVG ' + file + ' · ' + response.status)
        return response.text()
      }).then((text) => parseDrawing(text, file))
      entry = { ready, controller, users: 0 }
      entries.set(file, entry)
    }
    entry.users++
    return {
      ready: entry.ready,
      release() {
        if (--entry.users) return
        entries.delete(file)
        entry.controller.abort()
      },
    }
  }
}

function drawingLayer(element, [original]) {
  // Definitions such as url(#arrow) are scoped to this instance, even if
  // two diagrams use identical IDs or the same clip is nested repeatedly.
  const shadow = element.attachShadow({ mode: 'closed' })
  let clipRef, omitted, animated, svg
  return ({ clip, state, hiddenElements = [] }) => {
    const key = JSON.stringify(hiddenElements)
    if (clipRef !== clip || key !== omitted) {
      clipRef = clip
      omitted = key
      svg = original.cloneNode(true)
      svg.setAttribute('width', '100%')
      svg.setAttribute('height', '100%')
      svg.style.display = 'block'
      const groups = svgElements(svg)
      for (const id of hiddenElements) groups.get(id)?.remove()
      animated = []
      for (const id of Object.keys(clip.elementKeyframes || {})) {
        const group = groups.get(id)
        if (group) animated.push({ group, id, baseStyle: group.getAttribute('style') })
      }
      shadow.replaceChildren(svg)
    }
    svg.setAttribute('preserveAspectRatio', aspectRatio(state.transform.fit))
    for (const { group, id, baseStyle } of animated) animateGroup(group, clip, id, state.frame, baseStyle)
  }
}

function sharedFace(parent, original) {
  const layer = document.createElement('div')
  layer.style.cssText = 'position:absolute;inset:0;mix-blend-mode:plus-lighter'
  layer.attachShadow({ mode: 'closed' }).appendChild(original)
  parent.appendChild(layer)
  return layer
}

function transitionLayer(element, [fromSvg, toSvg]) {
  let active, pairs
  return ({ transition, clips: [from, to], progress }, { plan, frame }) => {
    if (active !== transition) {
      active = transition
      const left = prepareElements(fromSvg, from, transition.elements.map((pair) => pair.fromElementId))
      const right = prepareElements(toSvg, to, transition.elements.map((pair) => pair.toElementId))
      element.replaceChildren()
      pairs = left.map((first, i) => {
        const second = right[i]
        const box = document.createElement('div')
        element.appendChild(box)
        return { first, second, box, a: sharedFace(box, first.node), b: sharedFace(box, second.node) }
      })
    }
    const aState = pictureAt(from, frame), bState = pictureAt(to, frame)
    for (const { first, second, box, a, b } of pairs) {
      const start = stageGeometry(first, from, aState, plan.width, plan.height)
      const end = stageGeometry(second, to, bState, plan.width, plan.height)
      Object.assign(box.style, sharedBox(start, end, progress))
      a.style.opacity = (1 - progress) * start.opacity
      b.style.opacity = progress * end.opacity
    }
  }
}

export function registerDrawingSources(registry, urlOf) {
  const acquire = drawingPool(urlOf)
  for (const [engine, setup] of [['svg', drawingLayer], ['shared-svg', transitionLayer]]) {
    registry.register(engine, {
      output: 'dom',
      create(row, { fail, signal }) {
        const files = (row.clips || [row.clip]).map((clip) => acquire(clip.file))
        const element = document.createElement('div')
        let paint
        Promise.all(files.map((file) => file.ready)).then((originals) => {
          if (!signal.aborted) paint = setup(element, originals)
        }).catch(fail)
        return {
          renderFrame(current, time) {
            if (!paint) return null
            paint(current, time)
            return element
          },
          dispose() {
            for (const file of files) file.release()
            element.remove()
          },
        }
      },
    })
  }
}
