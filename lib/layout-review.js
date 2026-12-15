/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// A shared, read-only check for the browser and the host. The caller supplies
// visible boxes in canvas coordinates and its own font measurements.
export function inspectCanvasLayout(boxes, engine, shapeOf, options = {}) {
  const limit = Math.max(1, Math.min(100, options.limit || 24))
  const found = [], candidates = []
  const report = { measurement: options.estimated ? 'estimated' : 'browser', checkedNodes: 0, issues: found, limited: false }
  const epsilon = options.estimated ? 3 : 1
  const finite = rect => rect && [rect.minX, rect.minY, rect.maxX, rect.maxY].every(Number.isFinite)
  const area = a => (a.maxX - a.minX) * (a.maxY - a.minY)
  function overlap(a, b, minSize, ratio) {
    if (!a || !b) return false
    const width = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
    const height = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY)
    return width > minSize && height > minSize && width * height >= ratio * Math.min(area(a), area(b))
  }
  function covers(outer, inner) {
    return outer.minX <= inner.minX && outer.minY <= inner.minY && outer.maxX >= inner.maxX && outer.maxY >= inner.maxY
  }
  const containers = new Set(boxes.map(item => item.node?.parent).filter(Boolean))
  for (const { node, geo } of boxes) {
    if (!node || !geo || ![geo.x, geo.y, geo.w, geo.h].every(Number.isFinite) || geo.w <= 0 || geo.h <= 0) continue
    const shape = shapeOf(node)
    if (containers.has(node.id) || shape === 'section' || shape === 'swimlane') continue
    const frame = { minX: geo.x, minY: geo.y, maxX: geo.x + geo.w, maxY: geo.y + geo.h }
    let text = null
    const plain = typeof node.label === 'string' && node.label.trim()
    const measureLabel = plain && shape !== 'image' && shape !== 'svg' && !node.data?.drawaiTable && (!options.hasLabel || options.hasLabel(node))
    report.checkedNodes++
    if (measureLabel) {
      const label = engine.labelTextBox({ node, geo })
      const bounds = engine.paintBounds(label)
      if (finite(bounds)) {
        text = bounds
        const inset = engine.labelInsetsOf(node)
        const extraWidth = Math.ceil(label.layout.width - label.w)
        const extraHeight = Math.ceil(label.h + inset.top + inset.bottom - geo.h)
        if (extraWidth > epsilon || extraHeight > epsilon) {
          const wide = extraWidth > epsilon
          found.push({
            kind: 'text-overflow', ids: [String(node.id)],
            message: wide ? '文字超出可用宽度' : '文字超出可用高度',
            extraWidth: Math.max(0, extraWidth), extraHeight: Math.max(0, extraHeight),
          })
        }
      }
    }
    if (found.length >= limit) { report.limited = true; return report }
    const body = shape === 'text' ? text : frame
    if (!body) continue
    candidates.push({ id: String(node.id), standalone: shape === 'text', frame: body, text,
      left: Math.min(body.minX, text?.minX ?? Infinity), right: Math.max(body.maxX, text?.maxX ?? -Infinity) })
  }

  // Sweep across the page and cap comparisons on pathological, dense pages.
  candidates.sort((a, b) => a.left - b.left || a.frame.minY - b.frame.minY)
  let budget = 250000
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i]
    for (let j = i + 1; j < candidates.length && candidates[j].left < a.right; j++) {
      if (--budget < 0) { report.limited = true; return report }
      const b = candidates[j]
      const ids = [a.id, b.id]
      if (overlap(a.text, b.text, epsilon, .03)) {
        found.push({ kind: 'text-overlap', ids, message: '两段文字重叠' })
      } else if (overlap(a.frame, b.frame, 4, .08)) {
        // A caption inside a shape, a background panel and its contents, or
        // two nested frames can be intentional. Identical frames still count.
        const nested = covers(a.frame, b.frame) || covers(b.frame, a.frame)
        if (nested && (a.standalone !== b.standalone || Math.max(area(a.frame), area(b.frame)) > 1.6 * Math.min(area(a.frame), area(b.frame)))) continue
        found.push({ kind: 'node-overlap', ids, message: a.standalone || b.standalone ? '文字与相邻图形重叠' : '两个图形重叠' })
      } else if ((overlap(a.text, b.frame, epsilon, .1) && !covers(b.frame, a.text)) ||
          (overlap(b.text, a.frame, epsilon, .1) && !covers(a.frame, b.text))) {
        found.push({ kind: 'text-over-node', ids, message: '文字延伸到相邻图形' })
      }
      if (found.length >= limit) { report.limited = true; return report }
    }
  }
  return report
}
