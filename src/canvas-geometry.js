/**
 * 节点几何：文档里的高度，与"装得下文字所需的高度"取大者，再吸到整格。
 *
 * 取大不取小：用户把节点拉大了就保持大（拉伸只解决溢出，不做"自动缩回去"——
 * 那会把用户特意留出的空白吃掉）。`h > stored` 就是"这一帧被文字撑高了"，
 * 画布的自动保存会写回撑高后的节点高度。
 */
function nodeBoxOf(node) {
  const w = numberOr(node.w, FALLBACK_NODE_W)
  const stored = numberOr(node.h, FALLBACK_NODE_H)
  const x = numberOr(node.x, 0)
  const y = numberOr(node.y, 0)
  const table = parseCanvasTable(node)
  if (table) {
    const height = tableNodeLayout(node, table).height
    return { x, y, w, h: height > stored ? snapTo(height, GRID) : stored, stored }
  }
  const frame = textEngine.textFrame(node)
  if (frame) return { x, y, w: frame.w, h: frame.h, stored }
  return { x, y, w, h: styleKernel.fitHeightToGrid(stored, nodeTextFitHeight(node), GRID), stored }
}

/**
 * 选中框 / 手柄 / 选区工具条跟的是**看得见的内容**，不是文档里存的矩形。
 *
 * 两类节点天生"框比内容大很多"：
 *   · 表格 —— 真实高度是 titleHeight + Σ行高算出来的，存的 node.h 只是最小高度；
 *   · 独立文字 —— 字是居中画在一个更大的框里的（框本身只决定换行宽度）。
 * 飞书里点中一个文字块/表格，框是紧贴内容的；这里按同样口径给出内容包围盒，
 * 其余形状（矩形、圆形、图片…）的框就是节点框，原样返回。
 */
function nodeFrameBox(node, geo) {
  const table = parseCanvasTable(node)
  if (table !== null) {
    const layout = tableNodeLayout(node, table)
    return { x: geo.x, y: geo.y, w: geo.w, h: Math.min(geo.h, layout.height) }
  }
  if (shapeOf(node) === 'text' && typeof node.label === 'string' && node.label.length > 0) {
    if (styleGet(node.style || '', 'drawaiTextFit', '')) return { x: geo.x, y: geo.y, w: geo.w, h: geo.h }
    const bounds = labelPaintBounds(node, geo)
    if (bounds) return { x: bounds.minX, y: bounds.minY, w: Math.max(12, bounds.maxX - bounds.minX), h: bounds.maxY - bounds.minY }
  }
  return { x: geo.x, y: geo.y, w: geo.w, h: geo.h }
}

/**
 * 选中框的圆角：与 shapeElement 画圆角矩形同一口径（arcSize 缺省 15%，stadium 取半高），
 * 其余形状是直角。这样选中框轮廓贴着节点自己的轮廓，而不是固定 4px 的小圆角。
 */
function nodeFrameRadius(node, box) {
  const shape = shapeOf(node)
  if (shape === 'stadium') return Math.min(box.w, box.h) / 2
  if (shape === 'rounded') {
    const style = typeof node.style === 'string' ? node.style : ''
    const arc = styleNumber(style, 'arcSize', null)
    return Math.min(box.w, box.h) * (arc === null ? 0.15 : arc / 100)
  }
  return 0
}

/**
 * 高度由内容决定的节点（表格、独立文字）：拖角时用内容框作基准，按下手柄框不会跳。
 *
 * 表格和文字的角点按内容框整体等比映射到节点框；文字的边也按内容框等比（字号跟着变），
 * 表格的边只改节点框宽度（高度由内容决定）。
 */
function contentFramedNode(node) {
  if (parseCanvasTable(node) !== null) return true
  return shapeOf(node) === 'text' && typeof node.label === 'string' && node.label.length > 0
}

// Keep a small drawing at a readable scale on first open. An explicit fit can
// magnify it, but never move one axis independently of the other.
function fittedCamera(bounds, size, maxScale = 4) {
  const fit = computeFitView(bounds, size.w > 0 && size.h > 0 ? size.h / size.w : 1)
  if (size.w <= 0 || size.h <= 0 || size.w / fit.w <= maxScale) return fit
  const w = size.w / maxScale, h = size.h / maxScale
  return { x: (bounds.minX + bounds.maxX - w) / 2, y: (bounds.minY + bounds.maxY - h) / 2, w, h }
}

// Browsers expose deltas, not a reliable device type. Preserve detented wheel
// zoom, pan fine-grained/two-axis gestures and allow either behavior to be pinned.
function wheelMotion(event, mode, height) {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1
  const dx = event.deltaX * unit, dy = event.deltaY * unit
  const pinch = event.ctrlKey || event.metaKey
  const continuous = !event.deltaMode && (dx !== 0 || !Number.isInteger(dy) || Math.abs(dy) < 50)
  if (!pinch && (event.shiftKey || mode === 'pan' || (mode !== 'zoom' && continuous))) {
    return event.shiftKey ? { dx: dx || dy, dy: 0 } : { dx, dy }
  }
  return { factor: Math.exp(clampNumber(dy, -240, 240) * (pinch && Math.abs(dy) < 12 ? .009 : .002)) }
}

function cameraAnchor(view, rect, clientX, clientY) {
  return { x: view.x + (clientX - rect.left) * view.w / rect.width, y: view.y + (clientY - rect.top) * view.h / rect.height }
}

// The overview uses a few aggregated paths instead of another set of interactive
// cells. Cache only on the immutable scene, not on each camera movement.
function sceneOverview(scene) {
  if (scene.overview) return scene.overview
  const shapes = [], sections = [], connectors = []
  const bounds = { ...scene.geometry.bounds }
  const include = box => {
    bounds.minX = Math.min(bounds.minX, box.minX)
    bounds.minY = Math.min(bounds.minY, box.minY)
    bounds.maxX = Math.max(bounds.maxX, box.maxX)
    bounds.maxY = Math.max(bounds.maxY, box.maxY)
  }
  for (const box of scene.geometry.boxes) {
    const { x, y, w, h } = box.geo
    const section = nodeShapeFromStyle(box.node.style || '') === 'section'
    const path = 'M' + x + ' ' + y + 'h' + w + 'v' + h + 'h' + -w + 'Z'
    if (section) sections.push(path)
    else shapes.push(path)
  }
  for (const { pts, extent, edge } of scene.routes.values()) {
    if (!pts?.length || isHiddenCell(scene.hidden, edge)) continue
    include(extent)
    connectors.push('M' + pts.map(p => p.x + ' ' + p.y).join('L'))
  }
  scene.overview = { bounds, shapes: shapes.join(''), sections: sections.join(''), connectors: connectors.join('') }
  return scene.overview
}

function overviewFrame(bounds, view, aspect) {
  const x = Math.min(bounds.minX, view.x), y = Math.min(bounds.minY, view.y)
  const w = Math.max(bounds.maxX, view.x + view.w) - x, h = Math.max(bounds.maxY, view.y + view.h) - y
  const width = Math.max(w, h / aspect) * 1.12
  return { x: x + (w - width) / 2, y: y + (h - width * aspect) / 2, w: width, h: width * aspect }
}

