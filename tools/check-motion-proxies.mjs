import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, copyFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { createProxyPool } from '../src/motion/core/proxy-pool.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { ensureVideoPreview, previewVideoDirectory } from '../src/motion/preview-media.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { decodePng } from '../src/raster.js'

const turn = () => new Promise((resolve) => setImmediate(resolve))
const reads = [], closed = [], readers = []
let now = 0
const pool = createProxyPool({
  maxBytes: 32, maxReaders: 1, maxOwners: 2, timeout: 100, now: () => now,
  load: async () => (url) => ({
    read: (stamp) => new Promise((resolve) => reads.push({
      stamp, done: () => resolve({ stamp, width: 2, height: 2, close() { closed.push(stamp) } }),
    })),
    dispose() { readers.push(url) },
  }),
})
assert.equal(pool.request('one', 'a', 1), null)
await turn()
for (let i = 2; i <= 100; i++) assert.equal(pool.request('one', 'a', i), null)
assert.equal(pool.request('two', 'b', 2), false, '繁忙的解码器不能被另一条轨道抢占')
reads[0].done()
await turn()
assert.deepEqual(closed, [1])
assert.deepEqual(reads.map((item) => item.stamp), [1, 100])
reads[1].done()
await turn()
assert.equal(pool.request('one', 'a', 100).stamp, 100)
assert.equal(pool.request('two', 'a', 100).stamp, 100)
assert.equal(pool.request('two', 'a', 100).stamp, 100)
assert.equal(pool.stats().hits, 1)
for (const t of [101, 102]) {
  assert.equal(pool.request('two', 'a', t), null)
  reads.at(-1).done()
  await turn()
  assert.equal(pool.request('two', 'a', t).stamp, t)
}
assert.deepEqual(closed, [1, 100])
assert.equal(pool.stats().bytes, 32)
assert.equal(pool.request('one', 'b', 201), null)
await turn()
assert.deepEqual(readers, ['a'])
now = 150
assert.equal(pool.request('one', 'b', 201), false)
reads.at(-1).done()
await turn()
assert.deepEqual(readers, ['a', 'b'])
pool.dispose()
assert.deepEqual(closed.sort((a, b) => a - b), [1, 100, 101, 102, 201])
assert.equal(pool.stats().bytes, 0)
assert.equal(pool.stats().pending, 0)
assert.equal(pool.stats().stale, 2)
console.log('PASS bounded proxy readers, shared frames, coalescing, stale result disposal, byte budget, timeout and release')
if (process.argv.includes('--unit')) process.exit(0)

