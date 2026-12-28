// Observe the real browser player. Frame submissions tell us about the
// compositor, not the refresh rate of a monitor or physical audio latency.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { previewVideoDirectory } from '../src/motion/preview-media.js'
import { readTimeline } from '../src/motion/project.js'
import { availableBundledFontFaces } from '../src/motion/fonts.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { openMotionPreview, capturePreview } from './motion-preview-test.mjs'
import { runEndurance } from './motion-playback-endurance.mjs'

const options = process.argv.slice(2)
const value = (name) => options.find((opt) => opt.startsWith('--' + name + '='))?.split('=').slice(1).join('=')
const endurance = options.includes('--endurance')
const seconds = Number(value('seconds') || (endurance ? 3600 : 12))
const maximum = endurance ? 7200 : 180
if (!Number.isInteger(seconds) || seconds < 4 || seconds > maximum) throw new Error('时长为 4 至 ' + maximum + ' 秒的整数')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const study = value('project')
if (study && endurance) throw new Error('长时间同步基准使用内置四路素材，请去掉 --project')
const nativeOnly = !options.includes('--bundle')
const check = options.includes('--check')
if (endurance && check) throw new Error('长时间同步基准已包含声音校验，请去掉 --check')
const dir = study ? resolve(study) : mkdtempSync(join(tmp, 'playback-'))
if (nativeOnly) process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(tmp, 'absent-runtime')
const run = (args) => runFfmpeg(args, { cwd: dir })
const offsets = [0, 5, 11, 17]

// Four independently encoded proxy files, different hues and in-points.
// Once per second a 1- or 3-frame cue plays a short pulse at its very start.
async function fixture() {
  const width = 1920, height = 1080, fps = 30
  const durationFrames = fps * seconds
  mkdirSync(join(dir, 'assets'))
  const folder = previewVideoDirectory(dir)
  mkdirSync(folder, { recursive: true })
  const shots = []
  for (const i of offsets.keys()) {
    const file = 'v-layer' + i + '-709-g15.mp4'
    // The endurance run uses a compact moving test pattern remuxed onto
    // one continuous long time axis. No player loop or timeline restart.
    const short = 'interval-' + i + '.mp4'
    const pattern = endurance ? 'testsrc=s=960x540:r=30:d=10' : 'testsrc2=s=960x540:r=30:d=' + (seconds + 1)
    await run(['-f', 'lavfi', '-i', pattern,
      '-vf', 'hue=h=' + i * 80, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '21',
      '-preset', 'veryfast', '-g', '15', '-bf', '0', '-colorspace', 'bt709', endurance ? short : join(folder, file)])
    if (endurance) await run(['-stream_loop', '-1', '-i', short, '-t', String(seconds + 1),
      '-c:v', 'copy', '-movflags', '+faststart', join(folder, file)])
    shots.push({ id: 'media-' + i, file, recipeId: 'video', sourceDurationFrames: durationFrames + 30,
      previewVideo: '__preview/videos/' + file })
  }
  await run(['-f', 'lavfi', '-i', 'sine=frequency=800:duration=0.024:sample_rate=48000', 'assets/pulse.wav'])
  return normalizeTimeline({
    version: 2, width, height, fps, durationInFrames: durationFrames, shots,
    tracks: shots.map((shot, i) => ({ id: 'track-' + i, role: i ? 'overlay' : 'main', clips: [{
      id: 'clip-' + i, shotId: shot.id, startFrame: 0, durationFrames, inOffset: offsets[i],
      transform: { x: (i % 2 ? 1 : -1) * width / 4, y: (i > 1 ? 1 : -1) * height / 4, scale: .5 },
    }] })),
    subtitles: Array.from({ length: seconds }, (_, i) => ({ id: 'line-' + i, text: 'Frame ' + (i + 1),
      startFrame: i * fps, endFrame: (i + 1) * fps })),
    audio: Array.from({ length: seconds }, (_, i) => ({ id: 'cue-' + i, file: 'pulse.wav', role: 'sfx',
      from: i * fps + 15, durationInFrames: i % 2 ? 3 : 1, gainDb: -2 })),
  })
}

// The probe exists only in the harness. Observe the mixed graph and the
// player-owned media elements without calling any of their playback methods.
function instrument() {
  const probe = window.probe = { videos: [], played: [], contexts: [], decoded: [] }
  const create = document.createElement.bind(document)
  document.createElement = (tag, ...args) => {
    const element = create(tag, ...args)
    if (tag === 'video') {
      probe.videos.push(element)
      const sample = (_, { mediaTime }) => {
        const frame = window.test?.runtime?.getCurrentFrame()
        const layer = /layer(\d+)/.exec(element.currentSrc)?.[1]
        if (layer != null && frame > 0 && !element.paused && !element.seeking)
          probe.decoded.push({ layer: +layer, frame, mediaTime })
        element.requestVideoFrameCallback(sample)
      }
      element.requestVideoFrameCallback?.(sample)
    }
    return element
  }
  const Base = window.AudioContext
  window.AudioContext = class extends Base {
    constructor(...args) {
      super(...args)
      probe.contexts.push(this)
      const meter = this.createAnalyser()
      meter.fftSize = 4096
      probe.meter = meter
      probe.data = new Float32Array(meter.fftSize)
      probe.onContext?.(this)
    }
    createGain() {
      const result = super.createGain()
      const connect = result.connect.bind(result)
      result.connect = (target, ...args) => {
        if (target === this.destination) connect(probe.meter)
        return connect(target, ...args)
      }
      return result
    }
    createMediaElementSource(element) {
      element.addEventListener('playing', () => probe.played.push({ frame: window.test.frame, time: this.currentTime }))
      return super.createMediaElementSource(element)
    }
  }
}

