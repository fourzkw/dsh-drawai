// A CSS card reads theme variables through its shadow boundary. The page
// and both cards must use the same interpolated palette during the dissolve.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseFragment } from 'parse5'
import { compileWebScene } from '../src/motion/web-scene.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { writeTimeline } from '../src/motion/project.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { decodePng } from '../src/raster.js'
import { openMotionPreview, capturePreview } from './motion-preview-test.mjs'

const width = 320, height = 180, fps = 24
const card = compileWebScene(parseFragment(
  '<section data-width="320" data-height="180" data-duration="0.5">' +
  '<div style="height:40px;width:40px;background:var(--drawai-style-accent)"></div></section>'))
const base = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames: 24, shots: [],
  tracks: [{ id: 'main', role: 'main', clips: [] }],
})
const timeline = applyTimelineCommands(base, [
  { op: 'create_graphic', sourceId: 'card', graphic: card },
  { op: 'insert_clip', shotId: 'card', role: 'main', clipId: 'a', startFrame: 0, durationFrames: 12 },
  { op: 'insert_clip', shotId: 'card', role: 'main', clipId: 'b', startFrame: 12, durationFrames: 12 },
  { op: 'set_clip_style', clipId: 'a', style: { palette: { page: '#f00', accent: '#00ff00' } } },
  { op: 'set_clip_style', clipId: 'b', style: { palette: { page: '#0000ff', accent: '#ffff00' } } },
  { op: 'add_transition', transitionId: 'swap', fromClipId: 'a', toClipId: 'b', type: 'color_morph', durationFrames: 9 },
]).timeline
assert.equal(resolveExportBackend(timeline, { backend: 'drawai' }).backend, 'drawai')
const frames = [0, 8, 10, 12, 14, 16, 23]
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-palette-'))
function check(image, frame) {
  const t = Math.max(0, Math.min(1, (frame - 8) / 8))
  function pixel(x, expected) {
    const offset = (16 * width + x) * 4
    const actual = [...image.data.slice(offset, offset + 3)]
    assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) < 3), JSON.stringify({ frame, x, actual, expected }))
  }
  pixel(96, [255 * (1 - t), 0, 255 * t])
  pixel(16, [255 * t, 255, 0])
}
let preview
try {
  mkdirSync(join(dir, 'assets'))
  writeTimeline(dir, timeline)
  for (const backend of ['drawai', 'remotion']) {
    const job = renderProject(dir, { backend, operation: 'still', frames })
    assert.equal(job.backend, backend)
    for (const item of (await job.promise).frames) {
      check(decodePng(readFileSync(join(dir, '.out', 'qa', item.filename))), item.frame)
      if (backend === 'drawai') assert.doesNotMatch(item.compositor, /Remotion/)
    }
    console.log('PASS color_morph background and CSS custom properties', backend)
  }
  const fontFaces = availableBundledFontFaces(dir).filter((f) => f.family === 'Noto Sans SC')
  preview = await openMotionPreview(dir, timeline, { fontFaces, nativeOnly: true })
  for (const frame of frames.toReversed()) check(decodePng(await capturePreview(preview.page, frame)), frame)
  const status = await preview.page.evaluate(() => ({ errors: window.test.errors, modes: window.test.backends }))
  assert.deepEqual(status.errors, [])
  assert.ok(status.modes.every((label) => !label.includes('Remotion') && !label.includes('需视频运行时')))
  console.log('PASS independent HTML color transition in reverse, no compatibility player')
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
