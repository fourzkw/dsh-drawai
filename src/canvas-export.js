/** 导出范围独立于当前可见 DOM，显式选层也能导出隐藏层。 */
function exportDocument(doc, options) {
  if (!doc) return null
  const opts = options || {}
  let result = doc
  if (Array.isArray(opts.layerIds)) {
    const layers = new Set(opts.layerIds)
    if (layers.size === 0) return null
    const defaultId = doc.layers && doc.layers[0] ? doc.layers[0].id : null
    const belongs = (cell) => layers.has(cell.layer || defaultId)
    result = Object.assign({}, doc, {
      nodes: (doc.nodes || []).filter(belongs), edges: (doc.edges || []).filter(belongs), labels: (doc.labels || []).filter(belongs),
      layers: (doc.layers || []).filter((layer) => layers.has(layer.id)).map((layer) => Object.assign({}, layer, { visible: true })),
    })
  } else if (Array.isArray(opts.ids)) {
    result = docFilteredToIds(doc, opts.ids)
    if (!result) return null
    const ids = new Set(opts.ids)
    result.labels = (doc.labels || []).filter((label) => ids.has(label.id) || ids.has(label.parent))
  }
  if (result !== doc) {
    const nodes = new Set(result.nodes.map((node) => node.id))
    const source = new Map((doc.nodes || []).map((node) => [node.id, node]))
    result = Object.assign({}, result, { edges: result.edges.map((edge) => {
      const copy = Object.assign({}, edge)
      for (const [end, point] of [['from', 'sourcePoint'], ['to', 'targetPoint']]) {
        if (copy[end] && !nodes.has(copy[end])) {
          const node = source.get(copy[end])
          if (node) { const box = nodeBoxOf(node); copy[point] = { x: box.x + box.w / 2, y: box.y + box.h / 2 } }
          delete copy[end]
        }
      }
      return copy
    }) })
  }
  const hidden = hiddenLayerIds(result)
  if (!result.nodes.concat(result.edges, result.labels || []).some((cell) => !isHiddenCell(hidden, cell))) return null
  return result
}

function exportGeometry(doc, options) {
  const padding = Math.max(0, Math.min(2048, numberOr(options && options.padding, 24)))
  const bounds = paintedBounds(doc) || contentBounds(doc)
  return { x: bounds.minX - padding, y: bounds.minY - padding,
    width: Math.max(1, bounds.maxX - bounds.minX + padding * 2), height: Math.max(1, bounds.maxY - bounds.minY + padding * 2) }
}

function exportOutputSize(width, height, options) {
  const opts = options || {}
  const custom = Number.isFinite(Number(opts.pixelWidth)) && Number(opts.pixelWidth) > 0 && Number.isFinite(Number(opts.pixelHeight)) && Number(opts.pixelHeight) > 0
  const scale = opts.format === 'svg' ? 1 : Math.max(0.01, numberOr(opts.scale, 4))
  const requestedWidth = custom ? Number(opts.pixelWidth) : width * scale
  const requestedHeight = custom ? Number(opts.pixelHeight) : height * scale
  // 同时限制边长和像素总数，实际尺寸直接显示在面板中。
  const limit = opts.format === 'svg' ? 1 : Math.min(1, 16384 / Math.max(requestedWidth, requestedHeight), Math.sqrt(32000000 / (requestedWidth * requestedHeight)))
  return { width: Math.max(1, Math.round(requestedWidth * limit)), height: Math.max(1, Math.round(requestedHeight * limit)),
    limited: limit < 1, requestedWidth: Math.round(requestedWidth), requestedHeight: Math.round(requestedHeight) }
}