function navigationIcon(key) {
  const icons = {
    minus: 'M4 10h12', plus: 'M4 10h12M10 4v12',
    fit: 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4M7 8h6v4H7Z',
    map: 'M2.5 4.5l5-2 5 2.2 5-2v12.8l-5 2-5-2.2-5 2ZM7.5 2.9v12M12.5 5.2v12',
    more: 'M5.5 8l4.5 4.5L14.5 8',
  }
  return React.createElement('svg', { width: key === 'more' ? 12 : 18, height: key === 'more' ? 12 : 18,
    viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
  React.createElement('path', { d: icons[key] }))
}

function cameraSelectionBounds(scene, ids) {
  if (!scene || !ids.length) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const add = (left, top, right, bottom) => {
    minX = Math.min(minX, left)
    minY = Math.min(minY, top)
    maxX = Math.max(maxX, right)
    maxY = Math.max(maxY, bottom)
  }
  for (const id of ids) {
    const box = scene.geometry.byId[id]
    if (box) {
      const { x, y, w, h } = box.geo
      add(x, y, x + w, y + h)
      const text = labelPaintBounds(box.node, box.geo)
      if (text) add(text.minX, text.minY, text.maxX, text.maxY)
    }
    const extent = scene.routes.get(id)?.extent
    if (extent) add(extent.minX, extent.minY, extent.maxX, extent.maxY)
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null
}

/**
 * 以 anchor 为锚点缩放视野：**锚点在缩放前后必须停在同一位置**（这是滚轮手感的关键）。
 *
 * 抽成纯函数是为了能被断言 —— 这段数学错一点，表现就是"缩放时图往一边跑"，
 * 而这种毛病在浏览器里只能靠手感发现，命令行验不了。
 * 注意 h 必须**按同一个 k 缩放**，不能另算 —— 否则宽高比变化会让画面整体位移。
 */
function zoomViewAt(current, anchor, factor) {
  const w = Math.max(VIEW_MIN_W, Math.min(VIEW_MAX_W, current.w * factor))
  const k = w / current.w
  return { x: anchor.x - (anchor.x - current.x) * k, y: anchor.y - (anchor.y - current.y) * k, w: w, h: current.h * k }
}

function clampNumber(value, lo, hi) {
  if (!Number.isFinite(value)) return lo
  if (value < lo) return lo
  if (value > hi) return hi
  return value
}

/**
 * 标签**画出来**的包围盒（用户单位）—— 与 `renderDiagram` 同一套文字区、断行与行高。
 *
 * 为什么标签要单独算：**节点框装不下文字是常态** ——
 *   · `whiteSpace=nowrap` 的标签**天生横向溢出**（drawio 的语义就是不换行）；
 *   · 字号调大、或单个宽字（一个汉字就是 12px 宽）比 `labelTextWidth` 还宽；
 *   · 独立文字（`shape=text`）没有边框底色，既不换行也**不会**自动长高。
 * 只算节点框的话，这些字会顶在导出图外面被切掉。
 *
 * 竖向按**行盒**算（行数 × 行高，首行基线上下各半行）：比字形实际高度略大一点，这是有意的 ——
 * 宁可多留几像素，也不要"以为够了、其实切了半个字"。
 *
 * @returns {{minX:number,minY:number,maxX:number,maxY:number}|null} 没有文字就是 null
 */
function labelPaintBounds(node, geo) {
  if (!nodeShowsLabel(node) && !nodeImageGen(node)) return null
  const label = typeof node.label === 'string' ? node.label : ''
  if (label.length === 0) return null
  return textEngine.paintBounds(labelTextBox({ node, geo }))
}

/**
 * 文档内容的包围盒（不含留白）：**节点框（渲染几何） ∪ 标签文字 ∪ 连线的几何**。
 *
 * 连线必须算进来：**独立线**（两端都是自由点）、**伸出节点外的折点**、悬空端的自由点，
 * 都属于"内容"。只算节点框的话，导出/看图会按节点框把线裁掉（实测：画好的猫，胡须与尾巴
 * 被切成贴着画框的两截，看图的人/AI 都会以为"线断了"），「视图 → 适应内容」也会看不全。
 *
 * 文字同样算进来（见 `labelPaintBounds`），节点高度用**渲染几何** `nodeBoxOf`
 * （被多行文字撑高的那一份）而不是盘上的 `h` —— 否则多行标签的下半截就在框外。
 *
 * 边自己的文字位置（labelX/labelY 是**沿边相对量**）这里仍算不出来 —— 它得先有走线；
 * 导出那一路由 `paintedBounds` 兜住：它把渲染器**这一刻真会算出来的走线**也算进去
 * （见 `buildExportSvg`）。
 */
function contentBounds(doc) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const hidden = hiddenLayerIds(doc)
  const nodes = Array.isArray(doc.nodes) ? doc.nodes : []
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i]
    if (n === null || n === undefined || typeof n !== 'object') continue
    // 隐藏图层里的单元**不画**：框里也就不该为它留白（否则「适应内容」会缩得很小、
    // 导出会白留一圈 —— 与 `paintedBounds` 同一个口径）。
    if (isHiddenCell(hidden, n)) continue
    const geo = nodeBoxOf(n)
    if (geo.x < minX) minX = geo.x
    if (geo.y < minY) minY = geo.y
    if (geo.x + geo.w > maxX) maxX = geo.x + geo.w
    if (geo.y + geo.h > maxY) maxY = geo.y + geo.h
    const text = labelPaintBounds(n, geo)
    if (text !== null) {
      if (text.minX < minX) minX = text.minX
      if (text.minY < minY) minY = text.minY
      if (text.maxX > maxX) maxX = text.maxX
      if (text.maxY > maxY) maxY = text.maxY
    }
  }
  const edges = Array.isArray(doc.edges) ? doc.edges : []
  const grow = (point) => {
    if (point === null || point === undefined || typeof point !== 'object') return
    const px = Number(point.x)
    const py = Number(point.y)
    if (Number.isFinite(px) === false || Number.isFinite(py) === false) return
    if (px < minX) minX = px
    if (py < minY) minY = py
    if (px > maxX) maxX = px
    if (py > maxY) maxY = py
  }
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i]
    if (e === null || typeof e !== 'object') continue
    if (isHiddenCell(hidden, e)) continue
    const points = Array.isArray(e.points) ? e.points : []
    for (let k = 0; k < points.length; k += 1) grow(points[k])
    grow(e.sourcePoint)
    grow(e.targetPoint)
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 1, maxY: 1 }
  return { minX: minX, minY: minY, maxX: maxX, maxY: maxY }
}

/**
 * **这一刻真会画出来**的东西的包围盒：节点框 ∪ 节点标签 ∪ 每条边的**实际走线** ∪ 线上的文字。
 *
 * 与 `contentBounds` 的分工：
 *   · `contentBounds` 便宜、只认文档（盘上的折点、自由端点），用于「适应内容」与兜底；
 *   · 这一份把渲染器**同一批函数**跑一遍（`buildGeometry` + `routeEdgeStyled`），
 *     于是自动路由怎么绕、线上的文字被拖到了哪儿（`labelX/labelY` 是沿边相对量，
 *     得先有走线才算得出）都算得出来 —— 导出的框和画出来的东西**同一个口径**。
 *
 * 为什么不用 `getBBox()` 量 DOM：那是"另一条真相"。实测过一次教训 —— 量出来的框
 * 变成了**当前视口**（网格纸铺满视口，比内容大得多），导出图于是白留一大圈。
 * 几何从同一份文档算，就不存在"量到的"和"画出来的"两套口径。
 *
 * 隐藏图层的内容**不算**（画布不画它，导出也就不该为它留白）；算不出来（空文档）返回 null。
 */
