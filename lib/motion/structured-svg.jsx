import React from 'react'
import { AbsoluteFill, staticFile, delayRender, continueRender, cancelRender } from 'remotion'
import { animateGroup, aspectRatio, prepareElements, sharedBox, stageGeometry, svgElements } from './compositor/svg-model.js'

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

export function AnimatedElementImage({ clip, localFrame, fit, hiddenElements = [] }) {
  const original = useSvg(clip.file)
  if (!original) return null
  const svg = original.cloneNode(true)
  svg.setAttribute('width', '100%')
  svg.setAttribute('height', '100%')
  svg.setAttribute('preserveAspectRatio', aspectRatio(fit))
  const groups = svgElements(svg)
  for (const id of hiddenElements) groups.get(id)?.remove()
  for (const id of Object.keys(clip.elementKeyframes || {})) {
    const group = groups.get(id)
    if (!group) continue
    animateGroup(group, clip, id, localFrame, group.getAttribute('style'))
  }
  return <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    dangerouslySetInnerHTML={{ __html: svg.outerHTML }} />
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
    return (
      <div key={first.id} style={sharedBox(start, end, progress)}>
        <AbsoluteFill style={{ opacity: (1 - progress) * start.opacity, mixBlendMode: 'plus-lighter' }} dangerouslySetInnerHTML={{ __html: first.node.outerHTML }} />
        <AbsoluteFill style={{ opacity: progress * end.opacity, mixBlendMode: 'plus-lighter' }} dangerouslySetInnerHTML={{ __html: second.node.outerHTML }} />
      </div>
    )
  })
}
