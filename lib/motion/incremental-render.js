// 页级增量渲染：复用未变片段的 frameRange 渲染产物，只重渲键变化的片段。
//
// 与整片渲染的唯一区别在「拼起来之前」：
//   - 每个主轨片段按 frameRange 单独渲染成 .out/segments/<key>.mp4；
//   - 逐段渲染**不做**响度归一（render.js 的硬约束），拼接后整片走一次 normalizeMix；
//   - 拼接用 ffmpeg concat demuxer，并用 framemd5 做 GOP/关键帧边界硬门；
//   - 音画同步硬门：音频流时长必须与整片总帧数/帧率对齐。
//
// 不支持的工程（转场、主轨空档、首尾留白、只有叠加轨、主轨重叠/越界）一律
// fallback 到 renderProject 整片渲染，绝不能把空档悄悄裁掉让成片变短。
//
// 返回与 renderProject 同形的句柄 { promise, cancel, output, bundleDir, render }，
// 所以 motion_render 的 job 层不需要知道它是增量还是整片。

import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { runFfmpeg } from './ffmpeg.js'
import { normalizeMix, MIX_DEFAULTS } from './audiomix.js'
import { buildComposition, readTimeline } from './project.js'
import { renderProject, outputPath } from './render.js'
import { resolveRenderSettings, describeRenderSettings } from './render-settings.js'
import {
  SEGMENT_CACHE_DIR,
  assertConcatCompatible,
  assetFingerprint,
  compareFramemd5,
  fingerprint,
  parseFfmpegDuration,
  planSegments,
  sceneSourceFingerprint,
  segmentCoverage,
  styleFingerprint,
  verifyAudioSync,
} from './segment-cache.js'

/**
 * 分派规则：只有「整片 film + 显式 incremental:true + 无 frames/range」才走增量。
 * 静帧、样片、普通渲染（包括工作台预览代理）一律保持原 renderProject 路径。
 */
export function selectRenderMode({ incremental, kind, frames, range, frameRange } = {}) {
  if (incremental !== true) return 'full'
  if (kind !== 'film') return 'full'
  if ((Array.isArray(frames) ? frames : []).length) return 'full'
  if ((Array.isArray(range) ? range : []).length || (Array.isArray(frameRange) ? frameRange : []).length) return 'full'
  return 'incremental'
}

/** 素材内容哈希：按该片段实际引用的素材读取，不把整工程 bundle 当依赖。 */
function assetHashOf(shot, dir) {
  const file = shot.assetFile ?? (shot.recipeId === 'scene' ? null : shot.file)
  if (!file) return null
  try {
    return createHash('sha256').update(readFileSync(dir ? join(dir, file) : file)).digest('hex')
  } catch {
    return fingerprint({ file: String(file), missing: true })
  }
}

/** 与某时间窗有交集的片段：主轨 + 叠加轨都算，否则叠加层变化会被旧缓存吞掉。 */
function activeShots(shots, start, end) {
  return shots.filter((shot) => {
    const from = Math.round(Number(shot.startFrame) || 0)
    const to = from + Math.max(1, Math.round(Number(shot.durationFrames) || 1))
    return from < end && to > start
  })
}

/** 段的真实依赖：活跃场景源 / 引用素材 / 样式主题。 */
function dependenciesOf(composition, shots, start, end, dir) {
  const active = activeShots(shots, start, end)
  return {
    // 已经是 sha256 字符串，segment-cache 会直接复用，不会二次哈希整段源码文本。
    sceneSource: fingerprint(active.map((shot) => sceneSourceFingerprint(shot))),
    assets: assetFingerprint(active.map((shot) => assetHashOf(shot, dir))),
    style: styleFingerprint(fingerprint({
      theme: composition.style ?? composition.theme ?? composition.production?.mgStyle ?? null,
      styleSlug: composition.styleSlug ?? null,
      clips: active.map((shot) => ({
        styleSlug: shot.styleSlug ?? null,
        style: shot.style ?? null,
        theme: shot.theme ?? null,
        resolvedStyle: shot.resolvedStyle ?? null,
        opacity: shot.opacity ?? null,
        transform: shot.transform ?? null,
        sceneId: shot.sceneId ?? null,
      })),
    })),
  }
}

