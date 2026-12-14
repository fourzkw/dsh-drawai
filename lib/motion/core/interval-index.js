// Snapshot a track once per plan. A max-end tree prunes expired intervals
// even when a long clip spans thousands of short ones. Queries are stateless
// so a loop, reverse seek or independent export worker sees the same rows.
export function indexIntervals(rows, startOf, endOf) {
  if (!rows?.length) return () => []
  const sorted = rows.map((row, order) => {
    const start = startOf(row)
    return { row, order, start, end: endOf(row, start) }
  }).sort((a, b) => a.start - b.start)
  function tree(lo, hi) {
    if (lo >= hi) return null
    const mid = (lo + hi) >> 1
    const node = sorted[mid]
    node.left = tree(lo, mid)
    node.right = tree(mid + 1, hi)
    node.until = Math.max(node.end, node.left?.until ?? -Infinity, node.right?.until ?? -Infinity)
    return node
  }
  const root = tree(0, sorted.length)
  return (frame) => {
    const found = []
    function visit(node) {
      if (!node || node.until <= frame) return
      visit(node.left)
      if (node.start > frame) return
      if (frame < node.end) found.push(node)
      visit(node.right)
    }
    visit(root)
    // Preserve subtitle stacking and first-match cache priority even if
    // their source rows were not sorted by start time.
    if (found.length > 1) found.sort((a, b) => a.order - b.order)
    return found.map((node) => node.row)
  }
}
