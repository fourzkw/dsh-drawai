/**
 * 折线 → SVG path。
 *
 * `curved` 走 drawio 的 `mxPolyline.paintCurvedLine`（curved=1）：从起点出发，每个中间点
 * 作为**二次曲线的控制点**、收在下一点与它的中点，最后一段收在终点上 —— 于是整条线是平滑
 * 的曲线而不是硬拐角。注意 drawio 里 curved 与 rounded 是**互斥**的（painCurvedLine 优先），
 * 所以这里 curved 时不带圆角半径。
 * 两点 + curved：控制点落在起点上 → 退化成直线（与 drawio 完全一致，不会凭空鼓起来）。
 */
function pathOf(rawPoints, radius, curved) {
  const pts = []
  for (let i = 0; i < rawPoints.length; i += 1) {
    const p = rawPoints[i]
    const last = pts[pts.length - 1]
    if (last !== undefined && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue
    pts.push(p)
  }
  if (pts.length < 2) return ''
  if (curved === true) {
    const parts = ['M ' + fmt(pts[0].x) + ' ' + fmt(pts[0].y)]
    for (let i = 1; i < pts.length - 2; i += 1) {
      const p0 = pts[i]
      const p1 = pts[i + 1]
      parts.push('Q ' + fmt(p0.x) + ' ' + fmt(p0.y) + ' ' + fmt((p0.x + p1.x) / 2) + ' ' + fmt((p0.y + p1.y) / 2))
    }
    const p0 = pts[pts.length - 2]
    const p1 = pts[pts.length - 1]
    parts.push('Q ' + fmt(p0.x) + ' ' + fmt(p0.y) + ' ' + fmt(p1.x) + ' ' + fmt(p1.y))
    return parts.join(' ')
  }
  const parts = ['M ' + fmt(pts[0].x) + ' ' + fmt(pts[0].y)]
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1]
    const cur = pts[i]
    const next = pts[i + 1]
    const d1 = Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y)
    const d2 = Math.abs(next.x - cur.x) + Math.abs(next.y - cur.y)
    if (d1 < 0.01 || d2 < 0.01) continue
    const r = Math.min(radius, d1 / 2, d2 / 2)
    const a = { x: cur.x - ((cur.x - prev.x) / d1) * r, y: cur.y - ((cur.y - prev.y) / d1) * r }
    const b = { x: cur.x + ((next.x - cur.x) / d2) * r, y: cur.y + ((next.y - cur.y) / d2) * r }
    parts.push('L ' + fmt(a.x) + ' ' + fmt(a.y))
    parts.push('Q ' + fmt(cur.x) + ' ' + fmt(cur.y) + ' ' + fmt(b.x) + ' ' + fmt(b.y))
  }
  const last = pts[pts.length - 1]
  parts.push('L ' + fmt(last.x) + ' ' + fmt(last.y))
  return parts.join(' ')
}

function shapeElement(node, geo, palette, mode) {
  const x = geo.x
  const y = geo.y
  const w = geo.w
  const h = geo.h
  const style = typeof node.style === 'string' ? node.style : ''
  const stroke = palette.stroke
  const shape = shapeOf(node)
  const fill = palette.fill
  // 顶点也吃 drawio 的描边参数：strokeWidth / dashed / dashPattern 都在文档里。
  const strokeWidth = styleNumber(style, 'strokeWidth', 1)
  const pattern = dashPatternFromStyle(style)
  const common = { fill: fill, stroke: stroke, strokeWidth: strokeWidth,
    fillOpacity: clampNumber(styleNumber(style, 'fillOpacity', 100), 0, 100) / 100,
    strokeOpacity: clampNumber(styleNumber(style, 'strokeOpacity', 100), 0, 100) / 100,
  }
  if (pattern !== null) common.strokeDasharray = pattern
  // 独立文字：**不画任何边框/底色**，只留一个透明命中框。
  // 为什么还要那个 rect：节点组靠子元素的命中测试接收指针事件（形状 + 标签同组），
  // 而标签是 pointerEvents:none 的 —— 少了它，文字元素点不到、拖不动、也双击不了。
  // `fill="transparent"` 在 SVG 里是"有填充但全透明"，照样参与命中测试；
  // 导出 SVG 时它也是不可见的（不是 `fill="none"` —— 那个不参与命中测试）。
  if (shape === 'text') {
    return React.createElement('rect', { x: x, y: y, width: w, height: h, fill: 'transparent', stroke: 'none', pointerEvents: 'all' })
  }
  // 分区：淡底 + 虚线框（飞书分区 / drawio group 的观感），标题画在框顶（见 renderDiagram）。
  if (shape === 'section') {
    return React.createElement('rect', {
      x: x,
      y: y,
      width: w,
      height: h,
      rx: 4,
      ry: 4,
      fill: fill === undefined || fill === null || fill === '' ? '#f5f5f5' : fill,
      stroke: stroke,
      strokeWidth: strokeWidth,
      fillOpacity: common.fillOpacity,
      strokeOpacity: common.strokeOpacity,
      strokeDasharray: pattern !== null ? pattern : '6 3',
    })
  }
  // swimlane：外框 + 顶栏标题带（startSize）；标题文字由 labelTextBox 画在带内。
  if (shape === 'swimlane') {
    const header = Math.min(h, swimlaneStartSize(node))
    const bodyFill = fill === undefined || fill === null || fill === '' ? '#ffffff' : fill
    const headerFill = styleGet(style, 'swimlaneFillColor', null) || bodyFill
    return React.createElement(
      'g',
      null,
      React.createElement('rect', Object.assign({}, common, { x: x, y: y, width: w, height: h, fill: bodyFill })),
      React.createElement('rect', {
        x: x,
        y: y,
        width: w,
        height: header,
        fill: headerFill,
        stroke: 'none',
        fillOpacity: common.fillOpacity,
        pointerEvents: 'none',
      }),
      React.createElement('line', {
        x1: x,
        y1: y + header,
        x2: x + w,
        y2: y + header,
        stroke: stroke,
        strokeWidth: strokeWidth,
        strokeOpacity: common.strokeOpacity,
        pointerEvents: 'none',
      }),
    )
  }
  // 图片内容节点（svg 标记 / 位图 data URI）：节点框里画的就是 `image=` 那一段。
  //
  // 为什么用 <image href="data:..."> 而不是把标记内联进画布 DOM：
  //   · <image> 里的 SVG 是**独立文档**：脚本不执行、外部资源不加载，等于天然的沙箱；
  //     内联（dangerouslySetInnerHTML / DOMParser）则会把任意标记塞进页面 DOM。
  //   · 导出的 SVG 里它同样是自包含的（data URI 就写在属性上），PNG 那条路（序列化 → Image
  //     → canvas）也走得通 —— 内部图片是内嵌的，不涉及任何外部请求。
  // imageAspect=1 = 等比缩放居中（drawio 的缺省语义），0/缺省 = 拉伸铺满节点框。
  // 位图缺省写 imageAspect=1；svg 缺省写 0 —— 见 style-kernel。
  // 有标签且 labelPosition 非中心时，图只画在对侧区域，避免与字叠在一起。
  if (shape === 'svg' || shape === 'image') {
    const href = imageValueFromStyle(style)
    const imgRect = imageContentRect(node, geo)
    const ix = imgRect.x
    const iy = imgRect.y
    const iw = imgRect.w
    const ih = imgRect.h
    const hasLabel = nodeShowsLabel(node) && typeof node.label === 'string' && node.label.length > 0
    // svg：百分号编码解得开、或 base64 交给浏览器；image：必须是认得出的位图 data URI。
    // 会掉进占位分支的是**写坏的那种**：编码截断 / 空 image= —— 空白不如给个可点占位框。
    const usable =
      href !== null &&
      (shape === 'image'
        ? isRasterDataUri(href)
        : svgMarkupFromStyle(style) !== null || href.indexOf(';base64,') > 0)
    if (usable === false) {
      const kids = [
        React.createElement('rect', { key: 'hit', x: x, y: y, width: w, height: h, fill: 'transparent', stroke: 'none', pointerEvents: 'all' }),
        React.createElement('rect', {
          key: 'frame',
          x: ix + 0.5,
          y: iy + 0.5,
          width: Math.max(1, iw - 1),
          height: Math.max(1, ih - 1),
          fill: 'none',
          stroke: stroke,
          strokeWidth: 1,
          strokeDasharray: '3 3',
          pointerEvents: 'none',
        }),
      ]
      // 有真实标签时不画"图片/SVG"占位字，免得与标签叠字。
      if (!hasLabel) {
        kids.push(
          React.createElement(
            'text',
            {
              key: 'ph',
              x: ix + iw / 2,
              y: iy + ih / 2,
              textAnchor: 'middle',
              dominantBaseline: 'middle',
              fontSize: Math.max(8, Math.min(12, ih / 4)),
              fill: stroke,
              pointerEvents: 'none',
            },
            shape === 'image' ? drawaiT('图片') : 'SVG',
          ),
        )
      }
      return React.createElement('g', null, kids)
    }
    const fit = styleGet(style, 'imageAspect', shape === 'image' ? '1' : '0') === '1'
    const imageKids = [
      // 透明命中框垫在下面：图形自己有透明区域时，整块节点框仍然是可点/可拖的。
      React.createElement('rect', { key: 'hit', x: x, y: y, width: w, height: h, fill: 'transparent', stroke: 'none', pointerEvents: 'all' }),
      React.createElement('image', {
        key: 'img',
        x: ix,
        y: iy,
        width: iw,
        height: ih,
        href: href,
        // 两个都写：现代浏览器认 SVG2 的 href，老一点的 SVG 渲染器（以及某些导出工具）
        // 只认 xlink:href。少写一个的代价是"导出的 SVG 在别处打开时图没了"。
        xlinkHref: href,
        preserveAspectRatio: fit ? 'xMidYMid meet' : 'none',
        pointerEvents: 'none',
      }),
    ]
    // 文生图节点的图**有边框**（普通图片节点没有）：它是一张"卡片"，图下面还挂着提示词。
    // 描边取主题的 stroke（暗色画布上是浅线），半透明压细 —— 只是在图的边缘收一道口，
    // 不抢画面。画在 <image> 之后 = 压在边上，不会被图盖掉。
    if (nodeImageGen(node)) {
      imageKids.push(React.createElement('rect', {
        key: 'genframe',
        x: ix + 0.5,
        y: iy + 0.5,
        width: Math.max(1, iw - 1),
        height: Math.max(1, ih - 1),
        fill: 'none',
        stroke: stroke,
        strokeWidth: 1,
        strokeOpacity: 0.45,
        pointerEvents: 'none',
      }))
    }
    return React.createElement('g', null, imageKids)
  }
  if (shape === 'ellipse') {
    return React.createElement('ellipse', Object.assign({}, common, { cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2 }))
  }
  if (shape === 'diamond') {
    return React.createElement('polygon', Object.assign({}, common, { points: [x + w / 2, y, x + w, y + h / 2, x + w / 2, y + h, x, y + h / 2].join(' ') }))
  }
  if (shape === 'parallelogram') {
    const s = Math.min(w * 0.2, 24)
    return React.createElement('polygon', Object.assign({}, common, { points: [x + s, y, x + w, y, x + w - s, y + h, x, y + h].join(' ') }))
  }
  if (shape === 'hexagon') {
    const s = Math.min(w * 0.15, 20)
    return React.createElement(
      'polygon',
      Object.assign({}, common, { points: [x + s, y, x + w - s, y, x + w, y + h / 2, x + w - s, y + h, x + s, y + h, x, y + h / 2].join(' ') }),
    )
  }
  if (shape === 'cylinder') {
    const ry = Math.min(h * 0.18, 14)
    return React.createElement(
      'g',
      null,
      React.createElement(
        'path',
        Object.assign({}, common, {
          d: ['M', fmt(x), fmt(y + ry), 'A', fmt(w / 2), fmt(ry), 0, 0, 1, fmt(x + w), fmt(y + ry), 'L', fmt(x + w), fmt(y + h - ry), 'A', fmt(w / 2), fmt(ry), 0, 0, 1, fmt(x), fmt(y + h - ry), 'Z'].join(' '),
        }),
      ),
      React.createElement(
        'path',
        Object.assign({}, common, {
          d: ['M', fmt(x), fmt(y + ry), 'A', fmt(w / 2), fmt(ry), 0, 0, 0, fmt(x + w), fmt(y + ry)].join(' '),
          fill: 'none',
        }),
      ),
    )
  }
  if (shape === 'document') {
    const d = ['M', fmt(x), fmt(y), 'L', fmt(x + w), fmt(y), 'L', fmt(x + w), fmt(y + h * 0.82), 'C', fmt(x + w * 0.75), fmt(y + h * 1.06), fmt(x + w * 0.25), fmt(y + h * 0.58), fmt(x), fmt(y + h * 0.86), 'Z'].join(' ')
    return React.createElement('path', Object.assign({}, common, { d: d }))
  }
  // 圆角：drawio 是 `rounded=1` + `arcSize`（百分比，缺省 15%）；stadium 就是 arcSize=50。
  let rx = 0
  if (shape === 'rounded' || shape === 'stadium') {
    // arcSize 缺省 = 15%（drawio 的矩形圆角比例）。**不能**写成 Number(styleGet(...)) —— 缺省时
    // 那会得到 0，于是 rounded=1 被画成直角（同一个 null→0 陷阱）。
    const arc = styleNumber(style, 'arcSize', null)
    rx = shape === 'stadium' ? h / 2 : Math.min(w, h) * (arc === null ? 0.15 : arc / 100)
  }
  return React.createElement('rect', Object.assign({}, common, { x: x, y: y, width: w, height: h, rx: rx, ry: rx }))
}

