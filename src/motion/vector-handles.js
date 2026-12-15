// Decode editable SVG operands into absolute handles. Each operand keeps
// its original slot and segment origin, including implicit command repeats.
import { vectorShape } from './vector-attributes.js'

const width = { M: 2, L: 2, Q: 4, C: 6, S: 4, T: 2, H: 1, V: 1 }
const zero = { x: 0, y: 0 }
const same = (a, b) => Math.abs(a - b) < 1e-8
export function vectorControls(name, value) {
  const { layout, values } = vectorShape(name, value)
  const nodes = [], guides = []
  let start = -1, anchor = -1, command = 'M', cursor = 0
  while (cursor < layout.length) {
    if (typeof layout[cursor] === 'string') command = layout[cursor++]
    const op = command.toUpperCase()
    if (op === 'Z') {
      const p = nodes[start], q = nodes[anchor]
      if (start !== anchor && q.ix !== -1 && q.iy !== -1 && same(p.x, q.x) && same(p.y, q.y)) {
        p.twin = anchor
        q.twin = start
      }
      anchor = start
      continue
    }
    const count = width[op]
    const origin = nodes[anchor] || zero
    const relative = op !== command
    const end = nodes.length + Math.ceil(count / 2) - 1
    for (let i = 0; i < count; i += 2) {
      const ix = op === 'V' ? -1 : layout[cursor + i]
      const iy = op === 'H' ? -1 : layout[cursor + i + (op === 'V' ? 0 : 1)]
      const x = ix < 0 ? origin.x : values[ix] + (relative ? origin.x : 0)
      const y = iy < 0 ? origin.y : values[iy] + (relative ? origin.y : 0)
      const index = nodes.length
      const control = index !== end
      if (control) {
        if (op === 'Q' || (op === 'C' && i === 0)) guides.push([anchor, index])
        if (op === 'Q' || op === 'S' || i === 2) guides.push([end, index])
      }
      nodes.push({ x, y, index, ix, iy, control, relative, anchor, command })
    }
    anchor = end
    if (op === 'M') { start = end; command = relative ? 'l' : 'L' }
    cursor += count
  }
  return { nodes, guides, layout, values, name, value }
}

// A moved anchor can carry its neighboring controls. Adjacent relative
// commands are re-encoded against the new origin to keep distant points fixed.
export function moveVectorControl(source, index, x, y, linked = true) {
  const { nodes, guides, layout, values, value } = source
  const selected = nodes[index]
  if (!selected || !Number.isFinite(x) || !Number.isFinite(y)) throw Error('请选中控制点并输入有效坐标')
  const dx = selected.ix < 0 ? 0 : x - selected.x, dy = selected.iy < 0 ? 0 : y - selected.y
  if (same(dx, 0) && same(dy, 0)) return value
  const moved = new Set([index])
  if (selected.twin != null) moved.add(selected.twin)
  if (linked && !selected.control) for (const [anchor, handle] of guides) if (moved.has(anchor)) moved.add(handle)
  const next = values.slice(), result = []
  function put(slot, position) {
    if (slot < 0 || same(values[slot], position)) return
    if (!Number.isFinite(position) || Math.abs(position) > 1e6) throw Error('路径坐标超出允许范围')
    next[slot] = Math.round(position * 1e5) / 1e5
  }
  for (const node of nodes) {
    const base = result[node.anchor] || zero
    const active = moved.has(node.index)
    const px = node.ix < 0 ? base.x : node.x + (active ? dx : 0)
    const py = node.iy < 0 ? base.y : node.y + (active ? dy : 0)
    put(node.ix, px - (node.relative ? base.x : 0))
    put(node.iy, py - (node.relative ? base.y : 0))
    result.push({ x: px, y: py })
  }
  const path = layout.map((v) => typeof v === 'string' ? v : next[v]).join(' ')
  if (path.length > 8192) throw Error('调整后路径超过 8192 个字符')
  return path
}

export function controlsBox(...shapes) {
  const cloud = shapes.flatMap((s) => s.nodes)
  const xs = cloud.map((v) => v.x), ys = cloud.map((v) => v.y)
  const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys)
  const w = xmax - xmin, h = ymax - ymin
  const pad = Math.max(1, w * .11, h * .13)
  return [xmin - pad, ymin - pad, w + 2 * pad, h + 2 * pad]
}
