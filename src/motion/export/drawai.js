import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { outputFrame, outputRange } from '../core/transport-clock.js'
import { BIT_DEPTH_PIXEL_FORMAT, timeoutFor, VIDEO_ENCODERS } from '../render-settings.js'
import { assertExportEncoder } from './encoder-check.js'
import { outputFrameCount, videoOutput } from './video-output.js'
import { normalizeMix } from '../audiomix.js'
import { frameImage, structuredDrawing } from '../source-adapters.js'
import { runFfmpeg } from '../ffmpeg.js'
import { freezeFrameInputs } from './frame-store.js'
import { exportAssets, pictureFonts, serveStage } from './stage-server.js'
import { openStage } from './chromium.js'
import { renderAudio } from './audio.js'

// The encoder stages the movie beside its destination, but review images
// belong to the project, which may live on a different volume. Never copy
// directly over a previous review image. The render directory owns source.
function publishReview(source, target) {
  try { renameSync(source, target); return }
  catch (err) { if (err.code !== 'EXDEV') throw err }
  const dir = mkdtempSync(join(dirname(target), '.drawai-qa-'))
  try {
    const temp = join(dir, 'copy')
    copyFileSync(source, temp)
    renameSync(temp, target)
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 4 }) }
}

const DRAWAI_PIXEL_FORMATS = Object.values(BIT_DEPTH_PIXEL_FORMAT)

export function drawaiExportIssue(plan, render, operation, isolatedScenes = false) {
  if (!['still', 'full', 'cache'].includes(operation)) return '该操作需要兼容渲染'
  if (!plan.shots?.length) return '未找到可合成的画面'
  if (operation !== 'still' && (![1, 2].includes(render.scale) || !Object.hasOwn(VIDEO_ENCODERS, render.codec) ||
      !DRAWAI_PIXEL_FORMATS.includes(render.pixelFormat) || render.colorSpace !== 'bt709' ||
      ![44100, 48000].includes(render.sampleRate) || plan.width % 2 || plan.height % 2))
    return '成片规格超出 H.264 / H.265 / AV1 的支持范围'
  for (const clip of plan.shots) {
    if (isolatedScenes && clip.recipeId === 'scene') continue
    if (clip.recipeId === 'graphic' && clip.graphic) continue
    if (structuredDrawing(clip)) continue
    if (clip.recipeId === 'sequence' && clip.childPlan) {
      const issue = drawaiExportIssue(clip.childPlan, render, operation, isolatedScenes)
      if (issue) return '子序列 ' + clip.sourceId + ' 中的' + issue
      continue
    }
    if (Object.keys(clip.elementKeyframes || {}).length) return '包含元素动画 ' + clip.id
    const supported = clip.recipeId === 'video' ? /\.(mp4|m4v|webm)$/i.test(clip.file)
      : frameImage(clip) || clip.recipeId === 'image' && /\.(png|jpe?g|svg)$/i.test(clip.file)
    if (!supported) return '片段需要兼容渲染 ' + clip.id + '（' + clip.recipeId + '）'
  }
  if (plan.transitions?.some((item) => item.type === 'shared_element')) {
    const drawings = new Set(plan.shots.filter(structuredDrawing).map((clip) => clip.id))
    for (const item of plan.transitions) {
      if (item.type === 'shared_element' && (!drawings.has(item.fromClipId) || !drawings.has(item.toClipId)))
        return '共享元素需要两张已登记元素的 SVG ' + item.id
    }
  }
  const transition = plan.transitions?.find((item) => !['crossfade', 'wipe', 'shared_element', 'color_morph'].includes(item.type))
  return transition ? '转场需要兼容渲染 ' + transition.type : null
}

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

function samplesOf(plan, [first, last]) {
  const samples = new Map()
  for (const shot of plan.shots) {
    for (const fraction of shot.motionCards?.length ? [0, .25, .5, .75, .98] : [.25, .7]) {
      const frame = shot.startFrame + Math.min(shot.durationFrames - 1, Math.floor(shot.durationFrames * fraction))
      if (frame < first || frame > last) continue
      const filename = 'drawai-' + frame + '.png'
      if (!samples.has(frame)) samples.set(frame, [])
      samples.get(frame).push({ shotId: shot.id, frame, filename, fraction })
    }
  }
  return samples
}

