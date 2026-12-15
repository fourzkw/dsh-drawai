// Observe actual WebGL submissions while the clock runs. Sampling in a
// microtask lets us read transient WebGL buffers before the browser swaps
// them out, without enabling preserveDrawingBuffer or seeking the player.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { capturePreview } from './motion-preview-test.mjs'

// Observe PCM at the final Web Audio gain. Keep the original output intact
// and send silence through the measuring branch.
function installPulseProbe() {
  const probe = window.audioProbe = { times: [] }
  const Base = window.AudioContext
  window.AudioContext = class extends Base {
    constructor(...args) {
      super(...args)
      const meter = this.createGain()
      probe.context = this
      probe.meter = meter
      this.attachProbe(meter).catch((error) => { probe.error = String(error) })
    }
    async attachProbe(meter) {
      const source = `class Tap extends AudioWorkletProcessor {
        constructor() { super(); this.next = 0 }
        process(inputs) {
          const channel = inputs[0][0]
          if (channel && currentFrame >= this.next) {
            for (let i = 0; i < channel.length; i++) {
              if (Math.abs(channel[i]) <= .015) continue
              this.port.postMessage((currentFrame + i) / sampleRate)
              this.next = currentFrame + sampleRate * .25
              break
            }
          }
          return true
        }
      }
      registerProcessor('drawai-pulse-tap', Tap)`
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
      try {
        await this.audioWorklet.addModule(url)
        const tap = new AudioWorkletNode(this, 'drawai-pulse-tap')
        tap.port.onmessage = ({ data }) => probe.times.push(data)
        tap.onprocessorerror = () => { probe.error = 'AudioWorklet probe failed' }
        meter.connect(tap).connect(this.destination)
        probe.tap = tap
      } finally { URL.revokeObjectURL(url) }
    }
    createGain() {
      const gain = super.createGain()
      const connect = gain.connect.bind(gain)
      gain.connect = (target, ...args) => {
        if (target === this.destination && gain !== probe.meter) connect(probe.meter)
        return connect(target, ...args)
      }
      return gain
    }
  }
}