function paintedBounds(doc) {
  if (doc === null || doc === undefined || typeof doc !== 'object') return null
  const geometry = buildGeometry(doc)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const put = (x, y) => {
    const px = Number(x)
    const py = Number(y)
    if (Number.isFinite(px) === false || Number.isFinite(py) === false) return
    if (px < minX) minX = px
    if (py < minY) minY = py
    if (px > maxX) maxX = px
    if (py > maxY) maxY = py
  }
  // 两种盒子形状别混：`labelPaintBounds` 给 minX/maxX/minY/maxY，`labelBox` 给 x/y/w/h。
  const putBounds = (box) => {
    if (box === null || box === undefined) return
    put(box.minX, box.minY)
    put(box.maxX, box.maxY)
  }
  const putRect = (rect) => {
    if (rect === null || rect === undefined) return
    put(rect.x, rect.y)
    put(rect.x + rect.w, rect.y + rect.h)
  }
  for (let i = 0; i < geometry.boxes.length; i += 1) {
    const box = geometry.boxes[i]
    put(box.geo.x, box.geo.y)
    put(box.geo.x + box.geo.w, box.geo.y + box.geo.h)
    putBounds(labelPaintBounds(box.node, box.geo))
  }
  const hidden = hiddenLayerIds(doc)
  const edges = Array.isArray(doc.edges) ? doc.edges : []
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i]
    if (edge === null || edge === undefined || typeof edge !== 'object') continue
    if (isHiddenCell(hidden, edge)) continue
    const from = endpointBoxOf(geometry.byId, edge, 'source')
    const to = endpointBoxOf(geometry.byId, edge, 'target')
    if (from === null || to === null) continue
    const pts = routeEdgeStyled(from, to, geometry.boxes, geometry.bounds, edge, undefined)
    if (Array.isArray(pts) === false || pts.length === 0) continue
    for (let k = 0; k < pts.length; k += 1) put(pts[k].x, pts[k].y)
    // 线上的文字：位置与渲染**同一套**（edgeLabelPosition + labelBox），字号也取同一个缺省。
    const edgeStyle = typeof edge.style === 'string' ? edge.style : ''
    if (typeof edge.label === 'string' && edge.label.length > 0) {
      const at = edgeLabelPosition(pts, edge)
      const pos = at === null ? { x: pts[0].x, y: pts[0].y } : at
      putRect(labelBox(pos, edge.label, styleNumber(edgeStyle, 'fontSize', 10), edge))
    }
    // drawio 的独立边标签单元（画布只读显示，但导出会画出来）。
    const attached = Array.isArray(doc.labels) ? doc.labels : []
    for (let L = 0; L < attached.length; L += 1) {
      const item = attached[L]
      if (item === null || item === undefined || item.edgeId !== edge.id) continue
      const text = typeof item.text === 'string' ? item.text : ''
      if (text.length === 0) continue
      const pos = edgeLabelPointAt(pts, item.x, item.y, item.offsetX, item.offsetY)
      if (pos === null) continue
      putRect(labelBox(pos, text, styleNumber(item.style, 'fontSize', 10), item))
    }
  }
  if (Number.isFinite(minX) === false || Number.isFinite(minY) === false) return null
  return { minX: minX, minY: minY, maxX: maxX, maxY: maxY }
}

/**
 * 把内容装进一个宽高比等于容器的视口。
 *
 * 宽高比必须一致：SVG 的 preserveAspectRatio 默认是 meet，视口比例与容器不符时会被
 * letterbox（画面留黑边，指针坐标也跟着偏）。所以先按宽度试，装不下再按高度试。
 */
function computeFitView(bounds, aspect) {
  const pad = 40
  const cw = Math.max(1, bounds.maxX - bounds.minX)
  const ch = Math.max(1, bounds.maxY - bounds.minY)
  // 空画布：没有任何节点 → 外接框是 1×1 的退化值，按它算出来的视口只有几十单位宽，
  // 于是状态栏显示"缩放 185%"这种荒唐数字（实测过），而且一点滚轮就飞出可视区。
  // 空画布给一个固定的、合理的初始视口（约 900×900 用户单位，大致等于一屏）。
  if (cw <= 1 && ch <= 1) return { x: -450, y: -450, w: 900, h: 900 * aspect }
  let w = cw + pad * 2
  let h = w * aspect
  if (h < ch + pad * 2) {
    h = ch + pad * 2
    w = h / aspect
  }
  const cx = bounds.minX + cw / 2
  const cy = bounds.minY + ch / 2
  // 一并把高返回：调用方不必再拿 w * aspect 推一遍 ——
  // "视野矩形"只在这一处算出来，居中才永远是同一个中心。
  return { x: cx - w / 2, y: cy - h / 2, w: w, h: h }
}

/** 视口宽度范围（用户单位）：太小看不见，太大没意义。 */
const VIEW_MIN_W = 80
const VIEW_MAX_W = 40000

/**
 * 从节点集合算出 box / 索引 / 包围盒。渲染与命中都走它，避免两处算法漂移。
 *
 * **隐藏图层的节点不进来** —— 这里是"什么可见"的唯一咽喉：渲染、命中（`hitNodeAt`）、
 * 框选、路由障碍全都读它，于是"隐藏一层"在这些地方自动一致（不会出现
 * "看不见却能点到/线还绕着它走"）。
 *
 * 高度走 `nodeBoxOf`：**文字多的节点在这一层就被撑高**。放在这里而不是只在渲染里加高，
 * 是因为渲染、命中、连线落点、框选读的都是这一份几何 —— 只改渲染会出现
 * "线接在文字溢出前的旧边框上"，那正是要修掉的不一致。
 */
function buildGeometry(doc, previous, translation) {
  const hidden = hiddenLayerIds(doc)
  const boxes = []
  const byId = Object.create(null)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < doc.nodes.length; i += 1) {
    const n = doc.nodes[i]
    if (isHiddenCell(hidden, n)) continue
    const original = previous?.byId[n.id]
    const reuse = original?.node === n
    const moved = original && translation?.nodes.has(n.id)
    const geo = reuse ? original.geo : moved ? { ...original.geo, x: n.x, y: n.y } : nodeBoxOf(n)
    const shownLabel = reuse || moved ? original.label : nodeShowsLabel(n) ? (typeof n.label === 'string' ? n.label : n.id)
      : nodeImageGen(n) && typeof n.label === 'string' ? n.label : ''
    const box = reuse ? original : { id: n.id, node: n, geo, label: shownLabel, storedH: geo.stored }
    boxes.push(box)
    byId[n.id] = box
    if (geo.x < minX) minX = geo.x
    if (geo.y < minY) minY = geo.y
    if (geo.x + geo.w > maxX) maxX = geo.x + geo.w
    if (geo.y + geo.h > maxY) maxY = geo.y + geo.h
  }
  if (!Number.isFinite(minX)) return { boxes: boxes, byId: byId, bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }
  return { boxes: boxes, byId: byId, bounds: { minX: minX, minY: minY, maxX: maxX, maxY: maxY } }
}

