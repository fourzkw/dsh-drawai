import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { exposureSamples, temporalAccumulator } from '../src/motion/export/temporal.js'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { renderProject } from '../src/motion/render.js'
import { resolveRenderSettings } from '../src/motion/render-settings.js'
import { writeTimeline } from '../src/motion/project.js'
import { pictureAt } from '../src/motion/render-graph.js'
import { decodePng } from '../src/raster.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { codeGraphic } from '../src/motion/code-scene.js'

const graphic = (source) => codeGraphic({ preset: 'code', program: { runtime: 'canvas', source, controls: [] } })
const width = 320, height = 180, fps = 30
const timeline = normalizeTimeline({ version: 2, width, height, fps, durationInFrames: 8, audioMix: { normalize: false },
  shots: [
    { id: 'bar', recipeId: 'graphic', sourceDurationFrames: 4, graphic: graphic(
      'ctx.fillStyle="#ffffff";ctx.fillRect(10+frame*64,10,8,18);ctx.fillRect(280,10,20,18)') },
    { id: 'pose', recipeId: 'graphic', sourceDurationFrames: 4, graphic: graphic(
      'ctx.fillStyle="#0000ff";ctx.fillRect(10,80,8,18)') },
    { id: 'react', recipeId: 'scene', file: 'scene-motion.tsx', sourceDurationFrames: 4 },
    { id: 'cut', recipeId: 'graphic', sourceDurationFrames: 4, graphic: graphic(
      'ctx.fillStyle="#00ff00";ctx.fillRect(0,0,width,height)') },
  ], tracks: [
    { id: 'main', role: 'main', clips: [{ id: 'a', shotId: 'bar', startFrame: 0, durationFrames: 4 },
      { id: 'b', shotId: 'cut', startFrame: 4, durationFrames: 4 }] },
    { id: 'overlay', role: 'overlay', clips: [{ id: 'react-1', shotId: 'react', startFrame: 0, durationFrames: 4 }] },
    { id: 'overlay2', role: 'overlay', clips: [{ id: 'pose-1', shotId: 'pose', startFrame: 0, durationFrames: 4,
      keyframes: [{ property:'transform.x', frame: 0, value: 0 }, { property:'transform.x', frame: 3, value: 192 }] }] },
  ] })
const sample = pictureAt(compileTimeline(timeline).shots.at(-1), .25)
assert.equal(sample.sourceFrame, .25)
assert.equal(sample.transform.x, 16)
assert.equal(resolveRenderSettings(timeline, { samples: 3.9 }).samples, 4)
assert.deepEqual(exposureSamples({ samples: 4, shutter: 1 }).offsets, [.125, .375, .625, .875])
assert.equal(exposureSamples({ samples: 8, shutter: 0 }).count, 1)
assert.throws(() => exposureSamples({ samples: 1.5 }), /采样/)
assert.throws(() => temporalAccumulator(8192, 8192, 2), /16M/)
const cancelled = new AbortController()
const mixer = temporalAccumulator(2, 2, 4, cancelled.signal)
cancelled.abort(new Error('stop samples'))
await assert.rejects(mixer.add(Buffer.alloc(0), 0), /stop samples/)
await mixer.stop()
console.log('PASS fractional scene and keyframe clocks, shutter placement, cancellation and memory limits')
if (process.argv.includes('--unit')) process.exit(0)

mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp', 'motion-shutter-'))
const pixel = (png, x, y) => [...png.data.slice((y*width+x)*4, (y*width+x)*4+3)]
const black = [0,0,0]
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
try {
  mkdirSync(join(dir,'assets'))
  writeFileSync(join(dir,'scene-motion.tsx'), 'import {useCurrentFrame} from "remotion"; export default function R(){return <div style={{position:"absolute",left:10+useCurrentFrame()*64,top:45,width:8,height:18,background:"#ff0000"}}/>}')
  writeTimeline(dir, timeline)
  const collected = new Map()
  const opts = { isolatedScenes: true, timeline, backend: 'drawai' }
  for (const samples of [1,4,8]) {
    const started = Date.now()
    const frames = new Map()
    const render = { samples, shutter: 1 }
    const result = await renderProject(dir, { ...opts, operation: 'still', frames: [0,1,2,3,4,6], render,
      onStill(frame, bytes) { frames.set(frame, bytes) } }).promise
    assert.equal(result.exposure.count, samples)
    assert.equal(result.frames[0].samples, samples)
    const frame = decodePng(frames.get(0))
    const level = { 1: 255, 4: 137, 8: 99 }[samples]
    const xs = exposureSamples(render).offsets.map((offset) => 14 + offset*64)
    for (const x of xs) {
      assert.deepEqual(pixel(frame, x, 20), [level,level,level], 'Canvas ' + x)
      assert.deepEqual(pixel(frame, x, 51), [level,0,0], 'TSX ' + x)
      assert.deepEqual(pixel(frame, x, 85), [0,0,level], 'keyframes ' + x)
    }
    if (samples > 1) assert.deepEqual(pixel(frame, 10, 20), black)
    assert.deepEqual(pixel(frame, 289, 19), [255,255,255])
    const edge = decodePng(frames.get(3))
    assert.deepEqual(pixel(edge, 205, 20), [255,255,255])
    assert.deepEqual(pixel(edge, 120, 120), black)
    assert.deepEqual(pixel(decodePng(frames.get(4)), 205, 20), [0,255,0])
    assert.equal(sha(frames.get(4)), sha(frames.get(6)))
    collected.set(samples, frames)
    if (process.env.DRAWAI_EXPOSURE_EVIDENCE) writeFileSync(join(process.env.DRAWAI_EXPOSURE_EVIDENCE, 'sampling-' + samples + '.png'), frames.get(0))
    console.log('PASS linear-light subframes, held frame and hard cut', { samples, level, ms: Date.now()-started })
  }
  const movie = join(dir,'timing.mp4')
  const result = await renderProject(dir, { ...opts, operation:'full', output:movie, render:{ samples:4, shutter:1 } }).promise
  assert.equal(result.qa.exposure.count, 4)
  let checked = 0
  for (const row of result.qa.frames) {
    if (!collected.get(4).has(row.frame)) continue
    assert.equal(row.sha256, sha(collected.get(4).get(row.frame)))
    checked++
  }
  assert.ok(checked >= 2)
  const png = join(dir,'first.png')
  await runFfmpeg(['-i',movie,'-frames:v','1',png],{ cwd:dir })
  const coded = pixel(decodePng(readFileSync(png)), 22, 20)
  assert.ok(coded.every((v) => Math.abs(v-137) < 10), String(coded))
  console.log('PASS H.264 samples verified from decoded film and exact lossless QA hashes', { checked, coded })
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }

if (!process.argv.includes('--render-only')) {
  const { agentFixture } = await import('./check-agent-bridge.mjs')
  const f = await agentFixture()
  try {
    const { url } = await f.post('workbench-session', { path: f.path })
    const token = new URL(url, 'http://localhost').searchParams.get('token')
    const args = { samples: 4, shutter: .65, sampleCaptions: true }
    const { payload } = await f.host.workbench(token, 'exposure-preview', { ...args, baseRevision: f.revision, frame: 15 })
    assert.ok(payload.ok, payload.error)
    assert.equal(payload.exposure.count, 4)
    assert.equal(payload.sha256, sha(Buffer.from(payload.image, 'base64')))
    const preview = (options) => f.host.tool('dsh', 'motion_preview', { path: f.path, frames: [15], ...options })
    const report = JSON.parse((await preview({ ...args, review: true })).details)
    assert.equal(report.frames[0].sha256, payload.sha256)
    assert.deepEqual(report.exposure, payload.exposure)
    const ordinary = JSON.parse((await preview(args)).details)
    assert.equal(ordinary.frames[0].sha256, payload.sha256)
    assert.deepEqual(ordinary.exposure, payload.exposure)
    const stale = await f.host.workbench(token, 'exposure-preview', { ...args, baseRevision: 'old', frame: 15 })
    assert.equal(stale.payload.ok, false)
    await assert.rejects(preview({ samples: 2.1 }), /samples/)
    await assert.rejects(preview({ shutter: 1.1 }), /shutter/)
    console.log('PASS DSH workbench, review and ordinary still use the same exposure, SHA-256', payload.sha256)
  } finally { await f.close() }
}
