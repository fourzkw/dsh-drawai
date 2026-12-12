// 片段级增量渲染的纯逻辑：逐段缓存键、帧序列硬门、音画同步、拼接前置条件。
//
// 这个模块不碰 ffmpeg、Remotion 和文件系统写入（exists / readFile 由调用方注入），
// 目的是让「只改一个片段其余仍命中」「严格帧哈希」这类判定可以在无渲染环境时回归。
//
// 缓存键只允许该片段的真实依赖：
//   1. 该时间窗内活跃片段的 sceneSource / sourceId 指纹
//   2. 这些片段引用素材的内容哈希
//   3. resolvedStyle / theme / styleSlug
//   4. 片段局部帧范围（裁入点/时长变化必须重渲）
//   5. 整片混音指纹（音轨或归一化设置变化，所有片段都失效）
//   6. 输出 profile + key 版本
// 全局 bundleKey（含 timeline.json、runtime、打包入口）**不参与**逐段键。

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { existsSync } from 'node:fs'

export const SEGMENT_CACHE_DIR = '.out/segments'
export const SEGMENT_EXT = '.mp4'
export const SEGMENT_KEY_VERSION = 2

const HASH_RE = /^[0-9a-f]{64}$/i
const MD5_RE = /^[0-9a-f]{32}$/i

/** 对象键排序后的稳定序列化；数组顺序保留（时序语义不能丢）。 */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']'
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}'
}

/** 任意一个稳定指纹：已是 sha256 的直接复用，否则先稳定序列化再哈希。 */
export function fingerprint(value) {
  const text = typeof value === 'string' && HASH_RE.test(value) ? value : stableStringify(value ?? null)
  return createHash('sha256').update(text).digest('hex')
}

/** 场景源/来源身份指纹：同一场景源码或 sourceId 改了就必须重渲。 */
export function sceneSourceFingerprint(shot = {}) {
  return fingerprint({
    sourceId: shot.sourceId ?? shot.id ?? null,
    sceneFile: shot.sceneFile ?? shot.file ?? null,
    sceneSource: shot.sceneSource ?? null,
    recipeId: shot.recipeId ?? null,
    elements: shot.elements ?? null,
    referenceIds: shot.referenceIds ?? null,
    anchors: shot.anchors ?? null,
    cardId: shot.cardId ?? null,
    motionCards: shot.motionCards ?? null,
  })
}

/** 素材指纹：调用方可传已算好的 sha256，避免纯逻辑测试依赖磁盘。 */
export function assetFingerprint(value) {
  return fingerprint(value ?? null)
}

/** 样式/主题指纹：接受 resolvedStyle / theme / styleSlug 的任意组合。 */
export function styleFingerprint(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const picked = {}
    for (const key of ['styleSlug', 'style', 'theme', 'themeTokens', 'resolvedStyle', 'opacity', 'transform', 'sceneId']) {
      if (value[key] !== undefined) picked[key] = value[key]
    }
    // 没识别出任何已知字段就整体哈希，避免「看起来没变其实变了」。
    return fingerprint(Object.keys(picked).length ? picked : value)
  }
  return fingerprint(value ?? null)
}

/**
 * 整片混音指纹。必须包含音轨本身和归一化设置：
 * 音轨改一句、目标 LUFS 改一档，所有片段的缓存都要失效，
 * 因为响度归一只能在拼接后的整片上做，不能逐段做。
 */
export function audioMixFingerprint(value = {}) {
  if (typeof value === 'string') return HASH_RE.test(value) ? value : fingerprint(value)
  const source = value && typeof value === 'object' ? value : { timeline: value }
  const cues = Array.isArray(source.audio)
    ? source.audio
    : Array.isArray(source.cues) ? source.cues : []
  const mix = Array.isArray(source.audioMix) ? [] : (source.audioMix || {})
  const normalizedCues = cues.map((cue) => {
    const picked = {}
    for (const key of ['id', 'cueId', 'file', 'role', 'from', 'startFrame', 'durationInFrames',
      'gainDb', 'fadeIn', 'fadeOut', 'trimStart', 'loop', 'duck']) {
      if (cue?.[key] !== undefined) picked[key] = cue[key]
    }
    return picked
  })
  return fingerprint({ v: SEGMENT_KEY_VERSION, cues: normalizedCues, mix })
}