/**
 * 拖动时的**对齐辅助线**（drawio 的 guides）：与其它节点的 左/中/右、上/中/下 六条线比，
 * 差在容差内就吸过去，并把那条线画出来。
 *
 * @param boxes 其它节点（**不含正在拖的那些**）的 {id,x,y,w,h}
 * @param box   正在拖的**选区外接框**（不是单个节点：整组拖动时以组为准，与 drawio 一致）
 * @returns { dx, dy, guides: [{ axis:'x'|'y', at, from, to }] }
 */
function alignGuidesFor(boxes, box, tolerance) {
  const tol = Number.isFinite(tolerance) && tolerance > 0 ? tolerance : 6
  const mine = {
    x: [box.x, box.x + box.w / 2, box.x + box.w],
    y: [box.y, box.y + box.h / 2, box.y + box.h],
  }
  const best = { x: null, y: null }
  for (let i = 0; i < boxes.length; i += 1) {
    const other = boxes[i]
    const theirs = {
      x: [other.x, other.x + other.w / 2, other.x + other.w],
      y: [other.y, other.y + other.h / 2, other.y + other.h],
    }
    const axisKeys = ['x', 'y']
    for (let a = 0; a < axisKeys.length; a += 1) {
      const axis = axisKeys[a]
      for (let m = 0; m < 3; m += 1) {
        for (let t = 0; t < 3; t += 1) {
          const delta = theirs[axis][t] - mine[axis][m]
          if (Math.abs(delta) > tol) continue
          const current = best[axis]
          if (current === null || Math.abs(delta) < Math.abs(current.delta)) {
            best[axis] = { delta: delta, at: theirs[axis][t], other: other }
          }
        }
      }
    }
  }
  const guides = []
  const dx = best.x === null ? 0 : best.x.delta
  const dy = best.y === null ? 0 : best.y.delta
  if (best.x !== null) {
    const other = best.x.other
    guides.push({
      axis: 'x',
      at: best.x.at,
      from: Math.min(box.y + dy, other.y),
      to: Math.max(box.y + box.h + dy, other.y + other.h),
    })
  }
  if (best.y !== null) {
    const other = best.y.other
    guides.push({
      axis: 'y',
      at: best.y.at,
      from: Math.min(box.x + dx, other.x),
      to: Math.max(box.x + box.w + dx, other.x + other.w),
    })
  }
  return { dx: dx, dy: dy, guides: guides }
}