async function measure({ offsets, synthetic, limit, fps }) {
  const s = window.test, probe = window.probe
  const stage = document.querySelector('[data-drawai-frame]')
  const player = s.runtime
  const raf = () => new Promise(requestAnimationFrame)
  const events = [], samples = [], audio = [], starts = []
  let last = -1, lastOn = false, base, maxLag = 0
  const begin = performance.now()
  player.play()
  do {
    await raf()
    const ms = performance.now() - begin
    const submitted = +stage.dataset.drawaiFrame
    const current = player.getCurrentFrame()
    if (s.errors.length || ms > limit * 1000 + 15000) throw Error(JSON.stringify({ errors: s.errors, current, submitted, ms }))
    if (submitted !== last) {
      events.push({ frame: submitted, ms })
      last = submitted
    }
    maxLag = Math.max(maxLag, current - submitted)
    const context = probe.contexts[0]
    if (context?.state === 'running') {
      base ??= context.currentTime - current / fps
      const position = (context.currentTime - base) * fps
      audio.push({ frame: current, error: Math.abs(current - position) })
      if (synthetic) {
        probe.meter.getFloatTimeDomainData(probe.data)
        const audible = probe.data.some((value) => Math.abs(value) > .015)
        if (audible && !lastOn) starts.push({ frame: current, position })
        lastOn = audible
      }
    }
    if (synthetic && current >= fps && player.isPlaying()) {
      const deltas = probe.videos.flatMap((v) => {
        const layer = /layer(\d+)/.exec(v.currentSrc)?.[1]
        return layer != null && !v.paused && !v.seeking ? [v.currentTime * fps - offsets[layer] - current] : []
      })
      samples.push({ frame: current, deltas })
    }
  } while (player.isPlaying() || last !== s.inputs.total - 1)
  return { events, samples, audio, starts, played: probe.played, maxLag, backends: [...new Set(s.backends)],
    decoded: probe.decoded, context: probe.contexts[0]?.state, elapsed: performance.now() - begin, errors: s.errors }
}

const round = (v) => Number(v.toFixed(3))
function stats(values) {
  if (!values.length) return null
  values.sort((a, b) => a - b)
  const p = (fraction) => round(values[Math.ceil(values.length * fraction) - 1])
  return { p50: p(.5), p95: p(.95), max: p(1) }
}
let preview
try {
  const timeline = study ? readTimeline(dir) : await fixture()
  const { fps, durationInFrames: frames } = timeline
  const fontFaces = availableBundledFontFaces(dir).filter((face) => face.family === 'Noto Sans SC')
  preview = await openMotionPreview(dir, timeline, { nativeOnly, fontFaces, beforeLoad: instrument })
  await capturePreview(preview.page, 0)
  if (endurance) await runEndurance(preview.page, { seconds, fps, offsets, tmp, nativeOnly })
  else await runShort(fps, frames)
} finally {
  await preview?.close()
  if (!study && !process.env.DRAWAI_KEEP_TEST_OUTPUT) rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  else if (!study) console.log('Fixture', dir)
}

