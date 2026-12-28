/** Solve before committing; rendering/hit testing/export only read the stored route. */
function updateDocumentRoutes(before, next, nextBoxes, previousBoxes) {
  return routingEngine.update(before, next, {
    beforeBoxes: previousBoxes || (before ? buildGeometry(before).boxes : []), boxes: nextBoxes || buildGeometry(next).boxes,
  })
}

const automaticPreviewCache = new Map()
function automaticPreview(edge, boxes, existingEdges) {
  const terminals = [edge.from, edge.to].filter(Boolean)
  const peers = (existingEdges || []).filter((item) => item.id !== edge.id && routingModeOf(item) === 'auto' && item.from !== item.to &&
    (terminals.indexOf(item.from) >= 0 || terminals.indexOf(item.to) >= 0))
  const inputs = peers.concat([edge]).sort((a, b) => String(a.id).localeCompare(String(b.id)))
  const key = JSON.stringify([inputs.map((item) => [item.id, item.from, item.to, item.sourcePoint, item.targetPoint, item.style]), boxes.map((box) => [box.id, box.geo])])
  if (automaticPreviewCache.has(key)) return automaticPreviewCache.get(key)
  const routes = routingEngine.solve(inputs, boxes)
  const points = routes[edge.id]
  if (!Array.isArray(points)) return null
  const path = routingCore.storedRoute(Object.assign({}, edge, { points }), boxes)
  if (!routingCore.validRoute(path, edge, boxes)) return null
  Object.defineProperty(path, 'relatedRoutes', { value: routes })
  automaticPreviewCache.set(key, path)
  if (automaticPreviewCache.size > 64) automaticPreviewCache.delete(automaticPreviewCache.keys().next().value)
  return path
}

// ---- 正交折线路由：6 个候选 + 包围盒避让 ----
//
// 单位规则：**路由器自己选出来的坐标一律吸附到半格（EDGE_GRID = 5px）**，而贴着节点边框的
// 那一轴保持精确（不能为了对齐把线从边框上挪开）。于是每条线段所在的线都落在整格或半格上，
// 而不是"某个节点的中心"（56 高的节点中心在 y+28 —— 那正是自动路由线段不在格线上的来源）。
// 用户手摆的折点不碰：那是用户数据，改它就等于擅自重排别人的图。

/** 半格吸附（路由专用别名，读起来更清楚）。 */
function snapFree(value) {
  return snapTo(value, EDGE_GRID)
}

// Free points carry the precise cursor coordinates (Alt), not a node's grid-snapped center.
function routeCenter(position, length) {
  return length === 0 ? position : snapFree(position + length / 2)
}

function orthoH(from, to) {
  const fcy = routeCenter(from.y, from.h)
  const tcy = routeCenter(to.y, to.h)
  const east = to.x + to.w / 2 >= from.x + from.w / 2
  const sx = east ? from.x + from.w : from.x
  const ex = east ? to.x : to.x + to.w
  const midX = snapFree((sx + ex) / 2)
  return [{ x: sx, y: fcy }, { x: midX, y: fcy }, { x: midX, y: tcy }, { x: ex, y: tcy }]
}

function orthoV(from, to) {
  const fcx = routeCenter(from.x, from.w)
  const tcx = routeCenter(to.x, to.w)
  const south = to.y + to.h / 2 >= from.y + from.h / 2
  const sy = south ? from.y + from.h : from.y
  const ey = south ? to.y : to.y + to.h
  const midY = snapFree((sy + ey) / 2)
  return [{ x: fcx, y: sy }, { x: fcx, y: midY }, { x: tcx, y: midY }, { x: tcx, y: ey }]
}

function viaY(from, to, yc) {
  const fcx = routeCenter(from.x, from.w)
  const tcx = routeCenter(to.x, to.w)
  const sy = yc < from.y + from.h / 2 ? from.y : from.y + from.h
  const ty = yc < to.y + to.h / 2 ? to.y : to.y + to.h
  return [{ x: fcx, y: sy }, { x: fcx, y: yc }, { x: tcx, y: yc }, { x: tcx, y: ty }]
}

function viaX(from, to, xc) {
  const fcy = routeCenter(from.y, from.h)
  const tcy = routeCenter(to.y, to.h)
  const sx = xc < from.x + from.w / 2 ? from.x : from.x + from.w
  const tx = xc < to.x + to.w / 2 ? to.x : to.x + to.w
  return [{ x: sx, y: fcy }, { x: xc, y: fcy }, { x: xc, y: tcy }, { x: tx, y: tcy }]
}

function segmentHitsBox(a, b, box, margin) {
  const x1 = Math.min(a.x, b.x)
  const x2 = Math.max(a.x, b.x)
  const y1 = Math.min(a.y, b.y)
  const y2 = Math.max(a.y, b.y)
  return x1 < box.x + box.w + margin && x2 > box.x - margin && y1 < box.y + box.h + margin && y2 > box.y - margin
}

/**
 * 一条候选路径的代价：先比穿模数，再比拐弯数，最后比长度。
 *
 * 加入拐弯数是有原因的：只比长度的话，一条"短但扭三下"的路径会赢过
 * "略长但干净"的路径。draw.io 的观感来自**少拐弯**，不是最短。
 */
function pathCost(points, boxes, skip) {
  let hits = 0
  for (let i = 0; i < points.length - 1; i += 1) {
    for (let k = 0; k < boxes.length; k += 1) {
      const box = boxes[k]
      if (skip[box.id] === true) continue
      if (segmentHitsBox(points[i], points[i + 1], box.geo, 8)) {
        hits += 1
        break
      }
    }
  }
  let length = 0
  let bends = 0
  for (let i = 0; i < points.length - 1; i += 1) {
    length += Math.abs(points[i + 1].x - points[i].x) + Math.abs(points[i + 1].y - points[i].y)
    if (i > 0) {
      const prevHorizontal = Math.abs(points[i].x - points[i - 1].x) > 0.5
      const curHorizontal = Math.abs(points[i + 1].x - points[i].x) > 0.5
      if (prevHorizontal !== curHorizontal) bends += 1
    }
  }
  return { hits: hits, bends: bends, length: length }
}

function pathCostBetter(cost, best) {
  if (cost.hits !== best.hits) return cost.hits < best.hits
  if (cost.bends !== best.bends) return cost.bends < best.bends
  return cost.length < best.length
}

/**
 * 近似平手时允许的长度差（用户单位）。
 *
 * 为什么需要它：代价是 `{hits, bends, length}` 的字典序，而"走上面"和"走下面"两条绕行
 * 候选常常 **hits 与 bends 完全相同、长度只差几像素**。拖动节点时这两条长度每挪一步就
 * 互相反超一次 —— 于是端点每帧都在 n↔s 之间跳（实测：斜向拖 120 步，端点切换 49 次，
 * 用户看到的就是"连线自己在换端点"）。
 *
 * 有了这个容差，落在这个范围内的候选一律按**固定优先级**取（正交 → 上 → 下 → 左 → 右），
 * 于是近似平手的结果是稳定的；只有另一条**明显**更优时才会换。
 */
const ROUTE_LENGTH_SLACK = 24

/** 这条候选是否"不比最优差多少"（同一档 hits / bends，长度差在容差内）。 */
function withinSlack(cost, bestCost) {
  if (cost.hits > bestCost.hits) return false
  if (cost.bends > bestCost.bends) return false
  return cost.length <= bestCost.length + ROUTE_LENGTH_SLACK
}

/**
 * 去掉连续重复点。
 *
 * 刻意**不做共线点消除** —— 折点必须原样留在路径顶点上。
 * 之前的实现会把共线折点吃掉，于是 points[] 和路径顶点对不上，
 * "在第几段插入"只能靠弧长投影去猜，整套折点逻辑就是从这里开始乱的。
 */
function dedupePoints(points) {
  const out = []
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]
    if (p === null || p === undefined || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    const last = out[out.length - 1]
    if (last !== undefined && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5) continue
    out.push({ x: p.x, y: p.y })
  }
  return out
}

/**
 * 两个中心差多少以内就视为"其实对齐"。
 *
 * 取 4（不到半个网格）：节点宽 130~300px，没有人会把两个节点"故意"对齐到 4px 精度的错位上；
 * 反过来，差 1~3px 在前端就是**看得见的斜台阶**。实测 demo 里 doc/fs 差 1.5、fs/check 差 3.5，
 * 都是自动布局取整留下的零头，两种都得并掉。
 */
const AXIS_EPS = 4

/**
 * 把两个盒子的**中心**对齐：当它们差得极小时视为同一个值。
 *
 * 为什么必须在**路由之前**做，而不是事后清理折线：
 * 竖直连接（orthoV）在"起点中心 x"和"终点中心 x"之间会**主动**走一步台阶 ——
 * doc 中心 153、fs 中心 151.5 时它生成
 * `(153,476) (153,528) (151.5,528) (151.5,580)`：视觉上是一条竖线，实际是两条错开 1.5px 的线段，
 * 于是各自长出一个段把手，叠起来看就是「一条线段上有两个点」。
 *
 * 事后清理是错的方向：把 (151.5,528) 并到 (153,528) 会凭空造出一条"水平线"，
 * 再被共线消除吃掉，路径就断成半截（试过，e5 会退化成从 y=528 起的 2 点线）。
 * 在**输入端**统一中心值，台阶根本不会产生，后续所有几何推理都还按原来的精确比较走。
 *
 * 容差取 2px：比它大就是有意为之的错位，不该吞掉。
 */
function snapNearAxis(fromGeo, toGeo) {
  if (!fromGeo.w || !toGeo.w) return { from: fromGeo, to: toGeo }
  const dx = Math.abs(fromGeo.x + fromGeo.w / 2 - (toGeo.x + toGeo.w / 2))
  const dy = Math.abs(fromGeo.y + fromGeo.h / 2 - (toGeo.y + toGeo.h / 2))
  if (dx >= AXIS_EPS || dx === 0) return { from: fromGeo, to: toGeo }
  // 用较长那个节点的中心当基准：它更可能是"作者本意"的位置，短的那个挪过去不容易看出来。
  const anchor = fromGeo.w >= toGeo.w ? fromGeo.x + fromGeo.w / 2 : toGeo.x + toGeo.w / 2
  return {
    from: { x: anchor - fromGeo.w / 2, y: fromGeo.y, w: fromGeo.w, h: fromGeo.h },
    to: { x: anchor - toGeo.w / 2, y: toGeo.y, w: toGeo.w, h: toGeo.h },
  }
}

/**
 * 消除折线里"一两像素的台阶"。
 *
 * 判据：相邻两点**严格**垂直（x 相等）却又有 <2px 的 y 差（或反之）——
 * 那种 ±90° 折返不可能是人有意的弯，只可能是两个节点中心差了 1.5px 带出来的。
 *
 * `preserve` 里的点一律不动：端点和用户折点是**人的意图**，宁可留一点错位也不能改。
 * 只收拾夹在它们中间的那些中间顶点。参考点用"上一次输出的点 + 两个位置之后的点"，
 * 因为被跳过的点可能还会被后面的判断修剪（simplifyCollinear 会再收一次）。
 */
/**
 * 这个点是不是"人的意图"（首尾端点或用户折点），收尾时一律不许动/不许消。
 *
 * 按**坐标**比而不是按对象身份：路由过程中会给折点生成新的点对象
 * （connectOrtho 推的是 `{x: b.x, y: b.y}`），身份比较会全部落空。
 */
function isPreservedPoint(point, preserve) {
  if (preserve === undefined || preserve === null || point === undefined || point === null) return false
  const list = preserve instanceof Set ? [...preserve] : preserve
  for (let i = 0; i < list.length; i += 1) {
    const p = list[i]
    if (p !== null && p !== undefined && Math.abs(p.x - point.x) < 0.5 && Math.abs(p.y - point.y) < 0.5) return true
  }
  return false
}

function snapNearAxisInPath(points, preserve) {
  const out = []
  for (let i = 0; i < points.length; i += 1) {
    const p = { x: points[i].x, y: points[i].y }
    const locked = i === 0 || i === points.length - 1 || isPreservedPoint(points[i], preserve)
    if (!locked && i >= 1) {
      const prev = out[out.length - 1]
      const next = points[i + 1]
      if (prev !== undefined && next !== undefined) {
        const toPrevX = Math.abs(prev.x - p.x)
        const toPrevY = Math.abs(prev.y - p.y)
        const toNextX = Math.abs(next.x - points[i].x)
        const toNextY = Math.abs(next.y - points[i].y)
        // 出入这点的两段几乎同向，且这一小段几乎是纯垂直/纯水平 → 把横/纵坐标对齐过去。
        if (toNextY < 0.5 && toPrevX < AXIS_EPS && toPrevY > 0.5) p.x = prev.x
        else if (toNextX < 0.5 && toPrevY < AXIS_EPS && toPrevX > 0.5) p.y = prev.y
      }
    }
    out.push(p)
  }
  return out
}

