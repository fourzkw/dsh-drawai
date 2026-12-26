// 渲染规格：把「这一帧怎么变成文件」从散落的默认值里收成一份可校验、可记录、可复现的数据。
//
// 为什么要有这个文件：spec.js 说的是「这条片子是什么」（宽高 / 帧率 / 时长），
// 这里说的是「它怎么落成文件」（编码、色彩标签、超采样、并发、超时）。
// 两者混在一起，就会出现「想渲 3840 再缩 1920」这种根本表达不出来的事。
//
// 读取优先级：timeline.json 的 render → 调用参数 → RENDER_DEFAULTS。
// 越界的值不静默接受，也不让整条渲染失败：夹到边界并把原因写进 warnings，
// 由调用方决定是提示还是拒渲。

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
  codec: ['h264', 'h265', 'av1', 'vp8', 'vp9'],
  crf: [10, 32],           // 交付级上限：av1/h265 的可用范围比 h264 更宽，按 codec 分别校验见 validateRenderSettingsPatch
  preset: ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'],
  pixelFormat: ['yuv420p', 'yuv422p', 'yuv444p', 'yuv420p10le', 'yuv422p10le', 'yuv444p10le'],
  colorSpace: ['bt709', 'bt2020-10', 'bt2020-12'],
  scale: [1, 2],
  concurrency: [1, 4],
  samples: [1, 16],
  shutter: [0, 1],
  timeoutMs: [60000, 6 * 60 * 60 * 1000],
}

const NUMERIC = new Set(['crf', 'scale', 'concurrency', 'samples', 'shutter', 'timeoutMs', 'sampleRate'])

// 各编码器自己的 CRF 合法范围（与 Remotion renderer/crf.js 保持一致）。
export const CODEC_CRF_RANGE = Object.freeze({ h264: [1, 51], h265: [0, 51], av1: [0, 63], vp8: [4, 63], vp9: [0, 63] })
// 画质默认值：h264 用交付级 14；h265 / av1 在同等观感下数值更高。
const CODEC_DEFAULT_CRF = { h264: 14, h265: 18, av1: 24, vp8: 14, vp9: 14 }
const CODEC_PRESET_OK = { h264: true, h265: false, av1: false, vp8: false, vp9: false }

// Remotion 4.x 的 colorSpace 合法值只有 default / bt601 / bt709 / bt2020-ncl；
// 插件对外用 bt2020-10 / bt2020-12 表达"10/12bit BT.2020"，这里映射成 Remotion 认识的名字。
export function remotionColorSpace(colorSpace) {
  if (colorSpace === 'bt2020-10' || colorSpace === 'bt2020-12') return 'bt2020-ncl'
  return colorSpace || 'bt709'
}

// 深色位深 -> 像素格式：8bit 用 yuv420p，10bit 用 yuv420p10le（UI 只暴露这两档）。
export const BIT_DEPTH_PIXEL_FORMAT = Object.freeze({ 8: 'yuv420p', 10: 'yuv420p10le' })

const RENDER_KEYS = Object.freeze(['codec', 'crf', 'preset', 'pixelFormat', 'colorSpace', 'scale', 'concurrency',
  'audioBitrate', 'sampleRate', 'timeoutMs', 'samples', 'sampleCaptions', 'shutter'])

/** 严格校验一组 render 设置补丁（只收 RENDER_DEFAULTS 里的键），返回规范化后的新补丁。
 *  非法值抛中文错误——命令层和工具层共用这一份，避免"越界静默夹取"。 */
