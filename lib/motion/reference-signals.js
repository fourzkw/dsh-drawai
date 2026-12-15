// Low-resolution image measurements. Roles and foreground estimates are
// hypotheses. They must never be promoted to user requirements automatically.
const rounded = (v) => Math.round(v * 10000) / 10000
const rgbHex = (v) => '#' + v.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')
const distance = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
const quantize = (r, g, b) => (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5)

export function frameSignals({ width, height, data }, previous, area = [0, 0, 1, 1]) {
  const bins = new Map()
  let opaque = 0, edges = 0, delta = 0, changed = 0, transparent = 0
  const count = width * height
  const luma = new Uint8Array(count)
  const validPrevious = previous?.length === data.length
  for (let p = 0; p < count; p++) {
    const j = p * 4
    const r = data[j], g = data[j + 1], b = data[j + 2], a = data[j + 3]
    if (validPrevious) {
      const d = Math.abs(r - previous[j]) + Math.abs(g - previous[j + 1]) + Math.abs(b - previous[j + 2]) +
        Math.abs(a - previous[j + 3])
      delta += d
      if (d > 90) changed++
    }
    if (a < 250) transparent++
    if (a < 32) continue
    ++opaque
    const key = quantize(r, g, b)
    if (!bins.has(key)) bins.set(key, [0, 0, 0, 0, 0])
    const v = bins.get(key)
    v[0] += r; v[1] += g; v[2] += b; v[3]++
    const x = p % width, y = Math.floor(p / width)
    if (Math.min(x, width - 1 - x, y, height - 1 - y) <= 1) v[4]++
    const gray = luma[p] = Math.round(r * .2126 + g * .7152 + b * .0722)
    if ((x && Math.abs(luma[p - 1] - gray) > 20) || (y && Math.abs(luma[p - width] - gray) > 20)) edges++
  }
  const ranked = [...bins.values()].sort((a, b) => b[3] - a[3])
  const rgb = (v) => v.slice(0, 3).map((n) => n / v[3])
  const background = ranked.reduce((best, v) => !best || best[4] < v[4] ? v : best, null)
  const bg = background && rgb(background)
  const palette = ranked.slice(0, 6).map((v, i) => ({
    color: rgbHex(rgb(v)), coverage: rounded(v[3] / count),
    possibleRole: v === background && v[4] ? 'edge' : i === 0 ? 'dominant' : distance(bg, rgb(v)) > 90 ? 'contrast' : 'secondary',
  }))
  let xMin = width, yMin = height, xMax = 0, yMax = 0, sumX = 0, sumY = 0, n = 0
  const silhouette = transparent / count > .12 && opaque / count < .9
  for (let p = 0; p < count; p++) {
    const j = p * 4, x = p % width, y = Math.floor(p / width)
    if (data[j + 3] < 32 || (!silhouette && Math.max(Math.abs(data[j] - bg[0]),
      Math.abs(data[j + 1] - bg[1]), Math.abs(data[j + 2] - bg[2])) < 48)) continue
    sumX += x + .5; sumY += y + .5; n++
    xMin = Math.min(xMin, x); yMin = Math.min(yMin, y)
    xMax = Math.max(xMax, x + 1); yMax = Math.max(yMax, y + 1)
  }
  const [left, top, w, h] = area
  return { palette, nonOpaque: rounded(transparent / count), edgeDensity: rounded(edges / count),
    possibleNegativeSpace: rounded(1 - n / count),
    ...(n && { foregroundEstimate: { method: silhouette ? 'alpha' : 'contrast',
      box: [left + w * xMin / width, top + h * yMin / height, w * (xMax - xMin) / width, h * (yMax - yMin) / height].map(rounded),
      center: [left + w * sumX / n / width, top + h * sumY / n / height].map(rounded) } }),
    ...(validPrevious && { change: rounded(delta / count / (3 * 255)), changedShare: rounded(changed / count) }) }
}

export function segmentSignals(rows, fps, endFrame, step) {
  const cuts = []
  for (let i = 1; i < rows.length; i++) {
    const v = rows[i]
    if (!(v.change >= .13 && v.changedShare >= .55)) continue
    const neighbors = rows.slice(Math.max(1, i - 4), i + 5).filter((r) => r !== v).map((r) => r.change).sort((a,b) => a-b)
    if (neighbors.length && v.change < neighbors[Math.floor(neighbors.length / 2)] * 2.4) continue
    cuts.push({ frame: v.frame, previous: rows[i - 1].frame, change: v.change })
    if (cuts.length >= 24) break
  }
  const boundaries = [rows[0].frame, ...cuts.map((v) => v.frame), endFrame]
  const shots = boundaries.slice(0, -1).map((startFrame, i) => {
    const end = boundaries[i + 1]
    const shot = rows.filter((r) => r.frame >= startFrame && r.frame < end)
    const centers = shot.filter((v) => v.foregroundEstimate)
    const a = centers[0]?.foregroundEstimate.center, b = centers.at(-1)?.foregroundEstimate.center
    const dx = a ? rounded(b[0] - a[0]) : null, dy = a ? rounded(b[1] - a[1]) : null
    const peak = shot.slice(1).sort((a, b) => b.change - a.change)[0]
    return { startFrame, endFrame: end, seconds: rounded((end - startFrame) / fps), lastSample: shot.at(-1).frame,
      ...(a && centers.length >= 2 && { estimatedTravel: [dx, dy] }),
      ...(peak && { peakChange: peak.frame, delta: peak.change }) }
  })
  return { cuts, shots, step, motionBasis: '低分辨率帧差、主体候选中心与时间间隔。切点和峰值为候选，闪光可能误判。未推断真实镜头参数、声音节拍或物体身份。' }
}

export function referenceFrames(rows, cuts, shots, requested) {
  const selected = new Set()
  function add(f) {
    if (f == null || selected.size >= 9) return
    const closest = rows.reduce((a, b) => Math.abs(b.frame - f) < Math.abs(a.frame - f) ? b : a)
    selected.add(closest.frame)
  }
  for (const f of requested) add(f)
  add(rows[0].frame); add(rows.at(-1).frame)
  for (const v of cuts.slice().sort((a, b) => b.change - a.change)) { add(v.previous); add(v.frame) }
  for (const s of shots) add(s.peakChange)
  for (const s of shots) add((s.startFrame + s.lastSample) / 2)
  return rows.filter((r) => selected.has(r.frame))
}