/**
 * 去掉共线冗余顶点（**保首尾**）。
 *
 * **只能用在自动路径上** —— 手动路径里的折点必须原样保留，
 * 消除它们会让 points[] 与路径顶点失去一一对应。
 *
 * 这个函数写过两版都是错的，记在这里免得再踩：
 *  - 用 `points[i+1]` 当 next：连续三个共线点时会因下标错位漏掉一个，路径上多出一段；
 *  - 从后往前扫、用 `out` 里最后两个当邻居：**首点永远凑不齐两个邻居，于是被判成共线删掉** ——
 *    表现是 l 型或 z 型路径整段少掉一截（起笔点凭空移到中间）。
 *
 * 现在的写法：先反复删"正好夹在两邻居中间"的点（这个判据只看输入、不受删除影响），
 * 再跑一次栈式清理处理级联。首尾由 i>0 / i<len-1 明确排除。
 *
 * `preserve`（用户折点）**一个都不许消**：折点会让路径"折出去又折回来"，
 * 三个点落在同一条线上，消掉中间那个等于把用户摆的那个来回整个吃掉 ——
 * 实测踩过：自环里摆一个折点，路径直接少一段，看起来像没生效。
 */
function simplifyCollinear(points) {
  /** 中间那个点能不能消：共线**且夹在两邻居之间**。
   *
   * "夹在中间"这一条是关键：折出去再折回来的那个点同样共线，但它在两邻居之外，
   * 消掉它就等于把用户摆的那个来回整段吃掉（实测：自环里摆折点，路径直接少一段）。
   * 反过来，真的落在直线中间的点必须消 —— 留着它会在同一条线上挂两个段把手；
   * 而"这条线经过用户折点"这件事并没有丢：折点仍然落在那一段**里面**。
   * （用户折点若被消，只可能是这种情况；消掉折返尖点的那一关由 removeRetraces 把关，
   * 那里对用户折点有名单保护。） */
  const isRemovable = (prev, current, next) => {
    if (prev === undefined || next === undefined) return false
    const sameX = Math.abs(prev.x - current.x) < 0.5 && Math.abs(current.x - next.x) < 0.5
    const sameY = Math.abs(prev.y - current.y) < 0.5 && Math.abs(current.y - next.y) < 0.5
    if (sameX && (current.y - prev.y) * (current.y - next.y) <= 0) return true
    if (sameY && (current.x - prev.x) * (current.x - next.x) <= 0) return true
    return false
  }
  let cur = points
  for (;;) {
    const kept = []
    for (let i = 0; i < cur.length; i += 1) {
      if (i > 0 && i < cur.length - 1 && isRemovable(cur[i - 1], cur[i], cur[i + 1])) continue
      kept.push(cur[i])
    }
    if (kept.length === cur.length) break
    cur = kept
  }
  const out = []
  for (let i = 0; i < cur.length; i += 1) {
    const current = cur[i]
    if (i > 0 && i < cur.length - 1 && isRemovable(out[out.length - 1], current, cur[i + 1])) continue
    out.push(current)
  }
  return out
}

/** 三点共线、且**方向在中间那一点掉头**（两侧方向相反）= 折返的发夹尖。
 *
 * 和 `simplifyCollinear` 的判据正好互补：那里消的是"夹在两邻居之间"的多余点，
 * 这里处理的是"伸到两邻居之外"的那个尖 —— 路径先走出去、再原路描回来。 */
function isFoldApex(a, b, c) {
  const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5
  if (sameX) return (b.y - a.y) * (c.y - b.y) < 0
  const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5
  if (sameY) return (b.x - a.x) * (c.x - b.x) < 0
  return false
}

/**
 * 消掉路径里的**折返段**（先折出去、再原路描回来，也就是头发夹形状）。
 *
 * 起因是真机截图：把右侧节点从右往左拖，右下角那条线变成"出去 44px 再原路回来"——
 * 同一个 y 上两段重合，`pathOf` 还会在尖点处画出一个 6px 的小鼓包，
 * 用户看到的就是"本来只有一条线段，现在画了两条"。
 *
 * 为什么该消：折返段在**可见像素上是零信息**（回程完全压在去程上，同色同宽看不出来），
 * 它带来的只有两样东西 —— 重合的线段和那个小鼓包。消法是丢掉尖点本身：
 * `a → b → c`（b 是尖点）等价于 `a → c`，去程伸出去的那一截随之不见。
 *
 * 尖点若是**人摆的折点**就绝不动（`preserve`）——那和"折点原样成为路径顶点"的约定冲突，
 * 会连带把 points[] 与路径顶点的一一对应关系弄丢（段把手会找不到折点、拖不动）。
 * 路由器自己加的桩点/拐点不在 preserve 里，正是这里要收拾的对象。
 */
function removeRetraces(points, preserve) {
  let cur = points
  for (;;) {
    const out = []
    let changed = false
    for (let i = 0; i < cur.length; i += 1) {
      const point = cur[i]
      const prev = out[out.length - 1]
      const next = cur[i + 1]
      if (prev !== undefined && next !== undefined && isFoldApex(prev, point, next) && !isPreservedPoint(point, preserve)) {
        changed = true
        continue
      }
      // 丢掉尖点后可能出现重复点（例如 a=(0,0) b=(10,0) c=(0,0)）：顺手去重。
      if (prev !== undefined && Math.abs(prev.x - point.x) < 0.5 && Math.abs(prev.y - point.y) < 0.5) continue
      out.push(point)
    }
    if (!changed) return out
    cur = out
  }
}

/**
 * 两条路径在**几何上**是否一致。
 *
 * 必须先消掉共线冗余再比 —— 这是"一条线段上挂了两个把手"的直接原因：
 * 少一个共线顶点时顶点数不同，逐点比较就判成"路径变了"，
 * 于是那个共线折点被当成有用的东西留下来，一条直线永远被切成两段。
 * 几何上它们本来就是同一条线。
 */
function samePath(a, b) {
  if (a === null || b === null) return false
  const sa = simplifyCollinear(a)
  const sb = simplifyCollinear(b)
  if (sa.length !== sb.length) return false
  for (let i = 0; i < sa.length; i += 1) {
    if (Math.abs(sa[i].x - sb[i].x) > 0.5 || Math.abs(sa[i].y - sb[i].y) > 0.5) return false
  }
  return true
}

/**
 * 回收"删掉也不改变路径"的折点。
 *
 * 拖动线段时会把该段两端就地钉成折点（那是让段可移动的手段），
 * 但这些内部记录会越积越多 —— 每多一个就多切出一段、多一个段把手。
 * 这里逐个试删：删完路径不变就丢掉。于是界面上永远只看到必要的段。
 *
 * 判定用"重新路由后逐点比对"，而不是去推理拐角规则 —— 规则会变，比对不会骗人。
 */
function prunePoints(doc, edge, geometry) {
  const points = Array.isArray(edge.points) ? edge.points : null
  if (points === null || points.length === 0) return null
  const geometryForEdges = geometry || buildGeometry(doc)
  const before = edgeRoutePoints(doc, edge, null, geometryForEdges)
  if (before === null) return null
  let current = points.slice()
  for (let i = 0; i < points.length; i += 1) {
    if (current.indexOf(points[i]) < 0) continue
    const trial = current.filter((p) => p !== points[i])
    const after = edgeRoutePoints(doc, Object.assign({}, edge, { points: trial }), null, geometryForEdges)
    if (samePath(before, after)) current = trial
  }
  return current
}

/**
 * 形状边框上朝向 target 的落点，连同它落在哪条边（n/s/e/w）。
 *
 * 侧的选择按 |dx| 与 |dy| 比大小；落点**原则上仍取该侧中点**（v1 的行为，别顺手改）——
 * 但有一个例外：当 target 几乎正对该侧中点（偏差 ≤ AXIS_EPS，不到半个网格）时，把落点
 * **投影**过去。
 *
 * 为什么要这个例外：真机报过"两条线段差一像素、合不成一条"。用户拖出的折点在 x=244，
 * 而侧中点算出来是 x=245，于是最后一跳凭空多出 `244→245` 的 1px 横跳，竖线上就出现一个小台阶。
 * 自动分支有中心对齐（snapNearAxis）兜着，手动分支里折点是**用户数据不许动**，这 1px 便一直留着。
 * 偏差大时不投影：那种情况下"接在侧中点"是 v1 有意的几何，改了会连带挪动几十像素。
 */
function borderPointToward(geo, target) {
  if (!geo.w && !geo.h) {
    const dx = target.x - geo.x, dy = target.y - geo.y
    const side = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'e' : 'w') : (dy >= 0 ? 's' : 'n')
    return { x: geo.x, y: geo.y, side }
  }
  const cx = geo.x + geo.w / 2
  const cy = geo.y + geo.h / 2
  const dx = target.x - cx
  const dy = target.y - cy
  if (Math.abs(dx) >= Math.abs(dy)) {
    // 贴边那一轴（x）保持精确；垂直方向默认取侧中点，但**吸附到半格** ——
    // 否则线段会落在"节点中心"这种非格线坐标上（56 高的节点中心 = y+28）。
    const y = Math.abs(target.y - cy) <= AXIS_EPS ? target.y : snapFree(cy)
    if (dx >= 0) return { x: geo.x + geo.w, y: y, side: 'e' }
    return { x: geo.x, y: y, side: 'w' }
  }
  const x = Math.abs(target.x - cx) <= AXIS_EPS ? target.x : snapFree(cx)
  if (dy >= 0) return { x: x, y: geo.y + geo.h, side: 's' }
  return { x: x, y: geo.y, side: 'n' }
}

/**
 * 从 a 直角走到 b，把需要的新顶点推进 points，返回抵达 b 后所在的轴。
 * `axis` 是"进来时的方向"：上一段是横的就先横后竖，是竖的就先竖后横。
 *
 * 两条 L 的曼哈顿长度永远是同一个数（|dx|+|dy|），差别只在**先走哪一轴**，
 * 而这一顺序决定了会不会出现"原路折返"—— 见下面的判据。
 *
 * `next`（可选）是**这一步之后还要去的点**：用来看出另一头的折返。不传就少一条判据。
 */
function connectOrtho(points, a, b, axis, next) {
  const sameX = Math.abs(a.x - b.x) < 0.5
  const sameY = Math.abs(a.y - b.y) < 0.5
  if (sameX && sameY) return axis
  if (sameX) {
    points.push({ x: b.x, y: b.y })
    return 'v'
  }
  if (sameY) {
    points.push({ x: b.x, y: b.y })
    return 'h'
  }
  // 两条 L 都能连到 b，取**短的那条**。
  //
  // 这里原本是"上一段是横的就先横后竖"，即无条件沿用 axis。它会画出这种线：
  // 起点在 (246,433)、目标折点在 (153,366) 时先往右跑到 x=466 再折回左边 ——
  // 视觉上就是"绕出去一大圈再回来"，而不是最简洁路径。
  //
  // 判据：**先走跨度更大的那一轴**。
  //
  // 两条 L 的曼哈顿总长完全一样（走的是同样的 dx、dy），差别只在于拐点落在哪个角：
  //   · 先横后竖 → 拐点 (b.x, a.y)，与 a 同高、与 b 同列；
  //   · 先竖后横 → 拐点 (a.x, b.y)。
  // 取"同高"那个（先横）等价于让**较长的那一段先走完**，于是短的那一段最后走，
  // 路径不会在拐点处先出去再折回来。反过来先走短的那一轴，就会多一个来回 ——
  // 实测：起点 (60,433)、折点 (100,460) 时先竖（27px）会让路径从 595 涨到 649，
  // 因为那 27px 走到 y=460 后，下一段又得往北回到 y=178。
  //
  // 这里相等时取"先横"，即 `<=`：平手时两种拐点对称，任选一个总长一样，
  // 但 x 方向先走完更符合"从西侧出来"的直觉（且与旧的 axis 行为在多数情况下一致）。
  const dx = b.x - a.x
  const dy = b.y - a.y
  const defaultH = Math.abs(dx) <= Math.abs(dy)

  // 但"先走长的那一轴"只知道 dx/dy 谁大，两点它都看不见：**我们从哪儿来**、**接下来去哪**。
  // 于是它会挑出一条原路折返的 L —— 出去再回来，画面上就是两段重合的线（真机报过两次）。
  // 两条 L 一样长，所以这里按"哪条的**重合段最短**"挑，完全平手才用上面的默认判据：
  const last = points.length > 0 ? points[points.length - 1] : null
  const before = points.length > 1 ? points[points.length - 2] : null
  const atLast = last !== null && Math.abs(last.x - a.x) < 0.5 && Math.abs(last.y - a.y) < 0.5
  const inHorizontal = atLast && before !== null && Math.abs(before.y - a.y) < 0.5 && Math.abs(before.x - a.x) > 0.5
  const inVertical = atLast && before !== null && Math.abs(before.x - a.x) < 0.5 && Math.abs(before.y - a.y) > 0.5

  /** 第一步压着**上一段**走回去的长度（先横先竖决定第一步走哪一轴）。 */
  const firstOverlap = (horizontalFirst) => {
    if (inHorizontal && horizontalFirst === true && dx * (a.x - before.x) < 0) {
      return Math.min(Math.abs(dx), Math.abs(a.x - before.x))
    }
    if (inVertical && horizontalFirst === false && dy * (a.y - before.y) < 0) {
      return Math.min(Math.abs(dy), Math.abs(a.y - before.y))
    }
    return 0
  }
  /** 到站方向被**下一段**立刻顶回来的长度：先横后竖时到站是竖的，先竖后横时到站是横的。
   *  只有下一段是"直的"（同轴）时才必然折返 —— 不直的时候下一段自己会按 firstOverlap 避开。 */
  const arrivalOverlap = (horizontalFirst) => {
    if (next === null || next === undefined) return 0
    const departH = Math.abs(next.y - b.y) < 0.5 && Math.abs(next.x - b.x) > 0.5
    const departV = Math.abs(next.x - b.x) < 0.5 && Math.abs(next.y - b.y) > 0.5
    if (horizontalFirst === true && departV && (next.y - b.y) * dy < 0) {
      return Math.min(Math.abs(dy), Math.abs(next.y - b.y))
    }
    if (horizontalFirst === false && departH && (next.x - b.x) * dx < 0) {
      return Math.min(Math.abs(dx), Math.abs(next.x - b.x))
    }
    return 0
  }
  // 用**长度**而不是"有没有"：两边都躲不开时，重合 24px 总好过 44px
  // （真机那条正是如此：44px 的重合压在**用户折点**上，removeRetraces 不许动它，
  //   而 24px 那条压在目标侧桩点上，顺手就被消干净了）。
  const overlapOf = (horizontalFirst) => firstOverlap(horizontalFirst) + arrivalOverlap(horizontalFirst)
  const useHorizontalFirst = overlapOf(!defaultH) < overlapOf(defaultH) ? !defaultH : defaultH
  if (useHorizontalFirst) {
    points.push({ x: b.x, y: a.y })
    points.push({ x: b.x, y: b.y })
    return 'v'
  }
  points.push({ x: a.x, y: b.y })
  points.push({ x: b.x, y: b.y })
  return 'h'
}

