// 渲染规格：把「这一帧怎么变成文件」从散落的默认值里收成一份可校验、可记录、可复现的数据。
//
// 为什么要有这个文件：spec.js 说的是「这条片子是什么」（宽高 / 帧率 / 时长），
// 这里说的是「它怎么落成文件」（编码、色彩标签、超采样、并发、超时）。
// 两者混在一起，就会出现「想渲 3840 再缩 1920」这种根本表达不出来的事。
//
// 临时参数覆盖工程的 render。导出尺寸和帧率缺省时跟随工程，不改剪辑时钟。
import { DEFAULT_SPEC, LIMITS as SPEC_LIMITS } from './spec.js'

export const VIDEO_ENCODERS = Object.freeze({ h264: 'libx264', h265: 'libx265', av1: 'libaom-av1' })
export const BIT_DEPTH_PIXEL_FORMAT = Object.freeze({ 8: 'yuv420p', 10: 'yuv420p10le' })

export const RENDER_DEFAULTS = {
  codec: 'h264',
  crf: 14,                 // 交付级质量；18 是「看一眼」的档，不是母版
  preset: 'slow',          // renderMedia 的 x264Preset
  pixelFormat: 'yuv420p',
  colorSpace: 'bt709',     // 淡紫底 #EEEAFC 不标 bt709 就会偏色 + 出色带
  scale: 1,                // 2 = 渲 3840 再缩回 1920（超采样），只对成片生效
  concurrency: 2,
  audioBitrate: '320k',
  sampleRate: 48000,
  timeoutMs: 30 * 60 * 1000,
  // DrawAI 在合成全部图层后累积各个子帧。互动播放和代理仍使用单样本。
  samples: 1,              // 每个输出帧的时间样本数
  sampleCaptions: false,
  shutter: 0.5,            // 快门开角比例，1 = 360°
}

const LIMITS = {
  codec: [...Object.keys(VIDEO_ENCODERS), 'vp8', 'vp9'],
  preset: ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'],
  pixelFormat: [...Object.values(BIT_DEPTH_PIXEL_FORMAT), 'yuv422p', 'yuv444p'],
  colorSpace: ['bt709'],
  scale: [1, 2],
  concurrency: [1, 4],
  samples: [1, 16],
  shutter: [0, 1],
  timeoutMs: [60000, 6 * 60 * 60 * 1000],
}

const NUMERIC = new Set(['crf', 'scale', 'concurrency', 'samples', 'shutter', 'timeoutMs'])

// 各编码器自己的 CRF 合法范围（与 Remotion renderer/crf.js 保持一致）。
export const CODEC_CRF_RANGE = Object.freeze({ h264: [1, 51], h265: [0, 51], av1: [0, 63], vp8: [4, 63], vp9: [0, 63] })
// 画质默认值：h264 用交付级 14；h265 / av1 在同等观感下数值更高。
const CODEC_DEFAULT_CRF = { h264: 14, h265: 18, av1: 24, vp8: 14, vp9: 14 }
const OUTPUT_KEYS = ['width', 'height', 'fps']
const RENDER_KEYS = [...Object.keys(RENDER_DEFAULTS), ...OUTPUT_KEYS]

function outputPatch(patch) {
  const next = {}
  for (const key of OUTPUT_KEYS) {
    const value = patch[key]
    if (value === undefined) continue
    const [min, max] = SPEC_LIMITS[key]
    if (value !== null && (!Number.isInteger(value) || value < min || value > max || (key !== 'fps' && value % 2)))
      throw new Error(key + ' 必须是 ' + min + '–' + max + (key === 'fps' ? ' 的整数' : ' 的偶数'))
    next[key] = value
  }
  if (('width' in next) !== ('height' in next) || (next.width === null) !== (next.height === null))
    throw new Error('width 和 height 必须一起设置，或同时为 null 以跟随工程')
  return next
}

