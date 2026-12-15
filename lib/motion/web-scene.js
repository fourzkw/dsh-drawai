// Compile an HTML fragment to a portable tree of passive elements. Runtime
// code rebuilds the vetted tree with DOM APIs. Project markup never goes
// into a live document via innerHTML, script, iframe or a module URL.
import { readTimelineNotation } from './timeline-notation.js'
import { validateWebTweens } from './web-tweens.js'
import { vectorChecks, vectorTag } from './web-vector.js'

export const MAX_HTML_BYTES = 192 * 1024
const tags = new Set('div span p b i em strong small h1 h2 h3 h4 h5 h6 header footer main section article aside figure figcaption ol ul li br hr code pre sub sup mark img'.split(' '))
const isPicture = tag => tag === 'img' || tag === 'image'
const attributes = new Set(['id', 'class', 'style', 'dir', 'lang', 'data-composition-id', 'data-track-index',
  'data-start', 'data-duration', 'data-width', 'data-height', 'data-editable', 'data-layer', 'data-label'])
const fail = (reason) => { throw new Error('HTML 动画' + reason) }
const bounded = (n, max) => Number.isFinite(n) && n > 0 && n <= max
const validName = (value) => /^[\p{L}_][\p{L}\p{N}_.-]{0,63}$/u.test(value) &&
  !['__proto__', 'prototype', 'constructor'].includes(value)

// One name can intentionally link several text nodes or visual elements.
// Keep the original tree portable. Element metadata is derived on demand.
export function webSceneContents(scene) {
  const layers = new Map(), texts = new Map(), fields = {}, images = new Map()
  function visit(node) {
    if (typeof node === 'string') return
    if (isPicture(node.tag)) images.set(node.attrs['data-slot'], node.attrs['data-source-id'])
    const field = node.attrs['data-editable']
    const id = node.attrs['data-layer'] || field
    if (field) {
      const value = node.children.join('').trim()
      if (field === 'title' || field === 'subtitle') fields[field] = value
      else texts.set(field, value)
    }
    if (id && !layers.has(id)) layers.set(id, {
      id, tag: node.tag, label: node.attrs['data-label'] || field || id, ...(field && { field }),
    })
    for (const child of node.children) visit(child)
  }
  visit(scene.root)
  if (images.size) fields.assets = Object.fromEntries(images)
  if (texts.size) fields.texts = Object.fromEntries(texts)
  return { fields, elements: [...layers.values()] }
}