/** 形状中心指向 target 的主轴 —— 决定连线第一段先横还是先竖。 */
function axisToward(geo, target) {
  const cx = geo.x + geo.w / 2
  const cy = geo.y + geo.h / 2
  return Math.abs(target.x - cx) >= Math.abs(target.y - cy) ? 'h' : 'v'
}

/**
 * 从某一侧引出连线时，先在那一侧外面放一个折点。
 *
 * 这是"从哪边出来"的**几何表达**：桩点位于那一侧的正外方，borderPointToward 就会选中那条边。
 *
 * v1 把桩点直接写进 edge.points（于是"端点约束"和"折点"混成了一锅，AI 一重排就散架）；
 * v1.1 起端点约束存在 style 的 `exitX/exitY`、`entryX/entryY` 里，桩点只活在路由内部。
 */
function stubPointFor(geo, side, jetty) {
  // 长度取文档里的 `jettySize`（drawio 的键），没写就用缺省 24px。
  const inset = Number.isFinite(jetty) && jetty > 0 ? jetty : 24
  // 垂直方向吸附到半格：桩点是路由的必经点，它决定首/末段所在的那条线。
  const cx = snapFree(geo.x + geo.w / 2)
  const cy = snapFree(geo.y + geo.h / 2)
  if (side === 'n') return { x: cx, y: geo.y - inset }
  if (side === 's') return { x: cx, y: geo.y + geo.h + inset }
  if (side === 'w') return { x: geo.x - inset, y: cy }
  return { x: geo.x + geo.w + inset, y: cy }
}

/**
 * 从一条边的 style 串读出两端约束与桩点长度。
 *
 * 「从哪一侧进出」在 v1.1 起就是文档里的 `exitX/exitY`（源端）与 `entryX/entryY`（目标端）——
 * 不再是把一个贴在边框外的桩点混进 edge.points（v1 的老办法）。缺省样式 = 两端都不钉。
 */
function sidesFromStyle(style) {
  const text = typeof style === 'string' ? style : DEFAULT_EDGE_STYLE
  return {
    source: sideFromStyle(text, 'source'),
    target: sideFromStyle(text, 'target'),
    jetty: jettyFromStyle(text, undefined),
  }
}

/** 某一端在文档里钉住的侧（没有约束返回 null = 由路由器自己挑）。 */
function pinnedSideOf(edge, end) {
  return sideFromStyle(typeof edge.style === 'string' ? edge.style : DEFAULT_EDGE_STYLE, end)
}

/**
 * 把「两端约束 + 用户折点」拼成 routeThroughWaypoints 的必经点链。
 *
 * 顺序就是边的真实方向（fromBox → toBox）：源端桩点、用户折点、目标端桩点。
 * **预览与落盘都走这一个函数** —— 于是"看到接哪边"和"存下来接哪边"是同一件事，
 * 不会出现"松手瞬间整条线跳掉"。
 */
function chainForRoute(fromBox, toBox, waypoints, sides) {
  const chain = []
  const source = sides === undefined || sides === null ? null : sides.source
  const target = sides === undefined || sides === null ? null : sides.target
  const jetty = sides === undefined || sides === null ? null : sides.jetty
  if (typeof source === 'string' && source.length > 0) chain.push(stubPointFor(fromBox.geo, source, jetty))
  if (Array.isArray(waypoints)) {
    for (let i = 0; i < waypoints.length; i += 1) chain.push({ x: waypoints[i].x, y: waypoints[i].y })
  }
  if (typeof target === 'string' && target.length > 0) chain.push(stubPointFor(toBox.geo, target, jetty))
  return chain
}

/**
 * 手动路径：必须逐个经过用户摆下的折点。
 *
 * 三条约定，这套折点逻辑之所以不再乱就靠它们：
 *
 *  1. **折点原样成为路径顶点，绝不被消除。** 于是 points[i] ↔ 路径顶点一一对应，
 *     "在第几段插入"可以精确算出，不需要弧长近似。
 *
 *  2. **拐弯方向跟着行进方向走，不是隔一段翻一次。** 之前用 horizontalFirst = !horizontalFirst
 *     交替，拖动一个折点会让整条线忽然翻面 —— 那正是"混乱"的来源。
 *     现在：上一段是横的 → 先横后竖；上一段是竖的 → 先竖后横。形状连续变化。
 *
 *  3. **进出形状的最后一段垂直于落点所在的边**（从左边进就横着进）。
 *     否则线会贴着边框斜切进去，看起来像画错了。
 */
/** 修复手动路径的一跳：保留两端必经点，在节点边界外的正交网格上寻路。
 * 正常的 L 形不进此分支；方向作为状态，禁止原路折返，代价先比转弯再比长度。 */
function avoidOrthogonalLeg(a, b, boxes, before, next, sourceSide, targetSide) {
  const obstacles = Array.isArray(boxes) ? boxes : []
  const xs = new Set([a.x, b.x, a.x - EDGE_GRID, a.x + EDGE_GRID, b.x - EDGE_GRID, b.x + EDGE_GRID])
  const ys = new Set([a.y, b.y, a.y - EDGE_GRID, a.y + EDGE_GRID, b.y - EDGE_GRID, b.y + EDGE_GRID])
  for (const box of obstacles) {
    xs.add(Math.floor((box.geo.x - 8) / EDGE_GRID) * EDGE_GRID)
    xs.add(Math.ceil((box.geo.x + box.geo.w + 8) / EDGE_GRID) * EDGE_GRID)
    ys.add(Math.floor((box.geo.y - 8) / EDGE_GRID) * EDGE_GRID)
    ys.add(Math.ceil((box.geo.y + box.geo.h + 8) / EDGE_GRID) * EDGE_GRID)
  }
  const xx = [...xs].sort((x, y) => x - y)
  const yy = [...ys].sort((x, y) => x - y)
  const width = xx.length
  const pointAt = (v) => ({ x: xx[v % width], y: yy[Math.floor(v / width)] })
  // e/s/w/n；相反方向差 2。
  const direction = (p, q) => p.x === q.x ? (q.y > p.y ? 1 : 3) : (q.x > p.x ? 0 : 2)
  const sideDirection = { e: 0, s: 1, w: 2, n: 3 }
  const start = yy.indexOf(a.y) * width + xx.indexOf(a.x)
  const goal = yy.indexOf(b.y) * width + xx.indexOf(b.x)
  const incoming = before === null ? 4 : direction(before, a)
  const outgoing = next !== null && (next.x === b.x || next.y === b.y) && (next.x !== b.x || next.y !== b.y) ? direction(b, next) : 4
  const costs = new Map()
  const parents = new Map()
  const heap = []
  const better = (x, y) => x.bends < y.bends || (x.bends === y.bends && x.length < y.length)
  const push = (item) => {
    heap.push(item)
    let i = heap.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!better(item, heap[parent])) break
      heap[i] = heap[parent]
      i = parent
    }
    heap[i] = item
  }
  const pop = () => {
    const first = heap[0]
    const last = heap.pop()
    if (heap.length > 0) {
      let i = 0
      while (i * 2 + 1 < heap.length) {
        let child = i * 2 + 1
        if (child + 1 < heap.length && better(heap[child + 1], heap[child])) child += 1
        if (!better(heap[child], last)) break
        heap[i] = heap[child]
        i = child
      }
      heap[i] = last
    }
    return first
  }
  const initial = { key: start * 5 + incoming, bends: 0, length: 0 }
  costs.set(initial.key, initial)
  push(initial)
  const blocked = new Map()
  while (heap.length > 0) {
    const cur = pop()
    if (costs.get(cur.key) !== cur) continue
    const v = Math.floor(cur.key / 5)
    const dir = cur.key % 5
    if (v === goal) {
      const path = []
      let key = cur.key
      while (key !== undefined) {
        path.push(pointAt(Math.floor(key / 5)))
        key = parents.get(key)
      }
      return simplifyCollinear(path.reverse())
    }
    const x = v % width
    const y = Math.floor(v / width)
    const neighbors = [x + 1 < width ? v + 1 : -1, y + 1 < yy.length ? v + width : -1, x > 0 ? v - 1 : -1, y > 0 ? v - width : -1]
    const p = pointAt(v)
    for (let d = 0; d < 4; d += 1) {
      const nv = neighbors[d]
      if (nv < 0 || (dir < 4 && (dir + 2) % 4 === d)) continue
      if (v === start && sourceSide && d !== sideDirection[sourceSide]) continue
      if (nv === goal && targetSide && d !== (sideDirection[targetSide] + 2) % 4) continue
      if (nv === goal && outgoing < 4 && (d + 2) % 4 === outgoing) continue
      const q = pointAt(nv)
      const edgeKey = Math.min(v, nv) + ':' + Math.max(v, nv)
      if (!blocked.has(edgeKey)) blocked.set(edgeKey, obstacles.some((box) => segmentHitsBox(p, q, box.geo, 0)))
      if (blocked.get(edgeKey)) continue
      const candidate = { key: nv * 5 + d, bends: cur.bends + (dir < 4 && dir !== d ? 1 : 0), length: cur.length + Math.abs(q.x - p.x) + Math.abs(q.y - p.y) }
      const known = costs.get(candidate.key)
      if (known !== undefined && !better(candidate, known)) continue
      costs.set(candidate.key, candidate)
      parents.set(candidate.key, cur.key)
      push(candidate)
    }
  }
  // 节点互相覆盖、必经点不可达时保留原路径，不能让连线消失。
  return null
}

