// Passive SVG inside a portable HTML scene. Validate the stored tree too:
// an imported project need not have gone through an HTML parser.
export const vectorNamespace = 'http://www.w3.org/2000/svg'
const geometry = new Set(['rect', 'circle', 'ellipse', 'path', 'line', 'polygon', 'polyline'])
const paints = new Set(['linearGradient', 'radialGradient'])
const vectors = [...geometry, ...paints, 'pattern', 'image', 'svg', 'g', 'defs', 'clipPath', 'stop', 'text', 'tspan']
const names = new Map(vectors.map((tag) => [tag.toLowerCase(), tag]))
export function vectorTag(tag) { return names.get(tag) }
export const vectorChannels = Object.freeze(['strokeDashoffset', 'strokeWidth', 'fillOpacity', 'strokeOpacity'])

const length = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][-+]?\d+)?(?:px|em|%)?$/
const size = (value) => length.test(value) && Math.abs(parseFloat(value)) <= 1e6
const color = /^(?:#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|[a-z]+|(?:rgba?|hsla?)\([0-9.e+%\-,/ \t]+\)|var\(--(?:accent|ink)\))$/i
const common = new Set(['fill', 'stroke', 'stroke-width', 'fill-rule', 'opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-dashoffset', 'fill-opacity', 'stroke-opacity', 'stroke-miterlimit', 'vector-effect',
  'transform', 'clip-path', 'clip-rule', 'font-size', 'font-weight', 'font-family', 'text-anchor', 'letter-spacing',
  'dominant-baseline', 'role', 'aria-hidden', 'aria-label'])
const attrs = {
  image: ['x', 'y', 'width', 'height', 'preserveAspectRatio'],
  svg: ['xmlns', 'viewBox', 'width', 'height', 'preserveAspectRatio', 'x', 'y'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'],
  path: ['d'], line: ['x1', 'x2', 'y1', 'y2'], polygon: ['points'], polyline: ['points'],
  linearGradient: ['x1', 'x2', 'y1', 'y2', 'gradientUnits', 'gradientTransform', 'spreadMethod'],
  radialGradient: ['cx', 'cy', 'r', 'fx', 'fy', 'fr', 'gradientUnits', 'gradientTransform', 'spreadMethod'],
  pattern: ['x', 'y', 'width', 'height', 'patternUnits'],
  stop: ['offset', 'stop-color', 'stop-opacity'], clipPath: ['clipPathUnits'],
  text: ['x', 'y', 'dx', 'dy', 'textLength', 'lengthAdjust'], tspan: ['x', 'y', 'dx', 'dy'],
}
const lengths = new Set('x y x1 y1 x2 y2 dx dy cx cy r rx ry fx fy fr width height font-size letter-spacing textLength opacity fill-opacity stroke-width stroke-opacity stroke-dashoffset stroke-miterlimit offset stop-opacity'.split(' '))
export function vectorAttributeAllowed(tag, name) {
  if (!common.has(name) && !attrs[tag]?.includes(name)) return false
  return lengths.has(name) || ['d', 'points', 'fill', 'stroke', 'stop-color'].includes(name)
}
const fail = (reason) => { throw Error('HTML 动画的 SVG ' + reason) }
const isText = (tag) => tag === 'text' || tag === 'tspan'

export function vectorChecks() {
  const references = []
  const ids = new Map()
  let patterns = 0
  function remember(id, type) {
    if (id) ids.set(id, ids.has(id) ? null : type)
  }
  function node(tag, parent, children, clipping) {
    if (!tag || typeof tag !== 'string' || vectorTag(tag.toLowerCase()) !== tag) fail('不支持此元素')
    if (tag === 'image' && (!['svg','g'].includes(parent) || children.length))
      fail('工程图片只能直接放入 svg 或 g，不支持嵌套内容')
    if (parent && (geometry.has(parent) || parent === 'stop' ||
      (paints.has(parent) && tag !== 'stop') || (isText(parent) && tag !== 'tspan')))
      fail('不允许在 ' + parent + ' 中插入 ' + tag)
    // Resolve only small, non-recursive paint tiles with local geometry.
    if (tag === 'pattern' && (parent !== 'defs' || ++patterns > 16 || children.length > 64 ||
        children.some((child) => typeof child !== 'string' && !geometry.has(child?.tag))))
      fail('pattern 只能在 defs 内使用且只能包含简单几何图形')
    if (tag === 'stop' && !paints.has(parent)) fail('stop 只能在渐变内使用')
    if (tag === 'tspan' && !isText(parent)) fail('tspan 只能在文字内使用')
    if (clipping && !geometry.has(tag) && tag !== 'g') fail('裁剪形状仅接受几何图形与分组')
    if (!isText(tag) && children.some((item) => typeof item === 'string' && item.trim()))
      fail('文字需要放入 text 元素')
  }
  function attribute(tag, key, value, clipping) {
    if (tag === 'pattern' && key === 'patternUnits' && value !== 'userSpaceOnUse') fail('pattern 仅支持 userSpaceOnUse')
    if (tag === 'pattern' && ['width','height'].includes(key) && (!size(value) || !(+value >= 1 && +value <= 2048)))
      fail('pattern 宽高需在 1–2048 之间')
    if (key === 'pathLength' && geometry.has(tag) && size(value) && Number(value) > 0) return
    if (!common.has(key) && !attrs[tag]?.includes(key)) fail('不支持属性 ' + key)
    if (key === 'xmlns' && value !== vectorNamespace) fail('命名空间无效')
    if (key === 'viewBox') {
      const numbers = value.trim().split(/[,\s]+/).map(Number)
      if (numbers.length !== 4 || numbers.some((n) => !Number.isFinite(n) || Math.abs(n) > 1e6) ||
        numbers[2] <= 0 || numbers[3] <= 0) fail('viewBox 需要有效坐标和正宽高')
    }
    if (lengths.has(key) && !size(value)) fail(key + ' 需要有限数值')
    if (key === 'd' && (!/^\s*[Mm][mMlLcCqQtTsSaAhHvVzZ0-9eE.,+\-\s]+$/.test(value) || value.length > 65536))
      fail('路径数据无效或过长')
    if (key === 'points' || (key === 'stroke-dasharray' && value !== 'none')) {
      const list = value.trim().split(/[\s,]+/)
      if (list.length > (key === 'points' ? 8192 : 128) || !list.every(size)) fail(key + ' 需要坐标或长度列表')
    }
    if (['fill', 'stroke', 'stop-color', 'clip-path'].includes(key)) {
      if (value === 'none' || (key !== 'clip-path' && color.test(value))) return
      const id = /^url\(#([a-zA-Z_][\w.-]{0,63})\)$/.exec(value)?.[1]
      if (!id || clipping || key === 'stop-color' || tag === 'clipPath' || tag === 'pattern' || paints.has(tag))
        fail('只允许引用同一画面里的渐变、图案和裁剪路径')
      references.push([id, key])
    }
  }
  function finish() {
    for (const [id, key] of references) {
      const target = ids.get(id)
      if (!(key === 'clip-path' ? target === 'clipPath' : paints.has(target) || target === 'pattern')) fail('找不到唯一的对应定义 #' + id)
    }
  }
  return { remember, node, attribute, finish }
}