/**
 * 给 React 元素补一个 key。
 *
 * 直接复制元素对象而不是用 `React.cloneElement`：渲染结果在测试里也会被构造
 * （tools/check-*.mjs 的 React 桩只有 createElement），少依赖一个 API 就少一处桩。
 * 复制保留 $$typeof / type / props / ref，reconcile 时会被当成带 key 的兄弟。
 */
function elementWithKey(element, key) {
  if (element === null || typeof element !== 'object' || element.type === undefined) return element
  return Object.assign({}, element, { key })
}

// A scene lives for a single committed document in a single CanvasView.
// Preview documents share the unchanged cells of that snapshot. Export and
// thumbnails do not opt in, so they always render the complete document.
function unchangedEndpoint(a, b) {
  return a && b && a.id === b.id && a.geo.x === b.geo.x && a.geo.y === b.geo.y &&
    a.geo.w === b.geo.w && a.geo.h === b.geo.h && a.node?.style === b.node?.style
}

// The document transaction clones its cells. A manual path without bends is
// determined by its two endpoints and style. Reuse just the points across
// commits, and rebuild the SVG so that label or layer changes always appear.
function reusableRoutes(previous, source, geometry) {
  const routes = new Map()
  if (!previous) return routes
  for (const edge of source.edges) {
    const last = previous.routes.get(edge.id)
    if (!last || last.edge.style !== edge.style || last.edge.points?.length || edge.points?.length ||
      routingModeOf(edge) === 'auto') continue
    const from = geometry.byId[edge.from], to = geometry.byId[edge.to]
    if (!unchangedEndpoint(from, last.from) || !unchangedEndpoint(to, last.to)) continue
    const pts = last.pts
    const extent = !edge.label && !last.edge.label ? last.extent : routeExtent(pts, edge)
    routes.set(edge.id, { from, to, pts, edge, extent })
  }
  return routes
}

function canvasScene(doc, ui, mode) {
  if (!ui?.sceneRef || !ui.sourceDoc) return null
  const source = ui.sourceDoc
  let scene = ui.sceneRef.current
  if (scene?.source !== source || scene.mode !== mode) {
    const geometry = ui.geometryRef?.current.get(source) || buildGeometry(source)
    ui.geometryRef?.current.set(source, geometry)
    const attached = new Map()
    const hidden = hiddenLayerIds(source)
    for (const label of source.labels || []) {
      if (!label?.edgeId || isHiddenCell(hidden, label)) continue
      if (!attached.has(label.edgeId)) attached.set(label.edgeId, [])
      attached.get(label.edgeId).push(label)
    }
    scene = {
      source, mode, geometry, attached, hidden, order: drawOrderOf(source),
      nodeById: new Map(source.nodes.map(n => [n.id, n])), edgeById: new Map(source.edges.map(e => [e.id, e])),
      routes: reusableRoutes(scene, source, geometry), nodes: new Map(), selectedNodes: new Map(), paintBounds: new WeakMap(),
    }
    ui.sceneRef.current = scene
  }
  return scene
}

function insideViewport(bounds, clip) {
  return bounds && bounds.maxX >= clip.minX && bounds.minX <= clip.maxX &&
    bounds.maxY >= clip.minY && bounds.minY <= clip.maxY
}

function viewportIntersectsBox(clip, box) {
  return box.x + box.w >= clip.minX && box.x <= clip.maxX && box.y + box.h >= clip.minY && box.y <= clip.maxY
}

function routeExtent(pts, edge) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const point of pts) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  if (edge.label) {
    const pos = edgeLabelPosition(pts, edge) || pts[0]
    if (pos) {
      const box = labelBox(pos, edge.label, styleNumber(edge.style || '', 'fontSize', 10), edge)
      minX = Math.min(minX, box.x)
      minY = Math.min(minY, box.y)
      maxX = Math.max(maxX, box.x + box.w)
      maxY = Math.max(maxY, box.y + box.h)
    }
  }
  const pad = Math.max(8, styleNumber(edge.style || '', 'strokeWidth', 1) * 6)
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad }
}

function sceneNodeVisible(scene, box, clip) {
  if (!clip || viewportIntersectsBox(clip, box.geo)) return true
  if (isVideoNodeData(box.node.data)) return true // never unmount playing media
  if (!scene.paintBounds.has(box)) {
    const text = labelPaintBounds(box.node, box.geo)
    const stroke = styleNumber(box.node.style || '', 'strokeWidth', 1) / 2
    const { x, y, w, h } = box.geo
    scene.paintBounds.set(box, {
      minX: Math.min(x - stroke, text?.minX ?? x), minY: Math.min(y - stroke, text?.minY ?? y),
      maxX: Math.max(x + w + stroke, text?.maxX ?? x), maxY: Math.max(y + h + stroke, text?.maxY ?? y),
    })
  }
  return insideViewport(scene.paintBounds.get(box), clip)
}