/**
 * 从 composition 生成主轨片段计划。
 * 返回 { fallback, reason, totalFrames, segments }。
 * 覆盖 [0, durationFrames) 全段；任何空档/留白/只有叠加轨/重叠/越界都 fallback。
 */
export function segmentsFromComposition(composition, options = {}) {
  const total = Math.round(Number(composition?.durationFrames) || 0)
  const fallback = (reason) => ({ fallback: true, reason, totalFrames: total, segments: [] })
  if (!Number.isFinite(total) || total <= 0) return fallback('工程总帧数无效：' + composition?.durationFrames)
  if ((composition.transitions || []).length) {
    return fallback('工程含转场，片段边界不能独立缓存；已回退整片渲染')
  }
  const shots = Array.isArray(composition.shots) ? composition.shots : []
  const main = shots
    .filter((shot) => shot.trackRole === 'main' || shot.role === 'main' || shot.track === 'main')
    .sort((a, b) => (Number(a.startFrame) || 0) - (Number(b.startFrame) || 0))
  if (!main.length) return fallback('工程没有主轨片段（可能只有叠加轨或空工程）；已回退整片渲染')

  const segments = []
  let cursor = 0
  for (const shot of main) {
    const start = Math.round(Number(shot.startFrame) || 0)
    const duration = Math.round(Number(shot.durationFrames) || 0)
    const clipId = shot.clipId ?? shot.id
    if (!clipId) return fallback('主轨片段缺少 clipId；已回退整片渲染')
    if (duration <= 0) return fallback('主轨片段 ' + clipId + ' 时长无效；已回退整片渲染')
    if (start !== cursor) {
      return fallback(start > cursor
        ? '主轨在帧 ' + cursor + '–' + (start - 1) + ' 有空档（含首尾留白）；已回退整片渲染'
        : '主轨片段 ' + clipId + ' 与前一段重叠；已回退整片渲染')
    }
    const end = start + duration
    if (end > total) return fallback('主轨片段 ' + clipId + ' 超出工程总帧数；已回退整片渲染')
    const inOffset = Math.max(0, Math.round(Number(shot.inOffset) || 0))
    segments.push({
      clipId,
      // 局部帧范围：裁入/时长变化必须重渲。
      localRange: [inOffset, inOffset + duration],
      // render.js 的 frameRange 是闭区间。
      frameRange: [start, end - 1],
      // 半开区间，用于覆盖校验与拼接顺序。
      globalRange: [start, end],
      ...dependenciesOf(composition, shots, start, end, options.dir),
    })
    cursor = end
  }
  if (cursor !== total) return fallback('结尾留白 ' + cursor + '–' + (total - 1) + ' 帧；已回退整片渲染')
  const coverage = segmentCoverage(segments, total)
  if (!coverage.ok) return fallback('片段覆盖校验失败：' + coverage.reason)
  return { fallback: false, reason: '', totalFrames: total, segments }
}