/** 一组节点的外接框（整组拖动时对齐辅助线以组为准；空集合返回 null）。 */
function boxOfBoxes(items) {
  if (Array.isArray(items) === false || items.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]
    if (it.x < minX) minX = it.x
    if (it.y < minY) minY = it.y
    if (it.x + it.w > maxX) maxX = it.x + it.w
    if (it.y + it.h > maxY) maxY = it.y + it.h
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

// Preview only the cells addressed by the gesture. All other objects retain
// their identity so cached geometry, routes and React elements remain usable.
// Collect the moving tree once. Child lookup and endpoint tests stay linear
// even when a selection contains thousands of nodes in nested sections.
function movableCells(doc, ids, duplicate) {
  const locked = lockedLayerIds(doc)
  const hidden = hiddenLayerIds(doc)
  const editable = cell => !isLockedCell(locked, cell) && !isHiddenCell(hidden, cell)
  const roots = new Set(ids)
  const included = new Set()
  const children = new Map()
  for (const node of doc.nodes) {
    if (!editable(node)) continue
    if (roots.has(node.id)) included.add(node.id)
    if (!node.parent) continue
    if (!children.has(node.parent)) children.set(node.parent, [])
    children.get(node.parent).push(node.id)
  }
  for (const id of included) for (const child of children.get(id) || []) included.add(child)
  const nodes = doc.nodes.filter(n => included.has(n.id))
  const edges = doc.edges.filter(e => {
    if (!editable(e)) return false
    if (included.has(e.from) && included.has(e.to)) return true
    if (!roots.has(e.id)) return false
    return !duplicate || ((!e.from || included.has(e.from)) && (!e.to || included.has(e.to)))
  })
  if (!duplicate) return { nodes, edges }

  const remap = new Map()
  const used = new Set()
  const counter = { n: 0, e: 0, l: 0 }
  for (const list of [doc.nodes, doc.edges, doc.labels || [], doc.layers || []]) {
    for (const cell of list) {
      used.add(cell.id)
      const match = /^([nel])(\d+)$/.exec(cell.id)
      if (match && Number.isSafeInteger(+match[2]) && +match[2] < 1e12) counter[match[1]] = Math.max(counter[match[1]], +match[2])
    }
  }
  function allocate(id, prefix) {
    let next
    do { next = prefix + ++counter[prefix] } while (used.has(next))
    used.add(next)
    if (id) remap.set(id, next)
    return next
  }
  const edgeIds = new Set(edges.map(e => e.id))
  const labels = (doc.labels || []).filter(l => edgeIds.has(l.edgeId) && editable(l))
  const copies = JSON.parse(JSON.stringify({ nodes, edges, labels }))
  for (const node of copies.nodes) node.id = allocate(node.id, 'n')
  for (const edge of copies.edges) {
    edge.id = allocate(edge.id, 'e')
    if (edge.from) edge.from = remap.get(edge.from)
    if (edge.to) edge.to = remap.get(edge.to)
  }
  for (const label of copies.labels) {
    label.id = allocate(label.id, 'l')
    label.edgeId = remap.get(label.edgeId)
  }
  for (const cell of [...copies.nodes, ...copies.edges, ...copies.labels]) {
    if (cell.parent && remap.has(cell.parent)) cell.parent = remap.get(cell.parent)
  }
  copies.drawOrder = drawOrderOf(doc).filter(id => remap.has(id)).map(id => remap.get(id))
  copies.selection = ids.filter(id => remap.has(id)).map(id => remap.get(id))
  return copies
}

function appendDragCopies(doc, copies) {
  const order = drawOrderOf(doc)
  doc.nodes = doc.nodes.concat(copies.nodes)
  doc.edges = doc.edges.concat(copies.edges)
  if (copies.labels.length) doc.labels = (doc.labels || []).concat(copies.labels)
  doc.drawOrder = order.concat(copies.drawOrder)
  return doc
}

// Find equal spacing only among neighbors that share a row or column.
function matchingGaps(boxes, box, axis, tolerance) {
  const horizontal = axis === 'x'
  const size = horizontal ? 'w' : 'h'
  const cross = horizontal ? 'y' : 'x', depth = horizontal ? 'h' : 'w'
  const low = box[axis], high = low + box[size]
  let before = null, after = null
  for (const other of boxes) {
    if (other[cross] >= box[cross] + box[depth] || other[cross] + other[depth] <= box[cross]) continue
    const a = other[axis], b = a + other[size]
    if (b < low && (!before || b > before.end)) before = { start: a, end: b }
    if (a > high && (!after || a < after.start)) after = { start: a, end: b }
  }
  if (before && after) {
    const delta = ((after.start - high) - (low - before.end)) / 2
    if (Math.abs(delta) <= tolerance) return { delta, lengths: [[before.end, low + delta], [high + delta, after.start]] }
  }
  if (!before && !after) return null
  let left = -Infinity, right = Infinity
  for (const other of boxes) {
    if (other[cross] >= box[cross] + box[depth] || other[cross] + other[depth] <= box[cross]) continue
    const a = other[axis], b = a + other[size]
    if (before && b < before.start) left = Math.max(b, left)
    if (after && a > after.end) right = Math.min(a, right)
  }
  if (before && Number.isFinite(left)) {
    const delta = (before.start - left) - (low - before.end)
    if (Math.abs(delta) <= tolerance) return { delta, lengths: [[left, before.start], [before.end, low + delta]] }
  }
  if (after && Number.isFinite(right)) {
    const delta = (after.start - high) - (right - after.end)
    if (Math.abs(delta) <= tolerance) return { delta, lengths: [[high + delta, after.start], [after.end, right]] }
  }
  return null
}

function guidedMove(drag, point, event) {
  const dx = point.x - drag.originX, dy = point.y - drag.originY
  const free = event.altKey && !drag.copies
  // Decide the locked axis from the actual drag, before snapping to the grid.
  if (!event.shiftKey) drag.lockedAxis = null
  else if (!drag.lockedAxis) drag.lockedAxis = Math.abs(dx) > Math.abs(dy) ? 'y' : 'x'
  const raw = { x: drag.lockedAxis === 'x' ? 0 : dx, y: drag.lockedAxis === 'y' ? 0 : dy }
  const move = free || !drag.grid ? { ...raw } : dragMoveOf(drag, point)
  if (drag.lockedAxis) move[drag.lockedAxis] = 0
  if (free || !drag.bounds || !drag.others.length) return { move, guides: [] }
  const box = { ...drag.bounds, x: drag.bounds.x + raw.x, y: drag.bounds.y + raw.y }
  const tol = 6 * drag.pixel
  const aligned = alignGuidesFor(drag.others, box, tol)
  const guides = []
  for (const axis of ['x', 'y']) {
    if (drag.lockedAxis === axis) continue
    const alignedGuide = aligned.guides.find(g => g.axis === axis)
    const offset = axis === 'x' ? aligned.dx : aligned.dy
    const gap = matchingGaps(drag.others, box, axis, tol)
    if (gap && (!alignedGuide || Math.abs(gap.delta) <= Math.abs(offset))) {
      move[axis] = raw[axis] + gap.delta
      const edge = axis === 'x' ? box.y + box.h : box.x + box.w
      for (const [from, to] of gap.lengths) guides.push({ axis, gap: true, at: edge + 18 * drag.pixel, from, to })
    } else if (alignedGuide) {
      move[axis] = raw[axis] + offset
      guides.push(alignedGuide)
    }
  }
  for (const g of guides) if (g.gap) {
    const cross = g.axis === 'x' ? 'y' : 'x'
    g.at += move[cross] - raw[cross]
  }
  return { move, guides }
}

function drawnBox(start, point, square) {
  const dx = point.x - start.x0, dy = point.y - start.y0
  const w = Math.max(MIN_NODE_W, Math.round(Math.abs(dx)))
  const h = Math.max(MIN_NODE_H, Math.round(Math.abs(dy)))
  const width = square ? Math.max(w, h) : w
  const height = square ? width : h
  return { x: Math.round(start.x0) - (dx < 0 ? width : 0), y: Math.round(start.y0) - (dy < 0 ? height : 0), w: width, h: height }
}

function sizeBadge(bounds, pixel, view) {
  const { x, y, w, h } = bounds
  const label = Math.round(w) + ' × ' + Math.round(h)
  const width = (label.length * 7 + 16) * pixel
  const cx = Math.max(view.x + width / 2, Math.min(view.x + view.w - width / 2, x + w / 2))
  const cy = y + h + 46 * pixel < view.y + view.h ? y + h + 32 * pixel : y - 22 * pixel
  return React.createElement('g', { key: 'dimensions', className: 'drawai-size-badge', pointerEvents: 'none' },
    React.createElement('rect', { x: cx - width / 2, y: cy - 10 * pixel, width, height: 20 * pixel, rx: 5 * pixel, fill: ACCENT }),
    React.createElement('text', { x: cx, y: cy, fill: '#fff', fontSize: 11 * pixel, fontWeight: 500,
      textAnchor: 'middle', dominantBaseline: 'central', fontFamily: 'system-ui, sans-serif' }, label))
}

function spacingMeasure(g, key, pixel) {
  const horizontal = g.axis === 'x'
  const length = g.to - g.from
  const tick = 4 * pixel, center = length / 2
  return React.createElement('g', { key, className: 'drawai-gap-guide', pointerEvents: 'none',
    transform: 'translate(' + (horizontal ? g.from : g.at) + ' ' + (horizontal ? g.at : g.from) + ')' + (horizontal ? '' : ' rotate(90)') },
  React.createElement('path', { d: 'M0 0H' + length + 'M0 ' + -tick + 'V' + tick + 'M' + length + ' ' + -tick + 'V' + tick,
    fill: 'none', stroke: '#db3989', strokeWidth: 1.3 * pixel }),
  length / pixel >= 28 && React.createElement('text', { x: center, y: -5 * pixel, fill: '#b21868', stroke: '#fff', strokeWidth: 3 * pixel,
    paintOrder: 'stroke', textAnchor: 'middle', fontSize: 11 * pixel, fontWeight: 600 }, String(Math.round(length))))
}

function appendGuides(children, guideLines, pixel) {
  for (let i = 0; i < guideLines.length; i += 1) {
    const g = guideLines[i]
    if (g.gap) { children.push(spacingMeasure(g, 'gap-' + i, pixel)); continue }
    const geom =
      g.axis === 'x'
        ? { x1: g.at, y1: g.from, x2: g.at, y2: g.to }
        : { x1: g.from, y1: g.at, x2: g.to, y2: g.at }
    children.push(
      React.createElement(
        'line',
        Object.assign({ key: 'guide-' + i, stroke: ACCENT, strokeWidth: 1 * pixel, strokeDasharray: 4 * pixel + ' ' + 3 * pixel, pointerEvents: 'none' }, geom),
      ),
    )
  }
}

/** The overlay is never a document cell. Pointer motion only re-renders this small SVG subtree. */
function placementGhost(plan, view, pixel, mode, markerEnd) {
  if (!plan || !view) return null
  const { node, guides, path } = plan
  const geo = nodeBoxOf(node)
  const el = React.createElement
  const parts = [], children = []
  if (path) children.push(el('path', { key: 'link', d: path, stroke: ACCENT, fill: 'none', markerEnd,
    strokeWidth: 1.6 * pixel, strokeDasharray: 5 * pixel + ' ' + 4 * pixel }))
  const table = parseCanvasTable(node)
  const text = !table && shapeOf(node) === 'text'
  const stroke = { stroke: ACCENT, strokeWidth: 1.5 * pixel, strokeDasharray: 5 * pixel + ' ' + 3 * pixel }
  if (text || table) {
    const frame = table ? nodeFrameBox(node, geo) : geo
    parts.push(el('rect', { key: 'box', x: frame.x, y: frame.y, width: frame.w, height: frame.h, ...stroke,
      fill: mode === 'dark' ? '#263852' : '#edf5ff', fillOpacity: .68 }))
    if (table) parts.push(...tableNodeSvg(node, geo, table))
    else parts.push(el('path', { key: 'caret', d: 'M' + geo.x + ' ' + (geo.y + 3) + 'v' + (geo.h - 6),
      stroke: ACCENT, strokeWidth: 1.5 * pixel }))
  } else {
    const paint = colorOf(node, mode)
    const shape = shapeElement(node, geo, paint, mode)
    parts.push(elementWithKey(shape, 'shape'))
    if (node.label && nodeShowsLabel(node)) {
      parts.push(...labelGlyphs(labelTextBox({ node, geo, text: node.label }), paint.font, node.style, 'preview', {}))
    }
    if (['svg', 'video', 'image'].includes(shapeOf(node))) {
      parts.push(el('rect', { key: 'outline', x: geo.x, y: geo.y, width: geo.w, height: geo.h, ...stroke, fill: 'none' }))
    } else {
      const outline = shapeElement({ ...node, style: stylePatch(node.style, {
        strokeWidth: String(stroke.strokeWidth), dashed: '1', dashPattern: stroke.strokeDasharray,
      }) }, geo, { stroke: ACCENT, fill: 'none' }, mode)
      parts.push(elementWithKey(outline, 'outline'))
    }
  }
  children.push(el('g', { key: 'ghost', className: 'drawai-placement-shape', opacity: .72 }, parts))
  if (guides?.length) appendGuides(children, guides, pixel)
  if (!path && (!text || plan.drawn)) children.push(sizeBadge(table ? nodeFrameBox(node, geo) : geo, pixel, view))
  return el('g', { key: 'placement', className: 'drawai-placement-preview drawai-drawing-preview',
    'aria-hidden': true, 'data-preview-shape': plan.shape, pointerEvents: 'none' }, children)
}

function PlacementFollower({ pointer, toUserSpace, resolve, view, pixel, mode }) {
  const [cursor, setCursor] = React.useState(null)
  ;(React.useLayoutEffect || React.useEffect)(() => {
    const tracker = pointer.current
    const frame = frameQueue()
    const paint = () => {
      const at = tracker.at
      const point = at && toUserSpace(at)
      setCursor(point ? { x: point.x, y: point.y, altKey: at.altKey } : null)
    }
    const update = () => {
      if (tracker.at) frame.schedule(paint)
      else { frame.clear(); setCursor(null) }
    }
    const modifier = e => {
      if (!tracker.at || e.key !== 'Alt' || e.repeat) return
      tracker.at.altKey = e.type === 'keydown'
      update()
    }
    const hide = () => { tracker.at = null; update() }
    tracker.update = update
    paint()
    window.addEventListener('keydown', modifier)
    window.addEventListener('keyup', modifier)
    window.addEventListener('blur', hide)
    return () => {
      tracker.update = null
      frame.clear()
      window.removeEventListener('keydown', modifier)
      window.removeEventListener('keyup', modifier)
      window.removeEventListener('blur', hide)
    }
  }, [pointer, view])
  return cursor ? placementGhost(resolve(cursor), view, pixel, mode) : null
}

function withGeometryPreview(doc, preview) {
  if (!preview || preview.wholeScene) return doc
  if (preview.additions) doc = appendDragCopies({ ...doc }, preview.additions)
  const override = (cells, changes) => {
    if (!changes?.size) return cells
    return cells.map(cell => changes.has(cell.id) ? { ...cell, ...changes.get(cell.id) } : cell)
  }
  return { ...doc, nodes: override(doc.nodes, preview.nodes), edges: override(doc.edges, preview.edges) }
}

function movementPatch(drag, move, commit = false) {
  if (!commit && drag.wholeScene) return { wholeScene: true, offset: move }
  const moved = draggedGeometry(drag, move)
  const nodes = new Map(), edges = new Map()
  for (const { id, x, y } of moved.nodes) nodes.set(id, { x, y })
  for (const item of moved.edges) {
    const e = drag.edges.get(item.id)
    if (!e) continue
    const patch = {}
    if (item.points !== null) patch.points = item.points
    if (routingModeOf(e) === 'auto' && !(nodes.has(e.from) && nodes.has(e.to))) {
      const style = styleWithRoutingMode(e.style || DEFAULT_EDGE_STYLE, 'manual')
      patch.style = stylePatch(style, { drawaiRouteStatus: null })
    }
    if (item.sourcePoint !== null) patch.sourcePoint = item.sourcePoint
    if (item.targetPoint !== null) patch.targetPoint = item.targetPoint
    edges.set(item.id, patch)
  }
  return { nodes, edges, additions: drag.copies, offset: drag.copies ? null : move }
}

// Deliver the first sample immediately, then at most one trailing sample per
// frame. Releasing the pointer flushes the last sample even at low refresh rates.
function frameQueue() {
  let timer = null, pending = null
  const tick = () => {
    timer = null
    const job = pending
    pending = null
    if (job) schedule(job)
  }
  const schedule = job => {
    if (timer !== null) { pending = job; return }
    job()
    if (typeof requestAnimationFrame === 'function') timer = requestAnimationFrame(tick)
  }
  const clear = () => {
    if (timer !== null) cancelAnimationFrame(timer)
    timer = null
    pending = null
  }
  const flush = () => {
    const job = pending
    clear()
    if (job) job()
  }
  return { schedule, flush, clear }
}

function dragMoveOf(drag, point) {
  const dx = point.x - drag.originX
  const dy = point.y - drag.originY
  const unit = drag.hasNodes === true ? GRID : EDGE_GRID
  if (drag.ref === undefined || drag.ref === null) return { x: snapTo(dx, unit), y: snapTo(dy, unit) }
  return { x: snapTo(drag.ref.x + dx, unit) - drag.ref.x, y: snapTo(drag.ref.y + dy, unit) - drag.ref.y }
}

/** 选中集合位移后的几何：节点坐标 + 连线自己的那部分几何（折点、自由端点）。
 *
 * 纯函数：组件只负责把它写回文档，自测可以直接断言"相对位置没变"。
 */
function draggedGeometry(drag, move) {
  const nodes = drag.starts.map((s) => ({ id: s.id, x: s.x + move.x, y: s.y + move.y }))
  const edges = []
  for (let i = 0; i < drag.edgeStarts.length; i += 1) {
    const e = drag.edgeStarts[i]
    edges.push({
      id: e.id,
      points: e.points === null || e.points === undefined ? null : e.points.map((p) => ({ x: p.x + move.x, y: p.y + move.y })),
      sourcePoint: e.sourcePoint === null || e.sourcePoint === undefined ? null : { x: e.sourcePoint.x + move.x, y: e.sourcePoint.y + move.y },
      targetPoint: e.targetPoint === null || e.targetPoint === undefined ? null : { x: e.targetPoint.x + move.x, y: e.targetPoint.y + move.y },
    })
  }
  return { nodes: nodes, edges: edges }
}

/**
 * 框选命中：与矩形相交的**节点** + 与矩形相交的**连线**。
 *
 * 连线按**段**判定（不是拿整条边的外接矩形去比）：我们的路径每段都是横/竖的，
 * 段的外接矩形就是它自己，所以"框到线才算选中"是精确的 —— 用整条边的外接框会把
 * 绕了大弯的边在离得很远的地方也选中（drawio 用的 cell state 外接框正是这个毛病）。
 *
 * 抽成纯函数是为了能被断言：之前它只收节点，框住一排线时**一条都不亮**，
 * 用户报的"批量框选时线段也应该有被选中的提示"就是这个。
 */
function marqueeHits(doc, rect, memory) {
  const hits = []
  if (doc === null || doc === undefined) return hits
  const hidden = hiddenLayerIds(doc)
  const locked = lockedLayerIds(doc)
  const nodes = Array.isArray(doc.nodes) ? doc.nodes : []
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i]
    if (isHiddenCell(hidden, n) || isLockedCell(locked, n)) continue
    const x = numberOr(n.x, 0)
    const y = numberOr(n.y, 0)
    const w = numberOr(n.w, FALLBACK_NODE_W)
    const h = numberOr(n.h, FALLBACK_NODE_H)
    if (x < rect.x + rect.w && x + w > rect.x && y < rect.y + rect.h && y + h > rect.y) hits.push(n.id)
  }
  const edges = Array.isArray(doc.edges) ? doc.edges : []
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i]
    if (isHiddenCell(hidden, edge) || isLockedCell(locked, edge)) continue
    const pts = edgeRoutePoints(doc, edge, memory)
    if (pts === null || pts.length < 2) continue
    for (let s = 0; s < pts.length - 1; s += 1) {
      if (segmentHitsBox(pts[s], pts[s + 1], rect, 0)) {
        hits.push(edge.id)
        break
      }
    }
  }
  return hits
}

