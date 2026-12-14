import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createCacheBudget, createPreviewResources } from '../src/motion/core/preview-resources.js'
import { createProxyPool } from '../src/motion/core/proxy-pool.js'
import { createAudioBufferPool } from '../src/motion/core/audio-buffer-pool.js'
import { budgetSurfaces } from '../src/motion/compositor/composition-planner.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { decodePng } from '../src/raster.js'

const tick = () => new Promise((done) => setImmediate(done))
const MiB = 1024 * 1024
assert.throws(() => createCacheBudget(-1))
const ledger = createCacheBudget(32)
const victims = []
const hold = new Set(['a'])
const put = (id, size) => ledger.claim(id, size, () => hold.has(id), () => victims.push(id))
assert.ok(put('a', 16) && put('b', 8) && put('c', 8))
assert.throws(() => put('a', 4))
assert.equal(put('full', 24), false, 'impossible admission must not evict other entries')
assert.deepEqual(victims, [])
ledger.touch('b')
assert.ok(put('d', 8))
assert.deepEqual(victims, ['c'])
assert.equal(ledger.clearIdle(), 16)
assert.equal(ledger.stats().protectedBytes, 16)
assert.equal(ledger.stats().refused, 1)
hold.clear()
assert.equal(ledger.clearIdle(), 16)
assert.equal(ledger.stats().bytes, 0)
assert.equal(createPreviewResources('__proto__').profile, 'balanced')

const budget = createCacheBudget(48)
const dropped = []
const proxy = createProxyPool({
  budget, maxReaders: 1, maxOwners: 1,
  load: async () => () => ({
    read: async (at) => ({ at, width: 2, height: 2, close() { dropped.push(at) } }),
    dispose() {},
  }),
})
const audio = createAudioBufferPool({
  budget,
  async fetchFile() { return new Response(new Uint8Array(4), { headers: { 'Content-Length': 4 } }) },
  createDecoder: () => ({ async decodeAudioData() { return { length: 2, numberOfChannels: 2, duration: .1 } } }),
})
async function frame(at) {
  assert.equal(proxy.request('clip', 'movie', at), null)
  await tick()
  assert.equal(proxy.request('clip', 'movie', at).at, at)
}
async function tone(name) {
  const entry = audio.request(name)
  await tick()
  assert.equal(entry.buffer.length, 2)
}
await frame(1)
await tone('cue-a')
audio.cancelUnused(new Set(), new Set(['cue-a']))
await frame(2)
assert.equal(proxy.request('extra', 'movie', 4), false)
await tone('cue-b')
assert.deepEqual(dropped, [1], 'new audio can reuse memory held by a past picture')
assert.equal(budget.stats().protectedBytes, 32)
// Retouch the current picture so cue-b becomes the oldest idle resource.
assert.equal(proxy.request('clip', 'movie', 2).at, 2)
await frame(3)
assert.equal(audio.stats().files, 1, 'the current picture can evict an idle sound')
assert.equal(budget.stats().peak, 48)
assert.equal(budget.clearIdle(), 16)
assert.deepEqual(dropped, [1, 2])
assert.equal(proxy.request('clip', 'movie', 3).at, 3)
assert.equal(audio.request('cue-a').buffer.length, 2)
proxy.closeIdleReaders()
assert.equal(proxy.stats().readers, 0)
proxy.dispose()
audio.dispose()
assert.deepEqual(dropped, [1, 2, 3])
assert.equal(budget.stats().bytes, 0)
console.log('PASS cross-pool eviction, live references, reader limit, explicit trim and shutdown')

const layer = (width, height) => ({ element: { width, height } })
const pair = { kind: 'gpu', role: 'main', slot: 0, layers: [layer(4096, 2160), layer(4096, 2160)] }
const end = { kind: 'gpu', role: 'overlay', slot: 1, layers: [layer(320, 180)] }
const spec = { width: 320, height: 180 }
const limits = { groups: 2, gpuBytes: 64 * MiB }
const limited = budgetSurfaces([pair, end], spec, limits)
assert.equal(limited.bytes, 320 * 180 * 8)
assert.equal(limited.limited, 1)
assert.deepEqual(limited.groups.map((group) => group.kind), ['dom', 'dom', 'gpu'])
assert.equal(limited.groups.at(-1).slot, 0)
assert.equal(budgetSurfaces([end], { ...spec, previewQuality: 'low' }, limits).bytes, 320 * 180 * 5)
assert.equal(budgetSurfaces([pair, end], spec, { groups: 1, gpuBytes: 256 * MiB }).count, 1)
console.log('PASS atomic group placement, surface accounting, quality scale and dense GPU slots')
if (process.argv.includes('--unit')) process.exit(0)