function begin({ count, span, fps, mixed, dual }) {
  const { runtime } = window.test
  const stage = document.querySelector('[data-drawai-frame]')
  const result = window.playback = { rows: [], done: false, error: null }
  const total = count * span, started = performance.now()
  const gaps = [], audioOffsets = [], longest = []
  let clockStart = null
  const quantiles = (values) => {
    if (!values.length) return null
    const sorted = values.slice().sort((a, b) => a - b)
    const get = (q) => Number(sorted[Math.ceil(q * sorted.length) - 1].toFixed(3))
    return { count: sorted.length, p50: get(.5), p95: get(.95), p99: get(.99), max: get(1) }
  }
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
    let inset
    if (dual) {
      let id = 0
      for (let i = 0; i < 8; i++) if (data[4 * (320 * 38 + 241 + i * 10)] > 128) id |= 1 << i
      inset = { source: (id & 127) - 1, secondHalf: !!(id & 128) }
    }
    return { frame: last, source: (code & 127) - 1, secondHalf: !!(code & 128), colored, planes: planes.length, inset }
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
    gaps.push(gap)
    if (last && (longest.length < 12 || gap > longest.at(-1).gapMs)) {
      const timing = runtime.resourceStats?.()?.transport?.timing?.last
      const eventLog = window.mediaEvents || []
      longest.push({ gapMs: gap, frame, previous: last, clip: Math.floor(frame / span),
        timing, recentEvents: eventLog.filter((v) => v.at + (v.ms || 0) > lastAt - 200).slice(-16),
        time: round((now - started) / 1000), holds: runtime.resourceStats?.()?.transport?.audioHolds })
      longest.sort((a, b) => b.gapMs - a.gapMs)
      longest.length = Math.min(12, longest.length)
    }
    if (gap > maxGapMs) { maxGapMs = gap; maxGapFrame = frame }
    last = frame
    lastAt = now
    observed++
    const id = Math.floor(frame / span)
    if (row?.id !== id) {
      if (row) result.rows.push(row)
      row = { id, arrival: frame % span, gapMs: gap, observed: 0, samples: [], ...window.resources,
        timing: runtime.resourceStats?.()?.transport?.timing?.last,
        ...(mixed && { pulsesAtCut: window.audioProbe.times.length, holds: runtime.resourceStats?.()?.transport?.audioHolds }) }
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
    const probe = window.audioProbe
    if (mixed && probe?.context?.state === 'running') {
      const clock = probe.context.currentTime
      clockStart ??= clock - runtime.getCurrentFrame() / fps
      audioOffsets.push(Math.abs((clock - clockStart) * fps - runtime.getCurrentFrame()))
    }
    if (probe?.error) result.error = probe.error
    else if (window.test.errors.length) result.error = window.test.errors.join('\n')
    else if (now - lastAt > 12000 || now - started > (total / fps + 90) * 1000) result.error = 'stalled at frame ' + last
    else if (!runtime.isPlaying() && last === total - 1) {
      observer.disconnect()
      result.rows.push(row)
      result.summary = { observed, total, skipped: total - observed, elapsedSeconds: round((now - started) / 1000),
        maxGapMs, maxGapFrame, backends: [...new Set(window.test.backends)],
        firstFrameMs: gaps[0], gapMs: quantiles(gaps.slice(1)), longest,
        cutGapMs: quantiles(result.rows.slice(1).map((item) => item.gapMs)),
        holds: runtime.resourceStats?.()?.transport?.audioHolds,
        timing: runtime.resourceStats?.()?.transport?.timing,
        ...(mixed && { pulses: probe.times.length, expected: total / fps, audioOffsetFrames: quantiles(audioOffsets),
          pulseErrorFrames: quantiles(probe.times.map((at, i) => Math.abs(at - clockStart - i - .5) * fps)),
          pulseSpacingFrames: quantiles(probe.times.map((at, i) => Math.abs(at - probe.times[0] - i) * fps)) }) }
      result.done = true
    } else requestAnimationFrame(tick)
  }
  runtime.play()
  requestAnimationFrame(tick)
}

