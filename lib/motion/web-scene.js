// Compile an HTML fragment to a portable tree of passive elements. Runtime
// code rebuilds the vetted tree with DOM APIs. Project markup never goes
// into a live document via innerHTML, script, iframe or a module URL.
export const MAX_HTML_BYTES = 192 * 1024
const tags = new Set('div span p b i em strong small h1 h2 h3 h4 h5 h6 header footer main section article aside figure figcaption ol ul li br hr code pre sub sup mark'.split(' '))
const attributes = new Set(['id', 'class', 'style', 'dir', 'lang', 'data-composition-id', 'data-track-index',
  'data-start', 'data-duration', 'data-width', 'data-height', 'data-editable'])
const fail = (reason) => { throw new Error('HTML 动画' + reason) }
const bounded = (n, max) => Number.isFinite(n) && n > 0 && n <= max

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
  let count = 0
  function visit(node, depth) {
    if (++count > 700 || depth > 24) fail('元素数量或嵌套深度超限')
    if (typeof node === 'string') return
    if (!node || !tags.has(node.tag) || !Array.isArray(node.children) || !node.attrs || typeof node.attrs !== 'object')
      fail('只支持文字与布局元素')
    for (const [key, value] of Object.entries(node.attrs)) {
      if (!attributes.has(key) || typeof value !== 'string') fail('不支持属性 ' + key)
      if (key === 'style') checkCss(value)
      if (key === 'data-start' && (!Number.isFinite(+value) || +value < 0 || +value > 600)) fail('起始时间无效')
      if (key === 'data-duration' && !bounded(+value, 600)) fail('持续时间无效')
      if (key === 'data-editable' && (!['title', 'subtitle'].includes(value) || node.children.some((part) => typeof part !== 'string')))
        fail('可编辑字段只支持纯文字 title 和 subtitle')
    }
    for (const child of node.children) visit(child, depth + 1)
  }
  if (typeof scene.root === 'string') fail('需要一个外层容器')
  visit(scene.root, 0)
  if (new TextEncoder().encode(JSON.stringify(scene)).length > MAX_HTML_BYTES) fail('不能超过 192 KiB')
  return scene
}

// Accept a parse5 fragment from the host or inert template content from
// the editor. Both produce the same serialized representation.
export function compileWebScene(fragment) {
  const sheets = [], fields = {}
  function parse(node, depth) {
    if (depth > 24) fail('元素嵌套过深')
    if (node.nodeName === '#comment') return null
    if (node.nodeName === '#text') return node.value ?? node.nodeValue
    const tag = String(node.tagName || '').toLowerCase()
    if (tag === 'style') {
      sheets.push([...node.childNodes].map((child) => child.value ?? child.nodeValue).join(''))
      return null
    }
    if (tag === 'meta' || tag === 'title') return null
    if (!tags.has(tag)) fail('不支持 <' + tag + '>，脚本场景可先用 HyperFrames 渲染')
    const attrs = Object.fromEntries([...(node.attrs || node.attributes)].map((field) => [field.name, field.value]))
    const children = [...node.childNodes].map((child) => parse(child, depth + 1)).filter((child) => child !== null)
    const field = attrs['data-editable']
    if (field === 'title' || field === 'subtitle') fields[field] = children.join('').trim()
    return { tag, attrs, children }
  }
  const roots = [...fragment.childNodes].map((node) => parse(node, 0))
    .filter((node) => node && (typeof node !== 'string' || node.trim()))
  if (roots.length !== 1 || typeof roots[0] === 'string') fail('需要一个外层容器')
  const root = roots[0]
  const scene = validateWebScene({
    width: Number(root.attrs['data-width']), height: Number(root.attrs['data-height']),
    duration: Number(root.attrs['data-duration']), css: sheets.join('\n'), root,
  })
  return { preset: 'html', scene, ...fields }
}

export function webSceneTime(graphic, frame, fps) {
  const end = graphic.scene.duration
  const last = Math.max(0, end - 1 / fps)
  const t = Math.max(0, frame * graphic.rate / fps)
  const position = Math.min(last, graphic.loop ? t % end : t)
  return graphic.reverse ? last - position : position
}