/** Always paint grips above nodes, even when the edge is below its targets in the file. */
function edgeControls(controls, edge, i, pts, pixel, ui, hovered, preview, labels) {
  if (pts.length < 2) return
  const el = React.createElement
  const HANDLE_R = 4 * pixel, ENDPOINT_R = 6 * pixel
  const downAt = (kind, index) => event => ui.onEdgeHandlePointerDown?.(edge.id, kind, index, event)
  const doubleClick = event => ui.onEdgeDoubleClick?.(edge.id, event)
  const a = pts[0], b = pts[pts.length - 1]
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const tips = []
  for (const kind of ['from', 'to']) {
    const start = kind === 'from', point = start ? a : b
    const active = preview?.kind === kind
    const color = start ? '#0a7d32' : '#b85450'
    // Separate coincident or very short endpoints without changing the underlying path.
    const offset = preview ? 0 : Math.max(0, 14 * pixel - length / 2) * (start ? -1 : 1)
    const x = point.x + offset * (length ? (b.x - a.x) / length : 1)
    const y = point.y + offset * (length ? (b.y - a.y) / length : 0)
    const label = start ? drawaiT('拖动起点') : drawaiT('拖动终点')
    const props = { className: 'drawai-endpoint' + (active ? ' active' : ''), key: 'edge-' + kind + '-' + i,
      'data-endpoint': kind, 'data-edge-grip': edge.id, 'aria-label': label,
      onPointerDown: downAt(kind, -1) }
    tips.push({ x, y })
    controls.push(el('g', props,
      el('title', null, label + drawaiT(' · 靠近图形自动连接，按住 Alt 可自由移动')),
      !!offset && el('line', { x1: point.x, y1: point.y, x2: x, y2: y, stroke: color,
        strokeWidth: pixel, strokeDasharray: 2 * pixel + ' ' + 2 * pixel, pointerEvents: 'none' }),
      el('circle', { className: 'drawai-endpoint-halo', cx: x, cy: y, r: 13 * pixel, pointerEvents: 'all', onDoubleClick: doubleClick }),
      el('circle', { className: 'drawai-handle', cx: x, cy: y, r: hovered ? 5 * pixel : ENDPOINT_R,
        fill: color, stroke: '#fff', strokeWidth: 2 * pixel, onDoubleClick: doubleClick }),
      active && el('circle', { cx: x, cy: y, r: 9 * pixel, fill: 'none', stroke: ACCENT, strokeWidth: 1.5 * pixel })))
  }
  if (preview || hovered) return
  // A segment grip takes precedence over the invisible rim of a nearby endpoint.
  for (let s = 0; s < pts.length - 1; s++) {
    const p = pts[s], q = pts[s + 1]
    const length = Math.abs(q.x - p.x) + Math.abs(q.y - p.y)
    let pos = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
    if (pts.length > 2 && length < (HANDLE_R + ENDPOINT_R) * 2) {
      if (!s) pos = q
      else if (s === pts.length - 2) pos = p
    }
    const r = Math.max(3 * pixel, Math.min(HANDLE_R, length / 2))
    const occupied = pt => labels.some(b => pt.x > b.x && pt.x < b.x + b.w && pt.y > b.y && pt.y < b.y + b.h)
    const onTip = pt => tips.some(t => Math.hypot(t.x - pt.x, t.y - pt.y) < r + ENDPOINT_R + pixel)
    if (occupied(pos) || onTip(pos)) {
      // Prefer a clear part of this segment. For a label covering the whole segment use its outside margin.
      const alternative = [.25, .75, .15, .85, 0, 1].map(t => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }))
        .find(pt => !occupied(pt) && !onTip(pt))
      if (alternative) pos = alternative
      else {
        const horizontal = Math.abs(p.x - q.x) >= Math.abs(p.y - q.y)
        if (horizontal) pos.y = Math.max(pos.y + 12 * pixel, ...labels.filter(b => pos.y >= b.y && pos.y < b.y + b.h).map(b => b.y + b.h))
        else pos.x = Math.max(pos.x + 12 * pixel, ...labels.filter(b => pos.x >= b.x && pos.x < b.x + b.w).map(b => b.x + b.w))
      }
    }
    controls.push(el('circle', { key: 'edge-seg-' + i + '-' + s, className: 'drawai-handle',
      'data-edge-segment': s, cx: pos.x, cy: pos.y, r, fill: '#ffffff', stroke: '#f2a900',
      strokeWidth: 2 * pixel, onPointerDown: downAt('segment', s), onDoubleClick: doubleClick }))
  }
}