/** 从现有 SVG 渲染树生成独立文档，避免导出被视口、选区手柄或隐藏状态绑住。 */
function svgTreeToDom(tree, owner, namespace) {
  const document = owner
  if (tree === null || tree === undefined || typeof tree === 'boolean') return null
  if (typeof tree !== 'object') return document.createTextNode(String(tree))
  if (Array.isArray(tree)) {
    const fragment = document.createDocumentFragment()
    for (const item of tree) { const node = svgTreeToDom(item, document, namespace); if (node) fragment.appendChild(node) }
    return fragment
  }
  const props = tree.props || {}
  if (typeof tree.type !== 'string') return svgTreeToDom(props.children || tree.children || [], document, namespace)
  const ns = namespace || 'http://www.w3.org/2000/svg'
  const element = document.createElementNS(ns, tree.type)
  const attributes = { className: 'class', strokeWidth: 'stroke-width', strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin',
    strokeDasharray: 'stroke-dasharray', strokeDashoffset: 'stroke-dashoffset', strokeOpacity: 'stroke-opacity', fillOpacity: 'fill-opacity',
    fillRule: 'fill-rule', textAnchor: 'text-anchor', dominantBaseline: 'dominant-baseline', fontFamily: 'font-family', fontSize: 'font-size',
    fontWeight: 'font-weight', fontStyle: 'font-style', letterSpacing: 'letter-spacing', textDecoration: 'text-decoration', baselineShift: 'baseline-shift',
    markerEnd: 'marker-end', markerStart: 'marker-start', pointerEvents: 'pointer-events', clipPath: 'clip-path' }
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || ['children', 'key', 'ref'].includes(key) || key.startsWith('on')) continue
    if (key === 'style') { for (const [name, val] of Object.entries(value)) if (val !== null && val !== undefined) element.style[name] = String(val) }
    else if (key === 'xlinkHref') element.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', String(value))
    else element.setAttribute(attributes[key] || key, String(value))
  }
  const childNs = tree.type === 'foreignObject' ? 'http://www.w3.org/1999/xhtml' : ns
  const children = svgTreeToDom(props.children !== undefined ? props.children : tree.children || [], document, childNs)
  if (children) element.appendChild(children)
  return element
}

/**
 * 光栅导出前的 SVG 副本：把"活的"部件摘掉。
 *
 * 为什么要有这一步：画布上的视频 / 音频节点是 foreignObject 里**真正的** <video>、
 * <audio>，源是 blob: 的。整棵 SVG 序列化后当图片加载时，Chrome 把这些外部引用
 * 算作跨源资源，canvas 立刻被标脏，随后 `toDataURL()` 抛
 * `SecurityError: Tainted canvases may not be exported.` —— 导出一张 PNG 或让 AI
 * "看一眼"都会失败。
 *
 * 而 foreignObject 里的 **HTML 本身就标脏**（issue #53 查出来的）：与里面的资源是不是
 * blob: 无关，一个只装着 <div> 的 foreignObject 也会让 Chrome 157 拒绝 `getImageData` /
 * `toDataURL`。所以"保留 HTML 卡面、导出图才和画布一样"这条路本来就走不通 —— 那正是
 * 导出里镜头卡/风格卡变成空框的原因；卡面已改在导出模式用 SVG 原生图元画（见
 * exportNodeFaces），这里只负责摘活件与兜底。
 *
 * 判据用两种：含 video / audio 的 foreignObject 整块摘；其余仍指向 blob: 的元素
 * 逐个摘（万一将来有别的活体挂件复用 blob: 源）。
 */
function rasterSafeSvg(node, aggressive) {
  const clone = node.cloneNode(true)
  // 纯 HTML 覆盖层同样会标脏，但导出模式已经不产出了（见 exportNodeFaces）；单节点截图
  // 之类的路径仍可能带过来，默认保留，万一失败由调用方带 aggressive=true 全摘兜底。
  for (const object of Array.from(clone.querySelectorAll('foreignObject'))) {
    const heavy = aggressive === true ||
      object.querySelector('video') !== null ||
      object.querySelector('audio') !== null ||
      object.querySelector('canvas') !== null ||
      Array.from(object.querySelectorAll('img')).some((img) => (img.getAttribute('src') || '').indexOf('data:') !== 0)
    if (heavy) object.remove()
  }
  // 2) 任何非 data: 的外部引用一律摘掉：blob: / http(s): / file: 都会标脏。
  for (const element of Array.from(clone.querySelectorAll('*'))) {
    for (const name of ['src', 'href']) {
      const value = element.getAttribute(name) || ''
      if (value !== '' && value.indexOf('data:') !== 0 && value.charAt(0) !== '#') element.removeAttribute(name)
    }
    const xlink = element.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || ''
    if (xlink !== '' && xlink.indexOf('data:') !== 0 && xlink.charAt(0) !== '#') element.remove()
  }
  return clone
}

/** 光栅导出用的标记文本：与直接序列化等价，只是先过一遍 rasterSafeSvg。 */
function rasterSafeMarkup(node, aggressive) {
  return new XMLSerializer().serializeToString(rasterSafeSvg(node, aggressive))
}

