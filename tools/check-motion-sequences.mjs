import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { decodePng } from '../src/raster.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { audioSpans } from '../src/motion/export/audio.js'
import { openMotionPreview, capturePreview } from './motion-preview-test.mjs'

const width = 320, height = 180, fps = 24
const main = (...clips) => ({ id: 'main', role: 'main', clips })
const sequence = (id, sourceDurationFrames, clip) => ({
  id, file: '', recipeId: 'sequence', sourceDurationFrames, sequence: { tracks: [main(clip)] },
})
const timeline = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames: 24,
  shots: [
    { id: 'video', recipeId: 'video', file: 'source.mp4', sourceDurationFrames: 48 },
    { id: 'bg', recipeId: 'image', file: 'black.png', sourceDurationFrames: 24 },
    sequence('inner', 32, { id: 'inside', shotId: 'video', startFrame: 0, inOffset: 4, durationFrames: 32 }),
    sequence('outer', 26, { id: 'group', shotId: 'inner', startFrame: 2, inOffset: 3, durationFrames: 24 }),
  ],
  tracks: [
    main({ id: 'base', shotId: 'bg', startFrame: 0, durationFrames: 24 }),
    { id: 'left', role: 'overlay', clips: [{ id: 'first', shotId: 'outer', startFrame: 3, inOffset: 2, durationFrames: 14,
      transform: { x: -80, scale: .5 } }] },
    { id: 'right', role: 'overlay', clips: [{ id: 'second', shotId: 'outer', startFrame: 5, inOffset: 12, durationFrames: 10,
      opacity: .5, transform: { x: 80, scale: .5 } }] },
  ],
})
const plan = compileTimeline(timeline)
const { spans } = audioSpans(plan, [0, 23], 48000)
assert.deepEqual(spans.map((s) => [s.trim, s.count, s.offset]), [[7 / 24, 28000, 6000], [17 / 24, 20000, 10000]])
const pilot = audioSpans(plan, [8, 16], 48000)
assert.deepEqual(pilot.spans.map((s) => [s.trim, s.count, s.offset]), [[12 / 24, 18000, 0], [20 / 24, 14000, 0]])
const unsupported = structuredClone(plan)
unsupported.shots[1].childPlan.shots[0].childPlan.shots[0].recipeId = 'scene'
assert.match(resolveExportBackend(null, { backend: 'drawai', composition: unsupported }).warning, /outer.*inner.*inside/)
console.log('PASS nested trim, range, audio sample mapping and per-child capability checks')
if (process.argv.includes('--unit')) process.exit(0)

const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-sequences-'))
const ffmpeg = (args) => runFfmpeg(args, { cwd: dir })
const frames = [5, 8, 12, 4, 0, 11, 15, 16, 7, 17, 5]
const black = [0, 0, 0]
function check(image, frame) {
  const pixel = (x, y, expected) => {
    const i = (y * width + x) * 4
    const actual = [...image.data.subarray(i, i + 3)]
    assert.ok(actual.every((v, j) => Math.abs(v - expected[j]) < 16), JSON.stringify({ frame, x, y, expected, actual }))
  }
  pixel(80, 90, frame < 3 || frame >= 17 ? black : frame < 8 ? [255, 0, 0] : [0, 0, 255])
  pixel(240, 90, frame < 5 || frame >= 15 ? black : frame < 12 ? [0, 0, 128] : [0, 128, 0])
  pixel(80, 24, black)
}

try {
  mkdirSync(join(dir, 'assets'))
  await ffmpeg(['-f', 'lavfi', '-i', 'color=black:s=320x180', '-frames:v', '1', 'assets/black.png'])
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=320x180:r=24:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=480:sample_rate=48000:duration=2',
    '-vf', "drawbox=c=blue:t=fill:enable='gte(n,12)',drawbox=c=lime:t=fill:enable='gte(n,24)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', 'assets/source.mp4'])
  const job = renderProject(dir, { timeline, backend: 'drawai', operation: 'still', frames })
  assert.equal(job.backend, 'drawai')
  for (const item of (await job.promise).frames) {
    check(decodePng(readFileSync(join(dir, '.out', 'qa', item.filename))), item.frame)
    assert.doesNotMatch(item.compositor, /Remotion/)
  }
  console.log('PASS independent instancing of two doubly nested layers at different local times')
  const full = renderProject(dir, { timeline, backend: 'drawai', operation: 'full' })
  assert.equal((await full.promise).frames, 24)
  await ffmpeg(['-i', full.output, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', 'sound.f32'])
  const bytes = readFileSync(join(dir, 'sound.f32'))
  const data = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  const rms = (frame) => Math.sqrt(data.subarray(frame * 2000, (frame + 1) * 2000).reduce((sum, n) => sum + n * n, 0) / 2000)
  assert.ok(rms(1) < .001 && rms(4) > .04 && rms(8) > 1.8 * rms(4) && rms(15) > .04 && rms(19) < .001)
  console.log('PASS original audio enters, doubles, leaves and stops at nested parent bounds')
  const preview = await openMotionPreview(dir, timeline)
  try {
    for (const frame of frames) {
      check(decodePng(await capturePreview(preview.page, frame)), frame)
      assert.doesNotMatch(await preview.page.evaluate(() => window.test.backends.at(-1)), /Remotion/)
    }
    assert.equal(await preview.page.evaluate(() => document.querySelectorAll('[data-drawai-surface="sequence"]').length), 4)
    console.log('PASS hybrid preview preserves local positions, opacity and transform with no embedded Remotion player')
  } finally { await preview.close() }
} finally {
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
