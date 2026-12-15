import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { importGlb } from '../src/motion/glb.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { decodePng } from '../src/raster.js'
import { glbFixture } from './motion-glb-fixture.mjs'
import { openMotionPreview, capturePreview } from './motion-preview-test.mjs'

const model = importGlb(glbFixture((doc) => {
  doc.nodes.pop()
  doc.nodes[0].children.pop()
  doc.nodes[1].translation[2] = .55
  doc.nodes[2].matrix[14] = -.55
}))
for (const change of [{ focusBlur: 17 }, { focusDistance: 0 }, { focusBlur: -.1 }, { focusDistance: 41 }])
  assert.throws(() => graphicOptions(model, change))
const legacy = graphicOptions(model)
assert.equal(Object.hasOwn(legacy, 'focusBlur'), false)
assert.equal(Object.hasOwn(legacy, 'focusDistance'), false)
assert.equal(graphicOptions(legacy, { focusBlur: 0 }).focusBlur, 0)
assert.equal(graphicOptions(legacy, { focusDistance: 5.5 }).focusDistance, 5.5)
assert.deepEqual(graphicOptions(legacy), legacy)
const width = 640, height = 360, dz = .55 * 3.25 / Math.hypot(1.9, .9, 1.1)
const timeline = normalizeTimeline({ version: 2, width, height, fps: 30, durationInFrames: 30,
  shots: [{ id: 'model', recipeId: 'graphic', graphic: { ...model, turns: 0, focusBlur: 16, background: 'transparent' },
    sourceDurationFrames: 30 }],
  tracks: [{ id: 'main', role: 'main', clips: [{ id: 'pull', shotId: 'model', startFrame: 0, durationFrames: 30,
    keyframes: [{ property: 'camera.focusDistance', frame: 0, value: 5.95 - dz },
      { property: 'camera.focusDistance', frame: 20, value: 5.95 + dz },
      { property: 'camera.focusBlur', frame: 20, value: 16 }, { property: 'camera.focusBlur', frame: 29, value: 0 }] }] }] })
console.log('PASS legacy camera and invalid depth controls')
if (process.argv.includes('--unit')) process.exit(0)

function energy({ data }) {
  return [0, 1].map((side) => {
    let energy = 0
    for (let y = 1; y < height; y++) for (let x = side * width / 2 + 10; x < (side + 1) * width / 2 - 10; x++) {
      const i = 4 * (y * width + x) + side
      energy += (data[i] - data[i - 4 * width]) ** 2
    }
    return Math.round(energy / 1000)
  })
}
const root = resolve('.tmp')
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(join(root, 'depth-'))
let preview
try {
  mkdirSync(join(dir, 'assets'))
  writeTimeline(dir, timeline)
  const frames = [0, 20, 10, 29, 20]
  const result = await renderProject(dir, { backend: 'drawai', operation: 'still', frames }).promise
  const values = result.frames.map((r) => energy(decodePng(readFileSync(join(dir, '.out', 'qa', r.filename)))))
  console.log('Depth edges, red near / green far', values)
  assert.equal(result.frames[1].sha256, result.frames[4].sha256)
  const [near, far, mid, off] = values
  for (let i = 0; i < 2; i++) {
    const sharp = (i ? far : near)[i], soft = (i ? near : far)[i]
    assert.ok(sharp > 2 * soft && sharp > mid[i] && off[i] > 2 * soft)
  }
  preview = await openMotionPreview(dir, timeline, { nativeOnly: true })
  for (const i of [3, 1, 0, 2, 1]) {
    const live = energy(decodePng(await capturePreview(preview.page, frames[i])))
    for (let side = 0; side < 2; side++)
      assert.ok(Math.abs(live[side] / values[i][side] - 1) < .05, JSON.stringify({ live, expected: values[i] }))
  }
  console.log('PASS near and far planes reverse sharpness, disabled lens, reverse seek and live parity')
} finally {
  await preview?.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
