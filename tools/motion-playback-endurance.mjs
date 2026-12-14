// An uninterrupted browser run, with fixed-size histograms. Keep the
// measurement on the test page so a DevTools round trip between minutes
// cannot introduce a gap. No production code is instrumented.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

function begin({ fps, seconds, offsets }) {
  const s = window.test, p = window.probe, player = s.runtime
  const stage = document.querySelector('[data-drawai-frame]')
  const state = window.endurance = { rows: [], done: false, error: null }
  const total = fps * seconds
  const round = (x) => Number(x.toFixed(4))
  function metric() {
    const bins = new Uint32Array(1201)
    let count = 0, max = 0
    return {
      add(value) {
        count++
        max = Math.max(max, value)
        bins[Math.min(bins.length - 1, Math.round(value * 100))]++
      },
      get() {
        if (!count) return null
        const quantile = (q) => {
          let left = Math.ceil(q * count)
          for (let i = 0; i < bins.length - 1; i++) if ((left -= bins[i]) <= 0) return i / 100
          return '>=12'
        }
        return { count, p50: quantile(.5), p95: quantile(.95), p99: quantile(.99), max: round(max) }
      },
    }
  }

  // Observe actual PCM in the audio rendering thread. The node writes
  // silence to a parallel tap and leaves the player's own route untouched.
  const pulses = []
  p.onContext = async (context) => {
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
      await context.audioWorklet.addModule(url)
      const tap = new AudioWorkletNode(context, 'drawai-pulse-tap')
      tap.port.onmessage = ({ data }) => pulses.push(data)
      tap.onprocessorerror = () => { state.error = 'AudioWorklet processor failed' }
      p.meter.connect(tap).connect(context.destination)
      p.tap = tap
    } catch (error) {
      state.error = String(error)
    } finally { URL.revokeObjectURL(url) }
  }

  const start = performance.now()
  const elapsed = () => (performance.now() - start) / 1000
  const metrics = () => ({ media: metric(), callback: metric(), audio: metric() })
  const global = metrics()
  let period = metrics(), base, last = -1, counter = 0, lag = 0, inactive = 0
  let minute = 1, next = Math.min(60, seconds), previous = 0
  let lastTick = start, lastClock, lastAdvance = start
  const timings = () => ({ longestTickMs: 0, stationaryAudioMs: 0, maxTickLagMs: 0, pausedContextTicks: 0 })
  let intervals = timings()
  const runIntervals = timings()
  function recordTiming(context) {
    const now = performance.now(), gap = now - lastTick, value = context?.currentTime
    const running = context?.state === 'running'
    const lag = running && lastClock != null ? gap - (value - lastClock) * 1000 : 0
    if (!running || value !== lastClock) lastAdvance = now
    for (const stats of [intervals, runIntervals]) {
      stats.longestTickMs = Math.max(stats.longestTickMs, gap)
      stats.maxTickLagMs = Math.max(stats.maxTickLagMs, lag)
      stats.stationaryAudioMs = Math.max(stats.stationaryAudioMs, now - lastAdvance)
      if (!running) stats.pausedContextTicks++
    }
    lastTick = now
    lastClock = running ? value : null
  }
  function timingReport(stats) {
    return { ...Object.fromEntries(Object.entries(stats).map(([name, value]) => [name, round(value)])),
      holdsSinceStart: player.resourceStats?.()?.transport?.audioHolds }
  }
  const layers = new Set()
  function add(kind, value) {
    period[kind].add(value)
    global[kind].add(value)
  }
  function report(values) {
    return { media: values.media.get(), callback: values.callback.get(), audio: values.audio.get() }
  }
  function tick() {
    try {
      if (s.errors.length) throw Error(s.errors.join(' / '))
      if (state.error) return
      if (elapsed() > seconds * 1.1 + 20) throw Error('Playback timed out')
      const current = player.getCurrentFrame(), submitted = +stage.dataset.drawaiFrame
      if (submitted !== last) {
        if (submitted < last) throw Error('Reversed playback position')
        counter++
        last = submitted
      }
      lag = Math.max(lag, current - submitted)
      const context = p.contexts[0]
      recordTiming(context)
      if (context?.state === 'running') {
        base ??= context.currentTime - current / fps
        add('audio', Math.abs(current - (context.currentTime - base) * fps))
      }
      if (current >= fps && player.isPlaying()) {
        let active = 0
        for (const video of p.videos) {
          const layer = /layer(\d+)/.exec(video.currentSrc)?.[1]
          if (layer == null || video.paused || video.seeking) continue
          active++
          add('media', Math.abs(video.currentTime * fps - offsets[layer] - current))
        }
        if (active !== offsets.length) inactive++
      }
      for (const row of p.decoded) {
        layers.add(row.layer)
        if (row.frame >= fps) add('callback', Math.abs(Math.round(row.mediaTime * fps) - offsets[row.layer] - row.frame))
      }
      p.decoded.length = 0
      const done = !player.isPlaying() && last === total - 1
      if (done || (next < seconds && submitted >= next * fps - 1)) {
        state.rows.push({ minute: minute++, toSeconds: next, elapsed: round(elapsed()),
          observed: counter - previous, submitted, pulses: pulses.length, timing: timingReport(intervals), ...report(period) })
        intervals = timings()
        previous = counter
        period = metrics()
        next = Math.min(seconds, next + 60)
      }
      if (done) {
        const drift = metric(), onset = metric()
        for (const [i, time] of pulses.entries()) {
          drift.add(Math.abs(time - pulses[0] - i) * fps)
          onset.add(Math.abs(time - base - i - .5) * fps)
        }
        state.summary = {
          elapsed: round(elapsed()), frames: total, observed: counter, observedFps: round(counter / elapsed()),
          skipped: total - counter, maxStaleFrames: lag,
          timing: timingReport(runIntervals),
          notAllActiveTicks: inactive, layers: layers.size, ...report(global),
          expectedPulses: seconds, pulses: pulses.length, pulseDrift: drift.get(), onset: onset.get(),
          backends: [...new Set(s.backends)],
        }
        state.done = true
        return
      }
      requestAnimationFrame(tick)
    } catch (error) { state.error = String(error) }
  }
  player.play()
  requestAnimationFrame(tick)
}