/** ffmpeg 的 -i 探测：拼接前确认真实产物的 codec / 尺寸 / 帧率一致。 */
async function probeVideo(file, cwd, log) {
  const text = await runFfmpeg(['-i', file, '-t', '0', '-f', 'null', '-'],
    { cwd, log, allowFail: true })
  const size = /\b([1-9]\d{0,4})x([1-9]\d{0,4})\b/.exec(text.match(/Stream #.*Video:[^\n]*/)?.[0] || '')
  const rate = /([\d.]+)\s*fps/.exec(text.match(/Stream #.*Video:[^\n]*/)?.[0] || '')
  const codec = /Stream #.*Video:\s*([A-Za-z0-9_-]+)/.exec(text)
  return {
    width: Number(size?.[1]) || 0,
    height: Number(size?.[2]) || 0,
    fps: Math.round((Number(rate?.[1]) || 0) * 1000) / 1000,
    codec: (codec?.[1] || '').toLowerCase(),
  }
}

/** 音频流探测：用可选映射取音频时间轴，日志末尾的 time= 即音频实际时长。 */
async function probeAudio(file, cwd, log) {
  const text = await runFfmpeg(['-i', file, '-vn', '-map', '0:a:0?', '-f', 'null', '-'],
    { cwd, log, allowFail: true })
  const times = [...String(text).matchAll(/time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/g)]
  const last = times[times.length - 1]
  const durationSec = last
    ? Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3])
    : parseFfmpegDuration(text)
  return { hasAudio: /Audio:/i.test(String(text)), durationSec }
}

async function framemd5Of(file, cwd, log) {
  return runFfmpeg(['-i', file, '-map', '0:v:0', '-f', 'framemd5', '-'], { cwd, log })
}

function concatListFile(segmentsDir, files) {
  const file = join(segmentsDir, 'concat-' + randomUUID().replace(/-/g, '') + '.txt')
  const lines = files.map((path) => "file '" + path.replace(/\\/g, '/').replace(/'/g, "'\\''") + "'")
  writeFileSync(file, lines.join('\n') + '\n', 'utf8')
  return file
}

/** 整片音轨预期帧数：音轨 cue 的最远结束帧；无音轨返回 0。 */
function expectedAudioFrames(composition) {
  const cues = Array.isArray(composition.audio) ? composition.audio : []
  let end = 0
  for (const cue of cues) {
    const from = Number(cue.from ?? cue.startFrame ?? 0) || 0
    const duration = Number(cue.durationInFrames ?? cue.duration ?? 0) || 0
    end = Math.max(end, from + duration)
  }
  return end
}

/**
 * 提交一次增量整片渲染。
 * 不支持的工程直接返回 renderProject 的句柄（整片回退），不改输出语义。
 */
export function renderIncremental(dir, options = {}) {
  const timeline = options.timeline || readTimeline(dir)
  const composition = options.composition || buildComposition(dir, timeline)
  const outDirectory = join(dir, '.out')
  const segmentsDir = join(outDirectory, SEGMENT_CACHE_DIR)
  mkdirSync(segmentsDir, { recursive: true })
  const output = options.output || outputPath(dir, 'film.mp4')
  mkdirSync(dirname(output), { recursive: true })
  // 注入点只用于单测；生产路径就是 render.js 的 renderProject。
  const doRender = options.renderProject || renderProject

  const segmented = options.segments
    ? { fallback: false, reason: '', totalFrames: composition.durationFrames, segments: options.segments }
    : segmentsFromComposition(composition, { ...options, dir })
  if (segmented.fallback) {
    options.onProgress?.({ type: 'progress', phase: 'fallback', progress: 0.01,
      message: '增量渲染不支持：' + segmented.reason + '；已回退整片渲染' })
    return doRender(dir, {
      ...options,
      operation: 'full',
      timeline,
      composition,
      output,
      frameRange: undefined,
      frames: undefined,
    })
  }

  const profile = {
    width: composition.width,
    height: composition.height,
    fps: composition.fps,
    codec: options.codec || 'h264',
  }
  const mix = { ...MIX_DEFAULTS, ...(timeline.audioMix || {}), ...(options.mix || {}) }
  const plan = planSegments({
    projectDir: dir,
    segments: segmented.segments,
    durationFrames: segmented.totalFrames,
    audioMix: { audio: composition.audio || [], audioMix: mix },
    profile,
  })
  assertConcatCompatible(plan.segments.map((row) => row.profile))
  const render = resolveRenderSettings(timeline, options.render)
  let current = null
  let canceled = false
  const cancel = () => {
    canceled = true
    current?.cancel?.()
  }
  const checkCanceled = () => {
    if (canceled) throw new Error('已取消增量渲染')
  }
  const promise = (async () => {
    options.onProgress?.({ type: 'progress', phase: 'segments', progress: 0.02,
      message: '增量渲染：' + plan.hits.length + ' 段命中缓存，' + plan.misses.length + ' 段需要重渲' })
    let done = 0
    for (const row of plan.segments) {
      checkCanceled()
      if (row.hit) {
        if (!existsSync(row.file) || !statSync(row.file).size) {
          throw new Error('缓存片段存在但不可用：' + row.file)
        }
      } else {
        const handle = doRender(dir, {
          operation: 'full',
          timeline,
          composition,
          frameRange: row.frameRange,
          output: row.file,
          render: options.render,
          mix: { normalize: false }, // 逐段绝不归一；整片拼好后统一做
          onProgress: (message) => options.onProgress?.({ ...message,
            phase: 'segment', message: (message.phase || '渲染') + ' · ' + row.clipId }),
        })
        current = handle
        await handle.promise
        current = null
        if (!existsSync(row.file) || !statSync(row.file).size) {
          throw new Error('片段渲染未产出文件：' + row.file)
        }
      }
      done += 1
      options.onProgress?.({ type: 'progress', phase: 'segments',
        progress: 0.02 + 0.7 * done / plan.segments.length, message: '片段 ' + row.clipId + ' 就绪' })
    }
    checkCanceled()

    // 真实产物也要过一遍前置条件，不能只信输入 profile。
    const probed = []
    for (const row of plan.segments) {
      const info = await probeVideo(row.file, outDirectory, join(segmentsDir, 'probe-' + row.key + '.log'))
      if (info.width && (info.width !== profile.width || info.height !== profile.height)) {
        throw new Error('片段尺寸与工程不符：' + row.file + '（' + info.width + 'x' + info.height + '）')
      }
      probed.push(info)
    }
    const signature = assertConcatCompatible([{ ...profile, ...(probed[0] || {}) }, ...probed])
    // probed 的 codec 名来自 ffmpeg（h264/vp9…），只用于一致性检查，不改写工程 profile。

    const files = plan.segments.map((row) => row.file)
    const stitchKey = fingerprint({ keys: plan.keys, signature })
    const stitched = join(segmentsDir, 'stitched-' + stitchKey + '.mp4')
    if (!existsSync(stitched) || !statSync(stitched).size || options.forceStitch) {
      options.onProgress?.({ type: 'progress', phase: 'stitching', progress: 0.76, message: '拼接片段' })
      const list = concatListFile(segmentsDir, files)
      await runFfmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy',
        '-movflags', '+faststart', stitched],
      { cwd: outDirectory, log: join(segmentsDir, 'concat.log') })
    }
    checkCanceled()

    // GOP / 关键帧边界硬门：逐段 framemd5 串起来必须与整片逐帧一致。
    if (options.framemd5Gate !== false) {
      options.onProgress?.({ type: 'progress', phase: 'framemd5', progress: 0.85, message: '校验拼接帧哈希' })
      const parts = []
      for (const row of plan.segments) {
        parts.push(await framemd5Of(row.file, outDirectory, join(segmentsDir, 'framemd5-' + row.key + '.log')))
      }
      const whole = await framemd5Of(stitched, outDirectory, join(segmentsDir, 'framemd5-stitched.log'))
      const gate = compareFramemd5(parts, whole)
      if (!gate.ok) throw new Error('拼接硬门失败：' + gate.reason + '；请回退整片渲染（不要交付跨 GOP 的 -c copy 拼接）')
    }

    // 音画同步硬门：音频流时长必须对齐整片总帧数 / 帧率。
    if (options.audioSyncGate !== false) {
      options.onProgress?.({ type: 'progress', phase: 'audio-sync', progress: 0.9, message: '校验音画同步' })
      const audio = await probeAudio(stitched, outDirectory, join(segmentsDir, 'audio-sync.log'))
      const expectedFrames = expectedAudioFrames(composition)
      const sync = verifyAudioSync({
        videoFrames: segmented.totalFrames,
        fps: composition.fps,
        hasAudio: audio.hasAudio || expectedFrames > 0,
        audioDurationSec: audio.durationSec,
        toleranceFrames: options.syncToleranceFrames ?? 1,
      })
      if (!sync.ok) throw new Error('音画同步硬门失败：' + sync.reason)
    }

    copyFileSync(stitched, output)
    options.onProgress?.({ type: 'progress', phase: 'mixing', progress: 0.95, message: '整片响度归一' })
    let mixResult = {}
    if (composition.audio?.length && mix.normalize !== false) {
      try {
        const result = await normalizeMix(output, { ...mix, cwd: outDirectory,
          log: join(outDirectory, 'mix.log'), timeoutMs: options.mixTimeoutMs || 180000 })
        mixResult = { mix: result }
      } catch (error) {
        mixResult = { mixError: error.message }
      }
    }
    return {
      ...mixResult,
      output,
      render,
      renderSummary: describeRenderSettings(render),
      incremental: {
        hits: plan.hits.map((row) => row.clipId),
        misses: plan.misses.map((row) => row.clipId),
        keys: plan.keys,
        audioFingerprint: plan.audioFingerprint,
        segmentsDir,
      },
    }
  })()
  return {
    promise,
    cancel,
    output,
    bundleDir: join(outDirectory, 'bundle'),
    render,
  }
}