function routeThroughWaypoints(fromBox, toBox, waypoints, obstacleBoxes, userWaypoints, preserveUserPoints) {
  // 折点可能落在某个节点**内部**（用户拖到节点上、或节点移动后把它吞进去了）。
  // 照直连过去线就穿进节点里，所以先推到外面 —— 只改路由用的副本，不动用户数据。
  const safe = []
  for (let i = 0; i < waypoints.length; i += 1) {
    const toward = i + 1 < waypoints.length ? waypoints[i + 1] : { x: toBox.geo.x + toBox.geo.w / 2, y: toBox.geo.y + toBox.geo.h / 2 }
    const isUser = preserveUserPoints === true && isPreservedPoint(waypoints[i], userWaypoints)
    const holder = isUser ? null : boxContaining(obstacleBoxes, waypoints[i], null)
    safe.push(holder === null ? waypoints[i] : pushOutOfBox(waypoints[i], holder.geo, toward))
  }

  /** 从起点出发，依次穿过折点、进入目标——返回折线。 */
  function build(start) {
    const pts = [{ x: start.x, y: start.y }]
    let axis = axisToward(fromBox.geo, safe[0])
    let prev = start
    // 最后的落点先算出来（它只取决于最后一个折点）：它也是最后一个折点的"下一站"，
    // 传给 connectOrtho 用于判断"到站方向会不会被下一段顶回来"。
    const end = borderPointToward(toBox.geo, safe[safe.length - 1])
    const append = (target, next, sourceSide, targetSide) => {
      const offset = pts.length - 1
      const before = offset > 0 ? pts[offset - 1] : null
      axis = connectOrtho(pts, prev, target, axis, next)
      const leg = pts.slice(offset)
      const test = (before === null ? [] : [before]).concat(leg, next === null ? [] : [next])
      const hits = leg.some((p, i) => i > 0 && Array.isArray(obstacleBoxes) && obstacleBoxes.some((box) => segmentHitsBox(leg[i - 1], p, box.geo, 0)))
      const fold = test.some((p, i) => i > 1 && isFoldApex(test[i - 2], test[i - 1], p))
      const wrongSide = leg.length > 1 && ((sourceSide && !leavesSide(leg[0], leg[1], sourceSide)) || (targetSide && !leavesSide(leg[leg.length - 1], leg[leg.length - 2], targetSide)))
      if (Array.isArray(obstacleBoxes) && leg.length > 1 && (hits || fold || wrongSide)) {
        const repaired = avoidOrthogonalLeg(prev, target, obstacleBoxes, before, next, sourceSide, targetSide)
        if (repaired !== null) pts.splice(offset + 1, pts.length - offset - 1, ...repaired.slice(1))
      }
      prev = target
    }
    for (let i = 0; i < safe.length; i += 1) {
      const next = i + 1 < safe.length ? safe[i + 1] : end
      const atEnd = i === safe.length - 1 && Math.abs(safe[i].x - end.x) < 0.5 && Math.abs(safe[i].y - end.y) < 0.5
      append(safe[i], next, pts.length === 1 ? start.side : null, atEnd ? end.side : null)
    }
    // 落点在左右边 → 最后一段要横着进 → 先竖后横，所以传 'v'；上下边反之。
    const approach = end.side === 'e' || end.side === 'w' ? 'v' : 'h'
    axis = approach
    append(end, null, pts.length === 1 ? start.side : null, end.side)
    return pts
  }

  const start = borderPointToward(fromBox.geo, safe[0])
  // `keep` 只装**人摆的折点**（不含路由器加的桩点）：折返的发夹尖要能消，
  // 但尖点若是用户折点就必须留着 —— 见 removeRetraces 的注释。
  const keep = Array.isArray(userWaypoints) ? keepOf(safe, userWaypoints) : safe
  return finalizePath(build(start), safe, keep)
}

/** 从节点侧面沿外法线离开，禁止贴边走或反向穿进节点。 */
function leavesSide(a, b, side) {
  if (side === 'e') return Math.abs(a.y - b.y) < 0.5 && b.x > a.x
  if (side === 'w') return Math.abs(a.y - b.y) < 0.5 && b.x < a.x
  if (side === 's') return Math.abs(a.x - b.x) < 0.5 && b.y > a.y
  return Math.abs(a.x - b.x) < 0.5 && b.y < a.y
}

/** 从 safe（已推出的折点序列，含桩点）里挑出"对应人摆的那些点"。
 *
 * 按**坐标**配对而不是按下标：桩点与折点在 chain 里混在一起，下标要另算一遍首尾桩点个数，
 * 而坐标配对在 chainForRoute 把用户折点原样搬进 chain 之后是精确的。 */
function keepOf(safe, userWaypoints) {
  const keep = []
  for (let i = 0; i < safe.length; i += 1) {
    for (let j = 0; j < userWaypoints.length; j += 1) {
      if (Math.abs(safe[i].x - userWaypoints[j].x) < 0.5 && Math.abs(safe[i].y - userWaypoints[j].y) < 0.5) {
        keep.push(safe[i])
        break
      }
    }
  }
  return keep
}

/**
 * 收尾：保折点与两端落点、消 1.5px 台阶、消折返、去共线冗余。
 *
 * `snapWaypoints`（含引出桩点）只用于**防吸附**：桩点是路由的必经点，不该被对齐挪走。
 * `keepPoints` 是**折返消不掉**的保护名单（人摆的折点），不传就退回 snapWaypoints。
 */
function finalizePath(pts, snapWaypoints, keepPoints) {
  const snapList = Array.isArray(snapWaypoints) ? snapWaypoints : []
  const keepList = keepPoints === undefined || keepPoints === null ? snapList : keepPoints
  const forSnap = new Set()
  forSnap.add(pts[0])
  forSnap.add(pts[pts.length - 1])
  for (let i = 0; i < snapList.length; i += 1) forSnap.add(snapList[i])
  // 最后收一次共线冗余：路径里的桩点常常是共线的
  // （比如"+24px 的引出桩点"和"真正落点"在同一竖直线上）。
  // 不收的话，路径上会多出不在 points[] 里的顶点 ——
  //   · 渲染出来的段比预览多，同一条线上又能挂两个把手；
  //   · ensurePinned 用 pathIndexOf 在 points 里找路径顶点，找不到就返回 -1，
  //     拖动那一段会直接没反应（"点了段把手不动"）。
  // 折返要在共线化简**之前**消：消掉发夹尖之后，旁边那两点往往就共线了。
  // keepList 只喂给 removeRetraces —— 共线化简那遍**故意不吃保护名单**：
  // 用户折点若变成"夹在一条直线中间"的点，消掉它不改变画面（线照样经过它），
  // 而且下一次手势的 prunePoints 会把这条已经没有几何意义的折点从文档里清掉；
  // 反过来留着它，就会在一条直线上多挂一个段把手（见 simplifyCollinear 的注释）。
  return simplifyCollinear(removeRetraces(dedupePoints(snapNearAxisInPath(pts, forSnap)), keepList))
}

/** 折点是路径上的精确顶点（见上面的约定 1），直接找下标即可。 */
function pathIndexOf(pts, point) {
  for (let i = 0; i < pts.length; i += 1) {
    if (Math.abs(pts[i].x - point.x) < 0.5 && Math.abs(pts[i].y - point.y) < 0.5) return i
  }
  return -1
}

/** 在第 segmentIndex 段上插新折点时，它排在 points[] 的第几位：数该段起点之前有几个折点。 */
function insertIndexForPath(pts, waypoints, segmentIndex) {
  // 共线化简后，已有折点可能位于线段内部，不能只查路径顶点。
  const position = (point) => {
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i]
      const b = pts[i + 1]
      const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y)
      const before = Math.abs(point.x - a.x) + Math.abs(point.y - a.y)
      const after = Math.abs(point.x - b.x) + Math.abs(point.y - b.y)
      if (length > 0 && Math.abs(before + after - length) < 0.5) return i + before / length
    }
    return -1
  }
  for (let i = 0; i < waypoints.length; i += 1) {
    const at = position(waypoints[i])
    if (at > segmentIndex + 1) return i
  }
  return waypoints.length
}

/**
 * 把路径顶点 vertexIndex 就地钉成折点，返回它在 points 里的下标；已经是折点就直接复用。
 *
 * 在**原有位置**补折点不会改变路径（它本来就是路径顶点），
 * 所以"拖动某一段"可以在不产生任何跳变的前提下，把这一段的两个端点变成可移动的。
 */
function ensurePinned(pts, points, vertexIndex) {
  const target = pts[vertexIndex]
  if (target === undefined) return -1
  const existing = pathIndexOf(points, target)
  if (existing >= 0) return existing
  const at = insertIndexForPath(pts, points, vertexIndex - 1)
  points.splice(at, 0, { x: target.x, y: target.y })
  return at
}

/** 被化简到段内部的折点也属于整段，必须和两个端点使用同一位移。 */
function movePinnedSegment(points, a, b, move) {
  return points.map((p, i) => ({
    x: p.x + (i >= a && i <= b ? move.x : 0),
    y: p.y + (i >= a && i <= b ? move.y : 0),
  }))
}

/** 段拖动的快照。真实连接端点属于节点，不作为随段移动的用户折点。
 * 首末段在引出点处截断：平移后只需一条横向/纵向连接，避免先抵达边框再倒回桩点。 */
function prepareSegmentDrag(doc, edge, pts, index) {
  if (pts === null || index < 0 || index >= pts.length - 1) return null
  const path = pts.map((p) => ({ x: p.x, y: p.y }))
  let points = Array.isArray(edge.points) ? edge.points.map((p) => ({ x: p.x, y: p.y })) : []
  const geometry = buildGeometry(doc)
  const sides = sidesFromStyle(edge.style)
  const trim = (at, neighbor, end) => {
    // 悬空端维持原有语义；只有真实节点上的连接端点需要保留固定引出段。
    const id = end === 'source' ? edge.from : edge.to
    const box = geometry.byId[id]
    if (box === undefined) return
    const border = path[at]
    const other = path[neighbor]
    const length = Math.abs(other.x - border.x) + Math.abs(other.y - border.y)
    if (length < 0.5) return
    const side = sides[end] || borderPointToward(box.geo, other).side
    if (!leavesSide(border, other, side)) return
    const jetty = Number.isFinite(sides.jetty) && sides.jetty > 0 ? sides.jetty : 24
    const inset = Math.min(jetty, length)
    const proxy = { x: border.x + (other.x - border.x) * inset / length, y: border.y + (other.y - border.y) * inset / length }
    // 去掉固定引出段内部的旧折点（包含过去误钉下的边框端点），不让它们再随段移动。
    points = points.filter((p) => {
      if (Math.abs(p.x - proxy.x) < 0.5 && Math.abs(p.y - proxy.y) < 0.5) return true
      const distance = Math.abs(p.x - border.x) + Math.abs(p.y - border.y)
      const rest = Math.abs(p.x - proxy.x) + Math.abs(p.y - proxy.y)
      return Math.abs(distance + rest - inset) >= 0.5
    })
    path[at] = proxy
  }
  if (index === 0) trim(0, 1, 'source')
  if (index === path.length - 2) trim(path.length - 1, path.length - 2, 'target')
  const a = ensurePinned(path, points, index)
  const b = ensurePinned(path, points, index + 1)
  if (a < 0 || b < 0) return null
  return { base: points, a: a, b: b, horizontal: Math.abs(pts[index].y - pts[index + 1].y) < 0.5 }
}

/**
 * 连线路径的唯一入口。
 *
 * 两种模式：
 *   有折点 → 手动：逐个穿过折点，人摆的优先级高于算法
 *   没折点 → 自动：从候选里挑一条（不穿节点 → 拐弯少 → 尽量短）
 *
 * `bounds` 不再参与绕行 —— 那是之前"边绕整个画布一圈"的来源。
 */
/**
 * 顺时针的下一个侧。
 *
 * 自环的进出口**不能是同一个侧**：从一边出去又原路回来，线会原地折返、看起来什么都没有
 * （drawio 也不允许同侧自环，它会自动换一个侧）。
 */
function nextSideOf(side) {
  const order = ['e', 's', 'w', 'n']
  const at = order.indexOf(side)
  return order[(at < 0 ? 0 : at + 1) % order.length]
}

/** 盒子某一侧**边框上**的接入点：切向坐标吸附半格，贴边那一轴保持精确。 */
function sideBorderPoint(geo, side) {
  const cx = snapFree(geo.x + geo.w / 2)
  const cy = snapFree(geo.y + geo.h / 2)
  if (side === 'n') return { x: cx, y: geo.y }
  if (side === 's') return { x: cx, y: geo.y + geo.h }
  if (side === 'w') return { x: geo.x, y: cy }
  return { x: geo.x + geo.w, y: cy }
}

/** 侧的法线是横的还是竖的（决定它外推出来的那个坐标能不能当拐点用）。*/
function sideIsHorizontal(side) {
  return side === 'e' || side === 'w'
}

/**
 * 自环：从 source 侧出去、绕到 target 侧回来。
 *
 * 与普通边的区别只在**中间怎么绕**：两个端点桩点都在同一个盒子外面，
 * 所以拐点必须取"两个外推坐标"的组合 —— 直接连 s.x/t.y 会在某些侧对上穿进盒子里
 * （例如 n → e 时 s.x 还在盒子宽度以内）。判据：
 *   · 一个侧的法线是横的（e/w）→ 它的桩点 x 在盒子外，可以当拐点的 x；
 *   · 另一个侧的法线是竖的（n/s）→ 它的桩点 y 在盒子外，可以当拐点的 y。
 * 两侧相对（e/w 或 n/s）时没有这种组合，就从盒子上下（或左右）绕一圈过去。
 *
 * 用户摆过折点（`waypoints`）时不走这条固定形状：老老实实穿过去 —— 与普通边同一套规则，
 * 人摆的永远优先。
 */
