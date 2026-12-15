// End to end through the production exporter. No Remotion, browser automation
// package, public network or external media is needed for this test.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { decodePng } from '../src/raster.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { timelineRevision } from '../src/motion/timeline.js'
import { cachePreviewRange } from '../src/motion/preview-cache.js'
import { nativePreviewKey } from '../src/motion/workbench.js'
import { previewVideoDirectory } from '../src/motion/preview-media.js'
import { previewProject } from '../src/motion/preview.js'
import { renderProject, resolveExportBackend } from '../src/motion/render.js'

const width = 320, height = 180, fps = 24
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'drawai-export-'))
const destination = mkdtempSync(join(tmpdir(), 'drawai-publish-'))
const assets = join(dir, 'assets'), out = join(dir, '.out')
process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(dir, 'no-remotion')
const ffmpeg = (args) => runFfmpeg(args, { cwd: dir })
const clip = (shotId, startFrame, durationFrames, fields) => ({
  id: 'clip-' + shotId, shotId, startFrame, durationFrames, ...fields,
})
const timeline = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames: 48, audioMix: { normalize: false },
  shots: [
    { id: 'red', file: '变速 video.mp4', sourceDurationFrames: 48, recipeId: 'video' },
    { id: 'blue', file: 'blue.mp4', sourceDurationFrames: 48, recipeId: 'video' },
    { id: 'green', file: 'green.png', sourceDurationFrames: 48, recipeId: 'image' },
  ],
  tracks: [
    { id: 'main', role: 'main', clips: [clip('red', 0, 24, { inOffset: 2, speed: .5 }), clip('blue', 24, 24)] },
    { id: 'overlay', role: 'overlay', clips: [clip('green', 0, 48, {
      appearance: { mask: 'circle', effect: 'grayscale', crop: [0, 5, 0, 5] },
      transform: { scale: .25, y: -40 },
      keyframes: [{ frame: 0, property: 'transform.x', value: -75 }, { frame: 47, property: 'transform.x', value: 75 }],
    })] },
  ],
  transitions: [{ id: 'cut', fromClipId: 'clip-red', toClipId: 'clip-blue', type: 'crossfade', durationFrames: 8 }],
  subtitles: [{ id: 'line', text: '绿色\n字幕', startFrame: 4, endFrame: 35,
    style: { bottom: 8, fontSize: 16, highlightColor: '#00ff00' },
    words: [{ text: '绿色\n', offsetFrames: 2, durationFrames: 6 }, { text: '字幕', offsetFrames: 10, durationFrames: 4 }] }],
  audio: [{ id: 'sound', file: 'tone.wav', role: 'sfx', from: 12, durationInFrames: 34,
    gainDb: -3, fadeIn: 4, fadeOut: 4, trimStart: 2 / fps, loop: true }],
})

async function setup() {
  mkdirSync(assets)
  // DrawAI source time advances 1/48 s at each 24 fps project frame.
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=320x180:r=48:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
    '-vf', "drawbox=c=yellow:t=fill:enable='lt(n,10)*mod(n,2)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', 'assets/变速 video.mp4'])
  await ffmpeg(['-f', 'lavfi', '-i', 'color=blue:s=320x180:r=24:d=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', 'assets/blue.mp4'])
  await ffmpeg(['-f', 'lavfi', '-i', 'color=lime:s=320x180', '-frames:v', '1', 'assets/green.png'])
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=960:sample_rate=48000:duration=0.25', 'assets/tone.wav'])
  writeTimeline(dir, timeline)
}

function color(data, offset, expected, label, tolerance = 18) {
  const sampled = [...data.subarray(offset, offset + 3)]
  assert.ok(sampled.every((v, i) => Math.abs(v - expected[i]) < tolerance), label + ': ' + sampled + ' expected ' + expected)
}
function checkFrame(frame, pixels, stride, base) {
  const pixel = (x, y, expected) => color(pixels, base + (y * width + x) * stride, expected, [frame, x, y])
  const t = Math.max(0, Math.min(1, (frame - 20) / 7))
  const ground = [255 * (1 - t), frame < 6 && frame % 2 ? 255 : 0, 255 * t]
  pixel(30, 22, ground)
  if (frame === 0 || frame === 47) {
    const x = frame === 0 ? 85 : 235
    pixel(x, 50, [182, 182, 182])
    pixel(x - 26, 50, ground)
  }
  if (stride === 4) {
    let count = 0
    for (let i = 4 * width * 105; i < pixels.length; i += 4)
      if (pixels[i + 1] > 200 && pixels[i] < 60 && pixels[i + 2] < 60) count++
    assert.equal(count > 5, frame >= 6 && frame < 12 || frame >= 14 && frame < 18, '逐字高亮 ' + frame + ' ' + count)
  }
}