const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-resource-'))
const nativeOnly = !process.argv.includes('--bundle')
if (nativeOnly) process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(dir, 'absent-runtime')
let preview
try {
  mkdirSync(join(dir, 'assets'))
  const ff = (source, name) => runFfmpeg(['-f', 'lavfi', '-i', source, '-frames:v', '1', 'assets/' + name], { cwd: dir })
  await ff('color=blue:s=320x180', 'blue.png')
  await ff('color=red:s=4096x2160', 'red.png')
  await ff('color=lime:s=4096x2160', 'green.png')
  await ff('sine=frequency=880:duration=0.1:sample_rate=48000', 'pulse.wav')
  const shots = ['blue', 'red', 'green'].map((name) => ({ id: name, file: name + '.png', recipeId: 'image', sourceDurationFrames: 72 }))
  const timeline = normalizeTimeline({
    ...spec, fps: 24, version: 2, durationInFrames: 72, shots,
    tracks: shots.map((shot, i) => ({ id: 'track-' + i, role: i ? 'overlay' : 'main', clips: [{
      id: 'clip-' + i, shotId: shot.id, startFrame: 0, durationFrames: i ? 40 : 72,
      ...(i && { transform: { scale: .5, x: i === 1 ? -80 : 80 } }),
    }] })),
    audio: [{ id: 'cue', file: 'pulse.wav', role: 'sfx', from: 12, durationInFrames: 3 }],
  })
  preview = await openMotionPreview(dir, timeline, { nativeOnly })
  const { page } = preview
  const status = () => page.evaluate(() => window.test.runtime.resourceStats())
  const change = async (name, target) => {
    await page.evaluate((resourceProfile) => {
      const { runtime, inputs } = window.test
      runtime.render({ ...inputs, resourceProfile }, 0)
    }, name)
    const image = decodePng(await capturePreview(page, target))
    for (const [x, y, channel] of [[80, 90, 0], [240, 90, 1], [160, 20, 2]]) {
      const offset = (image.width * y + x) * 4
      for (let c = 0; c < 3; c++) assert.ok(Math.abs(image.data[offset + c] - (c === channel ? 255 : 0)) <= 8,
        JSON.stringify({ x, y, c, name, rgb: [...image.data.slice(offset, offset + 3)] }))
    }
    return status()
  }
  await capturePreview(page, 0)
  const standard = await change('balanced', 1)
  assert.equal(standard.gpu.groups, 2)
  assert.ok(standard.gpu.bytes > 64 * MiB)
  const small = await change('compact', 2)
  assert.equal(small.gpu.groups, 1)
  assert.equal(small.gpu.limited, 1)
  assert.ok(small.gpu.bytes < 64 * MiB)
  const large = await change('extended', 3)
  assert.equal(large.gpu.groups, 2)
  assert.equal(large.gpu.limited, 0)
  const active = await page.evaluate(async () => {
    const { runtime } = window.test
    const start = performance.now()
    while (!runtime.resourceStats().audio.bytes && performance.now() - start < 3000) await new Promise(requestAnimationFrame)
    return { before: runtime.resourceStats(), freed: runtime.clearIdleCache(), after: runtime.resourceStats() }
  })
  assert.ok(active.before.audio.bytes > 0)
  assert.equal(active.before.memory.protectedBytes, active.before.audio.bytes)
  assert.equal(active.freed, 0)
  assert.equal(active.after.audio.bytes, active.before.audio.bytes)
  await capturePreview(page, 50)
  const freed = await page.evaluate(() => window.test.runtime.clearIdleCache())
  assert.equal(freed, active.before.audio.bytes)
  const after = await status()
  assert.equal(after.memory.bytes, 0)
  assert.equal(after.gpu.contexts, 1)
  assert.deepEqual(await page.evaluate(() => window.test.errors), [])
  await page.evaluate(() => window.test.runtime.dispose())
  const closed = await status()
  assert.equal(closed.gpu.bytes, 0)
  assert.equal(closed.gpu.contexts, 0)
  assert.equal(closed.memory.bytes, 0)
  console.log('PASS 4K texture limit, group fallback, intact RGB, pending sound protection and idle release', { nativeOnly })
} finally {
  await preview?.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