/** [a,b] / {startFrame,endFrame} / {start,end} 统一成整数半开区间。 */
export function normalizeRange(range) {
  let start
  let end
  if (Array.isArray(range)) [start, end] = range
  else if (range && typeof range === 'object') {
    start = range.startFrame ?? range.start ?? range.from
    end = range.endFrame ?? range.end ?? range.to
  }
  start = Math.round(Number(start))
  end = Math.round(Number(end))
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    throw new Error('片段帧范围无效：' + stableStringify(range ?? null))
  }
  return [start, end]
}

/** 输出规格指纹；拼接前必须逐项一致（codec / 尺寸 / 帧率）。 */
export function outputProfile({ width, height, fps, codec = 'h264' } = {}) {
  return {
    codec: String(codec || 'h264'),
    width: Math.round(Number(width) || 0),
    height: Math.round(Number(height) || 0),
    fps: Math.round((Number(fps) || 0) * 1000) / 1000,
  }
}

export function concatSignature(profile) {
  const normalized = outputProfile(profile)
  return normalized.codec + '|' + normalized.width + 'x' + normalized.height + '|' + normalized.fps
}

/** 拼接前置条件：不同 codec / 尺寸 / 帧率的片段绝不能进同一个 concat 清单。 */
export function concatPreconditions(profiles = []) {
  const normalized = profiles.map(outputProfile)
  const signature = normalized.length ? concatSignature(normalized[0]) : ''
  const issues = []
  for (const [index, profile] of normalized.entries()) {
    const got = concatSignature(profile)
    if (got !== signature) issues.push('片段 ' + index + ' 输出规格 ' + got + ' 与首段 ' + signature + ' 不一致')
  }
  if (!normalized.length) issues.push('没有可拼接的片段')
  return { compatible: issues.length === 0, signature, issues }
}

export function assertConcatCompatible(profiles = []) {
  const result = concatPreconditions(profiles)
  if (!result.compatible) throw new Error('拼接前置条件不满足：' + result.issues.join('；'))
  return result.signature
}

/** 单个片段的缓存文件绝对路径。产物统一落 .out/segments/。 */
export function segmentCachePath(projectDir, key) {
  return join(projectDir, SEGMENT_CACHE_DIR, key + SEGMENT_EXT)
}

/**
 * 逐段缓存键：只吃该片段真实依赖。
 * `bundleKey` 参数刻意不接受——传了也会被忽略（见测试），
 * 因为全局 bundle 指纹含 timeline.json，改任何无关设置都会误伤所有片段。
 */
export function segmentCacheKey({
  clipId,
  localRange,
  style,
  audioMix,
  profile,
  sceneSource,
  assets,
  version = SEGMENT_KEY_VERSION,
} = {}) {
  if (!clipId) throw new Error('片段缓存键缺少 clipId')
  const [start, end] = normalizeRange(localRange)
  const parts = {
    v: version,
    clipId: String(clipId),
    localRange: [start, end],
    sceneSource: sceneSourceFingerprintValue(sceneSource),
    assets: assetFingerprint(assets),
    style: styleFingerprint(style),
    audioMix: audioMixFingerprint(audioMix),
    profile: concatSignature(profile),
  }
  return fingerprint(parts)
}

function sceneSourceFingerprintValue(value) {
  if (Array.isArray(value)) return fingerprint(value.map(sceneSourceFingerprintValue))
  if (value && typeof value === 'object') return sceneSourceFingerprint(value)
  return fingerprint(value ?? null)
}

/**
 * 覆盖率：段必须首尾相接，且总帧数严格等于 durationFrames。
 * 任何主轨空档 / 首尾留白 / 只有叠加轨的时段都不允许被悄悄裁掉。
 */