function selfLoopPath(geo, sourceSide, targetSide, jetty, waypoints) {
  const source = typeof sourceSide === 'string' && sourceSide.length > 0 ? sourceSide : 'e'
  let target = typeof targetSide === 'string' && targetSide.length > 0 ? targetSide : nextSideOf(source)
  if (target === source) target = nextSideOf(source)
  // 环的"外扩"距离：文档里的 jettySize，缺省 35（配合半格吸附）。
  const inset = snapFree(Number.isFinite(jetty) && jetty > 0 ? jetty : 35)
  const p0 = sideBorderPoint(geo, source)
  const p1 = sideBorderPoint(geo, target)
  const s = stubPointFor(geo, source, inset)
  const t = stubPointFor(geo, target, inset)
  const chain = Array.isArray(waypoints) ? waypoints : []
  const pts = [p0, s]

  if (chain.length > 0) {
    let prev = s
    let axis = axisToward(geo, chain[0])
    for (let i = 0; i < chain.length; i += 1) {
      const next = i + 1 < chain.length ? chain[i + 1] : t
      axis = connectOrtho(pts, prev, chain[i], axis, next)
      prev = chain[i]
    }
    connectOrtho(pts, prev, t, axis)
  } else if (sideIsHorizontal(source) !== sideIsHorizontal(target)) {
    // 垂直的一对（例如 e → s）：拐点 = 横向那个侧的桩点 x + 纵向那个侧的桩点 y。
    const horizontal = sideIsHorizontal(source) ? s : t
    const vertical = sideIsHorizontal(source) ? t : s
    pts.push({ x: horizontal.x, y: vertical.y })
  } else if (sideIsHorizontal(source)) {
    // 相对的左右两侧：从盒子上下绕过去（e → w 走上边，w → e 走下边）。
    const viaY = source === 'e' ? geo.y - inset : geo.y + geo.h + inset
    pts.push({ x: s.x, y: viaY })
    pts.push({ x: t.x, y: viaY })
  } else {
    // 相对的上下两侧：从盒子左右绕过去（n → s 走右边，s → n 走左边）。
    const viaX = source === 'n' ? geo.x + geo.w + inset : geo.x - inset
    pts.push({ x: viaX, y: s.y })
    pts.push({ x: viaX, y: t.y })
  }
  pts.push(t)
  pts.push(p1)
  // 折点、两个接入点都要保住（finalizePath 只做去共线、消台阶与消折返）。
  // 自环的桩点不在 chain 里，所以折返那一遍可以收拾到它、却动不了用户的折点。
  return finalizePath(pts, chain, chain)
}

/** 某个点是否正好落在盒子某一侧的**中点**上（容差 0.6）。 */
function isSideMidpoint(geo, point) {
  for (let i = 0; i < SIDES.length; i += 1) {
    const mid = sideBorderPoint(geo, SIDES[i])
    if (Math.abs(mid.x - point.x) < 0.6 && Math.abs(mid.y - point.y) < 0.6) return true
  }
  return false
}

/** 一条路径的两端是否都落在**侧的中点**上。 */
function hasMidpointEnds(points, fromGeo, toGeo) {
  if (points.length < 2) return false
  return isSideMidpoint(fromGeo, points[0]) && isSideMidpoint(toGeo, points[points.length - 1])
}

/**
 * 自动路由的候选集合（手动路径与自环不走这里）。
 *
 * 抽出来是为了**能被断言与调试**：端点抖动到底是哪两条候选在抢，看候选表最直接
 * （之前只能靠猜，猜错过两次）。
 */
function routeCandidates(fromBox, toBox) {
  const axis = snapNearAxis(fromBox.geo, toBox.geo)
  const candFrom = axis.from
  const candTo = axis.to
  const top = snapFree(Math.min(candFrom.y, candTo.y) - 60)
  const bottom = snapFree(Math.max(candFrom.y + candFrom.h, candTo.y + candTo.h) + 60)
  const left = snapFree(Math.min(candFrom.x, candTo.x) - 60)
  const right = snapFree(Math.max(candFrom.x + candFrom.w, candTo.x + candTo.w) + 60)
  return [
    { name: 'orthoH', points: orthoH(candFrom, candTo) },
    { name: 'orthoV', points: orthoV(candFrom, candTo) },
    { name: 'above', points: viaY(candFrom, candTo, top) },
    { name: 'below', points: viaY(candFrom, candTo, bottom) },
    { name: 'left', points: viaX(candFrom, candTo, left) },
    { name: 'right', points: viaX(candFrom, candTo, right) },
  ]
}

/**
 * 从候选里挑一条。纯函数 —— 抽出来是为了能断言"这一步为什么换侧"，
 * 也因为这段判据连续踩过两次坑（近似平手来回抢、落点风格不一致）。
 *
 * 顺序：
 *   1. 先按代价找出最优（hits → bends → length）；
 *   2. 在"不比最优差多少"（withinSlack）的候选里，优先**两端都落在侧中点**的那条 ——
 *      我们的四个端点圆点、exitX/exitY 的语义都指中点；滑动的落点与它们不一致时，
 *      两者代价接近就会来回抢；
 *   3. 仍没有就退回按优先级取第一条 withinSlack 的（固定优先级 = 稳定）。
 *
 * @returns { index, bestIndex, costs }
 */
function pickCandidate(candidates, boxes, skip, fromGeo, toGeo) {
  const costs = candidates.map((pts) => pathCost(pts, boxes, skip))
  let bestIndex = 0
  for (let i = 1; i < costs.length; i += 1) if (pathCostBetter(costs[i], costs[bestIndex])) bestIndex = i
  const bestCost = costs[bestIndex]
  let pick = -1
  for (let i = 0; i < candidates.length; i += 1) {
    if (!withinSlack(costs[i], bestCost)) continue
    if (!hasMidpointEnds(candidates[i], fromGeo, toGeo)) continue
    pick = i
    break
  }
  if (pick < 0) {
    for (let i = 0; i < candidates.length; i += 1) {
      if (!withinSlack(costs[i], bestCost)) continue
      pick = i
      break
    }
  }
  return { index: pick < 0 ? bestIndex : pick, bestIndex: bestIndex, costs: costs }
}

/**
 * 新选择要**连续稳定**这么多帧才被采纳（见 applyRouteHysteresis）。
 *
 * 取 3：一次拖动每帧挪几个像素，3 帧 ≈ 几十毫秒 —— 用户察觉不到延迟，
 * 而避让边界上那种"一两帧的合法窗口"会被它滤掉。
 */
const ROUTE_SETTLE_FRAMES = 3

/**
 * 路由迟滞：**端点侧不能一帧一变**。
 *
 * 实测的病：拖动节点时，直连路线的合法性会在避让边界（8px 余量）上反复翻转 ——
 * 穿过一个节点 → 干净 → 又穿过另一个 → 又干净。于是路由在"绕上面"和"直连"之间来回切，
 * 端点侧跟着 `n→n` ↔ `e→w` 跳，用户看到的就是"连线自己换端点"（120 步里跳 4 次）。
 *
 * 这类抖动只有迟滞能治：
 *   · 记着的那条**只要还合法**（不穿模、拐弯数不比最优多）就先用它；
 *   · 想换，必须新选择连续 `ROUTE_SETTLE_FRAMES` 帧都是最优 —— 一两帧的窗口换不动它；
 *   · 记着的那条一旦**不合法**（开始穿模），立刻换，安全优先。
 *
 * 没有 memory 时（自测、一次性路由）行为与以前完全一致。
 *
 * @param hint { memory, key } —— memory 是 Map，key 是边 id
 */
function applyRouteHysteresis(candidates, picked, hint) {
  const memory = hint === undefined || hint === null ? undefined : hint.memory
  const key = hint === undefined || hint === null || typeof hint.key !== 'string' ? null : hint.key
  if (memory === undefined || memory === null || key === null) return picked.index
  const bestCost = picked.costs[picked.bestIndex]
  const remembered = memory.get(key)
  let keepIndex = -1
  if (remembered !== undefined && remembered !== null && typeof remembered.pick === 'string') {
    for (let i = 0; i < candidates.length; i += 1) {
      if (candidates[i].name === remembered.pick) {
        keepIndex = i
        break
      }
    }
  }
  if (keepIndex >= 0) {
    const cost = picked.costs[keepIndex]
    const legal = cost.hits <= bestCost.hits && cost.bends <= bestCost.bends
    if (!legal) keepIndex = -1
  }
  const desiredName = candidates[picked.index].name
  if (keepIndex >= 0 && keepIndex !== picked.index) {
    const pending = remembered.pending === desiredName ? remembered.pendingCount + 1 : 1
    if (pending < ROUTE_SETTLE_FRAMES) {
      memory.set(key, { pick: remembered.pick, pending: desiredName, pendingCount: pending })
      return keepIndex
    }
    memory.set(key, { pick: desiredName, pending: null, pendingCount: 0 })
    return picked.index
  }
  memory.set(key, { pick: desiredName, pending: null, pendingCount: 0 })
  return picked.index
}

function routeEdge(fromBox, toBox, boxes, bounds, waypoints, sides, straight, hint) {
  // 入参是 box（{ id, node, geo, label }），几何在 .geo 上。
  // 这里曾经直接读 from.x / from.y —— box 上没有这些字段，于是 NaN 一路传染：
  // 连线 d="M NaN NaN" 被浏览器丢弃（边全部消失），边标签 x="NaN" 被忽略（全部塌到原点重叠）。
  // pathCost 用的是 box.geo（对的），所以这个函数一半对一半错，看着像没问题。
  const from = fromBox.geo
  const to = toBox.geo
  if (fromBox.id === toBox.id) {
    // 自环：出边/回边的侧来自文档（exitX/exitY 与 entryX/entryY），没写就东出南下。
    const seed = sides === undefined || sides === null ? null : sides
    return selfLoopPath(from, seed === null ? null : seed.source, seed === null ? null : seed.target, seed === null ? null : seed.jetty, waypoints)
  }
  // 有端点约束或有用户折点 → 手动：逐个穿过必经点，人摆的优先级高于算法。
  const chain = chainForRoute(fromBox, toBox, waypoints, sides)
  if (chain.length > 0) {
    return routeThroughWaypoints(fromBox, toBox, chain, boxes, Array.isArray(waypoints) ? waypoints : [])
  }
  // edgeStyle=none = 直线（drawio 的语义）：两端各取朝向对方的边框点，中间一条直线。
  if (straight === true) {
    const a = borderPointToward(from, { x: to.x + to.w / 2, y: to.y + to.h / 2 })
    const b = borderPointToward(to, { x: a.x, y: a.y })
    return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }]
  }
  void bounds
  const skip = {}
  skip[fromBox.id] = true
  skip[toBox.id] = true
  const raw = routeCandidates(fromBox, toBox)
  const picked = pickCandidate(
    raw.map((c) => c.points),
    boxes,
    skip,
    fromBox.geo,
    toBox.geo,
  )
  const index = applyRouteHysteresis(raw, picked, hint)
  // 自动候选理论上不会折返，这里照样过一遍：折返在画面上只有坏处（重合线 + 尖点鼓包），
  // 而"每条边上都没有折返"是能在自测里断言的硬不变量。
  const path = simplifyCollinear(removeRetraces(dedupePoints(raw[index].points)))
  // 六个固定候选不一定覆盖可行通道；不能在它们全被挡住时直接选一条穿模的线。
  if (path.some((p, i) => i > 0 && boxes.some((box) => segmentHitsBox(path[i - 1], p, box.geo, 0)))) {
    const start = path[0]
    const end = path[path.length - 1]
    const sourceSide = from.w > 0 && from.h > 0 ? borderPointToward(from, start).side : null
    const targetSide = to.w > 0 && to.h > 0 ? borderPointToward(to, end).side : null
    const repaired = avoidOrthogonalLeg(start, end, boxes, null, null, sourceSide, targetSide)
    if (repaired !== null) return repaired
  }
  return path
}

/** 四面引出端点：n/e/s/w。顺序固定，便于稳定比较。 */
const SIDES = ['n', 'e', 's', 'w']

/**
 * 一个节点四个**可连接的端点**（贴着边框）以及各自的引出桩点（边框外 24px）。
 *
 * 桩点就是 stubPointFor 的产物，也是落盘时写进 edge.points 的那个点 ——
 * 所以"预览从哪个端点进出"和"松手后从哪个端点进出"用的是同一份坐标。
 */