export function validateRenderSettingsPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('render 设置必须是对象')
  const unknown = Object.keys(patch).filter((key) => !RENDER_KEYS.includes(key))
  if (unknown.length) throw new Error('不支持的渲染设置字段：' + unknown.join('、') + '（支持：' + RENDER_KEYS.join('、') + '）')
  const next = {}
  for (const key of RENDER_KEYS) {
    if (!Object.hasOwn(patch, key) || patch[key] === undefined || patch[key] === null) continue
    const value = patch[key]
    if (key === 'sampleCaptions') {
      if (typeof value !== 'boolean') throw new Error('sampleCaptions 必须是布尔值')
      next[key] = value
      continue
    }
    if (key === 'codec') {
      if (!LIMITS.codec.includes(value)) throw new Error('codec 只能是 ' + LIMITS.codec.join(' / '))
      next[key] = value
      continue
    }
    if (key === 'pixelFormat') {
      if (!LIMITS.pixelFormat.includes(value)) throw new Error('pixelFormat 只能是 ' + LIMITS.pixelFormat.join(' / '))
      next[key] = value
      continue
    }
    if (key === 'colorSpace') {
      if (!LIMITS.colorSpace.includes(value)) throw new Error('colorSpace 只能是 ' + LIMITS.colorSpace.join(' / '))
      next[key] = value
      continue
    }
    if (key === 'preset') {
      if (!LIMITS.preset.includes(value)) throw new Error('preset 只能是 ' + LIMITS.preset.join(' / '))
      next[key] = value
      continue
    }
    if (key === 'audioBitrate') {
      if (typeof value !== 'string' || !/^\d{2,3}k$/.test(value)) throw new Error('audioBitrate 必须形如 320k')
      next[key] = value
      continue
    }
    if (key === 'sampleRate') {
      if (![44100, 48000].includes(value)) throw new Error('sampleRate 只能是 44100 或 48000')
      next[key] = value
      continue
    }
    if (key === 'crf') {
      const number = Number(value)
      if (!Number.isFinite(number)) throw new Error('crf 必须是数字')
      const codec = patch.codec || 'h264'
      const range = CODEC_CRF_RANGE[codec]
      if (range && (number < range[0] || number > range[1])) throw new Error('crf 对 ' + codec + ' 只能在 ' + range[0] + '–' + range[1] + ' 之间')
      next[key] = number
      continue
    }
    if (key === 'timeoutMs') {
      const number = Number(value)
      if (!Number.isFinite(number) || number < LIMITS.timeoutMs[0] || number > LIMITS.timeoutMs[1]) throw new Error('timeoutMs 必须在 ' + LIMITS.timeoutMs[0] + '–' + LIMITS.timeoutMs[1] + ' 毫秒之间')
      next[key] = Math.round(number)
      continue
    }
    // 其余数值键：scale / concurrency / samples / shutter
    const number = Number(value)
    if (!Number.isFinite(number)) throw new Error(key + ' 必须是数字')
    const limit = LIMITS[key]
    if (number < limit[0] || number > limit[1]) throw new Error(key + ' 必须在 ' + limit[0] + '–' + limit[1] + ' 之间')
    if (key === 'samples' && !Number.isInteger(number)) throw new Error('samples 必须是整数')
    if (key === 'scale' && ![1, 2].includes(number)) throw new Error('scale 只能是 1 或 2')
    if (key === 'concurrency' && !Number.isInteger(number)) throw new Error('concurrency 必须是整数')
    next[key] = key === 'shutter' ? Math.round(number * 1000) / 1000 : Math.round(number)
  }
  return next
}

/** 把校验过的 render 补丁合并进 timeline.render，返回新 timeline（不改原对象）。 */
export function applyRenderSettingsPatch(timeline, patch) {
  const next = validateRenderSettingsPatch(patch)
  if (!Object.keys(next).length) throw new Error('render 设置至少要有改动一项')
  const merged = { ...(timeline.render && typeof timeline.render === 'object' ? timeline.render : {}), ...next }
  // 切编码时如果没显式给 crf / preset，跟着换默认，避免沿用上一个编码器的数值。
  if (next.codec && patch.crf === undefined) delete merged.crf
  if (next.codec && patch.preset === undefined && !CODEC_PRESET_OK[next.codec]) delete merged.preset
  return { ...timeline, render: merged }
}

/** 导出时实际传给 Remotion / FFmpeg 的渲染参数：在 resolveRenderSettings 基础上补齐编码相关默认值。 */
export function resolveCodecOptions(settings) {
  const codec = settings.codec || 'h264'
  const crf = settings.crf ?? CODEC_DEFAULT_CRF[codec] ?? 14
  const preset = CODEC_PRESET_OK[codec] ? (settings.preset || 'slow') : undefined
  return { codec, crf, preset }
}

function clean(input) {
  if (!input || typeof input !== 'object') return {}
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

export function resolveRenderSettings(timeline, overrides = {}) {
  const stored = timeline && typeof timeline.render === 'object' ? timeline.render : {}
  const merged = { ...RENDER_DEFAULTS, ...clean(stored), ...clean(overrides) }
  const warnings = []
  const settings = {}
  const explicitCrf = clean(stored).crf !== undefined || clean(overrides).crf !== undefined
  for (const key of Object.keys(RENDER_DEFAULTS)) {
    const value = merged[key]
    const limit = LIMITS[key]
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
  // 超采样与累积是相乘的：scale² × samples。两条同时拉满能把单帧成本推到 64 倍，
  // 那时不是「慢一点」，是必然撞超时，所以先算预算再开跑。
  const pixels = Number(timeline?.width || 1920) * Number(timeline?.height || 1080)
  const cost = settings.scale * settings.scale * settings.samples
  const budget = 8 // 等效像素放大倍数的上限（1080p × 8）
  settings.estimatedCost = Math.round(cost * 100) / 100
  if (cost > budget) {
    const suggestSamples = Math.max(1, Math.floor(budget / (settings.scale * settings.scale)))
    warnings.push('scale=' + settings.scale + ' × samples=' + settings.samples + ' 相当于 ' + settings.estimatedCost
      + ' 倍像素工作量（预算 ' + budget + '）；建议 samples 降到 ' + suggestSamples + ' 或关掉超采样')
  }
  // 没显式给 crf 时，按最终编码器取各自的画质默认值（h264=14，h265=18，av1=24）。
  if (!explicitCrf) settings.crf = CODEC_DEFAULT_CRF[settings.codec] ?? RENDER_DEFAULTS.crf
  settings.pixels = pixels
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
    s.codec, 'crf=' + s.crf, ...(s.preset ? ['preset=' + s.preset] : []), s.pixelFormat, depth, s.colorSpace,
    'scale=' + s.scale, 'samples=' + s.samples, 'shutter=' + s.shutter, 'concurrency=' + s.concurrency,
    'audio=' + s.audioBitrate + '/' + Math.round(s.sampleRate / 1000) + 'k',
  ].join(' · ')
}
