// Opt-in integration test. Requires the DrawAI FFmpeg and Remotion runtimes.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { normalizeTimeline, timelineRevision } from '../src/motion/timeline.js'
import { renderProject } from '../src/motion/render.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { cachePreviewRange } from '../src/motion/preview-cache.js'
import { workbenchBundleKey } from '../src/motion/workbench.js'
import { previewVideoDirectory } from '../src/motion/preview-media.js'

const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'engine-render-'))
const ffmpeg = (args) => runFfmpeg(args, { cwd: dir })
const width = 320, height = 180, fps = 24
const edit = (timeline, ...operations) => applyTimelineCommands(timeline, operations).timeline
async function decode(file, frames) {
  const info = await ffmpeg(['-i', file, '-map', '0:v', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'video.rgb'])
  assert.match(info, /Audio: aac/)
  const audio = await ffmpeg(['-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'])
  const level = /mean_volume: ([-.0-9]+) dB/.exec(audio)
  assert.ok(level && Number(level[1]) > -50, 'test tone was lost')
  const video = readFileSync(join(dir, 'video.rgb'))
  assert.equal(video.length, width * height * 3 * frames)
  return (frame, expected, x = 160, y = 90) => {
    const i = ((frame * height + y) * width + x) * 3
    const pixel = [...video.subarray(i, i + 3)]
    assert.ok(pixel.every((channel, c) => Math.abs(channel - expected[c]) < 30),
      'frame ' + frame + ' at ' + [x, y] + ' expected ' + expected + ' got ' + pixel)
  }
}

try {
  mkdirSync(join(dir, 'assets'))
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=320x180:r=24:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
    '-vf', "drawbox=c=blue:t=fill:enable='gte(n,24)',drawbox=c=lime:t=fill:enable='gte(n,36)',scale=in_color_matrix=bt601:out_color_matrix=bt709,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', 'assets/test.mp4'])
  const timeline = normalizeTimeline({
    version: 2, width, height, fps, durationInFrames: 48,
    shots: [{ id: 'video', recipeId: 'video', sourceDurationFrames: 48, file: 'test.mp4' }],
    tracks: [{ id: 'main', role: 'main', clips: [] }],
  })
  const direct = edit(timeline,
    { op: 'arrange_sources', shotIds: ['video'], idPrefix: 'shot' },
    { op: 'split_clip', clipId: 'shot-0', frame: 24, rightClipId: 'last' })
  const request = { operation: 'full', backend: 'ffmpeg' }
  const job = renderProject(dir, { ...request, timeline: direct, output: join(dir, 'direct.mp4') })
  assert.equal(job.backend, 'ffmpeg')
  await job.promise
  const pixel = await decode(job.output, 48)
  pixel(23, [255, 0, 0])
  pixel(24, [0, 0, 255])
  pixel(47, [0, 255, 0])
  console.log('PASS FFmpeg cut and audio, 48 frames')

  writeFileSync(join(dir, 'scene-1.tsx'), `import React from 'react'
    export default function Scene({parameters}) {
      return <div style={{width:'100%',height:'100%',backgroundColor:parameters.color}}/>
    }`)
  const mixed = edit({ ...direct, shots: [...direct.shots,
    { id: 'scene', recipeId: 'scene', sourceDurationFrames: 24, file: 'scene-1.tsx' }] },
    { op: 'insert_clip', role: 'overlay', startFrame: 0, durationFrames: 8, shotId: 'scene', clipId: 'title' },
    { op: 'update_clip', clipId: 'title', patch: { parameters: { color: 'yellow' } } },
    { op: 'capture_sequence', clipIds: ['shot-0', 'title'], sourceId: 'intro' },
    { op: 'delete_clip', clipId: 'title' },
    { op: 'replace_clip_asset', clipId: 'shot-0', shotId: 'intro' },
    { op: 'update_clip', clipId: 'last', patch: { speed: 0.5, appearance: { mask: 'circle', crop: [20, 0, 0, 0] } } },
    { op: 'split_clip', clipId: 'last', frame: 39, rightClipId: 'tail' })
  writeTimeline(dir, mixed)
  const restored = readTimeline(dir)
  const opts = { frame: 24, baseRevision: timelineRevision(restored), bundleKey: workbenchBundleKey(dir, restored) }
  const cached = await cachePreviewRange(dir, opts, renderProject)
  assert.equal(cached.reused, false)
  assert.equal((await cachePreviewRange(dir, opts, renderProject)).reused, true)
  const check = async (path) => {
    const frame = await decode(path, 72)
    frame(4, [255, 255, 0])
    frame(12, [255, 0, 0])
    frame(30, [0, 0, 255])
    frame(30, [0, 0, 0], 160, 20)
    frame(30, [0, 0, 0], 20, 90)
    frame(41, [0, 0, 255])
    frame(50, [0, 255, 0])
    frame(70, [0, 255, 0])
  }
  await check(join(previewVideoDirectory(dir), cached.file.split('/').at(-1)))
  console.log('PASS cached sequence, parameter, mask, crop and split half-speed video, 72 frames')
  const full = renderProject(dir, request)
  assert.equal(full.backend, 'remotion')
  await full.promise
  await check(full.output)
  console.log('PASS Remotion fallback and full export, 72 frames')
  // Saving an ordinary edit must preserve the bundle. An explicit JSON
  // import makes the same file a build dependency and must invalidate it.
  async function renderTitle(color, expectReuse) {
    const changed = edit(restored, { op: 'edit_sequence', sourceId: 'intro',
      operations: [{ op: 'update_clip', clipId: 'title', patch: { parameters: { color } } }] })
    writeTimeline(dir, changed)
    const events = []
    const result = await renderProject(dir, { operation: 'still', frames: [4], onProgress: (e) => events.push(e) }).promise
    assert.equal(events.some((e) => e.message?.includes('复用上次的打包结果')), expectReuse)
    return result.frames[0].sha256
  }
  const a = await renderTitle('cyan', true)
  assert.notEqual(await renderTitle('magenta', true), a)
  writeFileSync(join(dir, 'scene-1.tsx'), `import React from 'react'
    import timeline from './timeline.json'
    export default function Scene() {
      const p = timeline.shots.find(s => s.id === 'intro').sequence.tracks[1].clips[0].parameters
      return <div style={{width:'100%',height:'100%',backgroundColor:p.color}}/>
    }`)
  const b = await renderTitle('cyan', false)
  assert.equal(b, a)
  assert.notEqual(await renderTitle('magenta', false), b)
  console.log('PASS saved edit reuses bundle, imported timeline invalidates it')
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