function anchorSidesOf(geo) {
  // 垂直方向取半格：端点圆点要与路由实际接入的位置重合（否则会看到"线接在圆点旁边"）。
  const cx = snapFree(geo.x + geo.w / 2)
  const cy = snapFree(geo.y + geo.h / 2)
  return {
    n: { side: 'n', x: cx, y: geo.y, sx: cx, sy: geo.y - 24 },
    e: { side: 'e', x: geo.x + geo.w, y: cy, sx: geo.x + geo.w + 24, sy: cy },
    s: { side: 's', x: cx, y: geo.y + geo.h, sx: cx, sy: geo.y + geo.h + 24 },
    w: { side: 'w', x: geo.x, y: cy, sx: geo.x - 24, sy: cy },
  }
}

/**
 * 按指针位置挑一个端点。
 *
 * 与"算法自己挑"的区别在于：这个选择是**看得见的** —— 四个端点会画出来，选中的那个高亮，
 * 预览线也从它进出。用户想换一个，把指针往那个端点挪近一点即可（判定就是距离最近）。
 * 平手时先用"进线方向对着源节点"的那个，避免指针落在节点中心时随机挑一边。
 */
function pickSides(geo, cursor, toward) {
  const anchors = anchorSidesOf(geo)
  let best = anchors.s
  let bestScore = Infinity
  for (let i = 0; i < SIDES.length; i += 1) {
    const a = anchors[SIDES[i]]
    const d = Math.abs(a.x - cursor.x) + Math.abs(a.y - cursor.y)
    // 只有"距离完全平手"时才看朝向（指针落在节点正中时四个端点里有两对等距）。
    // 注意 toward 要取自**源节点的真实中心**，不能用对齐过的中心 ——
    // 对齐后源中心正好落在目标中心上，朝向判据就永远为真、也就等于没有。
    const facing = Math.abs(a.x - toward.x) + Math.abs(a.y - toward.y)
    const score = d * 1000 + facing
    if (score < bestScore) {
      bestScore = score
      best = a
    }
  }
  return best
}

/**
 * （已退役）v1 的 `waypointsForRetarget` 在这里：它把"被拖端/固定端的端点约束"折算成
 * 贴在该侧外面的**桩点**，再混进 edge.points 一起落盘。
 *
 * v1.1 起这个函数不需要了：端点约束存在 style 的 `exitX/exitY`、`entryX/entryY` 里，
 * 由 `chainForRoute` 在**路由时**把桩点拼进必经点链。于是预览与落盘共用同一份拼装，
 * 而 edge.points 只剩用户真正摆下的折点 —— 两套模型不再互相污染。
 */

/**
 * 把一个落在节点内部的点推到该节点外面（推最短的一侧）。
 *
 * 为什么必须有：折点、锚点、端点桩点都可能落在某个节点内部（用户把线拖到节点上、
 * 或者节点移动后原本在外的折点被"吞"进去了）。这时若照直连过去，线就会**穿进节点内部**，
 * 看起来像画错了。实测过这些:
 *   · 折点在源节点内部   → 路径从东边出去又折回节点里 80px
 *   · 折点在目标边框上   → 最后一段沿着边框往下走 30px（贴着内部）
 *   · 拖线预览的锚点     → 回穿源节点 160px
 *
 * 方向 peference：优先沿"这个点相对节点的方位"往外推（哪边距离短走哪边），
 * 落在正中时按 toward（通常是另一端）决定，避免随便挑一边。
 * 推出去以后**不动**用户的折点数据 —— 只改路由用的副本。
 */
function pushOutOfBox(point, geo, toward) {
  const pad = 1
  const inside = point.x > geo.x && point.x < geo.x + geo.w && point.y > geo.y && point.y < geo.y + geo.h
  if (!inside) return point
  const left = point.x - geo.x
  const right = geo.x + geo.w - point.x
  const top = point.y - geo.y
  const bottom = geo.y + geo.h - point.y
  const d = toward === undefined || toward === null ? null : { x: toward.x - point.x, y: toward.y - point.y }
  // 四个候选出口（各带"这个出口是否朝 toward"的偏好）
  const options = [
    { side: 'w', dist: left, toward: d !== null && d.x < 0 },
    { side: 'e', dist: right, toward: d !== null && d.x > 0 },
    { side: 'n', dist: top, toward: d !== null && d.y < 0 },
    { side: 's', dist: bottom, toward: d !== null && d.y > 0 },
  ]
  const facing = options.filter((o) => o.toward)
  const pool = facing.length > 0 ? facing : options
  let best = pool[0]
  for (let i = 1; i < pool.length; i += 1) if (pool[i].dist < best.dist) best = pool[i]
  if (best.side === 'w') return { x: geo.x - pad, y: point.y }
  if (best.side === 'e') return { x: geo.x + geo.w + pad, y: point.y }
  if (best.side === 'n') return { x: point.x, y: geo.y - pad }
  return { x: point.x, y: geo.y + geo.h + pad }
}

/**
 * 从一批节点盒里找出 point 落在哪个盒子内部（返回第一个命中的）。
 */
function boxContaining(boxes, point, skip) {
  if (boxes === undefined || boxes === null) return null
  for (let i = 0; i < boxes.length; i += 1) {
    const box = boxes[i]
    if (skip !== undefined && skip !== null && skip[box.id] === true) continue
    const geo = box.geo
    if (point.x > geo.x && point.x < geo.x + geo.w && point.y > geo.y && point.y < geo.y + geo.h) return box
  }
  return null
}

/** 一条边的某一端是否"有着落"：连着真实节点，或者有自由点（drawio 的悬空端）。 */
function edgeHasEnd(edge, end) {
  const id = end === 'source' ? edge.from : edge.to
  if (typeof id === 'string' && id.length > 0) return true
  return edgeFreePoint(edge, end) !== null
}

/**
 * 把一条边的一端解析成"盒子"：连着节点就用节点盒，悬空端用**自由点**合成一个零尺寸盒。
 *
 * 零尺寸盒正是预览给"空白处光标"用的那个技巧 —— 于是悬空端的路由与预览走同一条通路。
 * 优先顶点、自由点次之，正是 drawio 的规则（`sourcePoint`/`targetPoint` 只在该端
 * **没有**真实顶点时才生效，见 mxGeometry 的说明）。
 *
 * @returns 盒子，或 null（这一端既没顶点也没自由点 —— 这条边画不出来）
 */
function endpointBoxOf(byId, edge, end) {
  const id = end === 'source' ? edge.from : edge.to
  if (typeof id === 'string' && byId[id] !== undefined) return byId[id]
  const point = edgeFreePoint(edge, end)
  if (point === null) return null
  return { id: '__free-' + end, geo: { x: point.x, y: point.y, w: 0, h: 0 } }
}

/** 渲染期构造路由迟滞的 hint（memory 挂在 ui 上，同一次渲染里所有边共用一份）。 */
function edgeRouteHint(ui, edge) {
  const memory = ui === undefined || ui === null ? undefined : ui.routeMemory
  if (memory === undefined || memory === null) return undefined
  return { memory: memory, key: String(edge.id) }
}

/**
 * 一条边当前的折线路径（渲染、命中、定位、段把手都用它）。
 *
 * `memory`（可选）是路由迟滞用的 Map：同一张画布上，**渲染与命中必须传同一个** ——
 * 否则迟滞期间"画出来的线"和"点得到的线"会是两条不同的路。
 */
function edgeRoutePoints(doc, edge, memory, existingGeometry) {
  const geometry = existingGeometry || buildGeometry(doc)
  const from = endpointBoxOf(geometry.byId, edge, 'source')
  const to = endpointBoxOf(geometry.byId, edge, 'target')
  if (from === null || to === null) return null
  const hint = memory === undefined || memory === null ? undefined : { memory: memory, key: String(edge.id) }
  return routeEdgeStyled(from, to, geometry.boxes, geometry.bounds, edge, hint)
}

/**
 * 按一条边的 style 路由：折点、端点约束（`exitX/exitY` 与 `entryX/entryY`）、以及"是不是直线"
 * （`edgeStyle=none`）统统从文档的 style 键读。渲染、命中、标签定位、预览全走它 ——
 * 一条边在哪儿只有一个答案。
 */
function routeEdgeStyled(fromBox, toBox, boxes, bounds, edge, hint) {
  const style = typeof edge.style === 'string' ? edge.style : DEFAULT_EDGE_STYLE
  const mode = routingModeOf(edge)
  if (fromBox.id === toBox.id) return routeEdge(fromBox, toBox, [], bounds, edge.points, sidesFromStyle(style), false)
  if (mode === 'auto' && fromBox.id !== toBox.id &&
    (Array.isArray(edge.points) || styleGet(style, 'drawaiRouteStatus', null) === 'ok')) {
    return routingCore.storedRoute(edge, boxes) || []
  }
  if (mode === 'straight') {
    const points = Array.isArray(edge.points) ? edge.points : []
    const first = points[0] || { x: toBox.geo.x + toBox.geo.w / 2, y: toBox.geo.y + toBox.geo.h / 2 }
    const last = points[points.length - 1] || { x: fromBox.geo.x + fromBox.geo.w / 2, y: fromBox.geo.y + fromBox.geo.h / 2 }
    const pin = (box, end, toward) => {
      const x = styleGet(style, end === 'source' ? 'exitX' : 'entryX', null)
      const y = styleGet(style, end === 'source' ? 'exitY' : 'entryY', null)
      return x !== null && y !== null ? { x: box.geo.x + Number(x) * box.geo.w, y: box.geo.y + Number(y) * box.geo.h } : borderPointToward(box.geo, toward)
    }
    return [pin(fromBox, 'source', first), ...points, pin(toBox, 'target', last)]
  }
  // Manual and plain orthogonal edges never inherit obstacle avoidance.
  const chain = chainForRoute(fromBox, toBox, edge.points, sidesFromStyle(style))
  if (chain.length) return routeThroughWaypoints(fromBox, toBox, chain, [fromBox, toBox], edge.points || [], true)
  return routeEdge(fromBox, toBox, [], bounds, edge.points, sidesFromStyle(style), false)
}

/**
 * 拖折点段时的**统一位移**：只在垂直于线段的那一轴上生效，且让**参考点落在半格上**。
 *
 * 为什么是"统一位移"而不是"逐点各自吸附"：几乎水平的段（两端 y 差 0.5px 以内）如果逐点吸附，
 * 两点可能落到不同的 5px 刻度上 —— 段就凭空多出一个 5px 的倾斜。
 * 用同一个位移，段的形状原样保留，只是整体按半格挪动。
 *
 * 抽成纯函数是为了能被自测直接钉住：单位规则最容易在后续改动里被悄悄破坏。
 */
function segmentMoveOf(refPoint, horizontal, rawX, rawY) {
  if (horizontal) return { x: 0, y: snapTo(refPoint.y + rawY, EDGE_GRID) - refPoint.y }
  return { x: snapTo(refPoint.x + rawX, EDGE_GRID) - refPoint.x, y: 0 }
}

/**
 * 指针落点下的节点 —— 按**几何**判定，不是 elementFromPoint。
 *
 * 两个原因：
 *  - 拖拽的最后一帧里，指针不一定还在节点上（稍稍滑出边界就不认了），而 draw.io 的语义是"靠近即接"；
 *  - 预览要提前知道落点，而 DOM 命中测试只有在松手那一刻才有意义。
 *
 * padding 是"靠近"的容差：指针落在形状外这么多像素里，也算落在它身上。
 * 倒序遍历 —— 后画的节点压在先画的上面，命中要按可见顺序取最上面那个。
 * excludeId：改接端点时排除被钉住的那一端（指针滑回它身上不该高亮它）。
 * 新建连线**不排除起点** —— 把线放回起点节点自己就是自环，得让它能被命中。
 */
function hitNodeAt(doc, geometry, x, y, padding, excludeId) {
  if (doc === null || geometry === undefined || geometry === null) return null
  const locked = lockedLayerIds(doc)
  let nearest = null, distance = Infinity
  for (let i = geometry.boxes.length - 1; i >= 0; i -= 1) {
    const box = geometry.boxes[i]
    if (excludeId !== null && excludeId !== undefined && box.id === excludeId) continue
    // 锁定层看得见但点不到（仍然参与避让 —— 几何里有它）。
    if (box.node !== undefined && isLockedCell(locked, box.node)) continue
    const g = box.geo
    const dx = Math.max(g.x - x, x - g.x - g.w, 0)
    const dy = Math.max(g.y - y, y - g.y - g.h, 0)
    if (dx > padding || dy > padding) continue
    // The inside of a section is a canvas. Keep its border available as a target.
    if (box.node && shapeOf(box.node) === 'section' && !dx && !dy &&
      Math.min(x - g.x, g.x + g.w - x, y - g.y, g.y + g.h - y) > padding) continue
    if (!dx && !dy) return box
    const score = dx * dx + dy * dy
    if (score < distance) { nearest = box; distance = score }
  }
  return nearest
}