async function runShort(fps, frames) {
  const result = await preview.page.evaluate(measure, { offsets, synthetic: !study, limit: frames / fps, fps })
  assert.deepEqual(result.errors, [])
  assert.equal(result.events.at(-1).frame, frames - 1)
  const { events, samples, audio, starts, elapsed } = result
  const deltas = samples.flatMap((s) => s.deltas.map(Math.abs))
  const videoFrames = result.decoded.filter((r) => r.frame >= fps).map((r) =>
    Math.abs(Math.round(r.mediaTime * fps) - offsets[r.layer] - r.frame))
  const summary = {
    case: study ? basename(dir) : '4x960x540@30', nativeOnly, fps, frames, elapsedSeconds: round(elapsed / 1000),
    observed: events.length, observedFps: round(events.length * 1000 / elapsed),
    skipped: frames - events.length, maxStaleFrames: result.maxLag,
    intervalMs: stats(events.slice(1).map((e, i) => e.ms - events[i].ms)),
    audioClockErrorFrames: stats(audio.map((a) => a.error)), mediaTimeErrorFrames: stats(deltas),
    ...(study ? {} : { fourActive: samples.filter((s) => s.deltas.length === 4).length, samples: samples.length,
      callbackCount: videoFrames.length, callbackErrorFrames: stats(videoFrames),
      pulseCount: starts.length, expectedPulses: seconds, pulseFrames: starts.map((s) => s.frame),
      pulseErrorFrames: stats(starts.map((s, i) => Math.abs(s.frame - (i * fps + 15)))) }),
    backends: result.backends,
  }
  const report = join(tmp, 'playback-' + Date.now() + '.json')
  writeFileSync(report, JSON.stringify({ summary, result }, null, 2))
  console.log(JSON.stringify(summary, null, 2))
  console.log('Result', report)
  if (!study) assert.ok(deltas.length > 0, '未检测到正在播放的代理视频')
  if (check && !study) {
    assert.equal(result.context, 'running')
    assert.equal(starts.length, seconds, '短音效漏播或重复播放')
    assert.ok(summary.pulseErrorFrames.max <= 2, '短音效偏离预定帧')
    assert.equal(new Set(result.decoded.map((r) => r.layer)).size, 4, '四条视频轨均应提交解码帧')
    assert.ok(samples.some((s) => s.deltas.length === 4), '四个代理应当能同时播放')
    const replay = await preview.page.evaluate(async () => {
      const player = window.test.runtime
      const probe = window.probe
      const wait = async (ms) => {
        const until = performance.now() + ms
        let signal = false
        while (performance.now() < until) {
          await new Promise(requestAnimationFrame)
          probe.meter.getFloatTimeDomainData(probe.data)
          signal ||= probe.data.some((v) => Math.abs(v) > .015)
        }
        return signal
      }
      // Cue 15 is primed at playback start. Jumping to 20 moves its next
      // occurrence beyond this observation window, so no old pulse may leak.
      player.seekTo(0)
      player.play()
      await wait(130)
      player.seekTo(20)
      const afterSeek = await wait(510)
      player.pause()
      const afterPause = await wait(520)
      player.seekTo(9)
      player.play()
      const resumed = await wait(410)
      player.pause()
      return { afterSeek, afterPause, resumed, errors: window.test.errors }
    })
    assert.deepEqual(replay, { afterSeek: false, afterPause: false, resumed: true, errors: [] })
    console.log('PASS actual pulse timing, cancellation on seek and pause, replay and four live decoders')
    const interruption = await preview.page.evaluate(async ({ offsets, fps }) => {
      const probe = window.probe, player = window.test.runtime, context = probe.contexts[0]
      const stage = document.querySelector('[data-drawai-frame]')
      const wait = (ms) => new Promise((done) => setTimeout(done, ms))
      const next = () => new Promise(requestAnimationFrame)
      const current = () => player.getCurrentFrame()
      const videos = () => probe.videos.filter((v) => /layer\d+/.test(v.currentSrc))
      // Older, paused decoders can retain currentSrc after a seek. Measure
      // the clocks actually playing, while still checking every pause below.
      const playing = () => videos().filter((v) => !v.paused)
      const start = performance.now()
      const until = async (ready) => {
        while (!ready()) {
          if (performance.now() - start > 6500) throw Error('等待实播恢复超时 ' + JSON.stringify(window.test.errors))
          await next()
        }
      }
      player.seekTo(0)
      player.play()
      await until(() => current() >= 5 && playing().length === offsets.length)
      // Reproduce a device which reports "running" while its sample clock
      // is stationary. Suspend actual output so no scheduled PCM is lost.
      Object.defineProperty(context, 'state', { configurable: true, value: 'running' })
      try {
        await context.suspend()
        await until(() => player.resourceStats().transport.holding)
        const stoppedAt = current(), submitted = stage.dataset.drawaiFrame
        const positions = videos().map((v) => v.currentTime)
        await wait(1300)
        const still = current() === stoppedAt && player.isPlaying() && stage.dataset.drawaiFrame === submitted &&
          videos().every((v, i) => v.paused && Math.abs(v.currentTime - positions[i]) < .001)
        await context.resume()
        delete context.state
        let signal = false
        await until(() => {
          probe.meter.getFloatTimeDomainData(probe.data)
          if (probe.data.some((v) => Math.abs(v) > .015)) signal = true
          const active = playing()
          return current() >= stoppedAt + fps && active.length === offsets.length && active.every((v) => !v.seeking)
        })
        const active = playing()
        const layers = active.map((v) => Number(/layer(\d+)/.exec(v.currentSrc)[1]))
        const frames = active.map((v, i) => Math.abs(v.currentTime * fps - offsets[layers[i]] - current()))
        const { holding, audioHolds } = player.resourceStats().transport
        player.pause()
        return { still, signal, holding, audioHolds, layers, frames, errors: window.test.errors }
      } finally {
        delete context.state
        await context.resume()
      }
    }, { offsets, fps })
    assert.deepEqual(interruption.errors, [])
    assert.ok(interruption.still && interruption.signal && !interruption.holding && interruption.audioHolds > 0, JSON.stringify(interruption))
    assert.deepEqual([...interruption.layers].sort((a, b) => a - b), [0, 1, 2, 3])
    assert.ok(interruption.frames.length === 4 && Math.max(...interruption.frames) <= 3, JSON.stringify(interruption))
    console.log('PASS stationary audio clock for 1.3s freezes all four media, preserves the next pulse and relocks', JSON.stringify(interruption))
  }
}