function renderDiagram(doc, mode, uid, svgRef, ui, view) {
  const skin = mode === 'dark' ? DARK : LIGHT
  // 卡面怎么画：交互画布用 HTML（foreignObject），导出/给 AI 看一眼用 SVG 原生图元。
  // 导出那条路必须是后者 —— 含 HTML 的 foreignObject 会把 canvas 标脏（issue #53）。
  const faceMode = ui !== null && typeof ui === 'object' && ui.faces === 'text' ? 'text' : 'html'
  // 和 buildGeometry 用同一套几何：路由预览（局部命中/预览线）读的是 buildGeometry 的产物，
  // 两边各算一遍的话，只要默认值有一点差别，预览的落点就会和真正渲染的形状差几个像素。
  const scene = canvasScene(doc, ui, mode)
  const translation = ui?.translation
  const geometry = scene?.source === doc ? scene.geometry : buildGeometry(doc, scene?.geometry, translation)
  const selectedIds = new Set(ui?.selectedIds || [])
  const handlers = ui?.handlers || { current: ui }
  const boxes = geometry.boxes
  const byId = geometry.byId
  const bounds = geometry.bounds
  const minX = bounds.minX
  const minY = bounds.minY
  const maxX = bounds.maxX
  const maxY = bounds.maxY
  const pad = 40
  // 视口：显式给了就用它（平移缩放），否则按内容自适应。
  const vx = view !== undefined && view !== null ? view.x : minX - pad
  const vy = view !== undefined && view !== null ? view.y : minY - pad
  const vw = view !== undefined && view !== null ? view.w : maxX - minX + pad * 2
  const vh = view !== undefined && view !== null ? view.h : maxY - minY + pad * 2
  const viewBox = [vx, vy, vw, vh].join(' ')
  // 画布上的覆盖层（选中框、缩放手柄、连线端点、预览线、辅助线）一律按**屏幕像素**定尺寸：
  // 放大到 400% 时手柄还是 8px，不会长成 32px 把形状盖住；缩到 25% 时也还看得见、点得准。
  // 飞书/drawio 都是这个口径（选中框与手柄的粗细、大小不随画布缩放变化）。
  // pixel = "1 屏幕像素等于多少用户单位"：根 svg 是 preserveAspectRatio=none，横向正好是
  // vw / 像素宽。导出与缩略图没有视口尺寸，退回 1 —— 那时用户单位就是像素，与改动前一致。
  const viewportSize = ui === undefined || ui === null ? null : ui.viewportSize
  const pixel = viewportSize !== null && viewportSize !== undefined && viewportSize.w > 0 && vw > 0 ? vw / viewportSize.w : 1
  const gutter = pixel * 96
  const worldOffset = ui?.wholeOffset
  const clipX = vx - (worldOffset?.x || 0), clipY = vy - (worldOffset?.y || 0)
  const clip = scene && viewportSize?.w > 0 && viewportSize?.h > 0 && boxes.length + doc.edges.length > 80
    ? { minX: clipX - gutter, minY: clipY - gutter, maxX: clipX + vw + gutter, maxY: clipY + vh + gutter } : null
  // Intersect against the original bounds in translated view coordinates.
  // This keeps long labels and crossing paths visible without remeasuring them.
  const originalClip = clip && translation ? {
    minX: clip.minX - translation.offset.x, minY: clip.minY - translation.offset.y,
    maxX: clip.maxX - translation.offset.x, maxY: clip.maxY - translation.offset.y,
  } : clip
  // Use multiples of the original 10-unit grid while zoomed out. Snapping
  // continues to use the document grid, independent of camera scale.
  const step = scene ? 10 * Math.max(1, 2 ** Math.ceil(Math.log2(pixel * .7))) : 10
  const major = step * 5, hairline = scene ? pixel : 1
  const dotStep = step * (pixel < .75 ? 1 : 2)
  const gridLine = gap => 'M ' + gap + ' 0 L 0 0 0 ' + gap
  const gridId = 'drawai-grid-' + uid
  const majorId = 'drawai-grid-major-' + uid
  // Cached edge elements retain their marker references across viewport changes.
  // Share definitions per paint and direction for the lifetime of this scene.
  const markers = scene ? (scene.markers ||= new Map()) : new Map()
  function arrowMarker(color, opacity = 1, start = false) {
    const key = (start ? 'start:' : 'end:') + opacity + ':' + color
    let marker = markers.get(key)
    if (!marker) {
      const id = 'drawai-arrow-' + uid + '-' + markers.size
      marker = React.createElement('marker', { key: id, id, viewBox: '0 0 10 10',
        refX: start ? 0.5 : 9.5, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto' },
        React.createElement('path', { d: start ? 'M 10 0 L 0 5 L 10 10 z' : 'M 0 0 L 10 5 L 0 10 z',
          fill: color, fillOpacity: opacity }))
      markers.set(key, marker)
    }
    return 'url(#' + marker.props.id + ')'
  }

  const children = []
  const definitions = () => React.createElement(
    'defs',
    { key: 'defs' },
    React.createElement(
      'pattern',
      { key: 'p1', id: gridId, width: step, height: step, patternUnits: 'userSpaceOnUse' },
      React.createElement('path', { d: gridLine(step), fill: 'none', stroke: skin.gridMinor, strokeWidth: hairline }),
    ),
    ui?.gridStyle === 'dots' ? React.createElement(
      'pattern',
      { key: 'p2', id: majorId, width: dotStep, height: dotStep, x: -hairline, y: -hairline, patternUnits: 'userSpaceOnUse' },
      React.createElement('circle', { className: 'drawai-grid-dot', cx: hairline, cy: hairline, r: hairline * .85,
        fill: mode === 'dark' ? '#424954' : '#cdd4e0' }),
    ) : React.createElement(
      'pattern',
      { key: 'p2', id: majorId, width: major, height: major, patternUnits: 'userSpaceOnUse' },
      React.createElement('rect', { width: major, height: major, fill: 'url(#' + gridId + ')' }),
      React.createElement('path', { d: gridLine(major), fill: 'none', stroke: skin.gridMajor, strokeWidth: hairline }),
    ),
    Array.from(markers.values()),
  )

  // 网格纸铺满**整个视口**（不是只铺内容范围）—— 平移到内容之外时，底下仍然是格纸，
  // 而不是一片透明露出容器背景。关网格（本机偏好）时只铺纸色。
  const showGrid = ui === undefined || ui === null || ui.showGrid !== false
  const bgProps = {
    key: 'bg',
    x: vx,
    y: vy,
    width: vw,
    height: vh,
    fill: showGrid ? 'url(#' + majorId + ')' : skin.page === 'transparent' ? '#1b1b1b' : skin.page,
  }
  // 点空白处 = 取消选中（bg 是垫在所有元素下面的那张纸）。
  if (ui !== undefined && ui !== null && typeof ui.onBackgroundPointerDown === 'function') {
    bgProps.onPointerDown = (event) => ui.onBackgroundPointerDown(event)
    bgProps.onDoubleClick = ui.onBackgroundDoubleClick
  }
  children.push(React.createElement('rect', bgProps))

  /** 边的路径：独立边标签要按它算落点（与上面渲染用的是同一次路由结果）。 */
  const edgePts = Object.create(null)
  // 隐藏图层的连线整条不画（它的边标签也跟着藏 —— 标签的 layer 会沿 parent 找到这条边）。
  const hiddenCells = scene?.hidden || hiddenLayerIds(doc)
  // 混合叠放：边与节点先收进 paintedCells，再按 drawOrder 排出，于是边可以压在节点上面。
  const paintedCells = new Map()
  const controls = []

  for (let i = 0; i < doc.edges.length; i += 1) {
    const edge = doc.edges[i]
    if (isHiddenCell(hiddenCells, edge)) continue
    const from = endpointBoxOf(byId, edge, 'source')
    const to = endpointBoxOf(byId, edge, 'target')
    if (from === null || to === null) continue
    const edgeStart = children.length
    const selected = selectedIds.has(edge.id)
    const cached = scene?.routes.get(edge.id)
    const route = cached && cached.edge === edge && (doc === scene.source || (cached.from === from && cached.to === to)) ? cached : null
    const hovered = !selectedIds.size && ui?.hoverEdgeId === edge.id
    const preview = ui?.edgePreview && ui.edgePreview.edgeId === edge.id ? ui.edgePreview : null
    const idle = scene && !hovered && !preview && ui.editingEdgeId !== edge.id
    const reusable = idle && (!selected || selectedIds.size > 1)
    const paintKey = selected ? 'selectedEl' : 'el'
    const cull = idle && (!selected || selectedIds.size > 1) && clip
    const moving = cached && translation && translation.nodes.has(edge.from) && translation.nodes.has(edge.to) &&
      (!edge.points?.length || translation.edges.has(edge.id)) && (translation.nodes.size === boxes.length || routingModeOf(edge) !== 'auto')
    if (moving && cull && !scene.attached.has(edge.id) && !insideViewport(cached.extent, originalClip)) continue
    if (route) {
      edgePts[String(edge.id)] = route.pts
      if (cull && !insideViewport(route.extent, clip)) continue
      if (reusable && route[paintKey]) { paintedCells.set(edge.id, route[paintKey]); continue }
    }
    let pts = moving ? cached.pts.map(p => ({ x: p.x + translation.offset.x, y: p.y + translation.offset.y })) :
      route?.pts || routeEdgeStyled(from, to, boxes, bounds, edge, edgeRouteHint(ui, edge))
    edgePts[String(edge.id)] = pts
    // 安全网：路由若产出非有限坐标，退化成"中心直线"。
    // 宁可画得难看，也不要让边无声消失 —— 浏览器会静默丢弃 d="M NaN NaN" 的路径，
    // 这正是上面那个 box/geo 混用 bug 能藏这么久的原因。
    let degenerate = false
    for (let k = 0; k < pts.length; k += 1) {
      if (!Number.isFinite(pts[k].x) || !Number.isFinite(pts[k].y)) {
        degenerate = true
        break
      }
    }
    if (degenerate) {
      pts = [
        { x: from.geo.x + from.geo.w / 2, y: from.geo.y + from.geo.h / 2 },
        { x: to.geo.x + to.geo.w / 2, y: to.geo.y + to.geo.h / 2 },
      ]
    }
    const entry = route || (scene && scene.source === doc ? { edge, from, to, pts, extent: routeExtent(pts, edge) } : null)
    if (!route && entry) {
      scene.routes.set(edge.id, entry)
      if (cull && !insideViewport(entry.extent, clip)) continue
    }
    // 连线的画法全部存在文档的 style 键里：dashed/dashPattern 决定线型、endArrow/startArrow
    // 决定箭头、strokeColor 决定颜色、rounded 决定拐角是否圆滑、curved=1 把折线抹成曲线
    // —— 与 drawio 一致，缺省即"不画"。命中带与可见线**用同一个 curved 判据**，否则
    // "看着是曲线、点起来按折线算"，两端拐弯处会点不中。
    // Keep the route cache authoritative for the saved edge. Only the visible path and labels follow the pointer.
    if (preview?.points?.length >= 2) {
      pts = preview.points
      edgePts[String(edge.id)] = pts
    }
    const edgeStyle = typeof edge.style === 'string' ? edge.style : ''
    const edgeCurved = curvedFromStyle(edgeStyle)
    // 命中层：连线本身只有 1px，直接点很难点中。先铺一条透明的宽带子承接触击。
    /** 连线的交互面：命中带、标签底衬、标签文字**共用同一套**处理。
     *
     * 点 = 选中这条线；双击 = 改标签；右键 = 连线菜单。
     *
     * 标签为什么必须挂：标签的底衬（白色 rect）与文字画在命中带**上面**，
     * 而它们默认是能命中指针的 —— 不挂的话一次点击被它们吃掉，
     * 于是"点线上的文字"既不选中也不改标签（用户报的"无法在线段上添加文字"就是这个）。
     */
    const edgeFace = (extra) => {
      const props = Object.assign({}, extra)
      if (ui !== undefined && ui !== null) {
        // 按在线段上：选中它（或保留整组）并准备整体拖动；没有 onEdgePointerDown 时退回"只选中"。
        if (typeof ui.onEdgePointerDown === 'function') props.onPointerDown = (event) => handlers.current.onEdgePointerDown(edge.id, event)
        else if (typeof ui.onSelectEdge === 'function') props.onPointerDown = (event) => handlers.current.onSelectEdge(edge.id, event)
        if (typeof ui.onEdgeDoubleClick === 'function') props.onDoubleClick = (event) => handlers.current.onEdgeDoubleClick(edge.id, event)
        if (typeof ui.onEdgeContextMenu === 'function') props.onContextMenu = (event) => handlers.current.onEdgeContextMenu(edge.id, event)
      }
      return props
    }
    /** 标签自己的交互面：在连线那套之上，**按住就能拖**（drawio 的标签手柄行为）。
     *
     * 为什么标签能拖、而命中带不能：命中带是整条线，按住它是"选中这条线"，
     * 拖起来会和"拖段把手"打架；标签是一小块，按住它拖 = 挪这个标签，语义不冲突。
     * 没有文字的边没有这块，也就没有"拖空标签"这回事 —— drawio 同样只在有文字时给标签手柄。 */
    const edgeLabelFace = (extra) => {
      const props = edgeFace(extra)
      if (ui !== undefined && ui !== null && typeof ui.onEdgeLabelPointerDown === 'function') {
        props.onPointerDown = (event) => handlers.current.onEdgeLabelPointerDown(edge.id, event)
      }
      return props
    }
    // 命中带的观感必须**内联**，不能只写在注入页面的 CSS（.drawai-edge-hit）里：
    // 同一棵树除了画进 DOM，还要被序列化成独立 SVG 去光栅化（"看一眼"的预览图、
    // 导出 PNG/SVG），而 SVG-as-image 不继承宿主页面的 CSS —— 缺省 fill 是黑的。
    // 直线段的填充面积为 0，看不出来；**只要路径拐了弯**，围出来的那块就变成实心多边形
    // （issue #32：预览里连线糊成一条黑色色带，线本身还在，只是被压在黑块底下）。
    // stroke 也不能省：命中的是这条 12px 的透明带子，靠 CSS 的话它就又退回 1px 实心黑线。
    const hitProps = edgeFace({
      key: 'edge-hit-' + i,
      className: 'drawai-edge-hit', 'data-edge-grip': edge.id,
      d: pathOf(pts, 6, edgeCurved),
      fill: 'none',
      stroke: 'transparent',
      strokeWidth: 12,
    })
    children.push(React.createElement('path', hitProps))
    // 连线的画法全部存在文档的 style 键里：dashed/dashPattern 决定线型、endArrow/startArrow
    // 决定箭头、strokeColor 决定颜色、rounded 决定拐角是否圆滑 —— 与 drawio 一致，缺省即"不画"。
    // v1 只存语义（dash:'dashed'）而把像素值留在客户端；v1.1 起渲染参数就是文档的一部分。
    const strokeColor = styleGet(edgeStyle, 'strokeColor', null)
    const arrow = arrowFromStyle(edgeStyle)
    const pattern = dashPatternFromStyle(edgeStyle)
    // drawio 的圆角半径：mxPolyline.paintLine 取 arcSize（缺省 mxConstants.LINE_ARCSIZE = 20）
    // 再 **除以 2**（那个 x2 是 addPoints 的内部约定，我们不打算复刻）→ 缺省 10px。
    const cornerRadius = styleGet(edgeStyle, 'rounded', '0') === '1' ? Math.max(0, styleNumber(edgeStyle, 'arcSize', 20) / 2) : 0
    const lineOpacity = clampNumber(styleNumber(edgeStyle, 'strokeOpacity', 100), 0, 100) / 100
    const lineStroke = selected ? ACCENT : strokeColor !== null ? strokeColor : skin.line
    // 线上的文字：先算出**文字框**（渲染与"给线挖空"要用同一个框），
    // 再把落在框里的那几段线挖掉 —— 于是字的位置不画线，而不是盖一层白底。
    const labelFontSize = styleNumber(edgeStyle, 'fontSize', 10)
    const hasOwnLabel = typeof edge.label === 'string' && edge.label.length > 0
    let ownPos = hasOwnLabel ? edgeLabelPosition(pts, edge) : null
    // 路径退化成零长（两端落在同一点）时落点算不出来：退回起点，别让文字掉到原点 (0,0) 去。
    if (ownPos === null && hasOwnLabel && pts.length > 0) ownPos = { x: pts[0].x, y: pts[0].y }
    const ownBox = ownPos === null ? null : labelBox(ownPos, edge.label, labelFontSize, edge)
    const gaps = []
    const controlLabels = selected && selectedIds.size === 1 ? [] : null
    if (ownBox && controlLabels) controlLabels.push(growBox(ownBox, 8 * pixel))
    if (ownBox !== null) gaps.push.apply(gaps, labelGapsOnPath(pts, growBox(ownBox, 2)))
    // 挂在边上的独立标签单元（drawio 的 edgeLabel）同样"占位不画线"。位置用与下面渲染
    // 那一段**同一个函数**算，否则框和文字会差几像素、挖空的位置就对不上了。
    const attached = scene ? scene.attached.get(edge.id) || [] : Array.isArray(doc.labels) ? doc.labels : []
    for (let L = 0; L < attached.length; L += 1) {
      const item = attached[L]
      if (item === null || item === undefined || item.edgeId !== edge.id) continue
      const itemText = typeof item.text === 'string' ? item.text : ''
      if (itemText.length === 0) continue
      const itemPos = edgeLabelPointAt(pts, item.x, item.y, item.offsetX, item.offsetY)
      if (itemPos === null) continue
      const attachedBox = labelBox(itemPos, itemText, styleNumber(item.style, 'fontSize', 10), item)
      if (controlLabels) controlLabels.push(growBox(attachedBox, 8 * pixel))
      gaps.push.apply(gaps, labelGapsOnPath(pts, growBox(attachedBox, 2)))
    }
    const subPaths = gaps.length > 0 ? cutPathByGaps(pts, gaps) : [pts]
    const edgeProps = {
      key: 'edge-' + i,
      className: preview ? 'drawai-preview' : undefined,
      d: subPaths
        .map((sub) => pathOf(sub, cornerRadius, edgeCurved))
        .filter((text) => text.length > 0)
        .join(' '),
      fill: 'none',
      stroke: lineStroke,
      strokeWidth: selected ? 2 : styleNumber(edgeStyle, 'strokeWidth', 1),
      strokeOpacity: lineOpacity,
      markerEnd: arrow === 'none' || arrow === 'start' ? undefined : arrowMarker(lineStroke, lineOpacity),
      markerStart: arrow === 'both' || arrow === 'start' ? arrowMarker(lineStroke, lineOpacity, true) : undefined,
      pointerEvents: 'none',
    }
    if (pattern !== null) edgeProps.strokeDasharray = pattern
    children.push(React.createElement('path', edgeProps))
    if (ownBox !== null) {
      // 底衬只在**样式明确要求**时画（drawio 的 `labelBackgroundColor`）——
      // 默认不画：线已经在字的位置断开，再盖一层白只会把网格也盖掉。
      const ownBg = styleGet(edgeStyle, 'labelBackgroundColor', null)
      if (ownBg !== null) {
        const bg = parseCssColor(ownBg, skin.labelBg)
        children.push(
          React.createElement('rect', edgeLabelFace({ key: 'edge-bg-' + i, x: ownBox.x, y: ownBox.y, width: ownBox.w, height: ownBox.h, rx: 2, fill: bg.color, fillOpacity: bg.opacity })),
        )
      }
      const edgeFontColor = styleGet(edgeStyle, 'fontColor', null)
      const edgeFontFill = edgeFontColor !== null ? edgeFontColor : skin.text
      const editingEdge = ui !== undefined && ui !== null && ui.editingEdgeId === edge.id
      if (!editingEdge) children.push(...labelGlyphs(ownBox.textBox, edgeFontFill, edgeStyle,
        'edge-text-' + i, edgeLabelFace({ 'data-edge-label': edge.id })))
    }
    // 选中时的可拖手柄。只保留两种，都是"用户能理解的东西"：
    //   实心 绿/红 = 端点（拖到别的节点 = 改接）
    //   空心 橙   = 段把手，每段一个（拖 = 整段平移）
    //
    // 刻意不再显示折点：它是"段平移"这套语义的内部记录，暴露出来只会让人多学一个概念。
    // 想撤销一条折弯用 Ctrl+Z；想全部回到自动，右键连线选「自动路由」。
    if (ui && ui.editingEdgeId !== edge.id && (hovered || (selected && selectedIds.size === 1))) {
      edgeControls(controls, edge, i, pts, pixel, ui, hovered, preview, controlLabels)
    }
    const edgeParts = children.splice(edgeStart)
    if (edgeParts.length > 0) {
      const el = React.createElement.apply(null, ['g', { key: 'cell-' + edge.id, 'data-cell-id': edge.id }].concat(edgeParts))
      if (entry && reusable) entry[paintKey] = el
      paintedCells.set(edge.id, el)
    }
  }

  // 独立边标签先记下来，等单元按 drawOrder 排完再画（始终压在单元之上，避免被节点盖住）。
  const pendingLabels = []

  // drawio 的**独立边标签单元**：只读显示（画布不改它们，保存时原样带回）。
  // 位置按 mxGraphView.getPoint 那套算法算 —— 挂在边上的用"沿边比例 + 垂直偏移 + 残余偏移"，
  // 没挂在边上的（从别处粘过来的那种）按它自己的坐标画。
  const labels = Array.isArray(doc.labels) ? doc.labels : []
  const hiddenForLabels = hiddenCells
  for (let i = 0; i < labels.length; i += 1) {
    const item = labels[i]
    if (isHiddenCell(hiddenForLabels, item)) continue
    const text = item === null || item === undefined || typeof item.text !== 'string' ? '' : item.text
    if (text.length === 0) continue
    let pos = null
    if (typeof item.edgeId === 'string' && edgePts[item.edgeId] !== undefined) {
      pos = edgeLabelPointAt(edgePts[item.edgeId], item.x, item.y, item.offsetX, item.offsetY)
    } else if (Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.y))) {
      pos = { x: Number(item.x), y: Number(item.y) }
    }
    if (pos === null) continue
    const size = styleNumber(item.style, 'fontSize', 10)
    const box = labelBox(pos, text, size, item)
    if (clip && !viewportIntersectsBox(clip, box)) continue
    const color = styleGet(item.style, 'fontColor', null)
    const fill = color !== null ? color : skin.text
    // 底衬同样只在样式明确要求时画：线已经在它的位置断开了，默认不再盖一层。
    const itemBg = styleGet(item.style, 'labelBackgroundColor', null)
    if (itemBg !== null) {
      const bg = parseCssColor(itemBg, skin.labelBg)
      pendingLabels.push(React.createElement('rect', { key: 'elabel-bg-' + i, x: box.x, y: box.y, width: box.w, height: box.h, rx: 2, fill: bg.color, fillOpacity: bg.opacity }))
    }
    pendingLabels.push(...labelGlyphs(box.textBox, fill, item.style, 'elabel-' + i, { className: 'drawai-elabel' }))
  }

  for (let i = 0; i < boxes.length; i += 1) {
    const box = boxes[i]
    const geo = box.geo
    const node = box.node
    const selected = selectedIds.has(node.id)
    // 形状 + 标签放在同一个 <g> 里承载指针事件 —— 让浏览器做命中测试，
    // 比自己算"点是否落在菱形内"可靠得多。
    // 注意 connectPreview.hot 与 edgePreview.hot 都是**对象**（{id,x,y,w,h}），不是 id 字符串；
    // 这里曾经直接拿它和 node.id 比，于是改接端点时环永远不亮（字符串 !== 对象）。
    const hotspot =
      ui !== undefined &&
      ui !== null &&
      (ui.connectHover === node.id ||
        (ui.edgePreview !== null && ui.edgePreview !== undefined && ui.edgePreview.hot !== null && ui.edgePreview.hot !== undefined && ui.edgePreview.hot.id === node.id))
    const idle = scene && !hotspot && ui.editingNodeId !== node.id &&
      ui.connectFrom !== node.id && ui.traceDrawing?.id !== node.id && !isVideoNodeData(node.data)
    if (idle && (!selected || selectedIds.size > 1)) {
      const original = translation?.nodes.has(node.id) && scene.geometry.byId[node.id]
      if (!sceneNodeVisible(scene, original || box, original ? originalClip : clip)) continue
    }
    const multiSelected = scene && selected && selectedIds.size > 1
    const nodeCache = idle && (!selected || multiSelected) && scene.geometry.byId[node.id] === box ?
      (selected ? scene.selectedNodes : scene.nodes) : null
    if (nodeCache?.has(box)) { paintedCells.set(node.id, nodeCache.get(box)); continue }
    const groupProps = { key: 'node-' + i, className: hotspot ? 'drawai-node drawai-node-hot' : 'drawai-node', 'data-node-id': node.id }
    if (ui !== undefined && ui !== null) {
      if (typeof ui.onNodePointerDown === 'function') {
        groupProps.onPointerDown = (event) => handlers.current.onNodePointerDown(node.id, event)
      }
      if (typeof ui.onNodeDoubleClick === 'function') {
        groupProps.onDoubleClick = (event) => handlers.current.onNodeDoubleClick(node.id, event)
      }
      if (typeof ui.onNodePointerUp === 'function') {
        groupProps.onPointerUp = () => handlers.current.onNodePointerUp(node.id)
      }
      if (typeof ui.onNodeContextMenu === 'function') {
        groupProps.onContextMenu = (event) => handlers.current.onNodeContextMenu(node.id, event)
      }
      // 悬停：右侧条据此高亮同族形状、点一下即可换形（不必先点选）。
      if (typeof ui.onNodePointerEnter === 'function') {
        groupProps.onPointerEnter = () => handlers.current.onNodePointerEnter(node.id)
      }
      if (typeof ui.onNodePointerLeave === 'function') {
        groupProps.onPointerLeave = () => handlers.current.onNodePointerLeave(node.id)
      }
    }
    const drawing = ui && ui.traceDrawing && ui.traceDrawing.id === node.id ? ui.traceDrawing : null
    const paintNode = drawing ? Object.assign({}, node, { style: styleWithSvgMarkup(node.style || '', '<svg xmlns="http://www.w3.org/2000/svg"/>', '1') }) : node
    // 数组子元素必须有 key：第一个是形状本体，之后还要 push 表格 / foreignObject 等。
    // 少了这个 key，表格节点（往同一数组里追加几十个 cell）会触发 React 的
    // "Each child in a list should have a unique key" 警告。
    const shapeKid = shapeElement(paintNode, geo, colorOf(node, mode), mode)
    const groupChildren = [elementWithKey(shapeKid, 'shape')]
    if (drawing) {
      groupChildren.push(React.createElement('foreignObject', {
        key: 'trace-drawing', x: geo.x, y: geo.y, width: geo.w, height: geo.h,
      }, React.createElement(TraceDrawingSurface, { key: node.id, id: node.id, drawing: drawing.drawing,
        aspect: styleGet(node.style || '', 'imageAspect', '1'), onComplete: () => ui.onTraceDrawingComplete(node.id) })))
    }
    // 导出/给 AI 看一眼：卡面走 SVG 原生图元，不带 foreignObject（见 exportNodeFaces）。
    if (faceMode === 'text') {
      for (const face of exportNodeFaces(node, geo, mode)) groupChildren.push(face)
    }
    if(faceMode === 'html' && motionCore.isAudioNode(node))groupChildren.push(React.createElement('foreignObject',{key:'audio-face',x:geo.x+10,y:geo.y+10,width:Math.max(0,geo.w-20),height:Math.max(0,geo.h-20),pointerEvents:'none'},
      React.createElement('div',{xmlns:'http://www.w3.org/1999/xhtml',style:{color:mode==='dark'?'#b8e5d5':'#24594a',fontSize:13,padding:6,overflow:'hidden',height:'100%',boxSizing:'border-box'}},
        React.createElement('strong',null,'♫ '+(node.data.audioName||node.label||drawaiT('音频'))),
        React.createElement('p',null,({sfx:drawaiT('音效'),bgm:drawaiT('背景音乐'),voice:drawaiT('旁白')}[node.data.audioRole]||drawaiT('音效'))+' · '+(node.data.audioDuration?Number(node.data.audioDuration).toFixed(1)+drawaiT(' 秒'):drawaiT('待上传'))))))
    if (faceMode === 'html' && motionCore.isShotCardNode(node)) {
      const card = motionCore.shotCatalog.cards.find((item) => item.id === node.data.shotCardId)
      const style = card?.styles.find((item) => item.key === node.data.shotStyleKey)
      groupChildren.push(React.createElement('foreignObject', { key: 'shotcard-face', x: geo.x + 1, y: geo.y + 1, width: Math.max(0, geo.w - 2), height: Math.max(0, geo.h - 2), pointerEvents: 'none' },
        React.createElement('div', { xmlns: 'http://www.w3.org/1999/xhtml', style: { height: '100%', boxSizing: 'border-box', overflow: 'hidden', padding: 18, borderRadius: 12,
          background: mode === 'dark' ? '#292535' : '#f0edf8', color: mode === 'dark' ? '#e5dff8' : '#44336b', display: 'flex', flexDirection: 'column', gap: 10 } },
          React.createElement('small', null, drawaiT('镜头参考 · ') + (motionCore.shotCatalog.categories[card?.category]?.[drawaiLocale()] || drawaiT('未知分类'))),
          React.createElement('strong', { style: { fontSize: 15, overflowWrap: 'anywhere' } }, node.data.shotCardId),
          React.createElement('span', { style: { fontSize: 12, opacity: .8 } }, style && drawaiLocale() === 'en' ? drawaiT(card.id + ' · ' + style.label) : style?.label || node.data.shotStyleKey),
          React.createElement('div', { style: { fontSize: 11, lineHeight: 1.7, overflow: 'hidden', opacity: .65 } }, drawaiT(style?.description || card?.summary)),
          React.createElement('small', { style: { marginTop: 'auto', opacity: .65 } }, drawaiT('双击预览 · 选区导入剪辑')))))
    }
    if (faceMode === 'html' && motionCore.isMgStyleNode(node)) {
      const style = motionCore.mgCatalog.styles.find((item) => item.slug === node.data.mgStyleSlug) || {}
      const chip = (role, color) => React.createElement('span', { key: role, style: { width: 16, height: 16, borderRadius: 4, background: color, border: '1px solid #0002', display: 'inline-block' } })
      groupChildren.push(React.createElement('foreignObject', { key: 'mgstyle-face', x: geo.x + 1, y: geo.y + 1, width: Math.max(0, geo.w - 2), height: Math.max(0, geo.h - 2), pointerEvents: 'none' },
        React.createElement('div', { xmlns: 'http://www.w3.org/1999/xhtml', style: { height: '100%', boxSizing: 'border-box', overflow: 'hidden', padding: 14, borderRadius: 10,
          background: mode === 'dark' ? '#2d2a20' : '#fdf6e3', color: mode === 'dark' ? '#efe3c2' : '#5a4a1a', display: 'flex', flexDirection: 'column', gap: 8 } },
          React.createElement('small', null, drawaiT('整片风格') + (style.rhythm?.aspect ? ' · ' + style.rhythm.aspect : '') + (style.rhythm?.fps ? ' · ' + style.rhythm.fps + 'fps' : '')),
          React.createElement('strong', { style: { fontSize: 15, overflowWrap: 'anywhere' } }, drawaiT(style.name) || node.data.mgStyleSlug || drawaiT('未选风格')),
          React.createElement('div', { style: { display: 'flex', gap: 4 } }, ['page', 'text', 'accent', 'field'].map((role) => style.palette?.[role] ? chip(role, style.palette[role]) : null)),
          React.createElement('small', { style: { marginTop: 'auto', opacity: .65 } }, drawaiT('双击换风格 · 选区导入剪辑')))))
    }
    if (faceMode === 'html' && motionCore.isMotionNode(node) && !videoMetaOf(node)) {
      groupChildren.push(React.createElement('foreignObject', { key: 'video-node-title', x: geo.x + 8, y: geo.y - 25, width: geo.w - 16, height: 20, pointerEvents: 'none' },
        React.createElement('div', { xmlns: 'http://www.w3.org/1999/xhtml', style: { color: mode === 'dark' ? '#b8b2ad' : '#66605b', fontSize: 12, fontWeight: 600 } }, node.label || drawaiT('视频'))))
      groupChildren.push(React.createElement('foreignObject', { key: 'motion-empty', x: geo.x, y: geo.y, width: geo.w, height: geo.h },
        React.createElement('div', { xmlns: 'http://www.w3.org/1999/xhtml', style: { width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: mode === 'dark' ? '#282523' : '#eeece9', color: mode === 'dark' ? '#a8a29e' : '#928b84', borderRadius: 14, fontSize: 14, boxSizing: 'border-box', padding: 16 } },
          React.createElement('span', { style: { opacity: .5, transform: 'scale(1.7)', marginBottom: 18 } }, videoWorkbenchIcon('video')), React.createElement('span', null, drawaiT('空视频节点')))))
    }
    if (ui && ui.videoController && isVideoNodeData(node.data) && videoMetaOf(node)) {
      groupChildren.push(React.createElement('foreignObject', {
        key: 'video-surface', x: geo.x, y: geo.y, width: geo.w, height: geo.h,
      }, React.createElement(VideoSurface, { controller: ui.videoController, node,
        meta: videoMetaOf(node), poster: videoPosterOf(node),
        onPlay: () => { if (ui.onVideoPlay) ui.onVideoPlay(node.id) } })))
    }
    // 选中框与手柄贴内容走（表格按行高、文字按文字块），见 nodeFrameBox。
    const frameBox = nodeFrameBox(node, geo)
    // 选中框贴边走：线压在节点轮廓上，圆角取节点自己的圆角（飞书画板就是这个外观）。
    // 线宽 2px 是**屏幕像素**（见 pixel），放大后框不会变粗。
    if (selected) {
      const pad = ui?.editingNodeId === node.id && shapeOf(node) === 'text' ? 4 * pixel : 0
      groupChildren.push(
        React.createElement('rect', {
          key: 'sel',
          x: frameBox.x - pad,
          y: frameBox.y - pad,
          width: frameBox.w + pad * 2,
          height: frameBox.h + pad * 2,
          rx: nodeFrameRadius(node, frameBox),
          fill: 'none',
          strokeWidth: multiSelected ? 1.5 : (pad ? 1.5 : 2) * pixel,
          vectorEffect: multiSelected ? 'non-scaling-stroke' : undefined,
          className: 'drawai-sel',
          pointerEvents: 'none',
        }),
      )
    }
    // 单选一个节点时给缩放手柄 + 四边热区。尺寸与位置都在**屏幕像素**里算（pixel = 1 像素等于多少
    // 用户单位）：画布放大到 400% 手柄仍是 8px，缩到 25% 也仍点得准，且始终贴着内容框。
    if (selected && ui && ui.editingNodeId !== node.id && ui.singleSelectedNodeId === node.id && typeof ui.onResizePointerDown === 'function') {
      // 四条边各一条 10px 厚的透明热区：整条边任意位置都能开始缩放（飞书画板不画中点手柄），
      // 光标按方向给 ns/ew-resize；热区一半在框外，贴边按下去也算。角手柄后画，压在热区上面。
      const edgeThick = 10 * pixel
      const edgeHalf = edgeThick / 2
      const zones = [
        ['n', frameBox.x - edgeHalf, frameBox.y - edgeHalf, frameBox.w + edgeThick, edgeThick],
        ['e', frameBox.x + frameBox.w - edgeHalf, frameBox.y - edgeHalf, edgeThick, frameBox.h + edgeThick],
        ['s', frameBox.x - edgeHalf, frameBox.y + frameBox.h - edgeHalf, frameBox.w + edgeThick, edgeThick],
        ['w', frameBox.x - edgeHalf, frameBox.y - edgeHalf, edgeThick, frameBox.h + edgeThick],
      ]
      for (let z = 0; z < zones.length; z += 1) {
        const zone = zones[z]
        groupChildren.push(
          React.createElement('rect', {
            key: 'edgezone-' + zone[0],
            className: 'drawai-edgezone drawai-edgezone-' + zone[0],
            x: zone[1],
            y: zone[2],
            width: zone[3],
            height: zone[4],
            fill: 'transparent',
            pointerEvents: 'all',
            onPointerDown: (event) => ui.onResizePointerDown(node.id, zone[0], event),
          }),
        )
      }
      // 飞书画板只有 4 个角手柄；边上的缩放靠上面的整条边热区，不再画中点方块。
      const dirs = ['nw', 'ne', 'se', 'sw']
      const half = 4 * pixel
      for (let d = 0; d < dirs.length; d += 1) {
        const dir = dirs[d]
        const hx = dir.indexOf('w') >= 0 ? frameBox.x : frameBox.x + frameBox.w
        const hy = dir.indexOf('n') >= 0 ? frameBox.y : frameBox.y + frameBox.h
        groupChildren.push(
          React.createElement('rect', {
            key: 'rs-' + dir,
            className: 'drawai-handle drawai-rs-' + dir,
            x: hx - half,
            y: hy - half,
            width: 8 * pixel,
            height: 8 * pixel,
            fill: '#ffffff',
            stroke: ACCENT,
            strokeWidth: 1.5 * pixel,
            onPointerDown: (event) => ui.onResizePointerDown(node.id, dir, event),
          }),
        )
      }
    }
    // 标签的画法也在文档里：fontSize / fontColor / whiteSpace。
    // whiteSpace=nowrap 不换行（drawio 的语义就是这个），其余（含缺省）按宽度换行。
    //
    // **正在就地编辑的节点不画标签**：编辑框是透明的（这样才能"输入时看到的就是输完后的样子"），
    // 画出来的标签会从它底下透出来，两层字叠在一起。以前没这问题只是因为那个单行 input
    // 带白底、把标签盖住了 —— 换成透明 textarea 之后必须显式让位。
    const editingHere = ui !== undefined && ui !== null && ui.editingNodeId === node.id
    const tableModel = parseCanvasTable(node)
    if (tableModel && !editingHere) {
      groupChildren.push(...tableNodeSvg(node, geo, tableModel))
    } else if (box.label && !editingHere && !(ui && (motionCore.isShotCardNode(node)||motionCore.isMgStyleNode(node)||motionCore.isAudioNode(node)))) {
      groupChildren.push(...labelElements(node, geo, box.label, mode, 'label-' + i, scene && boxes.length >= 200))
    }
    // 四面引出端点：上下左右各一个，从这里拖到另一个节点 = 连一条边，
    // 并且**记住是从哪一边引出的**（拖出来的线从那一边出来，不会按算法另挑一边）。
    // 位置推在内容框外 20px（屏幕像素），与飞书的浅蓝快捷点同距；边框上只有 4 个角手柄，不会点错。
    if (selected && selectedIds.size === 1 && !ui?.manipulating && !ui?.connectTo && !editingHere && ui && typeof ui.onHandlePointerDown === 'function') {
      const sides = ['n', 'e', 's', 'w']
      const gap = 20 * pixel
      for (let d = 0; d < sides.length; d += 1) {
        const side = sides[d]
        const hx = side === 'e' || side === 'w' ? frameBox.x + (side === 'e' ? frameBox.w + gap : -gap) : frameBox.x + frameBox.w / 2
        const hy = side === 'n' || side === 's' ? frameBox.y + (side === 's' ? frameBox.h + gap : -gap) : frameBox.y + frameBox.h / 2
        const r = 8 * pixel, plus = 3.6 * pixel
        groupChildren.push(
          React.createElement('g', { key: 'link-' + side, className: 'drawai-link-hit', 'data-direction': side,
            onPointerEnter: event => { if (event.pointerType !== 'touch') ui.onNeighborHover?.({ from: node.id, side }) },
            onPointerLeave: () => ui.onNeighborHover?.(null),
            onPointerDown: event => ui.onHandlePointerDown(node.id, side, event) },
          React.createElement('title', null, drawaiT('单击添加相邻图形 · 拖动创建连线')),
          React.createElement('circle', { cx: hx, cy: hy, r: 12 * pixel, fill: 'transparent', cursor: 'crosshair' }),
          React.createElement('circle', {
            className: 'drawai-handle drawai-link', cx: hx, cy: hy, r,
            fill: '#edf4ff', stroke: '#8eb7fb', strokeWidth: pixel,
          }),
          React.createElement('path', { className: 'drawai-link-symbol', d: 'M' + (hx - plus) + ' ' + hy + 'h' + (2 * plus) +
            'M' + hx + ' ' + (hy - plus) + 'v' + (2 * plus), strokeWidth: 1.5 * pixel, strokeLinecap: 'round' })),
        )
      }
    }
    // 拖线时的实时预览：
    //   1) 正交折线 —— 与松手后落盘的走线**同一套路由**（routePreview），所以预览即结果；
    //   2) 收尾小段 —— 从折线终点画到落点，让"线跟着指针"这件事始终可见（折线可能停在
    //      落点侧面/上方，没有这一段会像断掉了）。dashoffset 动画让它有流向感。
    // 曾经这里是一条从起点直连指针的直线：能看出在连线，但看不出会怎么绕，松手瞬间整条跳变。
    if (ui !== undefined && ui !== null && ui.connectFrom === node.id && ui.connectTo !== null && ui.connectTo !== undefined) {
      const preview = ui.connectPreview
      const to = ui.connectTo
      const straight = () => {
        const side = typeof ui.connectSide === 'string' ? ui.connectSide : 'e'
        const gap = 20 * pixel
        const x = side === 'e' || side === 'w' ? frameBox.x + (side === 'e' ? frameBox.w + gap : -gap) : frameBox.x + frameBox.w / 2
        const y = side === 'n' || side === 's' ? frameBox.y + (side === 's' ? frameBox.h + gap : -gap) : frameBox.y + frameBox.h / 2
        return [{ x: x, y: y }, { x: to.x, y: to.y }]
      }
      const pts = preview !== null && preview !== undefined && Array.isArray(preview.points) && preview.points.length >= 2 ? preview.points : straight()
      const d = pathOf(pts, 6)
      if (d.length > 0) {
        groupChildren.push(
          React.createElement('path', {
            key: 'preview',
            className: 'drawai-preview',
            d: d,
            fill: 'none',
            stroke: ACCENT,
            strokeWidth: 2 * pixel,
            strokeDasharray: 6 * pixel + ' ' + 4 * pixel,
          }),
        )
        const anchor = pts[0]
        const end = pts[pts.length - 1]
        // 收尾段接到**指针**而不是折线终点：吸附时折线终点在目标边框上，指针还在边框外的
        // 容差范围里，接指针能让"线头跟着手"保持连续。
        if (Math.abs(end.x - to.x) > 0.5 || Math.abs(end.y - to.y) > 0.5) {
          groupChildren.push(
            React.createElement('line', {
              key: 'preview-tip',
              className: 'drawai-preview-tip',
              x1: end.x,
              y1: end.y,
              x2: to.x,
              y2: to.y,
              stroke: ACCENT,
              strokeWidth: 2 * pixel,
              strokeDasharray: 6 * pixel + ' ' + 6 * pixel,
              markerEnd: arrowMarker(ACCENT),
            }),
          )
        }
        // 起点圆点：让"这条线从这里引出"明确可见（引出端点本身在边框外 16px 处，两者不重合）。
        groupChildren.push(
          React.createElement('circle', {
            key: 'preview-dot',
            className: 'drawai-preview',
            cx: anchor.x,
            cy: anchor.y,
            r: 3.5 * pixel,
            fill: ACCENT,
            stroke: '#ffffff',
            strokeWidth: 1.5 * pixel,
          }),
        )
      }
    }
    // 吸附命中：目标节点本身的提示环（画在该节点自己的 <g> 里，于是天然贴着形状，
    // 也不用关心它在文档里排在前面还是后面）。连线拖拽与改接端点共用这一套。
    // connectHover 是 id 字符串；edgePreview.hot 是对象 —— 两者的取值方式不同，别写混。
    if (
      ui !== undefined &&
      ui !== null &&
      (ui.connectHover === node.id ||
        (ui.edgePreview !== null && ui.edgePreview !== undefined && ui.edgePreview.hot !== null && ui.edgePreview.hot !== undefined && ui.edgePreview.hot.id === node.id))
    ) {
      groupChildren.push(
        React.createElement('rect', {
          key: 'hot-ring',
          className: 'drawai-hot-ring',
          x: geo.x - 6 * pixel,
          y: geo.y - 6 * pixel,
          width: geo.w + 12 * pixel,
          height: geo.h + 12 * pixel,
          rx: 8 * pixel,
          fill: 'none',
          stroke: ACCENT,
          strokeWidth: 2.5 * pixel,
        }),
      )

      // 四个可连接的端点。连线拖到附近时把它们画出来，**选中的那个放大高亮** ——
      // 这样"会接在哪一边"是看得见的判断，而不是算法背地里决定的。
      // 想换一边：把指针往那个端点挪近一点（判定就是距离最近）。
      const anchorSource = ui.connectHover === node.id ? ui.connectPreview : ui.edgePreview
      const activeSide = anchorSource !== null && anchorSource !== undefined && anchorSource.sides !== undefined ? anchorSource.sides.to : null
      const activeSideFallback = anchorSource !== null && anchorSource !== undefined && typeof anchorSource.side === 'string' ? anchorSource.side : null
      const chosenSide = activeSide !== null && activeSide !== undefined ? activeSide : activeSideFallback
      const anchors = anchorSidesOf(geo)
      for (let d = 0; d < SIDES.length; d += 1) {
        const a = anchors[SIDES[d]]
        const on = chosenSide === a.side
        groupChildren.push(
          React.createElement('circle', {
            key: 'anchor-' + a.side,
            className: on ? 'drawai-anchor drawai-anchor-on' : 'drawai-anchor',
            cx: a.x,
            cy: a.y,
            r: (on ? 6 : 4) * pixel,
            fill: on ? ACCENT : '#ffffff',
            stroke: on ? '#ffffff' : ACCENT,
            strokeWidth: 2 * pixel,
          }),
        )
      }
    }
    const el = React.createElement('g', groupProps, groupChildren)
    nodeCache?.set(box, el)
    paintedCells.set(node.id, el)
  }

  // 按 drawOrder 交错排出边与节点（缺省仍是先边后节点）。
  {
    const layer = scene ? [] : children
    const order = scene?.source === doc ? scene.order : drawOrderOf(doc)
    for (const id of order) {
      const el = paintedCells.get(id)
      if (!el) continue
      layer.push(el)
      paintedCells.delete(id)
    }
    for (const el of paintedCells.values()) layer.push(el)
    for (const label of pendingLabels) layer.push(label)
    if (scene) children.push(React.createElement('g', {
      key: 'cells', className: 'drawai-cells', 'data-overview': pixel >= 10 && !ui.editingNodeId ? 'true' : undefined,
      transform: worldOffset ? 'translate(' + worldOffset.x + ' ' + worldOffset.y + ')' : undefined,
    }, layer))
  }

  // 框选矩形 / 放置线条预览：铺在所有元素之上。
  if (controls.length) children.push(React.createElement('g', { key: 'edge-controls', className: 'drawai-edge-controls' }, controls))
  const box = ui === undefined || ui === null ? null : ui.marquee
  if (box !== null && box !== undefined) {
    // 武装线条拖拽：画起→终点预览（与落盘同一套 routeEdgeStyled），不要框选矩形。
    if (typeof box.placeEdge === 'string' && box.placeEdge.length > 0) {
      const lineKind = isEdgeLineKind(box.placeEdge) ? box.placeEdge : 'rounded'
      const style = styleWithLineKind(DEFAULT_EDGE_STYLE, lineKind)
      const fromPt = { x: box.x0, y: box.y0 }
      const toPt = { x: box.x1, y: box.y1 }
      const tempEdge = { style: style, sourcePoint: fromPt, targetPoint: toPt }
      if (lineKind === 'curved') {
        const dx = toPt.x - fromPt.x
        const dy = toPt.y - fromPt.y
        const len = Math.sqrt(dx * dx + dy * dy)
        if (len >= 1) {
          const bow = Math.max(20, Math.round((len * 0.12) / EDGE_GRID) * EDGE_GRID)
          tempEdge.points = [{ x: fromPt.x + dx / 2 - (dy / len) * bow, y: fromPt.y + dy / 2 + (dx / len) * bow }]
        }
      }
      const fromBox = { id: '__place-from', geo: { x: fromPt.x, y: fromPt.y, w: 0, h: 0 } }
      const toBox = { id: '__place-to', geo: { x: toPt.x, y: toPt.y, w: 0, h: 0 } }
      const geometry = buildGeometry(doc)
      let previewPts = routeEdgeStyled(fromBox, toBox, geometry.boxes, geometry.bounds, tempEdge)
      if (previewPts === null || previewPts.length < 2) previewPts = [fromPt, toPt]
      const previewCurved = curvedFromStyle(style)
      const d = pathOf(previewPts, 6, previewCurved)
      if (d.length > 0) {
        children.push(
          React.createElement('path', {
            key: 'place-edge-preview',
            className: 'drawai-preview',
            d: d,
            fill: 'none',
            stroke: ACCENT,
            strokeWidth: 2 * pixel,
            strokeDasharray: 6 * pixel + ' ' + 4 * pixel,
            pointerEvents: 'none',
          }),
        )
      } else {
        children.push(
          React.createElement('line', {
            key: 'place-edge-preview',
            className: 'drawai-preview',
            x1: fromPt.x,
            y1: fromPt.y,
            x2: toPt.x,
            y2: toPt.y,
            stroke: ACCENT,
            strokeWidth: 2 * pixel,
            strokeDasharray: 6 * pixel + ' ' + 4 * pixel,
            pointerEvents: 'none',
          }),
        )
      }
    } else if (box.plan) {
      children.push(placementGhost(box.plan, view, pixel, mode))
    } else {
      const bx = Math.min(box.x0, box.x1)
      const by = Math.min(box.y0, box.y1)
      const bw = Math.abs(box.x1 - box.x0)
      const bh = Math.abs(box.y1 - box.y0)
      children.push(
        React.createElement('rect', {
          key: 'marquee',
          x: bx,
          y: by,
          width: bw,
          height: bh,
          fill: 'rgba(56,107,255,0.12)',
          stroke: ACCENT,
          strokeWidth: 1 * pixel,
          strokeDasharray: 4 * pixel + ' ' + 3 * pixel,
          pointerEvents: 'none',
        }),
      )
    }
  }

  // 对齐辅助线画在**最上面**（drawio 的 guides 也压在单元之上）：拖动时那几条蓝虚线。
  if (ui?.resizing && view) children.push(sizeBadge(ui.resizing, pixel, view))
  if (ui?.guides?.length) appendGuides(children, ui.guides, pixel)
  if (ui?.neighbor) children.push(placementGhost(ui.neighbor, view, pixel, mode, arrowMarker(ACCENT)))
  else if (ui?.placementOverlay) children.push(ui.placementOverlay)

  // 使用与 viewBox 同一帧量到的像素尺寸。100% 会在容器拖动时先拉伸旧视口，
  // ResizeObserver / React 尚未提交更新的那一帧，节点与文字就会被缩放。
  // viewportSize 在函数开头就取过了（覆盖层的 pixel 要用），这里直接用。
  const width = viewportSize && viewportSize.w > 0 ? viewportSize.w : '100%'
  const height = viewportSize && viewportSize.h > 0 ? viewportSize.h : '100%'
  // 宿主的 svg { max-width:100%; height:auto } 不能压缩尚未更新的旧画面。
  const viewportStyle = { display: 'block', flexShrink: 0, background: skin.page }
  if (typeof width === 'number' && typeof height === 'number') {
    Object.assign(viewportStyle, { width, height, maxWidth: 'none', maxHeight: 'none' })
  }
  children.unshift(definitions())
  return React.createElement('svg', { key: 'diagram', ref: svgRef, viewBox: viewBox, width, height, preserveAspectRatio: 'none', style: viewportStyle }, children)
}
