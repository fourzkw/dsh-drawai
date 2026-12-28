// Exercise the original 30-minute editing scenario with real seekable files.
// Each source encodes a binary ID and a local-time flag in the upper strip.
// Inspect the final browser screenshot, not just player state or video URLs.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { decodePng } from '../src/raster.js'
import { ensureVideoPreview, attachVideoPreviews } from '../src/motion/preview-media.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { inspectComposition } from '../src/motion/review.js'
import { openMotionPreview, capturePreview } from './motion-preview-test.mjs'

const uhd = process.argv.includes('--uhd')
const extended = uhd && process.argv.includes('--long')
const continuous = uhd || process.argv.includes('--continuous')
const short = uhd || (continuous && process.argv.includes('--smoke'))
const mixed = uhd || (continuous && process.argv.includes('--audio'))
const width = continuous ? 1920 : 320, height = continuous ? 1080 : 180, fps = 24
const count = extended ? 50 : short ? 6 : 100, seconds = extended ? 12 : short ? 4 : 18
const span = seconds * fps, durationInFrames = count * span
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'many-sources-'))
const nativeOnly = !process.argv.includes('--bundle')
if (nativeOnly) process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(dir, 'missing-runtime')

async function fixture() {
  mkdirSync(join(dir, 'assets'))
  const scale = uhd ? 12 : continuous ? 3 : 1
  const boxes = Array.from({ length: 8 }, (_, i) => {
    const predicate = i === 7 ? 'gte(mod(n,' + span + '),' + span / 2 + ')'
      : 'bitand(floor(n/' + span + ')+1,' + (1 << i) + ')'
    return "drawbox=x=" + (i * 40 * scale) + ":y=0:w=" + 38 * scale + ":h=" + 20 * scale + ":color=white:t=fill:enable='" + predicate + "'"
  })
  const input = continuous ? 'testsrc2=s=' + (320 * scale) + 'x' + (180 * scale) : 'color=c=black:s=320x180'
  if (continuous) boxes.unshift('drawbox=x=0:y=0:w=' + 320 * scale + ':h=' + 20 * scale + ':color=black:t=fill',
    'drawbox=x=' + 80 * scale + ':y=' + 40 * scale + ':w=' + 160 * scale + ':h=' + 100 * scale + ':color=black:t=fill')
  await runFfmpeg(['-f', 'lavfi', '-i', input + ':r=' + fps + ':d=' + count * seconds,
    '-vf', boxes.join(','), '-c:v', 'libx264', '-threads', '4', '-preset', 'ultrafast', '-crf', continuous ? '30' : '23', '-g', String(fps),
    '-sc_threshold', '0', '-bf', '0', '-pix_fmt', 'yuv420p', '-f', 'segment', '-segment_time', String(seconds),
    '-reset_timestamps', '1', 'assets/source-%03d.mp4'], { cwd: dir, timeoutMs: extended ? 1200000 : 300000 })
  const audio = [], subtitles = []
  if (mixed) {
    await runFfmpeg(['-f', 'lavfi', '-i', 'sine=frequency=800:duration=0.024:sample_rate=48000', 'assets/pulse.wav'], { cwd: dir })
    for (let i = 0; i < count * seconds; i++) {
      const startFrame = i * fps
      audio.push({ id: 'tick-' + i, file: 'pulse.wav', role: 'sfx', from: startFrame + fps / 2, durationInFrames: i % 2 ? 3 : 1, gainDb: -2 })
      subtitles.push({ id: 'line-' + i, text: 'Source ' + (1 + Math.floor(i / seconds)) + ' · ' + i, startFrame, endFrame: startFrame + fps })
    }
  }
  const shots = [], main = [], overlays = []
  const models = ['rings', 'crystal', 'cube', 'knot']
  for (let i = 0; i < count; i++) {
    const startFrame = i * span
    const id = 'source-' + String(i).padStart(3, '0')
    shots.push({ id, recipeId: 'video', file: id + '.mp4', sourceDurationFrames: span })
    main.push({ id: 'clip-' + i, shotId: id, startFrame, durationFrames: span })
    if (i % 5 === 0) {
      const name = 'mesh-' + i
      shots.push({ id: name, file: '', recipeId: 'graphic', sourceDurationFrames: span,
        graphic: { preset: 'three', model: models[i % 4], accent: '#44ceef', background: 'transparent' } })
      overlays.push({ id: 'overlay-' + i, shotId: name, startFrame, durationFrames: span, transform: { scale: .68 } })
    }
  }
  // The second stream advances independently through another set of cuts.
  // Place its ID strip at (236, 36) in the 320 x 180 readback.
  const inset = main.map((clip, i) => ({
    ...clip, id: 'inset-' + i, shotId: main[(i + 2) % count].shotId,
    transform: { x: 696, y: -189, scale: .25 },
  }))
  return normalizeTimeline({ version: 2, width, height, fps, durationInFrames, shots, audio, subtitles, tracks: [
    { id: 'main', role: 'main', clips: main }, { id: 'overlay', role: 'overlay', clips: overlays },
    ...(uhd ? [{ id: 'inset', role: 'overlay', clips: inset }] : []),
  ] })
}

