import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createImageReader, imageFrameIndex } from '../src/motion/adapters/image-sequence.js'
import { captureAsset } from '../src/motion/assets.js'
import { normalizeTimeline, compileTimeline, splitClipAt, trimClipAt } from '../src/motion/timeline-ops.js'
import { sourceAdapter, mediaFile } from '../src/motion/source-adapters.js'
import { pictureAt } from '../src/motion/render-graph.js'
import { frameRequests } from '../src/motion/compositor/composition-planner.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { writeTimeline } from '../src/motion/project.js'
import { decodePng } from '../src/raster.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'

const ends = [100000, 300000, 600000]
for (const [time, expected] of [[0, 0], [99999, 0], [100000, 1], [299999, 1], [300000, 2], [600000, 0], [1300000, 1]]) {
  assert.equal(imageFrameIndex(ends, 3, Infinity, time), expected)
}
assert.equal(imageFrameIndex([100000], 3, 0, 3000000), 1)
assert.equal(imageFrameIndex(ends, 3, 0, 600000), 2)
assert.equal(imageFrameIndex(ends, 3, 1, 600000), 0)
assert.equal(imageFrameIndex(ends, 3, 1, 1200000), 2)
assert.equal(imageFrameIndex([], 1, 0, 1234567), 0)

// Retire an instance while its first frame is in flight. Even a decoder
// that fulfills the request after close must not leak or draw that frame.
{
  const original = Object.getOwnPropertyDescriptor(globalThis, 'ImageDecoder')
  let decoded, finish, released = 0, closed = 0
  const started = new Promise((ready) => { decoded = ready })
  class DelayedDecoder {
    static isTypeSupported() { return true }
    tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 3 } }
    completed = Promise.resolve()
    decode() { decoded(); return new Promise((resolve) => { finish = resolve }) }
    close() { closed++ }
  }
  Object.defineProperty(globalThis, 'ImageDecoder', { value: DelayedDecoder, configurable: true })
  try {
    const canvas = { width: 10, height: 10, getContext: () => ({ drawImage: () => assert.fail('obsolete image') }) }
    const reader = createImageReader(canvas, 'data:image/gif;base64,R0lG', 'late.gif')
    const task = reader.request(0, 60)
    await started
    assert.equal(reader.request(8, 60), task)
    reader.dispose()
    finish({ image: { close() { released++ } } })
    await task
    reader.present()
    assert.deepEqual([released, closed, canvas.width, canvas.height], [1, 1, 0, 0])
  } finally {
    if (original) Object.defineProperty(globalThis, 'ImageDecoder', original)
    else delete globalThis.ImageDecoder
  }
}

const width = 320, height = 180, fps = 20, durationInFrames = 60
const shots = ['color.gif', 'loop.webp', 'still.avif'].map((file, i) => ({
  id: 's' + i, recipeId: 'image', file, sourceDurationFrames: 1, previewFile: 'thumb.png',
}))
const clip = (id, shotId, startFrame, durationFrames, extra) => ({ id, shotId, startFrame, durationFrames, ...extra })
const original = normalizeTimeline({ version: 2, width, height, fps, durationInFrames, shots, tracks: [
  { id: 'main', role: 'main', clips: [
    clip('animated', 's0', 0, 24), clip('web', 's1', 24, 12), clip('static', 's2', 36, 12),
    clip('left', 's0', 48, 12, { transform: { x: -80, scale: .5 } }),
  ] },
  { id: 'top', role: 'overlay', clips: [clip('right', 's0', 48, 12, { inOffset: 6, transform: { x: 80, scale: .5 } })] },
] })
const timeline = splitClipAt(original, 'animated', 7, 'after')
const plan = compileTimeline(timeline)
const after = plan.shots.find((s) => s.id === 'after')
assert.equal(after.inOffset, 7)
assert.equal(trimClipAt(timeline, 'after', 'left', 14).tracks[0].clips[1].inOffset, 14)
assert.equal(pictureAt(after, 14).sourceFrame, 14)
assert.equal(sourceAdapter(after).timed, true)
assert.equal(mediaFile({ ...shots[0], preview: true }), shots[0].file)
assert.equal(frameRequests({ layers: [{ clip: after, state: pictureAt(after, 14) }] })[0].engine, 'image-sequence')
assert.equal(resolveExportBackend(timeline, { backend: 'drawai', operation: 'full' }).backend, 'drawai')
console.log('PASS variable frame duration, finite and infinite repeats, split time and original media selection')
if (process.argv.includes('--unit')) process.exit(0)