const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-proxies-'))
const nativeOnly = !process.argv.includes('--bundle')
if (nativeOnly) process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(dir, 'absent-runtime')
let preview
const width = 384, height = 216, fps = 24
const palette = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]]
function check(image, frame) {
  for (let layer = 0; layer < 4; layer++) {
    const x = width * (layer % 2 ? .75 : .25), y = height * (layer > 1 ? .75 : .25)
    const start = (y * width + x) * 4
    const rgb = [...image.data.slice(start, start + 3)]
    const expected = palette[(frame + layer * 5) % 4]
    assert.ok(rgb.every((v, i) => Math.abs(v - expected[i]) < 20), JSON.stringify({ frame, layer, expected, rgb }))
  }
}
try {
  mkdirSync(join(dir, 'assets'))
  const filters = ['red', 'lime', 'blue', 'yellow'].map((color, i) =>
    "drawbox=t=fill:color=" + color + ":enable='eq(mod(n,4)," + i + ")'").join(',')
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=s=384x216:r=24:d=6', '-vf', filters,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '30', 'assets/source.mp4'], { cwd: dir })
  const original = { id: 'source', recipeId: 'video', file: 'source.mp4', sourceDurationFrames: 144 }
  const proxy = await ensureVideoPreview(dir, original)
  assert.match(proxy, /-g15\.mp4$/)
  const shots = [0, 1, 2, 3].map((i) => {
    const file = proxy.replace('v-', 'v-layer' + i + '-')
    copyFileSync(join(previewVideoDirectory(dir), basename(proxy)), join(previewVideoDirectory(dir), basename(file)))
    return { ...original, id: 'layer-' + i, previewVideo: file }
  })
  const timeline = normalizeTimeline({
    version: 2, width, height, fps, durationInFrames: 120, shots,
    tracks: shots.map((shot, i) => ({ id: 'track-' + i, role: i ? 'overlay' : 'main', clips: [{
      id: 'clip-' + i, shotId: shot.id, startFrame: 0, durationFrames: 120, inOffset: i * 5,
      transform: { x: (i % 2 ? 1 : -1) * width / 4, y: (i > 1 ? 1 : -1) * height / 4, scale: .5 },
      ...(i === 3 ? { appearance: { mask: 'rounded' } } : {}),
    }] })),
  })
  preview = await openMotionPreview(dir, timeline, { nativeOnly })
  const { page } = preview
  check(decodePng(await capturePreview(page, 0)), 0)
  const auto = await page.evaluate(() => ({
    backend: window.test.backends.at(-1), stats: window.test.runtime.proxyStats(), loaded: !!window.__DRAWAI_OPEN_PROXY__,
  }))
  assert.equal(auto.stats.captured, 4)
  assert.equal(auto.loaded, false)
  assert.match(auto.backend, /帧缓存/)
  await page.evaluate(() => {
    const { runtime, inputs } = window.test
    inputs.proxyMode = 'webcodecs'
    runtime.render(inputs, 0)
  })
  check(decodePng(await capturePreview(page, 1)), 1)
  const initial = await page.evaluate(() => ({
    backend: window.test.backends.at(-1), stats: window.test.runtime.proxyStats(),
    videoDecoder: typeof VideoDecoder, loaded: !!window.__DRAWAI_OPEN_PROXY__, errors: window.test.errors,
  }))
  assert.match(initial.backend, /WebCodecs/, JSON.stringify(initial))
  assert.equal(initial.stats.readers, 4)
  assert.equal(initial.stats.fallbacks, 0)
  assert.match(initial.backend, /^WebGL 2/)
  assert.doesNotMatch(initial.backend, /DOM/, '圆角蒙版不应拆散代理视频的 GPU 组')
  const result = await page.evaluate(async () => {
    const { runtime } = window.test
    const stage = document.querySelector('[data-drawai-frame]')
    const jump = async (n) => {
      const start = performance.now()
      runtime.seekTo(n)
      while (stage.dataset.drawaiFrame !== String(n)) {
        if (performance.now() - start > 5000) throw Error('未定位 ' + n + ' ' + JSON.stringify(runtime.proxyStats()))
        await new Promise(requestAnimationFrame)
      }
      return performance.now() - start
    }
    const targets = [82, 3, 98, 44, 12, 67, 37, 89, 31, 16, 45, 21, 64, 49, 99, 35, 78, 19, 69, 24]
    const cold = [], hot = []
    for (const n of targets) cold.push(await jump(n))
    const primed = runtime.proxyStats()
    for (let i = 0; i < 4; i++) for (const n of [69, 19, 78, 35, 24]) hot.push(await jump(n))
    const repeated = runtime.proxyStats()
    for (let i = 0; i < 55; i++) runtime.seekTo((i * 17 + 1) % 119)
    await jump(97)
    const final = runtime.proxyStats()
    // Compare equal work at the compositor boundary, independent of
    // requestVideoFrameCallback or monitor refresh after paint submission.
    runtime.render({ ...window.test.inputs, proxyMode: 'video' }, 0)
    await jump(1)
    const html = []
    for (const n of targets) html.push(await jump(n))
    const htmlBackend = window.test.backends.at(-1)
    runtime.render({ ...window.test.inputs, proxyMode: 'auto' }, 0)
    await jump(1)
    const autoCold = [], autoHot = []
    for (const n of targets) autoCold.push(await jump(n))
    const captured = runtime.proxyStats().captured
    for (let i = 0; i < 4; i++) for (const n of [69, 19, 78, 35, 24]) autoHot.push(await jump(n))
    const cached = runtime.proxyStats()
    if (cached.captured !== captured || cached.hits < 80) throw Error('自动缓存未复用 ' + JSON.stringify(cached))
    const memory = runtime.resourceStats().memory
    if (memory.bytes !== cached.bytes || !memory.protectedBytes || memory.bytes <= memory.protectedBytes)
      throw Error('缓存占用不一致 ' + JSON.stringify(memory))
    const freed = runtime.clearIdleCache()
    if (freed !== memory.bytes - memory.protectedBytes || runtime.proxyStats().frames !== 4)
      throw Error('清理缓存应保留四个在用画面')
    runtime.render(window.test.inputs, 0)
    await jump(97)
    const p95 = (list) => Number(list.sort((a, b) => a - b)[Math.ceil(.95 * list.length) - 1].toFixed(2))
    return { coldP95: p95(cold), hotP95: p95(hot), htmlP95: p95(html), autoColdP95: p95(autoCold), autoHotP95: p95(autoHot),
      htmlBackend, primed, repeated, final }
  })
  assert.equal(result.primed.decoded, result.repeated.decoded)
  assert.equal(result.repeated.hits - result.primed.hits, 80)
  assert.doesNotMatch(result.htmlBackend, /WebCodecs|Remotion/)
  assert.ok(result.final.bytes <= 48 * 1024 * 1024)
  assert.ok(result.final.stale > 0)
  assert.ok(result.final.evicted > 0)
  assert.equal(result.final.fallbacks, 0)
  console.log('PASS 4 simultaneous MP4 readers and 20 repeated four-layer seeks without decoding again', JSON.stringify(result))
  for (const n of [97, 11, 108, 55, 31, 0, 76]) check(decodePng(await capturePreview(page, n)), n)
  const playing = await page.evaluate(async () => {
    const { runtime } = window.test
    const start = performance.now()
    runtime.seekTo(0)
    runtime.play()
    while (runtime.getCurrentFrame() < 12 && performance.now() - start < 5000) await new Promise(requestAnimationFrame)
    const active = { frame: runtime.getCurrentFrame(), readers: runtime.proxyStats().readers, backend: window.test.backends.at(-1) }
    runtime.pause()
    return active
  })
  assert.ok(playing.frame >= 12)
  assert.equal(playing.readers, 0)
  assert.doesNotMatch(playing.backend, /WebCodecs/)
  check(decodePng(await capturePreview(page, 13)), 13)
  const fail = await page.evaluate(() => {
    const { runtime } = window.test
    runtime.play()
    runtime.pause()
    window.__DRAWAI_OPEN_PROXY__ = () => { throw Error('模拟不支持的编码') }
    return runtime.proxyStats()
  })
  check(decodePng(await capturePreview(page, 106)), 106)
  const fallback = await page.evaluate(() => ({
    stats: window.test.runtime.proxyStats(), backend: window.test.backends.at(-1), errors: window.test.errors,
  }))
  assert.ok(fallback.stats.fallbacks > fail.fallbacks, JSON.stringify(fallback))
  assert.doesNotMatch(fallback.backend, /WebCodecs|Remotion/)
  assert.deepEqual(fallback.errors, [])
  const closed = await page.evaluate(() => {
    window.test.runtime.dispose()
    return window.test.runtime.proxyStats()
  })
  assert.equal(closed.frames + closed.readers + closed.bytes + closed.pending, 0)
  console.log('PASS exact quadrant pixels, rapid latest seek, playback handoff, decoder fallback and final cleanup')
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