// Instrument only the test page. A detached but still loaded video also
// counts against the budget. Weak collections avoid retaining old contexts.
function instrument() {
  const probe = window.resources = { videos: 0, peakVideos: 0, created: 0, gl: 0, peakGl: 0 }
  // Store a small rolling window only. Source IDs are fixture ordinals, never
  // file paths. Long tasks can arrive after the paint mutation they explain.
  const events = window.mediaEvents = []
  const decoded = window.decodedSizes = []
  const remember = (row) => { events.push(row); if (events.length > 160) events.shift() }
  const now = () => Math.round(performance.now() * 10) / 10
  if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
    new PerformanceObserver((list) => {
      for (const task of list.getEntries()) remember({ kind: 'task', at: task.startTime, ms: task.duration })
    }).observe({ type: 'longtask' })
  }
  const create = document.createElement.bind(document)
  document.createElement = (tag, ...args) => {
    const element = create(tag, ...args)
    if (tag === 'video') {
      const id = ++probe.created - 1
      element.addEventListener('loadedmetadata', () => decoded.push({
        width: element.videoWidth, height: element.videoHeight, proxy: element.currentSrc.includes('/__preview/'),
      }))
      for (const kind of ['loadstart', 'loadeddata', 'waiting', 'stalled', 'playing', 'seeking', 'seeked', 'ended', 'error']) {
        element.addEventListener(kind, () => remember({ kind, at: now(), id, ready: element.readyState,
          time: Math.round(element.currentTime * 1000) / 1000, seeking: element.seeking }))
      }
      probe.peakVideos = Math.max(probe.peakVideos, ++probe.videos)
      const load = element.load.bind(element)
      let released = false
      element.load = () => {
        if (!released && !element.hasAttribute('src')) { released = true; probe.videos-- }
        return load()
      }
    }
    return element
  }
  const contexts = new WeakSet()
  const original = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    const gl = original.call(this, kind, ...args)
    if (kind === 'webgl2' && gl && !contexts.has(gl)) {
      contexts.add(gl)
      probe.peakGl = Math.max(probe.peakGl, ++probe.gl)
      this.addEventListener('webglcontextlost', () => { probe.gl-- }, { once: true })
    }
    return gl
  }
}

function inspectFrame(bytes, frame) {
  const image = decodePng(bytes)
  const id = Math.floor(frame / span)
  let code = 0, colored = 0
  for (let i = 0; i < 8; i++) if (image.data[4 * (width * 10 + i * 40 + 20)] > 128) code |= 1 << i
  assert.equal(code & 127, id + 1, 'wrong media at frame ' + frame)
  assert.equal(code >>> 7, Number(frame % span >= span / 2), 'wrong local time at frame ' + frame)
  for (let y = 28; y < height; y += 2) for (let x = 32; x < width - 32; x += 2) {
    const offset = 4 * (y * width + x)
    if (image.data[offset] + image.data[offset + 1] + image.data[offset + 2] > 40) colored++
  }
  assert.equal(colored > 32, id % 5 === 0, 'stale or missing geometry at frame ' + frame)
}

