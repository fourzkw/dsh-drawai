// Pure selection copying and ID remapping. The editor owns clipboard lifetime and selection.
const { collectClipboard, clipboardLabelText, pasteInto } = (() => {
  function clipboardLabelText(clip) {
    return (clip.nodes || []).filter(nodeShowsLabel).concat(clip.edges || [], clip.labels || [])
      .map((cell) => typeof cell.label === 'string' ? cell.label : '').filter((label) => label.length > 0).join('\n')
  }

  /** 节点深拷贝（标签/样式都是字符串，几何是数字 —— 浅拷就够，但要显式列出来）。 */
  function cloneClipNode(node) {
    const copy = { id: node.id, label: node.label, style: node.style, x: node.x, y: node.y, w: node.w, h: node.h }
    if (typeof node.labelHtml === 'string') copy.labelHtml = node.labelHtml
    // 图层与自定义数据也要跟着复制 —— 否则"复制到一个新图层"或"复制带数据的节点"会丢东西
    // （数据是 drawio 用户对象上的属性，丢了 drawio 那边就查不到了）。
    if (typeof node.layer === 'string' && node.layer.length > 0) copy.layer = node.layer
    if (node.data !== undefined && node.data !== null) copy.data = copyData(node.data)
    if (Number.isFinite(node.labelOffsetX)) copy.labelOffsetX = node.labelOffsetX
    if (Number.isFinite(node.labelOffsetY)) copy.labelOffsetY = node.labelOffsetY
    return copy
  }

  /** 边深拷贝：折点与两个自由端点都要**各拷一份**，否则粘贴出来的两条边会共享同一组点。 */
  function cloneClipEdge(edge) {
    const copy = { id: edge.id, from: edge.from, to: edge.to }
    if (typeof edge.label === 'string') copy.label = edge.label
    if (typeof edge.labelHtml === 'string') copy.labelHtml = edge.labelHtml
    if (typeof edge.style === 'string') copy.style = edge.style
    if (Array.isArray(edge.points)) copy.points = edge.points.map((p) => ({ x: p.x, y: p.y }))
    if (edge.sourcePoint !== undefined && edge.sourcePoint !== null) copy.sourcePoint = { x: edge.sourcePoint.x, y: edge.sourcePoint.y }
    if (edge.targetPoint !== undefined && edge.targetPoint !== null) copy.targetPoint = { x: edge.targetPoint.x, y: edge.targetPoint.y }
    if (typeof edge.layer === 'string' && edge.layer.length > 0) copy.layer = edge.layer
    if (edge.data !== undefined && edge.data !== null) copy.data = copyData(edge.data)
    if (Number.isFinite(Number(edge.labelX)) && Number.isFinite(Number(edge.labelY))) {
      copy.labelX = Number(edge.labelX)
      copy.labelY = Number(edge.labelY)
      if (Number.isFinite(Number(edge.labelOffsetX))) copy.labelOffsetX = Number(edge.labelOffsetX)
      if (Number.isFinite(Number(edge.labelOffsetY))) copy.labelOffsetY = Number(edge.labelOffsetY)
    }
    return copy
  }

  /**
   * 把选中的东西收进剪贴板。
   *
   * 边只收**两端都在选区内**的那些 —— 只选中一个节点时把它的所有边一起搬走，
   * 粘贴出来的边会指向没被粘贴的节点（悬空），那不是用户想要的。
   *
   * @returns { nodes, edges } 或 null（没选中任何节点）
   */
  function collectClipboard(doc, ids) {
    if (doc === null || doc === undefined || Array.isArray(ids) === false || ids.length === 0) return null
    const picked = {}
    for (let i = 0; i < ids.length; i += 1) picked[ids[i]] = true
    const nodes = []
    for (let i = 0; i < doc.nodes.length; i += 1) if (picked[doc.nodes[i].id] === true) nodes.push(cloneClipNode(doc.nodes[i]))
    if (nodes.length === 0) return null
    const edges = []
    for (let i = 0; i < doc.edges.length; i += 1) {
      const e = doc.edges[i]
      if (picked[e.from] === true && picked[e.to] === true) edges.push(cloneClipEdge(e))
    }
    return { nodes: nodes, edges: edges }
  }

  /** 下一个可用的 `n<数字>` / `e<数字>` 编号（只在文档里已有的 id 上算，不猜别的形式）。 */
  function idCounters(doc) {
    let maxNode = 0
    let maxEdge = 0
    const nre = /^n(\d+)$/
    const ere = /^e(\d+)$/
    for (let i = 0; i < doc.nodes.length; i += 1) {
      const m = nre.exec(String(doc.nodes[i].id))
      if (m !== null && parseInt(m[1], 10) > maxNode) maxNode = parseInt(m[1], 10)
    }
    for (let i = 0; i < doc.edges.length; i += 1) {
      const m = ere.exec(String(doc.edges[i].id))
      if (m !== null && parseInt(m[1], 10) > maxEdge) maxEdge = parseInt(m[1], 10)
    }
    return { node: maxNode, edge: maxEdge }
  }

  /**
   * 粘贴：把剪贴板里的东西拷进文档，整体平移 `offset`，并给每个单元**重新分配 id**。
   *
   * 纯函数（返回新文档与新选中集）—— 剪贴板最容易错的两处（id 撞车、共享折点数组）
   * 都能在命令行里直接断言，不必靠手点。
   */
  function pasteInto(doc, clip, offsetX, offsetY, layer) {
    if (doc === null || doc === undefined || clip === null || clip === undefined) return null
    if (Array.isArray(clip.nodes) === false || clip.nodes.length === 0) return null
    const counters = idCounters(doc)
    const remap = {}
    const nodes = doc.nodes.map((n) => Object.assign({}, n))
    const edges = doc.edges.map(cloneClipEdge)
    const ids = []
    const targetLayer = typeof layer === 'string' && layer.length > 0 ? layer : null
    for (let i = 0; i < clip.nodes.length; i += 1) {
      const src = clip.nodes[i]
      counters.node += 1
      const id = 'n' + counters.node
      remap[String(src.id)] = id
      ids.push(id)
      // 先整份拷（label/style/w/h/data/layer 都在里面），再改写 id 与新位置。
      const copy = Object.assign({}, src, { id: id, x: numberOr(src.x, 0) + offsetX, y: numberOr(src.y, 0) + offsetY })
      // 粘贴进**当前图层**（drawio 也是这个行为）；没设当前层就沿用原件那一层（copy.layer 已经在）。
      if (targetLayer !== null) copy.layer = targetLayer
      nodes.push(copy)
    }
    for (let i = 0; i < clip.edges.length; i += 1) {
      const src = clip.edges[i]
      const from = remap[String(src.from)]
      const to = remap[String(src.to)]
      if (from === undefined || to === undefined) continue
      counters.edge += 1
      const copy = cloneClipEdge(src)
      copy.id = 'e' + counters.edge
      copy.from = from
      copy.to = to
      if (targetLayer !== null) copy.layer = targetLayer
      if (Array.isArray(copy.points)) copy.points = copy.points.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY }))
      if (copy.sourcePoint !== undefined) copy.sourcePoint = { x: copy.sourcePoint.x + offsetX, y: copy.sourcePoint.y + offsetY }
      if (copy.targetPoint !== undefined) copy.targetPoint = { x: copy.targetPoint.x + offsetX, y: copy.targetPoint.y + offsetY }
      edges.push(copy)
      ids.push(copy.id)
    }
    return {
      // 摊开整份文档再覆盖 nodes/edges：labels（只读的独立边标签）、layers（图层表）
      // 与其他文档级字段都原样带上 —— 粘贴一次不该把图层结构弄丢。
      doc: Object.assign({}, doc, { nodes: nodes, edges: edges }),
      ids: ids,
    }
  }

  return { collectClipboard, clipboardLabelText, pasteInto }
})()
