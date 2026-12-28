/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// Coordinate calculation shared by previews and committed diagram operations.
export const DEFAULT_W = 170
/** 缺省高度取**整格**（10px 的倍数）：否则节点中心会落在半像素上，连线容易出现"差一像素"的台阶。 */
export const DEFAULT_H = 60
const GAP_PRIMARY = 90
const GAP_CROSS = 40

export function numberOr(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/** 分层自动布局：DFS 去回边 → 最长路径分层 → 重心排序减交叉 → 逐层居中定位
 *  （树/森林再补一遍"父节点居中于孩子"，见末尾那一段）。 */
export function autoLayout(doc, mode) {
  const nodes = doc.nodes
  if (nodes.length === 0) return

  if (mode === 'grid') {
    const cols = Math.max(1, Math.round(Math.sqrt(nodes.length)))
    const rows = Math.ceil(nodes.length / cols)
    const colW = []
    for (let c = 0; c < cols; c += 1) colW.push(0)
    const rowH = []
    for (let r = 0; r < rows; r += 1) rowH.push(0)
    for (let i = 0; i < nodes.length; i += 1) {
      const c = i % cols
      const r = Math.floor(i / cols)
      const w = numberOr(nodes[i].w, DEFAULT_W)
      const h = numberOr(nodes[i].h, DEFAULT_H)
      if (w > colW[c]) colW[c] = w
      if (h > rowH[r]) rowH[r] = h
    }
    const colX = []
    let px = 0
    for (let c = 0; c < cols; c += 1) {
      colX.push(px)
      px += colW[c] + GAP_CROSS
    }
    const rowY = []
    let py = 0
    for (let r = 0; r < rows; r += 1) {
      rowY.push(py)
      py += rowH[r] + GAP_CROSS
    }
    for (let i = 0; i < nodes.length; i += 1) {
      nodes[i].x = colX[i % cols]
      nodes[i].y = rowY[Math.floor(i / cols)]
    }
    return
  }

  const index = {}
  for (let i = 0; i < nodes.length; i += 1) index[nodes[i].id] = i

  const outgoing = {}
  for (let i = 0; i < doc.edges.length; i += 1) {
    const e = doc.edges[i]
    if (index[e.from] === undefined || index[e.to] === undefined) continue
    if (e.from === e.to) continue
    const key = typeof e.id === 'string' ? e.id : '#' + i
    if (outgoing[e.from] === undefined) outgoing[e.from] = []
    outgoing[e.from].push({ to: e.to, key: key })
  }

  // 去掉回边，保证分层在含环图上收敛（否则层号会一轮轮涨到爆）。
  const color = {}
  const isBack = {}
  function visit(id) {
    color[id] = 1
    const list = outgoing[id] === undefined ? [] : outgoing[id]
    for (let i = 0; i < list.length; i += 1) {
      const target = list[i].to
      if (color[target] === 1) {
        isBack[list[i].key] = true
        continue
      }
      if (color[target] === undefined) visit(target)
    }
    color[id] = 2
  }
  for (let i = 0; i < nodes.length; i += 1) if (color[nodes[i].id] === undefined) visit(nodes[i].id)

  const usedEdges = []
  for (let i = 0; i < doc.edges.length; i += 1) {
    const e = doc.edges[i]
    if (index[e.from] === undefined || index[e.to] === undefined) continue
    if (e.from === e.to) continue
    const key = typeof e.id === 'string' ? e.id : '#' + i
    if (isBack[key] === true) continue
    usedEdges.push(e)
  }

  const layer = {}
  for (let i = 0; i < nodes.length; i += 1) layer[nodes[i].id] = 0
  for (let iter = 0; iter < nodes.length; iter += 1) {
    let changed = false
    for (let i = 0; i < usedEdges.length; i += 1) {
      const e = usedEdges[i]
      if (layer[e.to] < layer[e.from] + 1) {
        layer[e.to] = layer[e.from] + 1
        changed = true
      }
    }
    if (!changed) break
  }

  let top = 0
  for (let i = 0; i < nodes.length; i += 1) if (layer[nodes[i].id] > top) top = layer[nodes[i].id]
  const buckets = []
  for (let L = 0; L <= top; L += 1) buckets.push([])
  for (let i = 0; i < nodes.length; i += 1) buckets[layer[nodes[i].id]].push(nodes[i])

  const pos = {}
  for (let L = 0; L <= top; L += 1) for (let i = 0; i < buckets[L].length; i += 1) pos[buckets[L][i].id] = i
  const preds = {}
  for (let i = 0; i < usedEdges.length; i += 1) {
    const e = usedEdges[i]
    if (preds[e.to] === undefined) preds[e.to] = []
    preds[e.to].push(e.from)
  }
  for (let sweep = 0; sweep < 4; sweep += 1) {
    for (let L = 1; L <= top; L += 1) {
      const row = buckets[L]
      if (row.length < 2) continue
      const score = {}
      for (let i = 0; i < row.length; i += 1) {
        const id = row[i].id
        const list = preds[id]
        let sum = 0
        let count = 0
        if (list !== undefined) {
          for (let k = 0; k < list.length; k += 1) {
            const p = pos[list[k]]
            if (p !== undefined) {
              sum += p
              count += 1
            }
          }
        }
        score[id] = count > 0 ? sum / count : pos[id]
      }
      row.sort(function (a, b) {
        const d = score[a.id] - score[b.id]
        if (d !== 0) return d
        return pos[a.id] - pos[b.id]
      })
      for (let i = 0; i < row.length; i += 1) pos[row[i].id] = i
    }
  }

  const horizontal = mode !== 'dagre-tb'
  const thick = []
  const cross = []
  for (let L = 0; L <= top; L += 1) {
    let t = 0
    let c = 0
    for (let i = 0; i < buckets[L].length; i += 1) {
      const n = buckets[L][i]
      const w = numberOr(n.w, DEFAULT_W)
      const h = numberOr(n.h, DEFAULT_H)
      const primary = horizontal ? w : h
      const secondary = horizontal ? h : w
      if (primary > t) t = primary
      c += secondary + (i > 0 ? GAP_CROSS : 0)
    }
    thick.push(t)
    cross.push(c)
  }
  let maxCross = 0
  for (let L = 0; L <= top; L += 1) if (cross[L] > maxCross) maxCross = cross[L]

  let along = 0
  for (let L = 0; L <= top; L += 1) {
    let offset = (maxCross - cross[L]) / 2
    for (let i = 0; i < buckets[L].length; i += 1) {
      const n = buckets[L][i]
      const w = numberOr(n.w, DEFAULT_W)
      const h = numberOr(n.h, DEFAULT_H)
      if (horizontal) {
        n.x = Math.round(along)
        n.y = Math.round(offset)
      } else {
        n.y = Math.round(along)
        n.x = Math.round(offset)
      }
      offset += (horizontal ? h : w) + GAP_CROSS
    }
    along += thick[L] + GAP_PRIMARY
  }

  // ── 树/森林：改用"父节点居中于孩子"的摆法 ────────────────────────────────────
  //
  // 上面的逐层居中是"整层一起居中"，于是**父节点会正好压在某个孩子头上**：
  // 实测一棵完整的二叉树（A；B/C；D/E/F/G）排出来是
  //     A(180)  B(130)  C(230)  D(30) E(130) F(230) G(330)
  // —— B 落在 E 的正上方、D 甩在左边；而教科书（也是人的直觉）是父节点在两个孩子**中间**。
  //
  // 这一个 pass 只对**每个节点至多一个父**的图生效：二叉树、组织架构图、决策树都是这种。
  // 多父的 DAG（依赖图那种）保持原样 —— 那里"居中于父"本来就没有唯一答案。
  //
  // 两步，都只动**交叉轴**（tb 是 x、lr 是 y）：
  //   1. 自下而上：有孩子的节点摆到"最左孩子中心 … 最右孩子中心"的中点；
  //   2. 每一层从左往右：谁离左邻居太近就往右让（只让本节点，不搬子树）
  //      —— 对称的树（绝大多数）根本不会触发，只有真挤在一起时才牺牲一点居中换不重叠。
  const parentOf = {}
  const childrenOf = {}
  let forest = true
  for (let i = 0; i < usedEdges.length; i += 1) {
    const e = usedEdges[i]
    if (parentOf[e.to] !== undefined && parentOf[e.to] !== e.from) {
      forest = false
      break
    }
    parentOf[e.to] = e.from
    if (childrenOf[e.from] === undefined) childrenOf[e.from] = []
    childrenOf[e.from].push(e.to)
  }
  if (forest) {
    const byId = {}
    for (let i = 0; i < nodes.length; i += 1) byId[nodes[i].id] = nodes[i]
    const sizeOf = (n) => (horizontal ? numberOr(n.h, DEFAULT_H) : numberOr(n.w, DEFAULT_W))
    const crossOf = (n) => (horizontal ? n.y : n.x)
    const setCross = (n, value) => {
      if (horizontal) n.y = Math.round(value)
      else n.x = Math.round(value)
    }
    for (let L = top - 1; L >= 0; L -= 1) {
      const row = buckets[L]
      for (let i = 0; i < row.length; i += 1) {
        const kids = childrenOf[row[i].id]
        if (kids === undefined || kids.length === 0) continue
        let lo = Infinity
        let hi = -Infinity
        for (let k = 0; k < kids.length; k += 1) {
          const kid = byId[kids[k]]
          if (kid === undefined) continue
          const c = crossOf(kid)
          if (c < lo) lo = c
          if (c > hi) hi = c
        }
        if (lo <= hi) setCross(row[i], (lo + hi) / 2)
      }
      for (let i = 1; i < row.length; i += 1) {
        const prev = row[i - 1]
        const cur = row[i]
        const minGap = sizeOf(prev) / 2 + GAP_CROSS + sizeOf(cur) / 2
        const gap = crossOf(cur) - crossOf(prev)
        if (gap < minGap) setCross(cur, crossOf(prev) + minGap)
      }
    }
  }
}

/** `layout:'none'` 时的补位：只补缺失的那一轴，不覆盖已给的坐标。 */
export function placeMissing(doc) {
  let maxY = 0
  for (let i = 0; i < doc.nodes.length; i += 1) {
    const n = doc.nodes[i]
    if (Number.isFinite(Number(n.y))) {
      const bottom = Number(n.y) + numberOr(n.h, DEFAULT_H)
      if (bottom > maxY) maxY = bottom
    }
  }
  let slot = 0
  for (let i = 0; i < doc.nodes.length; i += 1) {
    const n = doc.nodes[i]
    const hasX = Number.isFinite(Number(n.x))
    const hasY = Number.isFinite(Number(n.y))
    if (hasX && hasY) continue
    if (!hasX) n.x = slot * (DEFAULT_W + GAP_CROSS)
    if (!hasY) n.y = maxY + 80
    slot += 1
  }
}
