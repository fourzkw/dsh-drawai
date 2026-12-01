import React from 'react'
import { AbsoluteFill, staticFile, delayRender, continueRender, cancelRender } from 'remotion'
import { keyframeValueAt } from './keyframes.js'
import { sharedElementBounds } from './transitions.js'

const svgCache = new Map()
const pending = new Map()

function readSvg(file) {
  if (svgCache.has(file)) return Promise.resolve(svgCache.get(file))
  if (!pending.has(file)) {
    const request = fetch(staticFile(file)).then((response) => {
      if (!response.ok) throw new Error('读取 SVG 失败：' + response.status)
      return response.text()
    }).then((markup) => {
      const root = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement
      if (root.localName !== 'svg') throw new Error('无效的 SVG：' + file)
      for (const tag of [root, ...root.querySelectorAll('*')]) {
        if (tag.localName.toLowerCase() === 'script') { tag.remove(); continue }
        for (const attribute of [...tag.attributes]) {
          if (/^on/i.test(attribute.name)) tag.removeAttribute(attribute.name)
        }
      }
      svgCache.set(file, root)
      return root
    }).finally(() => pending.delete(file))
    pending.set(file, request)
  }
  return pending.get(file)
}

function useSvg(file) {
  const [svg, setSvg] = React.useState(() => svgCache.get(file) || null)
  const [wait] = React.useState(() => svgCache.has(file) ? null : delayRender('加载结构化 SVG 素材'))
  React.useEffect(() => {
    if (wait === null) return
    let live = true
    const done = () => {
      if (!live) return
      live = false
      continueRender(wait)
    }
    readSvg(file).then((value) => {
      if (live) { setSvg(value); done() }
    }, (error) => { if (live) cancelRender(error) })
    return done
  }, [file, wait])
  return svg
}

function svgElements(root) {
  return new Map([...root.querySelectorAll('g[data-node-id]')].map((group) => [group.getAttribute('data-node-id'), group]))
}

function elementTransform(clip, id, frame) {
  const rows = Object.hasOwn(clip.elementKeyframes || {}, id) ? clip.elementKeyframes[id] : []
  return {
    x: keyframeValueAt(rows, 'transform.x', frame, 0),
    y: keyframeValueAt(rows, 'transform.y', frame, 0),
    scale: Math.max(0.01, keyframeValueAt(rows, 'transform.scale', frame, 1)),
    rotation: keyframeValueAt(rows, 'transform.rotation', frame, 0),
    opacity: Math.max(0, Math.min(1, keyframeValueAt(rows, 'opacity', frame, 1))),
  }
}

export function AnimatedElementImage({ clip, localFrame, fit, hiddenElements = [] }) {
  const original = useSvg(clip.file)
  if (!original) return null
  const svg = original.cloneNode(true)
  svg.setAttribute('width', '100%')
  svg.setAttribute('height', '100%')
  svg.setAttribute('preserveAspectRatio', fit === 'cover' ? 'xMidYMid slice' : fit === 'fill' ? 'none' : 'xMidYMid meet')
  const groups = svgElements(svg)
  for (const id of hiddenElements) groups.get(id)?.remove()
  for (const id of Object.keys(clip.elementKeyframes || {})) {
    const group = groups.get(id)
    if (!group) continue
    const { x, y, scale, rotation, opacity } = elementTransform(clip, id, localFrame)
    const style = 'opacity:' + opacity + ';transform:translate(' + x + 'px,' + y + 'px) scale(' + scale + ') rotate(' + rotation + 'deg);transform-box:fill-box;transform-origin:center;'
    group.setAttribute('style', (group.getAttribute('style') || '') + ';' + style)
  }
  return <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    dangerouslySetInnerHTML={{ __html: svg.outerHTML }} />
}

function viewBoxOf(svg) {
  const raw = svg.getAttribute('viewBox')
  const box = raw ? raw.trim().split(/[\s,]+/).map(Number)
    : [0, 0, Number.parseFloat(svg.getAttribute('width')), Number.parseFloat(svg.getAttribute('height'))]
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) {
    throw new Error('共享元素的 SVG 缺少有效 viewBox')
  }
  return box
}

