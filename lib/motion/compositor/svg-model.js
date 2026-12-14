// Shared SVG coordinates for the browser compositor and the Remotion bridge.
import { keyframeValueAt } from '../keyframes.js'
import { sharedElementBounds } from '../transitions.js'

export function svgElements(root) {
  return new Map([...root.querySelectorAll('g[data-node-id]')].map((group) => [group.getAttribute('data-node-id'), group]))
}

export function elementTransform(clip, id, frame) {
  const rows = Object.hasOwn(clip.elementKeyframes || {}, id) ? clip.elementKeyframes[id] : []
  return {
    x: keyframeValueAt(rows, 'transform.x', frame, 0),
    y: keyframeValueAt(rows, 'transform.y', frame, 0),
    scale: Math.max(0.01, keyframeValueAt(rows, 'transform.scale', frame, 1)),
    rotation: keyframeValueAt(rows, 'transform.rotation', frame, 0),
    opacity: Math.max(0, Math.min(1, keyframeValueAt(rows, 'opacity', frame, 1))),
  }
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
  return svg
}

export function prepareElements(svg, clip, ids) {
  if (!svg) return null
  const viewBox = viewBoxOf(svg)
  return ids.map((id) => {
    const bounds = sharedElementBounds(clip, id)
    return { id, bounds, viewBox, node: isolateElement(svg, id, bounds) }
  })
}

export function stageGeometry(element, clip, state, width, height) {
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

export function aspectRatio(fit) {
  return fit === 'cover' ? 'xMidYMid slice' : fit === 'fill' ? 'none' : 'xMidYMid meet'
}

export function animateGroup(group, clip, id, frame, baseStyle) {
  const { x, y, scale, rotation, opacity } = elementTransform(clip, id, frame)
  const style = 'opacity:' + opacity + ';transform:translate(' + x + 'px,' + y + 'px) scale(' + scale + ') rotate(' + rotation + 'deg);transform-box:fill-box;transform-origin:center;'
  group.setAttribute('style', (baseStyle || '') + ';' + style)
}

export function sharedBox(start, end, progress) {
  const mix = (property) => start[property] + (end[property] - start[property]) * progress
  return {
    position: 'absolute', left: mix('x') + 'px', top: mix('y') + 'px', width: mix('width') + 'px', height: mix('height') + 'px',
    transform: 'translate(-50%, -50%) rotate(' + mix('rotation') + 'deg)', isolation: 'isolate',
  }
}