export function segmentCoverage(segments = [], durationFrames) {
  const rows = segments
    .map((segment) => normalizeRange(segment.globalRange ?? segment.frameRange ?? segment.range))
    .sort((a, b) => a[0] - b[0])
  let cursor = 0
  for (const [start, end] of rows) {
    if (start !== cursor) {
      return { ok: false, covered: cursor, total: durationFrames, reason: '片段未覆盖到帧 ' + cursor + '（下一段从 ' + start + ' 开始）' }
    }
    cursor = end
  }
  if (Number.isFinite(durationFrames) && cursor !== durationFrames) {
    return { ok: false, covered: cursor, total: durationFrames, reason: '片段总帧数 ' + cursor + ' 与工程总帧数 ' + durationFrames + ' 不一致' }
  }
  return { ok: true, covered: cursor, total: durationFrames, reason: '' }
}

/**
 * 生成一次增量渲染计划。
 * exists 可注入，纯逻辑测试用 Set.has 模拟磁盘命中，不必真写文件。
 */
export function planSegments({
  projectDir = '.',
  segments = [],
  style,
  audioMix,
  profile,
  durationFrames,
  exists = existsSync,
} = {}) {
  if (Number.isFinite(durationFrames)) {
    const coverage = segmentCoverage(segments, durationFrames)
    if (!coverage.ok) throw new Error('增量片段覆盖不完整：' + coverage.reason)
  }
  const mixFingerprint = audioMixFingerprint(audioMix)
  const rows = segments.map((segment, index) => {
    const clipId = segment.clipId ?? segment.id ?? 'clip-' + index
    const localRange = normalizeRange(segment.localRange ?? segment.frameRange ?? segment.range)
    const key = segmentCacheKey({
      clipId,
      localRange,
      sceneSource: segment.sceneSource ?? null,
      assets: segment.assets ?? null,
      style: segment.style ?? style,
      // 传指纹字符串而不是原对象：所有片段共享同一次混音判定，音频一变，整批 key 一起变。
      audioMix: mixFingerprint,
      profile: segment.profile ?? profile,
      version: segment.version ?? SEGMENT_KEY_VERSION,
    })
    const file = segmentCachePath(projectDir, key)
    return {
      clipId,
      localRange,
      globalRange: normalizeRange(segment.globalRange ?? segment.frameRange ?? segment.range),
      frameRange: normalizeRange(segment.frameRange ?? segment.globalRange ?? segment.range),
      profile: outputProfile(segment.profile ?? profile),
      key,
      file,
      hit: !!exists(file),
    }
  })
  return {
    segments: rows,
    keys: rows.map((row) => row.key),
    hits: rows.filter((row) => row.hit),
    misses: rows.filter((row) => !row.hit),
    audioFingerprint: mixFingerprint,
    concat: concatPreconditions(rows.map((row) => row.profile)),
  }
}

/**
 * 严格解析 ffmpeg -f framemd5 文本。
 * 合法数据行形如 `0, 0, 0, 1, 100, <32位hex>,` （size 字段可选）。
 * 任何字段数不足、时间戳非数字、末字段不是 32 位 hex，或整个结果为空，都抛错——
 * 绝不允许「解析失败→当成零帧→硬门通过」。
 */
export function framemd5Hashes(text) {
  const hashes = []
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(',').map((part) => part.trim())
    while (parts.length && parts[parts.length - 1] === '') parts.pop()
    if (parts.length < 5) throw new Error('framemd5 数据行字段不足：' + line)
    if (!/^\d+$/.test(parts[0])) throw new Error('framemd5 流编号非法：' + line)
    for (const field of parts.slice(1, 4)) {
      if (!/^-?\d+$/.test(field)) throw new Error('framemd5 时间戳/时长非法：' + line)
    }
    const hash = parts[parts.length - 1]
    if (!MD5_RE.test(hash)) throw new Error('framemd5 哈希非法：' + line)
    hashes.push(hash.toLowerCase())
  }
  if (!hashes.length) throw new Error('framemd5 输出为空或只有注释，拒绝通过校验')
  return hashes
}

/**
 * 拼接硬门：逐段 framemd5 串起来必须与整片 framemd5 完全一致。
 * 解析失败直接抛错；帧数/顺序不一致返回 ok:false 由调用方回退整片重渲。
 */