async function checkSeeks(page) {
  const status = () => page.evaluate(() => ({ ...window.resources, errors: window.test.errors,
    backends: [...new Set(window.test.backends)] }))
  const samples = [], snapshots = []
  const check = async (frame) => {
    const start = performance.now()
    const bytes = await capturePreview(page, frame)
    samples.push({ frame, elapsedMs: Math.round(performance.now() - start) })
    inspectFrame(bytes, frame)
  }
  // Jump between distant clips, then traverse them in reverse at a
  // different local time. Every fifth source has a real Three.js layer.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < count; i++) {
      const id = ((pass ? count - i - 1 : i) * 37) % count
      await check(id * span + (pass ? 13 : 4) * fps)
    }
    const state = await status()
    assert.deepEqual(state.errors, [])
    assert.equal(state.videos, 1)
    snapshots.push(state)
    console.log('PASS media and local-time strips, 3D visibility across pass', pass + 1, state)
  }
  for (const id of [1, 5, 50, 96, 99]) {
    const cut = id * span
    // seekTo cancels speculative reads. Check paused prewarming and its
    // cancellation, then observe decoder reuse across an actual playing cut.
    await check(cut - 3)
    assert.equal((await status()).videos, 2)
    await check(cut - fps - 3)
    assert.equal((await status()).videos, 1)
    const { primed, atCut } = await page.evaluate(async target => {
      const { runtime } = window.test
      const start = performance.now()
      let primed
      runtime.play()
      try {
        while (performance.now() - start < 6000) {
          await new Promise(requestAnimationFrame)
          if (!primed && runtime.getCurrentFrame() < target && window.resources.videos === 2)
            primed = { ...window.resources }
          const frame = Number(document.querySelector('[data-drawai-frame]')?.dataset.drawaiFrame)
          if (frame >= target) return { primed, atCut: { ...window.resources } }
        }
        throw Error('Playback did not cross frame ' + target)
      } finally { runtime.pause() }
    }, cut)
    assert.ok(primed, 'expected a second decoder before frame ' + cut)
    assert.equal(atCut.videos, 1)
    assert.equal(atCut.created, primed.created, 'the next decoder must survive its cut')
    await check(cut)
  }
  // Supersede outstanding decodes and Three.js loader promises before
  // checking the settled frame. No late source may replace this picture.
  await page.evaluate(async ({ count, span }) => {
    for (let i = 0; i < count; i++) {
      window.test.runtime.seekTo(((i * 31) % count) * span + 24)
      if (i % 5 === 4) await new Promise(requestAnimationFrame)
    }
  }, { count, span })
  await check(25 * span + 12 * fps)
  await page.evaluate(async () => {
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame)
  })
  const settled = await page._client().send('Page.captureScreenshot', { format: 'png' })
  inspectFrame(Buffer.from(settled.value.data, 'base64'), 25 * span + 12 * fps)
  assert.equal((await status()).videos, 1)
  await page.evaluate(() => window.test.runtime.dispose())
  const end = await page.evaluate(async () => {
    const start = performance.now()
    while (window.resources.gl && performance.now() - start < 3000) await new Promise(requestAnimationFrame)
    return { ...window.resources, errors: window.test.errors }
  })
  assert.deepEqual(end.errors, [])
  assert.equal(end.videos, 0)
  assert.equal(end.peakVideos, 2)
  assert.ok(end.peakGl >= 2 && end.peakGl <= 3)
  assert.equal(end.gl, 0)
  const sorted = samples.map((row) => row.elapsedMs).sort((a, b) => a - b)
  const summary = { nativeOnly, minutes: durationInFrames / fps / 60, sources: count, three: count / 5,
    framesChecked: samples.length, supersededSeeks: count, captureP95Ms: sorted[Math.ceil(.95 * sorted.length) - 1], ...end }
  const report = join(tmp, 'many-sources-' + Date.now() + '.json')
  writeFileSync(report, JSON.stringify({ summary, snapshots, samples }, null, 2))
  console.log('PASS bounded video elements, prewarm promotion and WebGL context cleanup', summary)
  console.log('Result', report)
}

let preview
try {
  const timeline = await fixture()
  const review = inspectComposition(timeline, !nativeOnly)
  assert.equal(review.visibleClipInstances, count * (uhd ? 2 : 1) + Math.ceil(count / 5))
  assert.equal(review.film.backend, 'drawai')
  if (!short) assert.equal(review.samples.length, 9)
  for (const variant of uhd ? ['4k-original', '4k-proxy'] : ['standard']) {
    if (variant === '4k-proxy') {
      for (const shot of timeline.shots.filter((shot) => shot.recipeId === 'video')) {
        assert.ok(await ensureVideoPreview(dir, shot))
      }
      attachVideoPreviews(dir, timeline)
      assert.equal(timeline.shots.filter((shot) => shot.previewVideo).length, count)
    }
    console.log('Source playback variant', variant)
    preview = await openMotionPreview(dir, timeline, { nativeOnly, beforeLoad: instrument })
    const { page } = preview
    if (continuous) {
      const { runSourcePlayback } = await import('./motion-sources-playback.mjs')
      await runSourcePlayback(page, { count, span, width, height, fps, tmp, nativeOnly, mixed, variant })
    } else await checkSeeks(page)
    await preview.close()
    preview = null
  }
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log('Fixture', dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