function encodeExportPng(node, output, aggressive) {
  return new Promise((resolve, reject) => {
    const retry = (error) => {
      if (aggressive === true) { reject(error); return }
      encodeExportPng(node, output, true).then(resolve, reject)
    }
    const markup = rasterSafeMarkup(node, aggressive === true)
    const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }))
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      try {
        const canvas = document.createElement('canvas')
        canvas.width = output.width; canvas.height = output.height
        const context = canvas.getContext('2d')
        if (!context) { reject(new Error('无法创建导出画布')); return }
        context.drawImage(image, 0, 0, output.width, output.height)
        canvas.toBlob((blob) => blob ? resolve(blob) : retry(new Error('PNG 编码失败')), 'image/png')
      } catch (error) { retry(error) }
    }
    image.onerror = () => { URL.revokeObjectURL(url); retry(new Error('导出图像加载失败')) }
    image.src = url
  })
}

// ── 导出卡面（issue #53）────────────────────────────────────────────────
/*
 * 画布上的卡面是 foreignObject 里的 HTML（见 renderDiagram 里的 audio-face / shotcard-face /
 * mgstyle-face / motion-empty）。但**这种 SVG 没法当图片用**：只要里面有一个装着 HTML 的
 * foreignObject，Chrome 就把 canvas 标脏，`toDataURL()` / `toBlob()` 抛
 * `SecurityError: Tainted canvases may not be exported.`（157 实测：只有 <div> 也标脏）。
 * 光栅导出因此只能带 aggressive=true 把所有卡面摘掉 —— 于是镜头卡、风格卡在导出图里
 * 变成空底色框，正是 issue #53 报的现象。
 *
 * 所以导出/给 AI 看一眼时改走这里的 SVG 原生等效物：底色矩形 + 文字。不标脏、不触发
 * 重试，卡面上的信息（卡 id、风格 key、音频角色与时长）也就保住了。交互画布仍用 HTML 卡面。
 */
const FACE_TEXT = 'Helvetica, Arial, sans-serif'

/** 单行放不下就按字符裁，末尾补省略号。 */
function fitFaceLine(value, size, maxWidth) {
  const chars = Array.from(String(value === undefined || value === null ? '' : value))
  let out = ''
  let width = 0
  for (let i = 0; i < chars.length; i += 1) {
    const advance = textWidth(chars[i], size)
    if (width + advance > maxWidth && out.length > 0) return out.slice(0, -1) + '…'
    out += chars[i]
    width += advance
  }
  return out
}

/** 折行 + 限行：放不下的部分在最后一行用省略号收尾。 */
function wrapFaceLines(value, size, maxWidth, maxLines) {
  const chars = Array.from(String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim())
  const lines = []
  let index = 0
  while (index < chars.length && lines.length < maxLines) {
    let line = ''
    let width = 0
    while (index < chars.length) {
      const advance = textWidth(chars[index], size)
      if (width + advance > maxWidth && line.length > 0) break
      line += chars[index]
      width += advance
      index += 1
    }
    if (lines.length === maxLines - 1 && index < chars.length) line = line.slice(0, -1) + '…'
    lines.push(line)
  }
  return lines
}

/**
 * 一个节点的导出卡面（SVG 原生元素数组）。
 *
 * 文案与 HTML 卡面一一对应；第二行起用 data 里的**原始 id**（shotCardId / shotStyleKey /
 * mgStyleSlug），因为目录里的中文名在客户端才有，宿主那份要跟它保持一致。节点不是卡时返回空数组。
 */