export async function runEndurance(page, { seconds, fps, offsets, tmp, nativeOnly }) {
  const file = join(tmp, 'endurance-' + Date.now() + '.json')
  const report = { seconds, fps, nativeOnly, rows: [] }
  console.log('Endurance progress', file)
  await page.evaluate(begin, { seconds, fps, offsets })
  for (;;) {
    const result = await page.evaluate(async (seen) => {
      const state = window.endurance
      const start = performance.now()
      while (!state.error && !state.done && state.rows.length === seen && performance.now() - start < 15000)
        await new Promise((resolve) => setTimeout(resolve, 250))
      return { ...state, rows: state.rows.slice(seen) }
    }, report.rows.length)
    if (result.error) throw Error(result.error)
    if (!result.done && !result.rows.length) continue
    report.rows.push(...result.rows)
    for (const row of result.rows) console.log(JSON.stringify(row))
    report.summary = result.summary
    writeFileSync(file, JSON.stringify(report, null, 2))
    if (result.done) break
  }
  const { summary } = report
  console.log('Endurance', JSON.stringify(summary))
  assert.ok(summary.media?.count && summary.callback?.count && summary.audio?.count)
  assert.equal(summary.layers, offsets.length)
  assert.equal(summary.pulses, seconds, 'PCM pulse loss or duplication')
  assert.ok(summary.pulseDrift.max <= 2, 'PCM pulse spacing drifted by more than two frames')
  assert.ok(summary.onset.max <= 2, 'PCM pulse not aligned with the project clock')
  console.log('PASS continuous playback, four active decoders, PCM count and pulse timing')
}