/**
 * 批量对齐 / 分布的**纯计算**部分：只算出"谁该挪到哪"，不碰文档、不碰 React。
 *
 * 刻意抽成纯函数：这段是"差两个像素也说得过去、但错了很难看出来"的类型，
 * 放在组件里就只能靠肉眼验；抽出来之后 tools/check-render.mjs 能直接断言坐标。
 *
 * kind ∈ left | centerX | right | top | centerY | bottom | distributeX | distributeY
 * 返回 { id: 新坐标 }，没参与的直接不在表里。
 *
 * 两个刻意的决定：
 *  - 基准取**选中集合整体的外接框**（左对齐 = 都贴到最左那个的左边缘），
 *    而不是"第一个选中的节点" —— 后者在 Shift 加选时顺序不直观，用户猜不到基准是谁。
 *  - 结果统一过 snap()：画布把拖动吸附到 10px 网格，对齐若落在网格外，
 *    下一次拖动会把它吸回去，看起来就像"对齐完又自己跑了两像素"。
 */
function computeAlignMoves(doc, ids, kind, grid) {
  const targets = []
  const chosen = new Set(ids)
  for (let i = 0; i < doc.nodes.length; i += 1) {
    const n = doc.nodes[i]
    if (!chosen.has(n.id)) continue
    targets.push({ id: n.id, x: numberOr(n.x, 0), y: numberOr(n.y, 0), w: numberOr(n.w, FALLBACK_NODE_W), h: numberOr(n.h, FALLBACK_NODE_H) })
  }
  if (targets.length < 2) return {}
  const snapTo = (v) => Math.round(v / grid) * grid
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < targets.length; i += 1) {
    const t = targets[i]
    if (t.x < minX) minX = t.x
    if (t.x + t.w > maxX) maxX = t.x + t.w
    if (t.y < minY) minY = t.y
    if (t.y + t.h > maxY) maxY = t.y + t.h
  }
  const moves = {}
  if (kind === 'distributeX' || kind === 'distributeY') {
    if (targets.length < 3) return {} // 两个节点之间没有"间距"可均分
    const horizontal = kind === 'distributeX'
    const sorted = targets.slice().sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y))
    const first = horizontal ? sorted[0].x : sorted[0].y
    const last = horizontal ? sorted[sorted.length - 1].x : sorted[sorted.length - 1].y
    const length = t => horizontal ? t.w : t.h
    const total = sorted.reduce((sum, t) => sum + length(t), 0)
    const gap = (last + length(sorted[sorted.length - 1]) - first - total) / (sorted.length - 1)
    const step = (last - first) / (sorted.length - 1)
    let next = first
    for (let i = 1; i < sorted.length - 1; i += 1) {
      // When the row is too short, keep both end positions and spread the origins.
      next = gap >= 0 ? next + length(sorted[i - 1]) + gap : first + step * i
      moves[sorted[i].id] = { axis: horizontal ? 'x' : 'y', value: snapTo(next) }
    }
    return moves
  }
  for (let i = 0; i < targets.length; i += 1) {
    const t = targets[i]
    let axis = 'x'
    let value = 0
    if (kind === 'left') value = minX
    else if (kind === 'right') value = maxX - t.w
    else if (kind === 'centerX') value = (minX + maxX) / 2 - t.w / 2
    else if (kind === 'top') {
      axis = 'y'
      value = minY
    } else if (kind === 'bottom') {
      axis = 'y'
      value = maxY - t.h
    } else if (kind === 'centerY') {
      axis = 'y'
      value = (minY + maxY) / 2 - t.h / 2
    } else return {}
    moves[t.id] = { axis: axis, value: snapTo(value) }
  }
  return moves
}