function exportNodeFaces(node, geo, mode) {
  const dark = mode === 'dark'
  const data = node !== null && typeof node === 'object' && node.data !== null && typeof node.data === 'object' ? node.data : {}
  const elements = []
  const label = (key, x, centerY, size, fill, weight, anchor, value, opacity) => {
    const style = { fontFamily: FACE_TEXT, fontSize: size + 'px', fill: fill, fontWeight: weight }
    if (opacity !== undefined) style.fillOpacity = opacity
    elements.push(React.createElement('text', Object.assign({
      key: key, x: x, y: centerY, textAnchor: anchor, dominantBaseline: 'middle',
      fontSize: size, fontFamily: FACE_TEXT, fill: fill, fontWeight: weight,
    }, opacity === undefined ? {} : { fillOpacity: opacity }, { style: style }), value))
  }
  const panel = (key, x, y, width, height, fill, radius) => elements.push(React.createElement('rect', {
    key: key, x: x, y: y, width: Math.max(0, width), height: Math.max(0, height),
    rx: radius, ry: radius, fill: fill, style: { fill: fill },
  }))

  if (motionCore.isShotCardNode(node)) {
    const card = motionCore.shotCatalog.cards.find((item) => item.id === data.shotCardId)
    const style = card ? card.styles.find((item) => item.key === data.shotStyleKey) : null
    const pad = Math.min(18, Math.max(10, geo.w / 12))
    const inner = Math.max(12, geo.w - pad * 2)
    const ink = dark ? '#e5dff8' : '#44336b'
    const dim = dark ? '#b9aee0' : '#6d5f92'
    panel('face-bg', geo.x + 1, geo.y + 1, geo.w - 2, geo.h - 2, dark ? '#292535' : '#f0edf8', 12)
    let top = geo.y + pad
    label('face-cat', geo.x + pad, top + 5, 11, dim, 'normal', 'start',
      fitFaceLine('镜头参考 · ' + (motionCore.shotCatalog.categories[card && card.category]?.zh || '未知分类'), 11, inner), 0.8)
    top += 24
    for (const line of wrapFaceLines(data.shotCardId || node.label || '', 15, inner, 2)) {
      label('face-id-' + Math.round(top), geo.x + pad, top + 6, 15, ink, 'bold', 'start', line)
      top += 20
    }
    top += 4
    label('face-style', geo.x + pad, top + 5, 12, dim, 'normal', 'start', fitFaceLine(data.shotStyleKey || '', 12, inner), 0.8)
    top += 16
    for (const line of wrapFaceLines((style && style.description) || (card && card.summary) || '', 11, inner, 3)) {
      label('face-desc-' + Math.round(top), geo.x + pad, top + 5, 11, dim, 'normal', 'start', line, 0.65)
      top += 17
    }
    if (geo.y + geo.h - pad - 8 > top + 8) {
      label('face-hint', geo.x + pad, geo.y + geo.h - pad - 4, 11, dim, 'normal', 'start',
        fitFaceLine('双击预览 · 选区导入剪辑', 11, inner), 0.65)
    }
    return elements
  }

  if (motionCore.isMgStyleNode(node)) {
    const style = motionCore.mgCatalog.styles.find((item) => item.slug === data.mgStyleSlug) || {}
    const rhythm = style.rhythm || {}
    const palette = style.palette || {}
    const pad = Math.min(14, Math.max(10, geo.w / 14))
    const inner = Math.max(12, geo.w - pad * 2)
    const ink = dark ? '#efe3c2' : '#5a4a1a'
    panel('face-bg', geo.x + 1, geo.y + 1, geo.w - 2, geo.h - 2, dark ? '#2d2a20' : '#fdf6e3', 10)
    let top = geo.y + pad
    const head = '整片风格' + (rhythm.aspect ? ' · ' + rhythm.aspect : '') + (rhythm.fps ? ' · ' + rhythm.fps + 'fps' : '')
    label('face-cat', geo.x + pad, top + 5, 11, ink, 'normal', 'start', fitFaceLine(head, 11, inner), 0.8)
    top += 24
    for (const line of wrapFaceLines(style.name || data.mgStyleSlug || '未选风格', 15, inner, 2)) {
      label('face-id-' + Math.round(top), geo.x + pad, top + 6, 15, ink, 'bold', 'start', line)
      top += 20
    }
    let chipX = geo.x + pad
    let chips = 0
    for (const role of ['page', 'text', 'accent', 'field']) {
      if (typeof palette[role] !== 'string' || palette[role] === '') continue
      panel('face-chip-' + role, chipX, top + 2, 16, 16, palette[role], 4)
      chipX += 20
      chips += 1
    }
    if (chips > 0) top += 24
    if (geo.y + geo.h - pad - 8 > top + 8) {
      label('face-hint', geo.x + pad, geo.y + geo.h - pad - 4, 11, ink, 'normal', 'start',
        fitFaceLine('双击换风格 · 选区导入剪辑', 11, inner), 0.65)
    }
    return elements
  }

  if (motionCore.isAudioNode(node)) {
    const ink = dark ? '#b8e5d5' : '#24594a'
    const pad = 16
    const inner = Math.max(12, geo.w - pad * 2)
    let top = geo.y + pad
    label('face-name', geo.x + pad, top + 7, 13, ink, 'bold', 'start',
      fitFaceLine('♫ ' + (data.audioName || node.label || '音频'), 13, inner))
    top += 26
    const role = ({ sfx: '音效', bgm: '背景音乐', voice: '旁白' })[data.audioRole] || '音效'
    const duration = data.audioDuration ? Number(data.audioDuration).toFixed(1) + ' 秒' : '待上传'
    const lines = wrapFaceLines(role + ' · ' + duration, 13, inner, Math.max(1, Math.floor((geo.y + geo.h - pad - top) / 19)))
    for (const line of lines) {
      label('face-meta-' + Math.round(top), geo.x + pad, top + 6, 13, ink, 'normal', 'start', line)
      top += 19
    }
    return elements
  }

  if (motionCore.isMotionNode(node) && !videoMetaOf(node)) {
    label('face-title', geo.x + 8, geo.y - 15, 12, dark ? '#b8b2ad' : '#66605b', 'bold', 'start',
      fitFaceLine(node.label || '视频', 12, Math.max(12, geo.w - 16)))
    panel('face-bg', geo.x, geo.y, geo.w, geo.h, dark ? '#282523' : '#eeece9', 14)
    label('face-empty', geo.x + geo.w / 2, geo.y + geo.h / 2, 14, dark ? '#a8a29e' : '#928b84', 'normal', 'middle', '空视频节点')
    return elements
  }

  return elements
}

