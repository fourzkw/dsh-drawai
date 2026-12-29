// Opt-in media integration. Requires Chrome, FFmpeg with x264/x265/libaom and ffprobe.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { renderProject } from '../src/motion/render.js'
import { exportPackage } from '../src/motion/export.js'
import { normalizeTimeline } from '../src/motion/timeline.js'
import { writeTimeline } from '../src/motion/project.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { newCreativePolicy } from '../src/motion/creative-policy.js'
import { decodePng } from '../src/raster.js'

mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp', 'motion-output-'))
const source = { width: 320, height: 180, fps: 30, durationInFrames: 12 }
const code = { id: 'source', file: 'scene-1.tsx', startFrame: 0, durationFrames: 12 }
const timeline = normalizeTimeline({ ...source, shots: [code], render: { fps: 60, width: 640, height: 360 },
  audio: [{ id: 'tone', file: 'test.wav', from: 0, durationInFrames: 12, trimStart: 0 }] })

async function verify(backend, project, render, frameRange) {
  const output = join(dir, backend + '-' + render.codec + '.mp4')
  const handle = renderProject(dir, { operation: 'full', backend, timeline: project, render, output, frameRange,
    isolatedScenes: backend === 'drawai', mix: { normalize: false } })
  assert.equal(handle.backend, backend)
  const result = await handle.promise
  const seconds = (frameRange ? frameRange[1] - frameRange[0] + 1 : source.durationInFrames) / source.fps
  if (project.creative?.evidence) {
    assert.equal(result.evidence.info.frames, result.frames)
    assert.equal(result.evidence.info.fps, render.fps || project.render.fps)
  }
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-loglevel', 'error', '-show_streams', '-of', 'json', output],
    { windowsHide: true, encoding: 'utf8' }))
  const video = streams.find(stream => stream.codec_type === 'video')
  const audio = streams.find(stream => stream.codec_type === 'audio')
  const expected = { ...project.render, ...render }
  assert.equal(video.codec_name, expected.codec === 'h265' ? 'hevc' : expected.codec)
  assert.equal(video.pix_fmt, expected.pixelFormat || 'yuv420p')
  assert.deepEqual([video.width, video.height], [expected.width, expected.height])
  assert.equal(video.avg_frame_rate, expected.fps + '/1')
  assert.equal(Number(video.nb_frames), Math.round(seconds * expected.fps))
  assert.equal(result.frames, Number(video.nb_frames))
  assert.ok(Math.abs(Number(video.duration) - seconds) <= .5 / expected.fps)
  assert.equal(audio.codec_name, 'aac')
  assert.ok(Math.abs(Number(audio.duration) - seconds) < .03, 'audio ' + audio.duration + ' vs ' + seconds)
  assert.deepEqual([video.color_space, video.color_primaries, video.color_transfer], ['bt709', 'bt709', 'bt709'])
  if (backend === 'ffmpeg') {
    const pack = await exportPackage({ dir, film: output, timeline: project, draft: true, name: 'test' })
    const draft = JSON.parse(readFileSync(pack.draft, 'utf8'))
    const shots = JSON.parse(readFileSync(join(pack.folder, 'shots.json'), 'utf8'))
    assert.deepEqual([draft.canvas_config.width, draft.canvas_config.height, draft.fps], [640, 360, 60])
    assert.equal(draft.duration, Math.round(seconds * 1e6))
    assert.equal(shots.fps, source.fps)
    assert.equal(shots.output.fps, 60)
  }
  console.log('PASS', backend, video.codec_name, video.pix_fmt, video.width + 'x' + video.height,
    expected.fps + ' fps', video.nb_frames + ' frames', 'video/audio', video.duration, audio.duration)
}

try {
  mkdirSync(join(dir, 'assets'))
  await runFfmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.4', 'assets/test.wav'], { cwd: dir })
  writeFileSync(join(dir, code.file), 'import React from "react"; export default function Scene(){return <div style={{width:"100%",height:"100%",backgroundColor:"#00ff00"}}/>}')
  writeTimeline(dir, timeline)
  const pngs = []
  await renderProject(dir, { operation: 'still', backend: 'drawai', isolatedScenes: true, timeline,
    frames: [0], onStill: (_, bytes) => pngs.push(decodePng(bytes)) }).promise
  assert.deepEqual([pngs[0].width, pngs[0].height], [source.width, source.height])
  console.log('PASS project-sized still with output presets')
  if (process.argv.includes('--large')) {
    for (const [width, height, fps] of [[1920, 1080, 30], [3840, 2160, 60], [7680, 4320, 120]])
      await verify('drawai', timeline, { codec: 'h264', width, height, fps, preset: 'ultrafast' }, [0, 0])
  }
  await verify('drawai', timeline, { codec: 'h264', samples: 2, shutter: .25 })
  await verify('drawai', { ...timeline, creative: { ...newCreativePolicy(), evidence: true } }, { codec: 'h265', pixelFormat: 'yuv420p10le', fps: 120, crf: 0 }, [3, 8])
  await verify('drawai', { ...timeline, creative: { ...newCreativePolicy(), evidence: true } }, { codec: 'av1', pixelFormat: 'yuv420p10le', fps: 24, crf: 40, width: 320, height: 320 })
  await verify('remotion', timeline, { codec: 'h265', pixelFormat: 'yuv420p10le', scale: 2 })
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=0.4', '-i', 'assets/test.wav',
    '-c:v', 'libx264', '-c:a', 'aac', 'assets/input.mp4'], { cwd: dir })
  const direct = normalizeTimeline({ ...source, version: 2, tracks: [{ id: 'main', role: 'main', clips: [] }],
    shots: [{ id: 'video', recipeId: 'video', sourceDurationFrames: 12, file: 'input.mp4' }] })
  const edit = applyTimelineCommands(direct, [{ op: 'arrange_sources', shotIds: ['video'], idPrefix: 'shot' }])
  await verify('ffmpeg', edit.timeline, { codec: 'h264', width: 640, height: 360, fps: 60 })
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