function isolateElement(original, id, bounds) {
  const svg = original.cloneNode(true)
  let node = svgElements(svg).get(id)
  if (!node) throw new Error('SVG 中找不到共享元素：' + id)
  while (node !== svg) {
    const parent = node.parentElement
    for (const sibling of [...parent.children]) {
      if (sibling !== node && !['defs', 'style'].includes(sibling.localName)) sibling.remove()
    }
    node = parent
  }
  svg.setAttribute('viewBox', [bounds.x, bounds.y, bounds.width, bounds.height].join(' '))
  svg.setAttribute('width', '100%')
  svg.setAttribute('height', '100%')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('style', (svg.getAttribute('style') || '') + ';overflow:visible;display:block')
  return svg.outerHTML
}

function prepareElements(svg, clip, ids) {
  if (!svg) return null
  const viewBox = viewBoxOf(svg)
  return ids.map((id) => {
    const bounds = sharedElementBounds(clip, id)
    return { id, bounds, viewBox, markup: isolateElement(svg, id, bounds) }
  })
}

function stageGeometry(element, clip, state, width, height) {
  const { bounds, viewBox: [minX, minY, svgWidth, svgHeight] } = element
  const { x, y, scale, rotation, fit } = state.transform
  const local = elementTransform(clip, element.id, state.frame)
  const ratios = [width / svgWidth, height / svgHeight]
  const uniform = fit === 'cover' ? Math.max(...ratios) : Math.min(...ratios)
  const [sx, sy] = fit === 'fill' ? ratios : [uniform, uniform]
  const centerX = (bounds.x + bounds.width / 2 + local.x - minX - svgWidth / 2) * sx
  const centerY = (bounds.y + bounds.height / 2 + local.y - minY - svgHeight / 2) * sy
  const angle = rotation * Math.PI / 180
  return {
    x: width / 2 + x + (centerX * Math.cos(angle) - centerY * Math.sin(angle)) * scale,
    y: height / 2 + y + (centerX * Math.sin(angle) + centerY * Math.cos(angle)) * scale,
    width: bounds.width * sx * scale * local.scale,
    height: bounds.height * sy * scale * local.scale,
    rotation: rotation + local.rotation,
    opacity: state.opacity * local.opacity,
  }
}

/** The two SVG shapes travel in a shared box while their appearance dissolves. */
export function SharedElementPicture({ transition, from, to, fromState, toState, width, height, progress }) {
  const fromSvg = useSvg(from.file)
  const toSvg = useSvg(to.file)
  const left = React.useMemo(() => prepareElements(fromSvg, from, transition.elements.map((pair) => pair.fromElementId)), [fromSvg, from, transition])
  const right = React.useMemo(() => prepareElements(toSvg, to, transition.elements.map((pair) => pair.toElementId)), [toSvg, to, transition])
  if (!left || !right) return null
  return left.map((first, index) => {
    const second = right[index]
    const start = stageGeometry(first, from, fromState, width, height)
    const end = stageGeometry(second, to, toState, width, height)
    const mix = (property) => start[property] + (end[property] - start[property]) * progress
    return (
      <div key={first.id} style={{
        position: 'absolute', left: mix('x'), top: mix('y'), width: mix('width'), height: mix('height'),
        transform: 'translate(-50%, -50%) rotate(' + mix('rotation') + 'deg)', isolation: 'isolate',
      }}>
        <AbsoluteFill style={{ opacity: (1 - progress) * start.opacity, mixBlendMode: 'plus-lighter' }} dangerouslySetInnerHTML={{ __html: first.markup }} />
        <AbsoluteFill style={{ opacity: progress * end.opacity, mixBlendMode: 'plus-lighter' }} dangerouslySetInnerHTML={{ __html: second.markup }} />
      </div>
    )
  })
}