async function readMovie(file, first, total) {
  const info = await ffmpeg(['-i', file, '-map', '0:v:0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'frames.rgb'])
  assert.match(info, /Video: h264/)
  assert.match(info, /yuv420p\(tv, bt709(?:\/bt709\/bt709)?[),]/)
  assert.match(info, /Audio: aac.*48000 Hz, stereo/)
  const video = readFileSync(join(dir, 'frames.rgb'))
  assert.equal(video.length, width * height * 3 * total)
  for (let n = 0; n < total; n++) checkFrame(n + first, video, 3, n * width * height * 3)
  await ffmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', 'audio.f32'])
  const pcm = readFileSync(join(dir, 'audio.f32'))
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)
  assert.ok(Math.abs(total * 2000 - samples.length) <= 1024, '音轨长度误差超过一个 AAC 包')
  return (frame, hz) => {
    let a = 0, b = 0
    const offset = (frame - first) * 2000
    for (let i = 0; i < 2000; i++) {
      const phase = 2 * Math.PI * i * hz / 48000
      a += samples[offset + i] * Math.cos(phase)
      b += samples[offset + i] * Math.sin(phase)
    }
    return Math.hypot(a, b) / 1000
  }
}

try {
  await setup()
  const request = { backend: 'drawai', operation: 'full' }
  assert.equal(resolveExportBackend(timeline, request).backend, 'drawai')
  assert.equal(resolveExportBackend(timeline, { ...request, render: { scale: 2 } }).backend, 'drawai')
  assert.match(resolveExportBackend(timeline, { ...request, render: { scale: 1.5 } }).warning, /Remotion/)
  assert.equal(resolveExportBackend(timeline, { ...request, render: { samples: 2 } }).backend, 'drawai')
  const unsupported = structuredClone(timeline)
  unsupported.shots[0].recipeId = 'scene'
  unsupported.shots[0].file = 'untrusted.tsx'
  assert.match(resolveExportBackend(unsupported, request).warning, /clip-red/)
  const frames = [23, 0, 47, 1, 8, 4, 15, 23]
  const job = renderProject(dir, { backend: 'drawai', operation: 'still', frames, render: { scale: 2 } })
  assert.equal(job.backend, 'drawai')
  const stills = await job.promise
  assert.equal(stills.frames[0].sha256, stills.frames.at(-1).sha256, '同一帧重复取图必须一致')
  for (const { filename, frame } of stills.frames) {
    const image = decodePng(readFileSync(join(out, 'qa', filename)))
    assert.deepEqual([image.width, image.height], [width, height])
    checkFrame(frame, image.data, 4, 0)
  }
  console.log('PASS original 48 fps frames, reverse seeks, CSS mask, effect, keyframes, transition and highlighted Chinese text')
  const preview = await previewProject(dir, { backend: 'auto', frames: [0, 1], crop: { x: 8, y: 8, w: 64, h: 64 } })
  assert.equal(preview.backend, 'drawai')
  const sheet = decodePng(readFileSync(preview.sheet))
  assert.deepEqual([sheet.width, sheet.height], [152, 80])
  color(sheet.data, (16 * sheet.width + 16) * 4, [255, 0, 0], '拼图首帧')
  color(sheet.data, (16 * sheet.width + 88) * 4, [255, 255, 0], '拼图次帧')
  console.log('PASS AI preview with two different 1:1 crops')
  const full = renderProject(dir, request)
  assert.equal(full.backend, 'drawai')
  const result = await full.promise
  assert.equal(result.frames, 48)
  assert.equal(result.qa.frames.length, 6)
  assert.ok(existsSync(join(out, 'poster.png')))
  assert.ok(result.qa.compositors.length)
  const amplitude = await readMovie(full.output, 0, 48)
  assert.ok(amplitude(6, 440) > .04, '慢放原声应保持音高')
  assert.ok(amplitude(33, 440) < .005, '原声在切换后停止')
  assert.ok(amplitude(10, 960) < .005, '音效不能提前')
  assert.ok(amplitude(17, 960) > .035 && amplitude(39, 960) > .035, '短音效跨循环播放')
  assert.ok(amplitude(12, 960) < amplitude(17, 960) / 2 && amplitude(45, 960) < amplitude(39, 960) / 2, '独立音轨淡入淡出')
  assert.ok(amplitude(47, 960) < .005, '音效结束')
  console.log('PASS 48 decoded H.264 frames, BT.709, 48 kHz AAC, time-stretched original, trimmed loop and fades')
  const pilot = renderProject(dir, { ...request, frameRange: [17, 29], output: join(destination, 'pilot.mp4') })
  assert.equal((await pilot.promise).frames, 13)
  const sound = await readMovie(pilot.output, 17, 13)
  assert.ok(sound(19, 440) > .04 && sound(19, 960) > .035 && sound(28, 440) < .005 && sound(28, 960) > .035)
  assert.deepEqual(readdirSync(destination), ['pilot.mp4'])
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'qa', 'report.json'))).range, [17, 29])
  for (const folder of [out, join(out, 'qa')])
    assert.ok(!readdirSync(folder).some(name=>name.startsWith('.drawai-qa-')))
  console.log('PASS external pilot with project-time sound, poster and review frames')
  const fine = renderProject(dir, { ...request, frameRange: [0, 29], render: { scale: 2 }, output: join(out, 'fine.mp4') })
  const fineResult = await fine.promise
  assert.equal(fineResult.backend, 'drawai')
  assert.equal(fineResult.frames, 30)
  assert.equal(fineResult.browser.rasterScale, 2)
  const detail = decodePng(readFileSync(join(out, 'poster.png')))
  assert.deepEqual([detail.width, detail.height], [2 * width, 2 * height])
  for (const frame of fineResult.qa.frames) {
    const image = decodePng(readFileSync(join(out, 'qa', frame.filename)))
    assert.deepEqual([image.width, image.height], [2 * width, 2 * height])
    // The highlighted caption is a DOM layer. Its baseline must keep
    // exactly the same project coordinates as the moving WebGL mask.
    if (frame.frame === 6) {
      let green = 0
      for (let i = 4 * image.width * 210; i < image.data.length; i += 4)
        if (image.data[i + 1] > 200 && image.data[i] < 60 && image.data[i + 2] < 60) green++
      assert.ok(green > 20)
    }
  }
  const fineSound = await readMovie(fine.output, 0, 30)
  assert.ok(fineSound(19, 440) > .04 && fineSound(19, 960) > .035 && fineSound(28, 440) < .005)
  console.log('PASS 2x backing raster and caption layout, native-size H.264, original audio timing and 1x stills')
  const qaPath = join(out, 'qa', 'report.json'), posterPath = join(out, 'poster.png')
  const qa = readFileSync(qaPath), poster = readFileSync(posterPath)
  const cache = { nativeOnly: true, baseRevision: timelineRevision(readTimeline(dir)), frame: 11, bundleKey: nativePreviewKey() }
  const segment = await cachePreviewRange(dir, cache, renderProject)
  assert.equal(segment.reused, false)
  assert.equal((await cachePreviewRange(dir, cache, renderProject)).reused, true)
  await assert.rejects(cachePreviewRange(dir, { ...cache, bundleKey: 'old' }, renderProject), /变动/)
  const cached = await readMovie(join(previewVideoDirectory(dir), segment.file.split('/').at(-1)), 0, 48)
  assert.ok(cached(6, 440) > .04 && cached(17, 960) < .005, '缓存只保留剪辑原声')
  assert.deepEqual(readFileSync(qaPath), qa)
  assert.deepEqual(readFileSync(posterPath), poster)
  console.log('PASS native segment cache, reuse, stale rejection, original audio only and unchanged QA')
  const intact = readFileSync(full.output)
  const cancel = renderProject(dir, { ...request, onProgress({ phase }) { if (phase === 'rendering') cancel.cancel() } })
  await assert.rejects(cancel.promise, /取消/)
  const controller = new AbortController()
  controller.abort(new Error('取消测试'))
  await assert.rejects(renderProject(dir, { ...request, signal: controller.signal }).promise, /取消测试/)
  assert.deepEqual(readFileSync(full.output), intact)
  assert.ok(!readdirSync(out).some((file) => file.startsWith('.drawai-render-')))
  assert.ok(!existsSync(join(out, 'bundle')) && !existsSync(join(dir, 'entry.gen.jsx')) && !existsSync(process.env.DRAWAI_VIDEO_RUNTIME_DIR))
  console.log('PASS cancellation, cleanup and preservation of existing film without Remotion or project code generation')
} finally {
  rmSync(destination, { recursive: true, force: true, maxRetries: 4 })
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
