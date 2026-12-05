// Pixel regression for scoped style props and the four transition compositors.
// Requires the local motion assets, video runtime, Chrome and FFmpeg.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { buildComposition } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { writeTimeline } from '../src/motion/timeline-store.js'
import { workbenchPlanOf } from '../src/motion/timeline-ops.js'

const dir = mkdtempSync(join(tmpdir(), 'drawai-style-transition-'))
const width = 160
const height = 96
const clipDuration = 12
const fps = 24
mkdirSync(join(dir, 'assets'))
writeFileSync(join(dir, 'scene.tsx'), [
  "import React from 'react'",
  "import { AbsoluteFill, useCurrentFrame } from 'remotion'",
  'export default function Scene({ style, shot }) {',
  '  const localFrame = useCurrentFrame()',
  '  return <AbsoluteFill style={{backgroundColor: style.palette.page}}>',
  "    <div style={{position:'absolute',left:8,top:8,width:12,height:12,backgroundColor:'var(--drawai-style-accent)'}} />",
  "    <div style={{position:'absolute',left:30,top:8,width:12,height:12,backgroundColor:style.palette.page.startsWith('#') ? '#ffff00' : '#00ff00'}} />",
  "    <div style={{position:'absolute',right:8,top:8,width:12,height:12,backgroundColor:localFrame === (shot.clipId === 'clip-0' ? 14 : 3) ? '#ffffff' : '#000000'}} />",
  '  </AbsoluteFill>',
  '}',
].join('\n'))

function svgSource(id, x, color) {
  const bounds = { x, y: 38, width: 20, height: 20 }
  const { y } = bounds
  writeFileSync(join(dir, 'assets', id + '.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 96" width="160" height="96">'
    + '<rect width="160" height="96" fill="#101010"/><g data-node-id="' + id + '">'
    + '<rect x="' + x + '" y="' + y + '" width="20" height="20" fill="' + color + '"/></g></svg>')
  return { id, recipeId: 'image', file: id + '.svg', elements: [{ id, bounds }] }
}

const from = svgSource('from-logo', 12, '#ff0000')
const to = svgSource('to-logo', 128, '#0000ff')
const clips = Array.from({ length: 8 }, (_, index) => ({
  id: 'clip-' + index,
  shotId: index < 6 ? 'paint' : index === 6 ? from.id : to.id,
  startFrame: index * clipDuration,
  durationFrames: clipDuration,
  inOffset: index < 6 ? 3 : 0,
}))
const base = {
  width, height, fps, durationInFrames: clips.length * clipDuration,
  style: { palette: { page: '#ff0000', accent: '#00ffff' } },
  shots: [{ id: 'paint', file: 'scene.tsx', sourceDurationFrames: 20 }, from, to],
  tracks: [{ id: 'main', kind: 'video', role: 'main', clips }],
}
const styles = [
  { op: 'create_scene', sceneId: 'blue-scene', clipIds: ['clip-1', 'clip-3', 'clip-5'], style: { palette: { background: '#0000ff' } } },
  { op: 'set_clip_style', clipId: 'clip-1', style: { palette: { accent: '#ffffff' } } },
]
const effects = ['crossfade', 'wipe', 'color_morph', 'shared_element'].map((type, index) => ({
  op: 'add_transition', transitionId: type, fromClipId: 'clip-' + index * 2, toClipId: 'clip-' + (index * 2 + 1),
  type, durationFrames: 9,
  ...(type === 'wipe' ? { direction: 'left' } : {}),
  ...(type === 'shared_element' ? { elements: [{ fromElementId: from.id, toElementId: to.id }] } : {}),
}))
const timeline = writeTimeline(dir, applyTimelineCommands(base, [...styles, ...effects]).timeline)
const preview = workbenchPlanOf(timeline)
const film = buildComposition(dir)
assert.deepEqual(preview.shots.map((clip) => clip.resolvedStyle), film.shots.map((clip) => clip.resolvedStyle))
assert.deepEqual(preview.transitions, film.transitions)
assert.deepEqual(timeline.tracks[0].clips.map((clip) => clip.startFrame), clips.map((clip) => clip.startFrame))

const output = join(dir, 'film.mp4')
await renderProject(dir, { operation: 'full', output, timeoutMs: 180000 }).promise
const raw = join(dir, 'film.rgb')
await runFfmpeg(['-i', output, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw], { cwd: dir })
const bytes = readFileSync(raw)
assert.equal(bytes.length, width * height * timeline.durationInFrames * 3)
function pixel(frame, x, y) {
  const offset = ((frame * height + y) * width + x) * 3
  return [...bytes.subarray(offset, offset + 3)]
}
function near(frame, x, y, expected, label) {
  const actual = pixel(frame, x, y)
  // The MP4 samples include H.264 chroma subsampling and YUV-to-RGB conversion.
  assert.ok(actual.every((channel, index) => Math.abs(channel - expected[index]) <= 48),
    label + ' at ' + frame + ':' + x + ',' + y + ' expected ' + expected + ', got ' + actual + ' (' + dir + ')')
}
near(0, 80, 48, [255, 0, 0], 'project color')
near(0, 14, 14, [0, 255, 255], 'CSS palette variable')
near(17, 80, 48, [0, 0, 255], 'scene color')
near(17, 14, 14, [255, 255, 255], 'clip color override')
near(10, 80, 48, [191, 0, 64], 'held incoming picture before the cut')
near(12, 80, 48, [128, 0, 128], 'cross-dissolve midpoint')
near(12, 146, 14, [255, 255, 255], 'outgoing and incoming scenes retain their source frames')
near(36, 20, 48, [0, 0, 255], 'wipe revealed side')
near(36, 140, 48, [255, 0, 0], 'wipe covered side')
near(60, 36, 14, [0, 255, 0], 'interpolated color reaches both scene components')
near(84, 80, 48, [128, 0, 128], 'shared element moves into the interpolated box')
near(84, 22, 48, [16, 16, 16], 'outgoing element is removed from its former position')
near(84, 138, 48, [16, 16, 16], 'incoming element is removed from its target position during the move')
near(91, 138, 48, [0, 0, 255], 'incoming element is restored at the end')
console.log('Style and transition render checks passed: ' + output)