export function compareFramemd5(segmentTexts, stitchedText) {
  const expected = segmentTexts.flatMap((text) => framemd5Hashes(text))
  const actual = framemd5Hashes(stitchedText)
  if (expected.length !== actual.length) {
    return { ok: false, reason: '帧数不一致：逐段 ' + expected.length + ' 帧，拼接后 ' + actual.length + ' 帧', expected: expected.length, actual: actual.length }
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (expected[index] !== actual[index]) {
      return { ok: false, reason: '第 ' + index + ' 帧哈希不一致（GOP/关键帧边界）', expected: expected.length, actual: actual.length }
    }
  }
  return { ok: true, reason: '', expected: expected.length, actual: actual.length }
}

/** ffmpeg 日志里的 `Duration: 00:00:03.00` → 秒。 */
export function parseFfmpegDuration(text) {
  const match = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(String(text ?? ''))
  if (!match) return null
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
}

/**
 * 音画同步：音频流时长（或采样数/采样率）必须与视频总帧数对齐。
 * 传 hasAudio:false 表示工程本来无音轨，此时只校验视频帧数有效。
 */
export function verifyAudioSync({
  videoFrames, fps, audioDurationSec, audioSamples, sampleRate,
  hasAudio = true, toleranceFrames = 1,
} = {}) {
  const frames = Number(videoFrames)
  const rate = Number(fps)
  if (!Number.isFinite(frames) || frames <= 0) throw new Error('视频总帧数无效：' + videoFrames)
  if (!Number.isFinite(rate) || rate <= 0) throw new Error('帧率无效：' + fps)
  const videoDurationSec = frames / rate
  if (!hasAudio) {
    return { ok: true, reason: '', videoDurationSec, audioDurationSec: 0, deltaFrames: 0 }
  }
  let audioSec = Number(audioDurationSec)
  if (!Number.isFinite(audioSec) && Number.isFinite(Number(audioSamples)) && Number.isFinite(Number(sampleRate)) && Number(sampleRate) > 0) {
    audioSec = Number(audioSamples) / Number(sampleRate)
  }
  if (!Number.isFinite(audioSec) || audioSec < 0) {
    throw new Error('缺少有效的音频时长或采样数，无法校验音画同步')
  }
  const tolerance = Math.max(0, Number(toleranceFrames) || 1)
  const deltaFrames = Math.abs(audioSec - videoDurationSec) * rate
  const ok = deltaFrames <= tolerance + 0.06
  return {
    ok,
    reason: ok ? '' : '音频与视频长度相差 ' + deltaFrames.toFixed(2) + ' 帧（容差 ' + tolerance + ' 帧）',
    videoDurationSec,
    audioDurationSec: audioSec,
    deltaFrames,
  }
}

/** 完整渲染与增量渲染两版导出的同一套对照：帧数、音频、总时长都必须一致。 */
export function compareExportSync(full, incremental, { toleranceFrames = 1 } = {}) {
  const fullFrames = Number(full?.videoFrames)
  const incFrames = Number(incremental?.videoFrames)
  if (!Number.isFinite(fullFrames) || !Number.isFinite(incFrames)) throw new Error('对照导出缺少视频总帧数')
  if (fullFrames !== incFrames) {
    return { ok: false, reason: '两版视频总帧数不一致：' + fullFrames + ' vs ' + incFrames }
  }
  const fps = Number(full.fps)
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('对照导出缺少有效帧率')
  const a = verifyAudioSync({ ...full, toleranceFrames })
  const b = verifyAudioSync({ ...incremental, toleranceFrames })
  if (!a.ok || !b.ok) {
    return { ok: false, reason: '音画不同步：完整版「' + a.reason + '」；增量版「' + b.reason + '」' }
  }
  if (Math.abs(a.audioDurationSec - b.audioDurationSec) * fps > (Number(toleranceFrames) || 1) + 0.06) {
    return { ok: false, reason: '两版音频流时长不一致：' + a.audioDurationSec + 's vs ' + b.audioDurationSec + 's' }
  }
  return { ok: true, reason: '', videoFrames: fullFrames, audioDurationSec: a.audioDurationSec }
}
