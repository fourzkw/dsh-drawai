// Observe actual WebGL submissions while the clock runs. Sampling in a
// microtask lets us read transient WebGL buffers before the browser swaps
// them out, without enabling preserveDrawingBuffer or seeking the player.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { capturePreview } from './motion-preview-test.mjs'

function begin({ count, span, fps }) {
  const { runtime } = window.test
  const stage = document.querySelector('[data-drawai-frame]')
  const result = window.playback = { rows: [], done: false, error: null }
  const total = count * span, started = performance.now()
  const scratch = document.createElement('canvas')
  scratch.width = 320
  scratch.height = 180
  const ctx = scratch.getContext('2d', { willReadFrequently: true })
  const round = (value) => Math.round(value * 100) / 100
  function read() {
    const planes = stage.querySelectorAll('canvas[data-drawai-surface="webgl2"]')
    if (!planes.length) throw Error('no WebGL output at frame ' + last)
    ctx.clearRect(0, 0, 320, 180)
    for (const plane of planes) ctx.drawImage(plane, 0, 0, 320, 180)
    const { data } = ctx.getImageData(0, 0, 320, 180)
    let code = 0, colored = 0
    for (let i = 0; i < 8; i++) if (data[4 * (320 * 10 + i * 40 + 20)] > 128) code |= 1 << i
    // In this fixture the center is black under any rotating mesh.
    for (let y = 45; y < 135; y += 2) for (let x = 86; x < 234; x += 2) {
      const offset = 4 * (y * 320 + x)
      if (data[offset] + data[offset + 1] + data[offset + 2] > 64) colored++
    }
    return { frame: last, source: (code & 127) - 1, secondHalf: !!(code & 128), colored, planes: planes.length }
  }

  // Frame zero was submitted by the initial capture. Observe the first
  // subsequent submission in each clip, plus one sample in each half.
  const thresholds = [0, Math.round(span / 4), Math.round(span * .75)]
  let row, last = 0, lastAt = started, observed = 1, maxGapMs = 0, maxGapFrame = 0
  function inspect() {
    const frame = Number(stage.dataset.drawaiFrame)
    if (frame === last) return
    if (!Number.isInteger(frame) || frame < last || frame >= total) throw Error('invalid frame ' + frame + ' after ' + last)
    const now = performance.now(), gap = round(now - lastAt)
    if (gap > maxGapMs) { maxGapMs = gap; maxGapFrame = frame }
    last = frame
    lastAt = now
    observed++
    const id = Math.floor(frame / span)
    if (row?.id !== id) {
      if (row) result.rows.push(row)
      row = { id, arrival: frame % span, gapMs: gap, observed: 0, samples: [], ...window.resources }
    }
    row.observed++
    if (frame % span >= thresholds[row.samples.length]) row.samples.push(read())
  }
  const observer = new MutationObserver(() => {
    try { inspect() }
    catch (error) { result.error = String(error); observer.disconnect() }
  })
  observer.observe(stage, { attributes: true, attributeFilter: ['data-drawai-frame'] })
  function tick() {
    if (result.error) return
    const now = performance.now()
    if (window.test.errors.length) result.error = window.test.errors.join('\n')
    else if (now - lastAt > 12000 || now - started > (total / fps + 90) * 1000) result.error = 'stalled at frame ' + last
    else if (!runtime.isPlaying() && last === total - 1) {
      observer.disconnect()
      result.rows.push(row)
      result.summary = { observed, total, skipped: total - observed, elapsedSeconds: round((now - started) / 1000),
        maxGapMs, maxGapFrame, backends: [...new Set(window.test.backends)] }
      result.done = true
    } else requestAnimationFrame(tick)
  }
  runtime.play()
  requestAnimationFrame(tick)
}

export async function runSourcePlayback(page, { count, span, width, height, fps, tmp, nativeOnly }) {
  const file = join(tmp, 'source-playback-' + Date.now() + '.json')
  const report = { nativeOnly, width, height, fps, count, span, rows: [] }
  console.log('Continuous source playback', file)
  await capturePreview(page, 0)
  await page.evaluate(begin, { count, span, fps })
  for (;;) {
    const batch = await page.evaluate(async (seen) => {
      const p = window.playback, start = performance.now()
      while (!p.error && !p.done && p.rows.length === seen && performance.now() - start < 12000)
        await new Promise((ok) => setTimeout(ok, 250))
      return { ...p, rows: p.rows.slice(seen) }
    }, report.rows.length)
    if (batch.error) throw Error(batch.error)
    if (!batch.done && !batch.rows.length) continue
    report.rows.push(...batch.rows)
    report.summary = batch.summary
    writeFileSync(file, JSON.stringify(report, null, 2))
    const n = report.rows.length
    if (n === 1 || n % 5 === 0 || batch.done) console.log('Completed sources', n, JSON.stringify(report.rows.at(-1)))
    if (batch.done) break
  }
  const end = await page.evaluate(async () => {
    window.test.runtime.dispose()
    const start = performance.now()
    while (window.resources.gl && performance.now() - start < 3000) await new Promise(requestAnimationFrame)
    return { ...window.resources, errors: window.test.errors }
  })
  const { rows, summary } = report
  Object.assign(summary, end, { samples: rows.reduce((total, row) => total + row.samples.length, 0),
    maxCutGapMs: Math.max(...rows.slice(1).map((r) => r.gapMs)),
    latestArrival: Math.max(...rows.slice(1).map((r) => r.arrival)) })
  writeFileSync(file, JSON.stringify(report, null, 2))
  console.log('Playback', JSON.stringify(summary))
  assert.deepEqual(end.errors, [])
  assert.equal(rows.length, count)
  for (const [id, row] of rows.entries()) {
    assert.equal(row.id, id)
    assert.equal(row.samples.length, 3, 'missed samples at source ' + id)
    for (const sample of row.samples) {
      assert.equal(sample.source, id, 'wrong source at ' + JSON.stringify(sample))
      assert.equal(sample.secondHalf, sample.frame % span >= span / 2, 'wrong local time at ' + JSON.stringify(sample))
      assert.equal(sample.colored > 32, id % 5 === 0, 'missing or stale mesh at ' + JSON.stringify(sample))
    }
  }
  assert.equal(end.videos, 0)
  assert.equal(end.gl, 0)
  assert.equal(end.peakVideos, 2)
  assert.ok(end.peakGl >= 2 && end.peakGl <= 3)
  assert.equal(end.created, count, 'each decoder should be reused across its prewarmed cut')
  console.log('PASS continuous cuts, media IDs, local time, Three.js overlays and resource release')
}