async function encode({ plan, stage, audio, render, range, signal, timeoutMs, cwd, qa, progress }) {
  const [first, last] = range
  const frames = last - first + 1
  const samples = qa ? samplesOf(plan, range) : new Map()
  const poster = plan.shots.find((shot) => shot.referenceIds?.length) || plan.shots[0]
  const middle = poster ? Math.min(last, Math.max(first, poster.startFrame + Math.floor(poster.durationFrames / 2))) : first
  const backends = new Set(), hashes = new Map()
  async function *pictures() {
    for (let frame = first; frame <= last; frame++) {
      signal.throwIfAborted()
      const { bytes, backend } = await stage.capture(frame)
      signal.throwIfAborted()
      backends.add(backend)
      if (qa && frame === middle) writeFileSync(join(cwd, 'poster.png'), bytes)
      if (samples.has(frame)) {
        const rows = samples.get(frame)
        const sha256 = hash(bytes)
        writeFileSync(join(cwd, 'qa', rows[0].filename), bytes)
        for (const row of rows) {
          qa.frames.push({ ...row, sha256 })
          if (hashes.get(row.shotId) === sha256) qa.warnings.push(row.shotId + ' 的采样帧相同，请检查运动或停留段')
          hashes.set(row.shotId, sha256)
        }
      }
      yield bytes
      const completed = frame - first + 1
      if (completed === frames || completed === 1 || completed % Math.ceil(frames / 200) === 0)
        progress('rendering', 0.1 + 0.84 * completed / frames, 'DrawAI ' + backend + ' · ' + stage.exposure.count + ' 采样 · ' + completed + '/' + frames)
    }
  }
  const movie = join(cwd, 'film.mp4')
  const video = videoOutput(plan, render, frames, { png: true })
  await runFfmpeg([
    '-f', 'image2pipe', '-framerate', String(plan.fps), '-vcodec', 'png', '-threads', '2', '-i', 'pipe:0',
    ...(audio ? ['-f', 'f32le', '-ar', String(render.sampleRate), '-ac', '2', '-i', audio] : []),
    '-map', '0:v:0', ...(audio ? ['-map', '1:a:0', '-c:a', 'aac', '-b:a', String(render.audioBitrate)] : []),
    '-vf', video.filter, ...video.args, '-movflags', '+faststart', movie,
  ], { input: pictures(), cwd, signal, timeoutMs, log: 'encode.log' })
  if (qa) qa.compositors = [...backends]
  return movie
}

