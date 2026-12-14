import { indexIntervals } from './core/interval-index.js'

export const AUDIO_ROLES = ['bgm', 'voice', 'sfx']
export const DUCK_DB = -12
export const DUCK_RAMP_FRAMES = 6

/** 把一条音频条目规范成渲染能吃的形状；缺字段给默认值，越界直接拒绝。 */
export function normalizeCue(raw, fps, totalFrames, fallbackId) {
  if (!raw || typeof raw !== 'object') return null
  const file = typeof raw.file === 'string' ? raw.file.replace(/\\/g, '/') : ''
  if (!file || file.indexOf('..') >= 0) return null
  const role = AUDIO_ROLES.includes(raw.role) ? raw.role : 'sfx'
  const from = Math.max(0, Math.round(Number(raw.from) || 0))
  const duration = Math.max(1, Math.round(Number(raw.durationInFrames) || Math.round(Number(raw.duration) * fps) || fps))
  const gainDb = Number.isFinite(Number(raw.gainDb)) ? Number(raw.gainDb) : (role === 'bgm' ? -10 : 0)
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : fallbackId,
    file,
    role,
    from: Math.min(from, Math.max(0, totalFrames - 1)),
    durationInFrames: Math.min(duration, Math.max(1, totalFrames - from)),
    gainDb,
    fadeIn: Math.max(0, Math.round(Number(raw.fadeIn) || 0)),
    fadeOut: Math.max(0, Math.round(Number(raw.fadeOut) || 0)),
    trimStart: Math.max(0, Number(raw.trimStart) || 0),
    loop: raw.loop === true || raw.loop === '1',
    duck: role === 'bgm' ? raw.duck !== false : false,
    ...(typeof raw.shotId === 'string' && raw.shotId ? { shotId: raw.shotId } : {}),
    ...(typeof raw.captionId === 'string' && raw.captionId ? { captionId: raw.captionId } : {}),
  }
}

export function readTrack(timeline) {
  const fps = Number(timeline.fps) || 30
  const total = Number(timeline.durationInFrames) || 0
  const list = Array.isArray(timeline.audio) ? timeline.audio : []
  return list.map((cue, i) => normalizeCue(cue, fps, total, 'cue-' + i)).filter(Boolean)
}


// 音频条目的增益曲线：dB → 线性，再叠淡入淡出。
// volume 回调收到的是"本条 Audio 自己的局部帧"（从 0 开始）。
function gainOf(cue, local) {
  let gain = Math.pow(10, (Number(cue.gainDb) || 0) / 20)
  if (cue.fadeIn > 0) gain *= Math.min(1, local / cue.fadeIn)
  if (cue.fadeOut > 0) gain *= Math.min(1, (cue.durationInFrames - local) / cue.fadeOut)
  return Math.max(0, Math.min(4, gain))
}

// 旁白避让：进入旁白区间压到 -12dB，两端各留 6 帧斜坡。
function duckFactor(local, windows, depthDb, ramp) {
  const depth = Math.pow(10, depthDb / 20)
  let factor = 1
  for (const window of windows) {
    if (local >= window.from && local <= window.to) factor = Math.min(factor, depth)
    else if (local >= window.from - ramp && local < window.from) {
      factor = Math.min(factor, 1 - (1 - depth) * ((local - (window.from - ramp)) / ramp))
    } else if (local > window.to && local <= window.to + ramp) {
      factor = Math.min(factor, depth + (1 - depth) * ((local - window.to) / ramp))
    }
  }
  return factor
}

export function duckWindows(audio) {
  return audio.filter((cue) => cue.role === 'voice')
    .map((cue) => ({ from: Math.max(0, cue.from - 4), to: cue.from + cue.durationInFrames + 8 }))
}

export function cueGain(cue, local, windows) {
  return gainOf(cue, local) * (cue.duck ? duckFactor(local + cue.from, windows, DUCK_DB, DUCK_RAMP_FRAMES) : 1)
}

export function indexCues(cues) {
  return indexIntervals(cues, (cue) => cue.from, (cue, start) => start + cue.durationInFrames)
}

// Include both shoulders of a ducking window, even when the voice itself
// is outside a preview range. At the right endpoint the factor is unity.
export function createGainEvaluator(cues) {
  const voicesAt = indexIntervals(duckWindows(cues),
    (row) => row.from - DUCK_RAMP_FRAMES, (row) => row.to + DUCK_RAMP_FRAMES)
  return (cue, local) => cueGain(cue, local, cue.duck ? voicesAt(local + cue.from) : null)
}