// Tiny GIF89a with 100/200/300 ms frames. Clear the LZW table between
// pixels so the fixture stays deterministic across FFmpeg versions.
const colors = [[245, 18, 20], [22, 245, 24], [18, 21, 245]]
function gif() {
  const bytes = [...Buffer.from('GIF89a'), 16, 0, 9, 0, 0xf1, 0, 0, ...colors.flat(), 0, 0, 0,
    33, 255, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0]
  for (let i = 0; i < 3; i++) {
    const data = [], codes = []
    for (let p = 0; p < 16 * 9; p++) codes.push(4, i)
    codes.push(5)
    let bits = 0, n = 0
    for (const value of codes) {
      bits |= value << n
      n += 3
      if (n >= 8) { data.push(bits & 255); bits >>= 8; n -= 8 }
    }
    if (n) data.push(bits)
    bytes.push(33, 249, 4, 4, (i + 1) * 10, 0, 0, 0, 44, 0, 0, 0, 0, 16, 0, 9, 0, 0, 2, data.length, ...data, 0)
  }
  return Buffer.from([...bytes, 59])
}

const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
const temp = resolve('.tmp')
mkdirSync(temp, { recursive: true })
const dir = mkdtempSync(join(temp, 'drawai-image-clock-'))
const frames = [0, 1, 2, 5, 6, 7, 11, 12, 14, 18, 23, 24, 26, 28, 30, 35, 36, 47, 48, 51, 54, 59]
const color = (image, x, channel, frame) => {
  const index = 4 * (90 * width + x)
  const pixel = [...image.data.subarray(index, index + 3)]
  assert.ok(pixel[channel] > 190 && pixel.filter((_, i) => i !== channel).every((v) => v < 80), JSON.stringify({ frame, x, pixel, channel }))
}
function verify(bytes, frame) {
  const image = decodePng(bytes)
  const id = (n) => n % 12 < 2 ? 0 : n % 12 < 6 ? 1 : 2
  if (frame < 24) color(image, 160, id(frame), frame)
  else if (frame < 36) color(image, 160, Math.floor((frame - 24) / 2) % 3, frame)
  else if (frame < 48) color(image, 160, 1, frame)
  else {
    color(image, 80, id(frame - 48), frame)
    color(image, 240, id(frame - 48 + 6), frame)
  }
}
async function stills(backend) {
  const job = renderProject(dir, { backend, operation: 'still', frames })
  assert.equal(job.backend, backend)
  const saved = (await job.promise).frames
  assert.equal(saved.length, frames.length)
  for (const { filename, frame } of saved) verify(readFileSync(join(dir, '.out', 'qa', filename)), frame)
  console.log('PASS', backend, 'variable-rate GIF/WebP, still AVIF and two simultaneous image offsets')
}
try {
  const assets = join(dir, 'original')
  mkdirSync(assets)
  writeFileSync(join(assets, 'color.gif'), gif())
  const data = Buffer.concat(colors.map((rgb) => Buffer.alloc(64 * 36 * 3, Buffer.from(rgb))))
  writeFileSync(join(dir, 'pixels.rgb'), data)
  await runFfmpeg(['-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', '64x36', '-framerate', '10',
    '-i', 'pixels.rgb', '-c:v', 'libwebp_anim', '-lossless', '1', '-loop', '0', 'original/loop.webp'], { cwd: dir })
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=0x16f518:size=64x36', '-frames:v', '1', '-c:v', 'libaom-av1',
    '-cpu-used', '8', 'original/still.avif'], { cwd: dir })
  for (const { file } of shots) {
    const item = await captureAsset(dir, join(assets, file))
    assert.equal(item.file, file)
    assert.deepEqual([item.width, item.height], file === 'color.gif' ? [16, 9] : [64, 36])
  }
  console.log('PASS asset import and dimensions for GIF, animated WebP and AVIF')
  writeTimeline(dir, timeline)
  await stills('drawai')
  for (const nativeOnly of [true, false]) {
    const preview = await openMotionPreview(dir, timeline, { nativeOnly })
    try {
      for (const frame of [...frames].reverse()) verify(await capturePreview(preview.page, frame), frame)
      const status = await preview.page.evaluate(async () => {
        const { runtime } = window.test
        for (let i = 0; i < 40; i++) runtime.seekTo((i * 17) % 60)
        runtime.seekTo(5)
        await new Promise((done) => setTimeout(done, 290))
        return { errors: window.test.errors, backend: window.test.backends.at(-1) }
      })
      assert.deepEqual(status.errors, [])
      assert.match(status.backend, /WebCodecs/)
      verify(await capturePreview(preview.page, 5), 5)
      console.log('PASS reverse and superseded seeks', nativeOnly ? 'native' : 'bundle')
    } finally { await preview.close() }
  }
  await stills('remotion')
} finally {
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