function checkCss(text) {
  if (typeof text !== 'string') fail('样式需要字符串')
  // Local, fixed layout with CSS keyframes only. No resources, imports,
  // parser escapes, host selectors, transitions or independent timelines.
  // Check the raw string too. Comment-like text inside a quoted CSS value
  // does not start a comment and must not hide the following declarations.
  for (const css of [text, text.replace(/\/\*[\s\S]*?\*\//g, '')]) {
    if (/[\\\u0000]/.test(css) || /@(?!keyframes\s)/i.test(css) ||
        /(?:url|image|image-set|cross-fade|src|paint|expression|element)\s*\(/i.test(css) ||
        /:host|::slotted|::part|animation-timeline\s*:|view-transition-name\s*:|scroll-timeline\s*:/i.test(css))
      fail('仅支持自包含样式和 @keyframes，不能引用外部资源或操作宿主页')
  }
}

export function validateWebScene(scene) {
  if (!scene || !Number.isInteger(scene.width) || !bounded(scene.width, 8192) ||
    !Number.isInteger(scene.height) || !bounded(scene.height, 8192) || !bounded(scene.duration, 600))
    fail('需要有效的 data-width、data-height 和 data-duration（秒）')
  checkCss(scene.css)
  const bindings = new Set()
  const counts = new Map()
  const vector = vectorChecks()
  const vectorLayers = new Map(), images = new Map()
  let count = 0
  function visit(node, depth, parentVector, clipping = false) {
    if (++count > 700 || depth > 24) fail('元素数量或嵌套深度超限')
    if (typeof node === 'string') return
    if (!node || !Array.isArray(node.children) || !node.attrs || Array.isArray(node.attrs) || typeof node.attrs !== 'object')
      fail('元素结构无效')
    const svg = !!parentVector || node.tag === 'svg'
    if (svg) vector.node(node.tag, parentVector, node.children, clipping)
    else if (!tags.has(node.tag)) fail('只支持文字、布局和静态矢量元素')
    if (isPicture(node.tag)) {
      const id = node.attrs['data-source-id'], slot = node.attrs['data-slot']
      if (node.children.length || node.attrs['data-editable'] || typeof slot !== 'string' || !validName(slot))
        fail((svg ? ' SVG ' : '') + '图片需要短名称 data-slot，不支持嵌套和文字绑定')
      if (typeof id !== 'string' || !/^[\p{L}\p{N}_.-]{1,160}$/u.test(id) || /^\.\.?$/.test(id))
        fail((svg ? ' SVG ' : '') + '图片只允许使用工程内登记的来源 ID，不能写路径或网址')
      if (images.has(slot) && images.get(slot) !== id) fail('相同 data-slot 只能指定同一个图片来源')
      if (images.set(slot, id).size > 8) fail('单场景最多绑定 8 张工程图片')
    }
    if (node.tag === 'pattern' && (node.attrs.patternUnits !== 'userSpaceOnUse' || !node.attrs.width || !node.attrs.height))
      fail('的 SVG pattern 需要指定 userSpaceOnUse 和宽高')
    vector.remember(node.attrs.id, node.tag)
    for (const [key, value] of Object.entries(node.attrs)) {
      if (typeof value !== 'string') fail('不支持属性 ' + key)
      if (isPicture(node.tag) && ['data-source-id', 'data-slot', 'alt'].includes(key)) continue
      if (!attributes.has(key)) {
        if (!svg) fail('不支持属性 ' + key)
        vector.attribute(node.tag, key, value, clipping)
      }
      if (key === 'style') checkCss(value)
      if (key === 'data-start' && (!Number.isFinite(+value) || +value < 0 || +value > 600)) fail('起始时间无效')
      if (key === 'data-duration' && !bounded(+value, 600)) fail('持续时间无效')
      if (key === 'data-label' && value.length > 80) fail('图层名称最长 80 个字符')
      if (key === 'data-layer' || key === 'data-editable') {
        if (!validName(value)) fail('图层与字段需要 1 到 64 个字符的有效名称 ' + value.slice(0, 64))
        if (bindings.add(value).size > 128) fail('图层与字段名称合计不能超过 128 个')
      }
      if (key === 'data-editable' && ((svg && !['text', 'tspan'].includes(node.tag)) ||
        node.children.some((part) => typeof part !== 'string') || node.children.join('').trim().length > 200))
        fail('可编辑字段只支持不超过 200 个字符的纯文字')
    }
    const id = node.attrs['data-layer'] || node.attrs['data-editable']
    if (id && scene.motion !== undefined) counts.set(id, (counts.get(id) || 0) + 1)
    if (id && svg) vectorLayers.set(id, node.tag)
    for (const child of node.children) visit(child, depth + 1, svg ? node.tag : undefined, clipping || node.tag === 'clipPath' || node.tag === 'pattern')
  }
  if (typeof scene.root === 'string') fail('需要一个外层容器')
  visit(scene.root, 0)
  vector.finish()
  if (scene.motion !== undefined) validateWebTweens(scene.motion, counts, vectorLayers)
  if (new TextEncoder().encode(JSON.stringify(scene)).length > MAX_HTML_BYTES) fail('不能超过 192 KiB')
  return scene
}

// Accept a parse5 fragment from the host or inert template content from
// the editor. Both produce the same serialized representation.
export function compileWebScene(fragment) {
  const sheets = []
  let imageCount = 0
  let declaration, library = false
  function parse(node, depth, parentVector = false) {
    if (depth > 24) fail('元素嵌套过深')
    if (node.nodeName === '#comment') return null
    if (node.nodeName === '#text') return node.value ?? node.nodeValue
    const lower = String(node.tagName || '').toLowerCase()
    const svg = parentVector || lower === 'svg'
    const tag = svg ? vectorTag(lower) : lower
    if (!tag) fail('SVG 不支持 <' + lower + '>')
    if (tag === 'script') {
      const fields = [...(node.attrs || node.attributes)]
      const text = [...node.childNodes].map((child) => child.value ?? child.nodeValue).join('').trim()
      if (fields.length === 1 && fields[0].name === 'src' && /^(?:\.\/)?gsap(?:\.min)?\.js$/.test(fields[0].value) &&
        !text && !library && !declaration) {
        // Inert library marker only. Never read the referenced file.
        library = true
      } else if (text && !declaration && (!fields.length ||
        (fields.length === 1 && fields[0].name === 'type' && fields[0].value === 'text/plain'))) declaration = text
      else fail('不支持脚本或外部资源，脚本工程可先用 HyperFrames 渲染')
      return null
    }
    if (tag === 'style') {
      sheets.push([...node.childNodes].map((child) => child.value ?? child.nodeValue).join(''))
      return null
    }
    if (tag === 'meta' || tag === 'title') return null
    if (!svg && !tags.has(tag)) fail('不支持 <' + tag + '>，脚本场景可先用 HyperFrames 渲染')
    const attrs = Object.fromEntries([...(node.attrs || node.attributes)].map((field) => {
      if (field.prefix) fail('不支持带命名空间的属性')
      return [field.name, field.value]
    }))
    if (isPicture(tag)) {
      // An empty placeholder is common in templates. Remove it before
      // validation. The live DOM never receives a placeholder or user URL.
      if (Object.hasOwn(attrs, 'data-source-id')) {
        const placeholder = svg ? 'href' : 'src'
        if (attrs[placeholder] === '') delete attrs[placeholder]
      }
      // Store only an opaque project ID. Never retain a live src attribute,
      // even when a model uses src as shorthand for a registered ID.
      if (!svg && Object.hasOwn(attrs, 'src')) {
        if (Object.hasOwn(attrs, 'data-source-id')) fail('图片只能指定一个来源')
        if (!/^source-[\p{L}\p{N}_.-]+-[0-9a-f]{10}$/u.test(attrs.src))
          fail('图片 src 仅接受导入时返回的来源 ID，自定义 ID 请用 data-source-id')
        attrs['data-source-id'] = attrs.src
        delete attrs.src
      }
      imageCount++
      attrs['data-slot'] ??= 'image' + imageCount
    }
    const children = [...node.childNodes].map((child) => parse(child, depth + 1, svg)).filter((child) => child !== null)
    return { tag, attrs, children }
  }
  const roots = [...fragment.childNodes].map((node) => parse(node, 0))
    .filter((node) => node && (typeof node !== 'string' || node.trim()))
  if (roots.length !== 1 || typeof roots[0] === 'string') fail('需要一个外层容器')
  const root = roots[0]
  if (library && !declaration) fail('缺少时间线声明')
  const motion = declaration && readTimelineNotation(declaration, root)
  const scene = validateWebScene({
    width: Number(root.attrs['data-width']), height: Number(root.attrs['data-height']),
    duration: Number(root.attrs['data-duration']), css: sheets.join('\n'), root, ...(motion && { motion }),
  })
  return { preset: 'html', scene, ...webSceneContents(scene).fields }
}

export function webSceneTime(graphic, frame, fps) {
  const end = graphic.scene.duration
  const last = Math.max(0, end - 1 / fps)
  const t = Math.max(0, frame * graphic.rate / fps)
  const position = Math.min(last, graphic.loop ? t % end : t)
  return graphic.reverse ? last - position : position
}
