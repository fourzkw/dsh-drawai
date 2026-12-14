// Optional real HyperFrames + GSAP test. No npm install or automatic tool
// download in this test. See docs/motion-editing-engine.md for setup.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { promises as fs, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, copyFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { normalizeTimeline, workbenchPlanOf } from '../src/motion/timeline.js'
import { writeTimeline, readTimeline } from '../src/motion/project.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { generateSource } from '../src/motion/generate-source.mjs'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { renderProject } from '../src/motion/render.js'
import { decodePng } from '../src/raster.js'
import { videoNeedsPreview } from '../src/motion/preview-media.js'
import { mediaFile } from '../src/motion/source-adapters.js'
import { openMotionPreview, capturePreview } from './motion-preview-test.mjs'

const executable = process.env.DRAWAI_HYPERFRAMES_CLI
const require = createRequire(executable ? resolve(executable) : import.meta.url)
const gsap = process.env.DRAWAI_GSAP_PATH || require.resolve('gsap/dist/gsap.min.js')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'hyperframes-test-'))
const options = { engine: 'hyperframes', input: 'scenes/lower third/index.html', transparent: true, id: 'label', executable }

try {
  const source = join(dir, 'scenes', 'lower third')
  mkdirSync(source, { recursive: true })
  mkdirSync(join(dir, 'assets'))
  copyFileSync(gsap, join(source, 'gsap.min.js'))
  writeFileSync(join(source, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body { margin:0; background: transparent }
#title { position:absolute; left:0; top:60px; width:100px; height:60px; background:#20d0cf }
</style></head><body>
<div id="root" data-composition-id="main" data-duration="1" data-start="0" data-width="320" data-height="180"
     style="width:320px;height:180px;overflow:hidden;position:relative;background:transparent">
  <div data-start="0" data-duration="1" data-track-index="0" id="title" class="clip"></div>
</div>
<script src="./gsap.min.js"></script>
<script>
const tl = gsap.timeline({paused:true})
tl.to("#title", { x:216, duration:1, ease:"none" }, 0)
window.__timelines = { main:tl }
</script></body></html>`)
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=red:size=320x180', '-frames:v', '1', 'assets/red.png'], { cwd: dir })
  writeTimeline(dir, normalizeTimeline({
    version: 2, width: 320, height: 180, fps: 24, durationInFrames: 24,
    shots: [{ id: 'red', file: 'red.png', recipeId: 'image', sourceDurationFrames: 24 }],
    tracks: [{ id: 'main', role: 'main', clips: [{ id: 'base', shotId: 'red', startFrame: 0, durationFrames: 24 }] }],
  }))
  // Reproduce a directory left locked by a renderer after it has already
  // produced the asset. It must not turn a committed edit into a rejection.
  const remove = fs.rm
  const warn = console.warn
  const cleanup = []
  let result
  try {
    fs.rm = async (path, args) => {
      if (typeof path !== 'string' || dirname(path) !== join(dir, '.out', 'generated')) return remove(path, args)
      assert.ok(args.maxRetries > 0 && args.retryDelay > 0)
      throw Object.assign(new Error('test directory in use'), { code: 'EBUSY' })
    }
    console.warn = (...args) => { if (args.at(-1) === 'EBUSY') cleanup.push(args); else warn(...args) }
    result = await generateSource(dir, options)
    await assert.rejects(generateSource(dir, { ...options, force: true, executable: join(dir, 'missing-cli.mjs') }),
      (error) => error.code === 'ENOENT')
  } finally {
    fs.rm = remove
    console.warn = warn
  }
  assert.equal(cleanup.length, 2)
  console.log('PASS a locked render directory masks neither the original error nor a committed asset')
  assert.equal(result.reused, false)
  assert.match(result.file, /\.webm$/)
  const saved = readTimeline(dir)
  const label = saved.shots.find((s) => s.id === 'label')
  assert.equal(label.sourceDurationFrames, 24)
  assert.ok(label.generator.transparent)
  assert.deepEqual(label.generator.dependencies, ['scenes/lower third/gsap.min.js'])
  assert.equal(videoNeedsPreview({ ...label, width: 1920 }), false)
  assert.ok((await generateSource(dir, options)).reused)
  console.log('PASS isolated HyperFrames render, asset registration, GSAP dependency and cache reuse')
  const timeline = applyTimelineCommands(saved, [{ op: 'insert_clip', clipId: 'title', shotId: 'label', role: 'overlay',
    startFrame: 0, durationFrames: 24 }]).timeline
  const plan = workbenchPlanOf(timeline)
  assert.equal(mediaFile({ ...plan.shots[1], previewVideo: 'opaque.mp4' }), result.file)
  writeTimeline(dir, timeline)
  function inspect(image, frame) {
    const pixel = (x) => {
      const at = (90 * image.width + x) * 4
      return [...image.data.subarray(at, at + 3)]
    }
    const outside = pixel(frame < 12 ? 280 : 20)
    const inside = pixel(frame * 9 + 48)
    console.log('frame', frame, { outside, inside })
    assert.ok(outside[0] > 215 && outside[1] < 25 && outside[2] < 25, '透明背景覆盖了主视频')
    assert.ok(inside[0] < 70 && inside[1] > 175 && inside[2] > 175, 'GSAP 动画颜色或位置错误')
  }
  const preview = await openMotionPreview(dir, timeline)
  const frames = [2, 12, 21]
  try {
    for (const frame of frames) inspect(decodePng(await capturePreview(preview.page, frame)), frame)
    assert.equal(await preview.page.evaluate(() => window.test.backends.at(-1)), 'WebGL 2')
  } finally { await preview.close() }
  console.log('PASS transparent foreground in the DrawAI GPU preview')
  const independent = renderProject(dir, { backend: 'drawai', operation: 'still', frames })
  assert.equal(independent.backend, 'drawai')
  for (const { filename, frame } of (await independent.promise).frames)
    inspect(decodePng(readFileSync(join(dir, '.out', 'qa', filename))), frame)
  console.log('PASS transparent foreground in independent DrawAI output')
  const capture = await renderProject(dir, { operation: 'still', frames }).promise
  for (const { filename, frame } of capture.frames) inspect(decodePng(readFileSync(join(dir, '.out', 'qa', filename))), frame)
  console.log('PASS animated HyperFrames foreground and transparent pixels in real Remotion output')
} finally {
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
