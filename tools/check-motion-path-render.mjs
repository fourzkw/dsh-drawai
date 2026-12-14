// Compare pixels after backward and out-of-order seeks. Two small colored
// fiducials measure translation and tangent rotation independently of the UI.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { decodePng } from '../src/raster.js'
import { withMotionPath } from '../lib/motion/spatial-path.js'
import { keyframeValueAt } from '../lib/motion/keyframes.js'
import { normalizeTimeline } from '../lib/motion/timeline-ops.js'
import { renderProject } from '../lib/motion/render.js'
import { writeTimeline } from '../lib/motion/project.js'
import { capturePreview, openMotionPreview } from './motion-preview-test.mjs'

const width = 480, height = 270
mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp', 'motion-curve-'))
const keys = withMotionPath([], [
  { frame: 0, x: -152, y: 54, out: [-125, -110], easing: 'easeInOut' },
  { frame: 32, x: -38, y: -43, in: [-105, -72], out: [15, -40], easing: 'spring(1.6,6)' },
  { frame: 84, x: 118, y: 37, in: [85, 66] },
], 90, true)
const timeline = normalizeTimeline({ version: 2, width, height, fps: 24, durationInFrames: 90,
  shots: [{ id: 'mark', file: 'arrow.svg', recipeId: 'image', sourceDurationFrames: 90 }],
  tracks: [{ id: 'main', role: 'main', clips: [
    { id: 'fly', shotId: 'mark', startFrame: 0, durationFrames: 90, keyframes: keys },
  ] }] })

function measure(png, frame) {
  const { data, width: w, height: h } = decodePng(png)
  assert.deepEqual([w, h], [width, height])
  function marker(channel) {
    let x = 0, y = 0, count = 0
    for (let i = 0; i < width * height; i++) {
      if (data[4 * i + channel] < 175 || data[4 * i + 1 - channel] > 65) continue
      x += i % width + .5
      y += Math.floor(i / width) + .5
      count++
    }
    assert.ok(count > 60, '丢失定位点 ' + JSON.stringify({ frame, channel, count }))
    return [x / count, y / count]
  }
  const at = (property) => keyframeValueAt(keys, 'transform.' + property, frame)
  const [x, y] = marker(0), [tx, ty] = marker(1)
  const a = at('rotation') * Math.PI / 180
  const translation = Math.hypot(x - width / 2 - at('x'), y - height / 2 - at('y'))
  const angular = Math.hypot((tx - x) - 28 * Math.cos(a), (ty - y) - 28 * Math.sin(a))
  assert.ok(translation <= 1 && angular <= 1, JSON.stringify({ frame, translation, angular, x, y, tx, ty }))
  return [x, y, tx, ty]
}

let preview
try {
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'assets', 'arrow.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">' +
    '<circle cx="240" cy="135" r="8" fill="#ff0000"/><circle cx="268" cy="135" r="6" fill="#00ff00"/></svg>')
  writeTimeline(dir, timeline)
  const frames = [0, 20, 32, 43, 58, 78, 84, 89, 17, 12, 43]
  preview = await openMotionPreview(dir, timeline, { nativeOnly: true })
  const actual = new Map()
  for (const frame of frames) actual.set(frame, measure(await capturePreview(preview.page, frame), frame))
  await preview.close()
  preview = null
  let count = 0, error = 0
  const job = renderProject(dir, { backend: 'drawai', operation: 'still', frames, onStill(frame, bytes) {
    const coordinates = measure(bytes, frame)
    for (const [index, value] of coordinates.entries()) error = Math.max(error, Math.abs(value - actual.get(frame)[index]))
    count++
  } })
  assert.equal(job.backend, 'drawai')
  const result = await job.promise
  assert.equal(result.frames[3].sha256, result.frames.at(-1).sha256)
  assert.equal(count, frames.length)
  assert.ok(error <= 1, '原生预览与导出坐标差异 ' + error)
  console.log('PASS 跳帧、回摆和朝向，预览与导出定位误差', error.toFixed(4), 'px ·', count, '帧')
} finally {
  await preview?.close()
  rmSync(dir, { force: true, recursive: true, maxRetries: 6 })
}