// 命令与单次渲染共用校验。既有工程里 Remotion 专用的像素格式仍可读取。
export function validateRenderSettingsPatch(patch, existingRender = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('render 设置必须是对象')
  const unknown = Object.keys(patch).filter(key => !RENDER_KEYS.includes(key))
  if (unknown.length) throw new Error('不支持的渲染设置字段：' + unknown.join('、'))
  const next = outputPatch(patch)
  for (const key of Object.keys(RENDER_DEFAULTS)) {
    const value = patch[key]
    if (value == null) continue
    if (key === 'sampleCaptions') {
      if (typeof value !== 'boolean') throw new Error('sampleCaptions 必须是布尔值')
    } else if (key === 'audioBitrate') {
      if (typeof value !== 'string' || !/^\d{2,3}k$/.test(value)) throw new Error('audioBitrate 必须形如 320k')
    } else if (key === 'sampleRate') {
      if (![44100, 48000].includes(value)) throw new Error('sampleRate 只能是 44100 或 48000')
    } else if (NUMERIC.has(key)) {
      const codec = patch.codec || existingRender?.codec || RENDER_DEFAULTS.codec
      const range = key === 'crf' ? CODEC_CRF_RANGE[codec] : LIMITS[key]
      if (!range || !Number.isFinite(value) || value < range[0] || value > range[1])
        throw new Error(key + ' 超出范围 ' + (range || []).join('–'))
      if (key !== 'shutter' && !Number.isInteger(value)) throw new Error(key + ' 必须是整数')
    } else {
      const choices = key === 'codec' ? Object.keys(VIDEO_ENCODERS)
        : key === 'pixelFormat' ? Object.values(BIT_DEPTH_PIXEL_FORMAT) : LIMITS[key]
      if (!choices.includes(value)) throw new Error(key + ' 只能是 ' + choices.join(' / '))
    }
    next[key] = value
  }
  return next
}

function mergeRender(stored, patch) {
  const merged = { ...clean(stored), ...clean(patch) }
  for (const key of OUTPUT_KEYS) if (patch?.[key] === null) delete merged[key]
  if (patch?.codec && patch.codec !== (stored?.codec || RENDER_DEFAULTS.codec)) {
    if (patch.crf == null) delete merged.crf
    if (patch.preset == null) delete merged.preset
  }
  return merged
}

export function applyRenderSettingsPatch(timeline, patch) {
  const next = validateRenderSettingsPatch(patch, timeline.render)
  if (!Object.keys(next).length) throw new Error('render 设置至少要有改动一项')
  return { ...timeline, render: mergeRender(timeline.render, next) }
}

export function resolveCodecOptions(settings) {
  const codec = settings.codec || RENDER_DEFAULTS.codec
  const crf = settings.crf ?? CODEC_DEFAULT_CRF[codec]
  const preset = codec === 'h264' ? (settings.preset || RENDER_DEFAULTS.preset) : undefined
  return { codec, crf, preset }
}