/** 以 unit 为单位的吸附（节点用 GRID = 整格，连线用 EDGE_GRID = 半格）。 */
function snapTo(value, unit) {
  return Math.round(value / unit) * unit
}

/**
 * 缩放的结果盒子：**最小单位是一格**，被拖的那条边按 GRID 吸附，对边原地不动。
 *
 * 为什么吸附"尺寸"而不是"增量"：文档里的宽度可能是 186 这种非整格值（估宽 / 导入 / 手写），
 * 只吸附增量会永远把那个零头带着走（186 → 196 → 206…），中心也就永远落在半像素上 ——
 * 那正是"两条线段差一像素合不成一条"的上游来源。尺寸吸附之后，只要对边在格线上，
 * 四条边与长宽就都是整格。
 *
 * 抽成模块级纯函数是为了能被命令行自测直接断言：吸附规则很容易被后续改动悄悄破坏。
 *
 * aspect（可选，宽/高）> 0 时按等比算：取拖动幅度大的那一轴定尺寸，另一轴照原比例推出来。
 * 飞书里"按住 Shift 拖边或拖角"都是这个行为；表格和文字拖角永远走这条分支（高度由内容决定，
 * 自由拉伸没有意义）。
 */
function resizeBox(base, dir, rawDx, rawDy, aspect) {
  const east = base.x + base.w
  const south = base.y + base.h
  let x = base.x
  let y = base.y
  let w = base.w
  let h = base.h
  if (dir.indexOf('e') >= 0) w = Math.max(MIN_NODE_W, snapTo(base.w + rawDx, GRID))
  if (dir.indexOf('s') >= 0) h = Math.max(MIN_NODE_H, snapTo(base.h + rawDy, GRID))
  if (dir.indexOf('w') >= 0) {
    w = Math.max(MIN_NODE_W, snapTo(base.w - rawDx, GRID))
    x = east - w
  }
  if (dir.indexOf('n') >= 0) {
    h = Math.max(MIN_NODE_H, snapTo(base.h - rawDy, GRID))
    y = south - h
  }
  // 等比：两轴都吸附到整格，所以比例是"格内近似"——整格是文档的不变量（走线、对齐都靠它）。
  const ratio = typeof aspect === 'number' && aspect > 0 ? aspect : 0
  if (ratio > 0) {
    if (Math.abs(rawDx) >= Math.abs(rawDy)) h = Math.max(MIN_NODE_H, snapTo(w / ratio, GRID))
    else w = Math.max(MIN_NODE_W, snapTo(h * ratio, GRID))
    x = dir.indexOf('w') >= 0 ? east - w : base.x
    y = dir.indexOf('n') >= 0 ? south - h : base.y
  }
  return { x: x, y: y, w: w, h: h }
}