/** 导出前把实时 SVG 克隆一份、摘掉交互件 —— 手柄和选中框不该出现在产物里。 */
function buildCanvasExportSvg(current, opts, { mode, uid, showGrid, gridStyle }) {
  const options = opts || {}
  const boundsDoc = exportDocument(current, options)
  if (!boundsDoc) return null
  const transparent = options.transparent === true || options.backgroundColor === 'none'
  const withGrid = typeof options.grid === 'boolean' ? options.grid : !transparent && showGrid
  const area = exportGeometry(boundsDoc, options)
  const output = exportOutputSize(area.width, area.height, Object.assign({ format: 'svg' }, options))
  const clone = svgTreeToDom(renderDiagram(boundsDoc, mode, uid + '-export', { current: null, faces: 'text' }, { showGrid: withGrid, gridStyle },
    { x: area.x, y: area.y, w: area.width, h: area.height }), document)
  // 框按**这一刻会画出来的东西**取：`paintedBounds` 用渲染器同一批函数算出
  // 节点框、标签、每条边的实际走线与线上的文字（与 `renderDiagram` 同一个口径）。
  // 少了任何一样，导出图都会"画上有、图里没有"；而如果按 DOM 的 getBBox 去量，
  // 铺满视口的网格纸会把框撑成整个视口 —— 那正是"导出图白留一大圈"的来源。
  const w = area.width
  const h = area.height
  clone.setAttribute('viewBox', [area.x, area.y, w, h].join(' '))
  clone.setAttribute('width', String(output.width))
  clone.setAttribute('height', String(output.height))
  clone.setAttribute('preserveAspectRatio', options.lockAspect === false ? 'none' : 'xMidYMid meet')
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  // SVG 内容节点用的是 <image>，它带 xlink:href 这个**带命名空间的属性** ——
  // 序列化出来的文档必须声明 xmlns:xlink，否则严格 XML 解析器（浏览器把 SVG 当图片加载时
  // 就是严格模式）会因为"用了未声明的前缀"整份丢弃：导出的 SVG/PNG 里那张图凭空消失。
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')
  clone.removeAttribute('style')
  // 视口底：网格纸（url(#drawai-grid-major…)）或关网格时的实色纸。它是 svg 下第一个 <rect>。
  let pageRect = null
  for (let i = 0; i < clone.childNodes.length; i += 1) {
    const child = clone.childNodes[i]
    if (child.nodeType === 1 && String(child.nodeName).toLowerCase() === 'rect') {
      pageRect = child
      break
    }
  }
  if (!withGrid) {
    if (pageRect !== null && pageRect.parentNode !== null) pageRect.parentNode.removeChild(pageRect)
  } else {
    // 网格纸在实时视图里只铺满"当前视口"；导出要铺满整图，否则缩放状态下网格会断掉。
    if (pageRect !== null) {
      pageRect.setAttribute('x', String(area.x))
      pageRect.setAttribute('y', String(area.y))
      pageRect.setAttribute('width', String(w))
      pageRect.setAttribute('height', String(h))
    }
  }
  if (!transparent) {
    const paper = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    paper.setAttribute('x', String(area.x))
    paper.setAttribute('y', String(area.y))
    paper.setAttribute('width', String(w))
    paper.setAttribute('height', String(h))
    paper.setAttribute('fill', normalizeCustomColor(options.backgroundColor) || (mode === 'dark' ? '#1b1b1b' : '#ffffff'))
    clone.insertBefore(paper, clone.firstChild)
  }
  return { node: clone, width: w, height: h, output }
}