function clean(input) {
  if (!input || typeof input !== 'object') return {}
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

export function resolveRenderSettings(timeline, overrides = {}) {
  const stored = timeline?.render
  outputPatch(overrides || {})
  const input = mergeRender(stored, overrides)
  const output = outputPatch(input)
  if (input.colorSpace && input.colorSpace !== 'bt709') throw new Error('colorSpace 只能是 bt709')
  if (input.codec && !LIMITS.codec.includes(input.codec)) throw new Error('不支持的 codec ' + input.codec)
  if (input.pixelFormat && !LIMITS.pixelFormat.includes(input.pixelFormat)) throw new Error('不支持的 pixelFormat ' + input.pixelFormat)
  const merged = { ...RENDER_DEFAULTS, ...input }
  const warnings = []
  const settings = {}
  for (const key of OUTPUT_KEYS) settings[key] = output[key] ?? timeline?.[key] ?? DEFAULT_SPEC[key]
  for (const key of Object.keys(RENDER_DEFAULTS)) {
    const value = merged[key]
    const limit = key === 'crf' ? CODEC_CRF_RANGE[settings.codec] : LIMITS[key]
    if (key === 'sampleCaptions') { settings[key] = value === true; continue }
    if (!limit) { settings[key] = value; continue }
    if (NUMERIC.has(key)) {
      const number = Number(value)
      if (!Number.isFinite(number)) {
        warnings.push(key + ' 不是数字（' + String(value) + '），用默认 ' + RENDER_DEFAULTS[key])
        settings[key] = RENDER_DEFAULTS[key]
        continue
      }
      if (number < limit[0] || number > limit[1]) {
        const clamped = Math.min(Math.max(number, limit[0]), limit[1])
        warnings.push(key + ' = ' + number + ' 超出允许范围 ' + limit[0] + '–' + limit[1] + '，已夹到 ' + clamped)
        settings[key] = clamped
        continue
      }
      if (key === 'samples' && !Number.isInteger(number)) warnings.push('samples 需要整数，已取整')
      settings[key] = key === 'samples' ? Math.round(number) : Math.round(number * 1000) / 1000
      continue
    }
    if (!limit.includes(value)) {
      warnings.push(key + ' = ' + String(value) + ' 不在 ' + limit.join('/') + ' 里，用默认 ' + RENDER_DEFAULTS[key])
      settings[key] = RENDER_DEFAULTS[key]
      continue
    }
    settings[key] = value
  }
  if (input.crf === undefined) settings.crf = CODEC_DEFAULT_CRF[settings.codec]
  const width = timeline?.width || DEFAULT_SPEC.width, height = timeline?.height || DEFAULT_SPEC.height
  // 以整数倍率绘制矢量内容，再按目标尺寸缩放。自动放大不超过 8K，保留显式超采样。
  const fit = Math.min(settings.width / width, settings.height / height)
  const maxScale = Math.max(1, Math.floor(Math.min(SPEC_LIMITS.width[1] / width, SPEC_LIMITS.height[1] / height) / settings.scale))
  settings.rasterScale = settings.scale * Math.max(1, Math.min(maxScale, Math.ceil(fit)))
  settings.pixels = settings.width * settings.height
  const capture = width * height * settings.rasterScale ** 2 * settings.samples * (timeline?.fps || DEFAULT_SPEC.fps)
  const cost = Math.max(capture, settings.pixels * settings.fps) / (1920 * 1080 * 30)
  settings.estimatedCost = Math.round(cost * 100) / 100
  if (cost > 8) warnings.push('预计为 1080p 30fps 单采样的 ' + settings.estimatedCost + ' 倍像素工作量，请检查分辨率、帧率、scale 和 samples')
  settings.warnings = warnings
  return settings
}

// 超时按帧数放大：settings.timeoutMs 是 300 帧整片的预算，
// 样片（几十帧）不该按整片等，长片（1200 帧）也不该被 30 分钟卡死。
export function timeoutFor(settings, frames) {
  const base = Number(settings?.timeoutMs) || RENDER_DEFAULTS.timeoutMs
  const count = Number(frames) || 300
  const scale = Math.max(0.25, Math.min(4, count / 300))
  return Math.round(base * scale)
}

// 写进报告的一行字：出问题时要能一眼看出「这条片子是用什么参数渲的」。
export function describeRenderSettings(settings) {
  const s = settings || RENDER_DEFAULTS
  const depth = /10le$/.test(s.pixelFormat || '') ? '10bit' : '8bit'
  return [
    ...(s.width ? [s.width + '×' + s.height + ' @ ' + s.fps + ' fps'] : []),
    s.codec, 'crf=' + s.crf, ...(s.codec === 'h264' && s.preset ? ['preset=' + s.preset] : []), s.pixelFormat, depth, s.colorSpace,
    'scale=' + s.scale, 'samples=' + s.samples, 'shutter=' + s.shutter, 'concurrency=' + s.concurrency,
    'audio=' + s.audioBitrate + '/' + Math.round(s.sampleRate / 1000) + 'k',
  ].join(' · ')
}