export async function runSourcePlayback(page, { count, span, width, height, fps, tmp, nativeOnly, mixed = false, variant = 'standard' }) {
  const dual = variant.startsWith('4k-')
  const file = join(tmp, 'source-playback-' + Date.now() + '.json')
  const report = { nativeOnly, mixed, variant, width, height, fps, count, span, rows: [] }
  // Take snapshots between cuts. Never force collection during real-time playback.
  const snapshot = async (phase) => {
    if (!dual || count <= 6) return
    report.memory ??= []
    const sample = { phase, completed: report.rows.length }
    try {
      const cdp = page._client()
      if (phase === 'collected') await cdp.send('HeapProfiler.collectGarbage', {})
      const heap = (await cdp.send('Runtime.getHeapUsage', {})).value
      const dom = (await cdp.send('Memory.getDOMCounters', {})).value
      Object.assign(sample, { usedSize: heap.usedSize, embedderHeapUsedSize: heap.embedderHeapUsedSize,
        totalSize: heap.totalSize, nodes: dom.nodes, documents: dom.documents, listeners: dom.jsEventListeners })
    } catch (error) {
      sample.unavailable = error.message
    }
    report.memory.push(sample)
  }
  console.log('Continuous source playback', file)
  if (mixed) await page.evaluate(installPulseProbe)
  await capturePreview(page, 0)
  await snapshot('initial')
  await page.evaluate(begin, { count, span, fps, mixed, dual })
  for (;;) {
    const batch = await page.evaluate(async (seen) => {
      const p = window.playback, start = performance.now()
      while (!p.error && !p.done && p.rows.length === seen && performance.now() - start < 12000)
        await new Promise((ok) => setTimeout(ok, 250))
      return { ...p, rows: p.rows.slice(seen) }
    }, report.rows.length)
    if (batch.error) {
      writeFileSync(file, JSON.stringify({ ...report, error: batch.error, rows: [...report.rows, ...batch.rows] }, null, 2))
      throw Error(batch.error)
    }
    if (!batch.done && !batch.rows.length) continue
    report.rows.push(...batch.rows)
    report.summary = batch.summary
    if (report.rows.length % 5 === 0 || batch.done) await snapshot('playing')
    writeFileSync(file, JSON.stringify(report, null, 2))
    const n = report.rows.length
    if (n === 1 || n % 5 === 0 || batch.done) console.log('Completed sources', n, JSON.stringify(report.rows.at(-1)))
    if (batch.done) break
  }
  const end = await page.evaluate(async () => {
    window.test.runtime.dispose()
    const start = performance.now()
    while (window.resources.gl && performance.now() - start < 3000) await new Promise(requestAnimationFrame)
    return { ...window.resources, decoded: window.decodedSizes, errors: window.test.errors }
  })
  await snapshot('disposed')
  await snapshot('collected')
  const { rows, summary } = report
  Object.assign(summary, end, { samples: rows.reduce((total, row) => total + row.samples.length, 0),
    maxCutGapMs: Math.max(...rows.slice(1).map((r) => r.gapMs)),
    latestArrival: Math.max(...rows.slice(1).map((r) => r.arrival)) })
  writeFileSync(file, JSON.stringify(report, null, 2))
  const { longest, ...stats } = summary
  console.log('Playback', JSON.stringify(stats))
  assert.deepEqual(end.errors, [])
  assert.equal(rows.length, count)
  for (const [id, row] of rows.entries()) {
    assert.equal(row.id, id)
    assert.equal(row.samples.length, 3, 'missed samples at source ' + id)
    for (const sample of row.samples) {
      assert.equal(sample.source, id, 'wrong source at ' + JSON.stringify(sample))
      assert.equal(sample.secondHalf, sample.frame % span >= span / 2, 'wrong local time at ' + JSON.stringify(sample))
      if (dual) {
        assert.deepEqual(sample.inset, { source: (id + 2) % count, secondHalf: sample.secondHalf },
          'wrong second stream at ' + JSON.stringify(sample))
      }
      assert.equal(sample.colored > 32, id % 5 === 0, 'missing or stale mesh at ' + JSON.stringify(sample))
    }
  }
  assert.ok(summary.timing?.intervals > 0 && summary.timing.worst?.gapMs > 0, 'missing player timing')
  assert.ok(rows.slice(1).every((row) => row.timing?.frame === row.id * span + row.arrival), 'missing cut timing')
  if (mixed) {
    assert.equal(summary.pulses, summary.expected, 'PCM output must include every scheduled pulse exactly once')
    assert.ok(summary.pulseErrorFrames?.max <= 2, 'pulse timing exceeds two frames')
    assert.ok(summary.pulseSpacingFrames?.max <= 2, 'pulse spacing exceeds two frames')
    assert.ok(summary.audioOffsetFrames?.count > 0)
  }
  assert.equal(end.videos, 0)
  assert.equal(end.gl, 0)
  assert.equal(end.peakVideos, dual ? 4 : 2)
  assert.ok(end.peakGl >= 2 && end.peakGl <= 3)
  assert.equal(end.created, count * (dual ? 2 : 1), 'each decoder should be reused across its prewarmed cut')
  if (dual) {
    const proxy = variant === '4k-proxy'
    assert.equal(end.decoded.length, count * 2)
    for (const size of end.decoded)
      assert.deepEqual(size, { width: proxy ? 960 : 3840, height: proxy ? 540 : 2160, proxy })
  }
  console.log('PASS continuous cuts, media IDs, local time, Three.js overlays and resource release')
}