/**
 * 一次缩放拖拽的**结果**：新的框（表格不在这里改字号；文字节点的字号跟着角点缩放）。
 *
 * 拖拽处理和命令行自测共用这一个函数，保证"按下手柄算出来的东西"和"测试断言的东西"是同一份逻辑。
 * resize 就是 onResizePointerDown 存进 resizeRef 的那份基准（见那里的注释）：
 * x/y/w/h 是**手柄所在的那个框**（形状=节点框，表格/文字=内容框），nodeX/nodeY/nodeW/nodeH
 * 是文档里存着的节点框。
 *
 * 表格/文字的框仍然做"整体等比"的几何映射：它们的行高、列宽、换行都跟框走，只改 w/h 的话
 * 高度不跟手（表格高度由内容决定）。这时节点框按同一个 k 缩放，而且要让**内容框的对角
 * （没被拖的那个角）不动**。文字节点的字号跟着 k 一起变（否则文字块只改外框、字看不见地变大）；
 * 表格的字号不跟着变，列宽变了按新宽度重排即可。
 */
// Side handles reflow text. Corner handles scale the original typography, so
// repeated pointer moves never compound rounding or shrink an inline run twice.
function resizeTextFrame(node, resize, result) {
  const original = resize.originalText
  const patch = {}
  if (resize.dir.length === 1) {
    const horizontal = resize.dir === 'w' || resize.dir === 'e'
    patch.drawaiTextFit = horizontal ? 'wrap' : 'fixed'
    if (horizontal) patch.whiteSpace = 'wrap'
    if (horizontal) node.y = resize.y
    node.h = horizontal ? resize.h : node.h
    node.w = horizontal ? node.w : resize.w
  } else {
    const k = result.k
    const scale = v => Math.round(v * k * 10) / 10
    patch.fontSize = String(clampNumber(scale(resize.fontSize), 4, 512))
    for (const key of ['letterSpacing', 'paragraphSpacing', 'spacing', 'spacingLeft', 'spacingRight', 'spacingTop', 'spacingBottom']) {
      const value = styleNumber(original.style || '', key, null)
      if (value !== null) patch[key] = String(scale(value))
    }
    if (original.labelHtml) {
      const template = document.createElement('template')
      template.innerHTML = original.labelHtml
      for (const el of template.content.querySelectorAll('[style],font[size]')) {
        const match = /^(\d+(?:\.\d+)?)(px|pt)$/.exec(el.style.fontSize)
        if (match) el.style.fontSize = Math.max(1, scale(Number(match[1]))) + match[2]
        else if (el.tagName === 'FONT' && el.hasAttribute('size') && !el.style.fontSize) {
          const px = [0, 10, 13, 16, 18, 24, 32, 48][Number(el.getAttribute('size'))]
          if (px) { el.removeAttribute('size'); el.style.fontSize = Math.max(1, scale(px)) + 'px' }
        }
      }
      node.labelHtml = template.innerHTML
    }
  }
  node.style = stylePatch(original.style || '', patch)
  const frame = textEngine.textFrame(node)
  if (frame) {
    Object.assign(node, frame)
    if (resize.dir.includes('w')) node.x = resize.x + resize.w - node.w
    if (resize.dir.includes('n')) node.y = resize.y + resize.h - node.h
  }
}

function resizeOutcome(resize, rawDx, rawDy, shiftKey) {
  const proportional = resize.scales === true || shiftKey === true
  const box = resizeBox(
    { x: resize.x, y: resize.y, w: resize.w, h: resize.h },
    resize.dir,
    rawDx,
    rawDy,
    proportional ? resize.aspect : 0,
  )
  const k = resize.scales === true && resize.w > 0 ? box.w / resize.w : 1
  if (k === 1) return { x: box.x, y: box.y, w: box.w, h: box.h, k: 1, fontSize: null }
  // 整体等比：内容框从对角锚点放大 k 倍，节点框跟着同一个 k 平移+缩放（相对位置不变）。
  const east = resize.x + resize.w
  const south = resize.y + resize.h
  const frameX = resize.dir.indexOf('w') >= 0 ? east - resize.w * k : resize.x
  const frameY = resize.dir.indexOf('n') >= 0 ? south - resize.h * k : resize.y
  return {
    x: frameX + (resize.nodeX - resize.x) * k,
    y: frameY + (resize.nodeY - resize.y) * k,
    w: Math.max(MIN_NODE_W, snapTo(resize.nodeW * k, GRID)),
    h: Math.max(MIN_NODE_H, snapTo(resize.nodeH * k, GRID)),
    k: k,
    fontSize: resize.fontScales === true && resize.fontSize > 0 ? String(Math.round(resize.fontSize * k * 10) / 10) : null,
  }
}

/**
 * 容器尺寸变化后，把视口按**同一个缩放比例**折算到新尺寸。
 *
 * 抽成纯函数是为了能被断言：这段数学错一点，表现就是"拖侧边栏时画面跟着缩放/被拉扁"，
 * 而在浏览器里只能靠手感发现。
 *
 * 两条硬要求：
 *   · `next.w / 结果.w` 必须等于 `prev.w / current.w`（缩放比例不变 → 内容不变大也不变小）；
 *   · `结果.h / 结果.w` 必须等于 `next.h / next.w`（视口宽高比 = 容器宽高比 →
 *     `preserveAspectRatio="none"` 不会把画面拉伸）。
 *
 * @returns 新的视口，或 null（尺寸/视口不可用时调用方保持原样）
 */
function resizeViewFor(current, prevSize, nextSize) {
  if (current === null || current === undefined) return null
  if (prevSize === null || prevSize === undefined || nextSize === null || nextSize === undefined) return null
  if (!(prevSize.w > 0) || !(current.w > 0) || !(nextSize.w > 0) || !(nextSize.h > 0)) return null
  const scale = prevSize.w / current.w
  const result = { x: current.x, y: current.y, w: nextSize.w / scale, h: nextSize.h / scale }
  const focus = prevSize.focus
  if (!focus) return result
  // Keep the top-left fixed unless shrinking the pane would hide the active
  // selection. Never bring back a selection the user has panned away from.
  const cx = focus.x + focus.w / 2, cy = focus.y + focus.h / 2
  if (cx < current.x || cx > current.x + current.w || cy < current.y || cy > current.y + current.h) return result
  const retain = (start, length, center, extent) => {
    const margin = Math.min(35 / scale, Math.max(0, (length - extent) / 2))
    const room = Math.max(0, (length - extent) / 2 - margin)
    const target = center - length / 2
    return Math.max(target - room, Math.min(start, target + room))
  }
  if (result.w < current.w) result.x = retain(current.x, result.w, cx, focus.w)
  if (result.h < current.h) result.y = retain(current.y, result.h, cy, focus.h)
  return result
}