/**
 * 实时预览的折线 —— **和真正落盘时走同一套路由**（routeEdge / connectOrtho / stubPointFor）。
 *
 * 这里曾经是一条从起点直接拉到指针的直线：能看出"在连线"，但看不出"这条线会怎么走"，
 * 松手那一刻路径会整段跳变成正交折线。既然路由函数本来就在手上，预览就该用同一套算法，
 * 让预览与结果一致（WYSIWYG）。
 *
 * 三种目标形态：
 *  - seed 非空：用户指定的引出边（和 onNodePointerUp 落盘时一样）——先把该侧的 stub 钉住，
 *    再从这个 stub 路由过去，否则算法会另挑一边，预览和结果就对不上；
 *  - 目标是节点或空白：用节点几何或零尺寸虚拟盒生成普通正交路径，不自动避让其他节点。
 *  - 目标就是起点自己（自环）：沿用真实 id，让自环分支生成环形路径。
 */
/**
 * 预览用的路由：把"这一帧选中的两端"当**约束**喂给 routeEdge。
 *
 * seed = { source, target, jetty }（侧名或 null）。与落盘写进 style 的 exitX/exitY、
 * entryX/entryY 是同一批值 —— 这是"预览即结果"的根据。
 */
function routePreview(fromBox, target, seed) {
  if (fromBox === undefined || fromBox === null || target === null || target === undefined) return null
  if (fromBox.id !== target.id) {
    let style = NEW_EDGE_STYLE
    if (seed) {
      style = styleWithSide(style, 'source', seed.source)
      style = styleWithSide(style, 'target', seed.target)
      if (Number.isFinite(seed.jetty)) style = stylePatch(style, { jettySize: String(seed.jetty) })
    }
    const edge = { id: '__preview', style }
    // New connections use a simple editable orthogonal path; do not invoke obstacle avoidance.
    const targetBox = { id: target.id, geo: target.geo }
    return routeEdgeStyled(fromBox, targetBox, [], target.bounds, edge)
  }
  // 自环（指针回到起点节点上）：**沿用真实 id**，让 routeEdge 走它的自环分支。
  // 普通情况用 '__preview' 这个独立 id：routeEdge 拿 id 做障碍排除，沿用真 id 会把
  // "预览的落点"和"图上的那个节点"混为一谈。
  const selfLoop = fromBox.id === target.id
  const toBox = { id: selfLoop ? fromBox.id : '__preview', geo: target.geo }
  const boxes = []
  for (let i = 0; i < target.boxes.length; i += 1) boxes.push(target.boxes[i])
  boxes.push(toBox)
  const sides =
    seed === null || seed === undefined ? null : { source: seed.source, target: seed.target, jetty: seed.jetty }
  const raw = routeEdge(fromBox, toBox, boxes, target.bounds, null, sides)
  // routeEdge 自己已经收过尾（去共线、消台阶）：这里**不再收第二次**。
  // 收第二次会用一个"不保折点"的简化，于是预览比落盘少一个点 ——
  // 表现就是"拖的时候线是这样，松手就变样"。
  const pts = raw
  for (let i = 0; i < pts.length; i += 1) {
    if (!Number.isFinite(pts[i].x) || !Number.isFinite(pts[i].y)) return null
  }
  if (pts.length < 2) return null
  return pts
}

/**
 * 把路由结果打包成预览数据。
 *
 * 返回 { points, hot, sides }：
 *  - hot 非空 = 指针落在了某个节点身上；
 *  - sides = { from, to } 是**这一帧选中的两个端点**（贴边框的那个 side 名或 null）。
 *    调用方在松手时把同一对 side 转成桩点写进文档，预览才不是"仅供参考"。
 *
 * 两端都钉住桩点来路由（而不是让 routeThroughWaypoints 自己再挑一次落点边），
 * 因为那一步会重新推导出边，用户看到的"接在右边"和实际落盘的边可能对不上。
 */
function routePreviewFor(doc, geometry, cursor, fromId, fromGeo, seed, padding, excludeId) {
  const hot = hitNodeAt(doc, geometry, cursor.x, cursor.y, padding, excludeId)
  const fromAnchors = anchorSidesOf(fromGeo)
  const seedSide = seed !== null && seed !== undefined && typeof seed.side === 'string' && seed.side.length > 0 ? seed.side : null
  const seedAnchor = seedSide === null ? null : fromAnchors[seedSide]
  if (seedSide !== null && seedAnchor === undefined) return null

  let toSide = null
  if (hot !== null) {
    // 指针落在节点上：按"离哪个端点近"选边 —— 目标侧也由用户选，不由算法猜。
    const toward = { x: fromGeo.x + fromGeo.w / 2, y: fromGeo.y + fromGeo.h / 2 }
    toSide = pickSides(hot.geo, cursor, toward).side
    // 自环：进出口不能同侧（同侧会原地折回、屏幕上什么都看不见）。
    // 这条纠正必须在这里做 —— 预览显示的侧就是落盘写进 style 的侧，两处不一致就等于骗人。
    if (hot.id === fromId && toSide === seedSide) toSide = nextSideOf(seedSide)
  }

  const fromBox = { id: fromId, geo: fromGeo, label: fromId }
  const targetGeo = hot === null ? { x: cursor.x, y: cursor.y, w: 0, h: 0 } : hot.geo
  const targetBox = { id: hot === null ? '__cursor' : hot.id, geo: targetGeo, boxes: geometry.boxes, bounds: geometry.bounds }
  // 两侧选中的端点作为**约束**喂给同一条路由：预览与落盘共用 chainForRoute，不存在两套判据。
  const clean = routePreview(fromBox, targetBox, { source: seedSide, target: toSide, jetty: null })
  if (clean === null) return null
  return {
    points: clean,
    relatedRoutes: clean.relatedRoutes,
    hot: hot === null ? null : { id: hot.id, x: hot.geo.x, y: hot.geo.y, w: hot.geo.w, h: hot.geo.h },
    sides: { from: seedSide, to: toSide },
  }
}

/** Only change the dragged end. Imported pins on the opposite end may be fractional. */
function moveEndpoint(edge, kind, targetId, side, free) {
  const source = kind === 'from'
  const freeKey = source ? 'sourcePoint' : 'targetPoint'
  if (targetId) {
    edge[kind] = targetId
    delete edge[freeKey]
  } else {
    delete edge[kind]
    edge[freeKey] = { ...free }
  }
  edge.style = styleWithSide(edge.style || DEFAULT_EDGE_STYLE, source ? 'source' : 'target', side)
}

/** Keep the hint outside the target and clear of the approach line. No DOM reads during drag. */
function endpointHintPosition(preview, view, size) {
  const scale = size.w / view.w
  const { hot, side } = preview
  const pin = hot && preview.points?.[preview.kind === 'from' ? 0 : preview.points.length - 1]
  const x = ((pin || preview).x - view.x) * scale
  const y = ((pin || preview).y - view.y) * scale
  const left = hot ? (hot.x - view.x) * scale : x, right = hot ? left + hot.w * scale : x
  const top = hot ? (hot.y - view.y) * scale : y, bottom = hot ? top + hot.h * scale : y
  const gap = 17, maxWidth = 136, clearance = 48
  const roomLeft = left >= maxWidth + gap, roomRight = right <= size.w - maxWidth - gap
  const above = top >= clearance, below = bottom <= size.h - clearance
  const vertical = side === 's' ? below || !above : !above && below
  const lateral = side === 'w' && roomLeft || side === 'e' && roomRight || (!above && !below && (roomLeft || roomRight))
  const flip = lateral ? !roomRight || (roomLeft && side === 'w') : x + gap + maxWidth > size.w
  const anchor = lateral ? (flip ? left : right) : x
  const offset = clampNumber((flip ? size.w - anchor : anchor) + gap, 5, size.w - maxWidth)
  const baseline = lateral ? y : vertical ? bottom : top
  const down = lateral ? y < clearance : vertical
  return { [flip ? 'right' : 'left']: offset, top: clampNumber(baseline + (down ? gap : -43), 4, size.h - 34) }
}

/** Resolve attachment once. The same target, pin and free coordinates drive the overlay and the commit. */
function edgePreviewRoute(doc, geometry, edge, kind, cursor, padding, freeMove = false) {
  const source = kind === 'from'
  const fixed = endpointBoxOf(geometry.byId, edge, source ? 'target' : 'source')
  if (!fixed) return null
  const excluded = edge.from === edge.to ? null : source ? edge.to : edge.from
  const hot = freeMove ? null : hitNodeAt(doc, geometry, cursor.x, cursor.y, padding, excluded)
  const toward = { x: fixed.geo.x + fixed.geo.w / 2, y: fixed.geo.y + fixed.geo.h / 2 }
  const side = hot ? pickSides(hot.geo, cursor, toward).side : null
  const free = hot ? null : freeMove ? { x: cursor.x, y: cursor.y }
    : { x: snapTo(cursor.x, EDGE_GRID), y: snapTo(cursor.y, EDGE_GRID) }
  const trial = { ...edge }
  moveEndpoint(trial, kind, hot?.id, side, free)
  const from = endpointBoxOf(geometry.byId, trial, 'source')
  const to = endpointBoxOf(geometry.byId, trial, 'target')
  if (!from || !to) return null
  const points = routingModeOf(trial) === 'auto' && from.id !== to.id
    ? automaticPreview(trial, geometry.boxes, doc.edges)
    : routeEdgeStyled(from, to, geometry.boxes, geometry.bounds, trial)
  if (!points || points.length < 2 || points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null
  return {
    points, relatedRoutes: points.relatedRoutes, side, free, freeMove,
    hot: hot ? { id: hot.id, x: hot.geo.x, y: hot.geo.y, w: hot.geo.w, h: hot.geo.h } : null,
  }
}

/**
 * drawio 独立边标签单元的落点 —— 与 `mxGraphView.getPoint` **同一套算法**。
 *
 * 相对几何的三个量各有含义（对着 drawio 源码核实过，不是猜的）：
 *   · `x` ∈ [-1,1] 是**沿边的比例**：0 = 中点，-1 = 源端，+1 = 目标端
 *     （源码里 `dist = (x/2 + 0.5) * 总长`）；
 *   · `y` 是**垂直偏移**（px），正数在行进方向的左侧 —— 横线左→右时就是"线上方"；
 *   · `offset`（`<mxPoint as="offset"/>`）是残余偏移，drawio 生成标签时用它把标签对准鼠标。
 *
 * 法线用 mxGraph 的约定：横/竖段上 `nx = dy/seg`、`ny = dx/seg`，
 * 落点 `x = p.x + dx*factor + (nx*y + offsetX)`、`y = p.y + dy*factor - (ny*y - offsetY)`。
 *
 * @returns { x, y } 或 null（路径不可用时）
 */
function edgeLabelPointAt(pts, x, y, offsetX, offsetY) {
  if (Array.isArray(pts) === false || pts.length < 2) return null
  const segs = []
  let total = 0
  for (let i = 1; i < pts.length; i += 1) {
    const len = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y)
    segs.push(len)
    total += len
  }
  if (total <= 0) return null
  const gx = (Number.isFinite(Number(x)) ? Number(x) : 0) / 2
  let dist = Math.round((gx + 0.5) * total)
  if (dist < 0) dist = 0
  if (dist > total) dist = total
  let acc = 0
  let index = 0
  while (index < segs.length - 1 && dist >= Math.round(acc + segs[index])) {
    acc += segs[index]
    index += 1
  }
  const seg = segs[index]
  const factor = seg === 0 ? 0 : (dist - acc) / seg
  const p0 = pts[index]
  const pe = pts[index + 1]
  if (p0 === undefined || pe === undefined) return null
  const dx = pe.x - p0.x
  const dy = pe.y - p0.y
  const nx = seg === 0 ? 0 : dy / seg
  const ny = seg === 0 ? 0 : dx / seg
  const perp = Number.isFinite(Number(y)) ? Number(y) : 0
  const ox = Number.isFinite(Number(offsetX)) ? Number(offsetX) : 0
  const oy = Number.isFinite(Number(offsetY)) ? Number(offsetY) : 0
  return { x: p0.x + dx * factor + (nx * perp + ox), y: p0.y + dy * factor - (ny * perp - oy) }
}

/**
 * `edgeLabelPointAt` 的反函数：**把标签拖到的那个点**换算成 drawio 的相对位置。
 *
 * 与 `mxGraphView.getRelativePoint` 同一套算法：找最近的一段 → 在段上投影 →
 * 沿边的弧长 `d` 换成比例 `x = 2d/总长 - 1`，垂距换成 `y`（正负号与 getPoint 的法线一致）。
 * 拖标签时用它把指针位置写成 x/y/offset —— 与 drawio 的 `mxEdgeHandler.moveLabel` 同一套存储。
 *
 * @returns { x, y } 或 null（路径不可用）
 */