export function renderDrawai(dir, plan, render, output, options) {
  const still = options.operation === 'still'
  const cache = options.operation === 'cache'
  const frames = still ? (options.frames || []).map((frame) => outputFrame(Math.round(Number(frame)), plan.durationFrames)) : []
  if (still && !frames.length) throw new Error('预览需要至少一帧，例如 frames:[0,60,120]')
  const range = outputRange(options.frameRange, plan.durationFrames) || [0, plan.durationFrames - 1]
  const timeoutMs = options.timeoutMs || timeoutFor(render, still ? frames.length : range[1] - range[0] + 1)
  const controller = new AbortController()
  const { signal } = controller
  const cancel = () => controller.abort(new Error('已取消渲染'))
  const abort = () => controller.abort(options.signal.reason || new Error('已取消渲染'))
  if (options.signal?.aborted) abort()
  else options.signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('DrawAI 独立合成超时')), timeoutMs)
  const progress = (phase, progress, message) => options.onProgress?.({ type: 'progress', phase, progress, message })

  async function run(cwd) {
    const scale = render.rasterScale || render.scale
    if (render.samples > 1 && render.shutter > 0 && plan.width * plan.height * scale ** 2 > 16 * 1024 * 1024)
      throw new Error('多采样画幅超过 16M 像素，请使用单次采样，或降低空间倍率或分辨率')
    if (!still) await assertExportEncoder(render, { cwd, signal })
    const assets = exportAssets(dir, plan)
    const fonts = pictureFonts(dir, plan)
    const reuse = !still && !cache && options.frameSession
    const frozen = reuse && await freezeFrameInputs(dir, plan, assets, fonts, signal)
    if (reuse) reuse.verify = frozen.verify
    const tempQa = join(cwd, 'qa'), qaDir = resolve(dir, '.out', 'qa')
    mkdirSync(tempQa)
    progress('mixing', 0.01, '正在准备 DrawAI 音轨')
    const audio = still ? null : await renderAudio(plan, range, assets, { cwd, signal, rate: render.sampleRate, timeoutMs })
    signal.throwIfAborted()
    progress('browser', 0.08, '正在启动 DrawAI 独立合成器')
    const server = await serveStage(dir, plan, assets, fonts)
    let stage, movie
    const result = { backend: 'drawai', render, frames: still ? [] : outputFrameCount(plan, render, range[1] - range[0] + 1) }
    try {
      stage = await openStage(server.url, plan, { cwd, signal, scale, render })
      result.exposure = stage.exposure
      result.browser = stage.browser
      if (reuse) {
        const key = frozen.keys(stage), capture = stage.capture.bind(stage)
        stage.capture = frame => reuse.frame(key(frame), () => capture(frame))
        result.frameReuse = reuse.stats
      }
      if (still) {
        for (const frame of frames) {
          signal.throwIfAborted()
          const { bytes, backend } = await stage.capture(frame)
          const filename = 'agent-frame-' + frame + '.png'
          if (options.onStill) options.onStill(frame, bytes)
          else writeFileSync(join(tempQa, filename), bytes)
          result.frames.push({ frame, filename, sha256: hash(bytes), compositor: backend, samples: stage.exposure.count })
          progress('reviewing', result.frames.length / frames.length, 'DrawAI · 第 ' + frame + ' 帧')
        }
      } else {
        if (!cache) result.qa = {
          status: 'render-checks-passed', visualReview: 'manual-required', audio: audio ? 'mixed' : 'silent',
          frames: [], warnings: [...(render.warnings || [])], browser: stage.browser, backend: 'drawai', render, range, exposure: stage.exposure,
          ...(reuse && { frameReuse: reuse.stats }),
          colorTags: 'bt709（三标签齐全）',
        }
        movie = await encode({ plan, stage, audio, render, range, signal, timeoutMs, cwd, qa: result.qa, progress })
      }
    } finally {
      server.close()
      await stage?.close()
    }
    signal.throwIfAborted()
    if (movie && !options.frameRange && plan.audio?.length && options.mix?.normalize !== false) {
      progress('mixing', 0.97, '正在归一化成片响度')
      try {
        result.mix = await normalizeMix(movie, { ...options.mix, cwd, signal, log: join(cwd, 'mix.log'), timeoutMs })
      } catch (error) {
        signal.throwIfAborted()
        result.mixError = error.message
      }
    }
    // Never replace an existing deliverable with an incomplete render.
    signal.throwIfAborted()
    options.verifyInputs?.()
    if (!cache && !(still && options.onStill)) mkdirSync(qaDir, { recursive: true })
    if (result.qa) writeFileSync(join(tempQa, 'report.json'), JSON.stringify(result.qa, null, 2))
    for (const file of readdirSync(tempQa)) publishReview(join(tempQa, file), join(qaDir, file))
    if (movie) {
      if (!cache) publishReview(join(cwd, 'poster.png'), resolve(dir, '.out', 'poster.png'))
      renameSync(movie, output)
    }
    return result
  }
  const promise = Promise.resolve().then(async () => {
    signal.throwIfAborted()
    const root = dirname(resolve(output))
    mkdirSync(root, { recursive: true })
    const cwd = mkdtempSync(join(root, '.drawai-render-'))
    try { return await run(cwd) }
    catch (error) { throw signal.aborted ? signal.reason : error }
    finally { await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
  }).finally(() => {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
  })
  return { promise, cancel, render, output, backend: 'drawai' }
}