function relativePointOnPath(pts, x, y) {
  if (Array.isArray(pts) === false || pts.length < 2) return null
  const segs = []
  let total = 0
  for (let i = 1; i < pts.length; i += 1) {
    const len = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y)
    segs.push(len)
    total += len
  }
  if (total <= 0) return null
  // 最近的一段（含它之前的弧长）—— 鼠标离哪一段近，就按那一段换算。
  let index = 0
  let bestDist = Infinity
  let before = 0
  let acc = 0
  for (let i = 0; i < segs.length; i += 1) {
    const a = pts[i]
    const b = pts[i + 1]
    const vx = b.x - a.x
    const vy = b.y - a.y
    const seg = segs[i]
    let t = seg === 0 ? 0 : ((x - a.x) * vx + (y - a.y) * vy) / seg
    if (t < 0) t = 0
    if (t > seg) t = seg
    const px = a.x + (seg === 0 ? 0 : (vx / seg) * t)
    const py = a.y + (seg === 0 ? 0 : (vy / seg) * t)
    const dist = (x - px) * (x - px) + (y - py) * (y - py)
    if (dist < bestDist) {
      bestDist = dist
      index = i
      before = acc
    }
    acc += seg
  }
  const p0 = pts[index]
  const pe = pts[index + 1]
  const seg = segs[index]
  const dx = pe.x - p0.x
  const dy = pe.y - p0.y
  let proj = seg === 0 ? 0 : ((x - p0.x) * dx + (y - p0.y) * dy) / seg
  if (proj < 0) proj = 0
  if (proj > seg) proj = seg
  const dist = before + proj
  const nx = seg === 0 ? 0 : dy / seg
  const ny = seg === 0 ? 0 : dx / seg
  // 法线是 (nx, -ny)；沿它投影就是"垂直于边、偏离多少"（(dx,dy) 在这个方向上没有分量）。
  const perp = (x - p0.x) * nx - (y - p0.y) * ny
  return { x: (2 * dist) / total - 1, y: perp }
}

/**
 * 拖标签落到哪儿：和 drawio 的 `mxEdgeHandler.moveLabel` 一样，
 * `x` 取 4 位小数、`y` 取整，再把**取整剩下的零头**记进 `offset` —— 于是标签正好落在指针下，
 * 而文件里那两个数是干净的数（drawio 读回来也一样）。
 */
function labelPosFor(pts, point) {
  const rel = relativePointOnPath(pts, point.x, point.y)
  if (rel === null) return null
  const x = Math.round(rel.x * 10000) / 10000
  const y = Math.round(rel.y)
  const at = edgeLabelPointAt(pts, x, y, 0, 0)
  const offsetX = at === null ? 0 : Math.round(point.x - at.x)
  const offsetY = at === null ? 0 : Math.round(point.y - at.y)
  return { labelX: x, labelY: y, labelOffsetX: offsetX, labelOffsetY: offsetY }
}

/** 折线的分段长度与总长（标签挖空按弧长定位，与 edgeLabelPointAt 同一套弧长）。 */
function arcLengths(pts) {
  const segs = []
  let total = 0
  for (let i = 1; i < pts.length; i += 1) {
    const len = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y)
    segs.push(len)
    total += len
  }
  return { segs: segs, total: total }
}

/** 弧长 d 处的点（把"挖空的边界"落成折线上的点）。 */
function pointAtArc(pts, segs, d) {
  let acc = 0
  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i]
    if (d <= acc + seg || i === segs.length - 1) {
      const t = seg === 0 ? 0 : Math.max(0, Math.min(1, (d - acc) / seg))
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }
    }
    acc += seg
  }
  return { x: pts[pts.length - 1].x, y: pts[pts.length - 1].y }
}

/** 连线标签按实际字号和行数占位，同时用于线条避让。 */
function labelBox(pos, text, fontSize, cell) {
  return textEngine.edgeLabelBox(pos, text, fontSize, cell)
}

function handleLabelKey(event, commit, cancel, format, pasteMode) {
  event.stopPropagation()
  if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return
  const accel = event.ctrlKey || event.metaKey
  if (accel && (event.code === 'KeyV' || /^[vV]$/.test(event.key))) pasteMode(!!event.shiftKey)
  if (accel && !event.altKey && /^[biu]$/i.test(event.key)) {
    event.preventDefault()
    format({ b: 'bold', i: 'italic', u: 'underline' }[event.key.toLowerCase()])
  } else if (event.key === 'Enter' && accel) { event.preventDefault(); commit() }
  else if (event.key === 'Escape') { event.preventDefault(); cancel() }
}

function edgeEditorBox(edge, text, pos, ctm, origin, mode) {
  const style = typeof edge.style === 'string' ? edge.style : ''
  const fontSize = styleNumber(style, 'fontSize', 10)
  const { textBox } = labelBox(pos, text, fontSize, edge)
  const face = textBox.layout.base
  const lineHeight = face.ratio * face.fontSize
  const width = Math.max(24, textBox.w + 1)
  const height = textBox.h
  const scale = numberOr(ctm.a, 1)
  return { left: (pos.x - width / 2) * scale + numberOr(ctm.e, 0) - origin.left,
    top: (pos.y + 1 - height / 2) * scale + numberOr(ctm.f, 0) - origin.top,
    width: width * scale, height: height * scale, fontSize: fontSize * scale,
    lineHeight: lineHeight * scale, scale, face, wraps: false, textAlign: 'center',
    color: styleGet(style, 'fontColor', (mode === 'dark' ? DARK : LIGHT).text),
    opacity: clampNumber(styleNumber(style, 'textOpacity', 100), 0, 100) / 100,
  }
}

/**
 * drawio 的 `labelBackgroundColor` 可能是 `#rrggbbaa`（8 位带透明度，例如它给拖出来的
 * 标签单元写 `#ffffffe0`）—— SVG 的 fill 不认 8 位十六进制，得拆成颜色 + `fill-opacity`。
 */
function parseCssColor(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : ''
  const eight = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})$/.exec(text)
  if (eight !== null) {
    return { color: '#' + eight[1], opacity: Math.round((parseInt(eight[2], 16) / 255) * 1000) / 1000 }
  }
  return { color: text.length > 0 ? text : fallback, opacity: 1 }
}

/** 框外扩一圈（挖空的余量：让字的两侧不留线头）。 */
function growBox(box, pad) {
  return { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 }
}

/**
 * 标签压在线上时，线要在**它这块区域里断开** —— 就是 drawio 的观感：字的位置不画线。
 *
 * 以前是"在字后面盖一个白色矩形"，两个毛病：把网格也盖掉了（一块白斑）；
 * 深色主题下那块白尤其突兀；虚线与彩色底上更是穿帮。这里改成真的把线挖掉。
 *
 * 返回要挖掉的**弧长区间**（可能多段：框跨过折返的路径时）。正交路径每段只有横/竖两种，
 * 所以"框与段相交"就是两个一维区间求交。
 */
function labelGapsOnPath(pts, box) {
  if (Array.isArray(pts) === false || pts.length < 2) return []
  if (box === null || box === undefined) return []
  const segs = arcLengths(pts).segs
  const gaps = []
  let acc = 0
  for (let i = 0; i < segs.length; i += 1) {
    const a = pts[i]
    const b = pts[i + 1]
    const seg = segs[i]
    if (seg > 0) {
      if (Math.abs(a.y - b.y) < 0.5) {
        if (a.y >= box.y && a.y <= box.y + box.h) {
          const from = Math.max(Math.min(a.x, b.x), box.x)
          const to = Math.min(Math.max(a.x, b.x), box.x + box.w)
          if (to > from) {
            const s0 = a.x <= b.x ? acc + (from - a.x) : acc + (a.x - from)
            const s1 = a.x <= b.x ? acc + (to - a.x) : acc + (a.x - to)
            gaps.push({ from: Math.min(s0, s1), to: Math.max(s0, s1) })
          }
        }
      } else if (Math.abs(a.x - b.x) < 0.5) {
        if (a.x >= box.x && a.x <= box.x + box.w) {
          const from = Math.max(Math.min(a.y, b.y), box.y)
          const to = Math.min(Math.max(a.y, b.y), box.y + box.h)
          if (to > from) {
            const s0 = a.y <= b.y ? acc + (from - a.y) : acc + (a.y - from)
            const s1 = a.y <= b.y ? acc + (to - a.y) : acc + (a.y - to)
            gaps.push({ from: Math.min(s0, s1), to: Math.max(s0, s1) })
          }
        }
      }
    }
    acc += seg
  }
  gaps.sort((x, y) => x.from - y.from)
  const merged = []
  for (let i = 0; i < gaps.length; i += 1) {
    const last = merged[merged.length - 1]
    if (last !== undefined && gaps[i].from <= last.to) last.to = Math.max(last.to, gaps[i].to)
    else merged.push({ from: gaps[i].from, to: gaps[i].to })
  }
  return merged
}

/** 按弧长区间把折线挖空：返回剩下的若干段子折线（被挖掉的部分自然断开）。
 *
 * 两端**各留一小截**（`min(8px, 总长的 20%)`）：文字比这条线还长时（长标签压在短边上），
 * 不这么护一下整条线会连箭头一起消失 —— 那时读者连方向都看不出来。
 * 挖空的位置在中间时这条护法不生效（断口本来就离两端很远）。 */
function cutPathByGaps(pts, gaps) {
  if (Array.isArray(gaps) === false || gaps.length === 0) return [pts]
  const lengths = arcLengths(pts)
  const segs = lengths.segs
  const total = lengths.total
  if (total <= 0) return [pts]
  const keep = Math.min(8, total * 0.2)
  const kept = []
  let cursor = 0
  for (let i = 0; i < gaps.length; i += 1) {
    // 挖空的区间被夹在 [keep, 总长-keep] 里：两端那两小截永远留着。
    const from = Math.max(keep, gaps[i].from)
    const to = Math.min(total - keep, gaps[i].to)
    if (to <= from) continue
    if (from > cursor) kept.push([cursor, from])
    cursor = Math.max(cursor, to)
  }
  if (cursor < total) kept.push([cursor, total])
  const out = []
  for (let k = 0; k < kept.length; k += 1) {
    const a = kept[k][0]
    const b = kept[k][1]
    if (b - a <= 0.01) continue
    const sub = [pointAtArc(pts, segs, a)]
    let acc = 0
    for (let i = 0; i < segs.length; i += 1) {
      acc += segs[i]
      if (acc > a + 0.01 && acc < b - 0.01) sub.push({ x: pts[i + 1].x, y: pts[i + 1].y })
    }
    sub.push(pointAtArc(pts, segs, b))
    out.push(sub)
  }
  return out.length > 0 ? out : [pts]
}

/**
 * 拖标签时的**吸附**（与画布其余部分同一套单位：连线的几何量走半格 = 5px）。
 *
 * 两条，正好覆盖两种情形：
 *   · 指针先吸到半格 —— 线本身就落在格线上时，标签自动落在线上（垂距 0）；
 *   · 线不在格线上时（贴节点边框的那一轴是精确值，例如 x=455），补一条**贴线吸附**：
 *     垂距在 3px 以内就并回线上。没有它，"把字放回线上"只能靠手抖得正好。
 */
function snapLabelPoint(pts, point) {
  const snapped = { x: snapTo(point.x, EDGE_GRID), y: snapTo(point.y, EDGE_GRID) }
  const rel = relativePointOnPath(pts, snapped.x, snapped.y)
  if (rel === null) return snapped
  if (Math.abs(rel.y) <= 3) {
    const onLine = edgeLabelPointAt(pts, rel.x, 0, 0, 0)
    if (onLine !== null) return { x: onLine.x, y: onLine.y }
  }
  return snapped
}

/** 边自己的文字落在哪：**drawio 的规则** —— 沿折线的弧长中点，拖过就按拖到的位置。
 *
 * drawio 的边标签落点由 `mxGraphView.updateEdgeLabelOffset` 决定：边自己的 `mxGeometry` 是
 * `relative="1"`（我们写出来的正是这个）时走 `getPoint()` —— `x/y/offset` 缺省（从没拖过）
 * 就是 `x = 0` → `dist = 0.5 × 总长` = **整条折线的中点**；拖过就是 `x` 比例 + `y` 垂距 + 残余。
 * `x`/`y`/`offset` 由 `relativePointOnPath` 反解得到（见那里的注释）。
 *
 * 这里以前取的是"第 2 段的中点"（pts[1]→pts[2]），于是同一份文件我们和 drawio 画在不同地方：
 * 折线一拐，我们那段可能只是 24px 的引出段，文字就贴在节点边上。
 */
function edgeLabelPosition(pts, edge) {
  const labelX = edge === undefined || edge === null ? undefined : edge.labelX
  const labelY = edge === undefined || edge === null ? undefined : edge.labelY
  const offX = edge === undefined || edge === null ? undefined : edge.labelOffsetX
  const offY = edge === undefined || edge === null ? undefined : edge.labelOffsetY
  return edgeLabelPointAt(pts, labelX, labelY, offX, offY)
}
