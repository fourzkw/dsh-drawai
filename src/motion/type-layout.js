import { isKeyframeEasing } from './keyframes.js'

// Line breaks are determined from the loaded font, at logical resolution.
// Avoid splitting emoji or leaving closing punctuation alone on a new line.
const close = /^[，、。！？：；）】》’”….!?:;,)\]]/u
const open = /[（【《‘“(\[]$/u
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null
export function graphemes(text) {
  return segmenter ? Array.from(segmenter.segment(text), (v) => v.segment) : Array.from(text)
}
function tokens(text) {
  const pieces = []
  for (const part of graphemes(text)) {
    const last = pieces.at(-1)
    if (last && (close.test(part) || open.test(last) || (/[a-zA-Z0-9]$/.test(last) && /^[a-zA-Z0-9]/.test(part)))) {
      pieces[pieces.length - 1] += part
    } else pieces.push(part)
  }
  return pieces
}
export function fitLines(text, measure, { width, maxLines, maxSize, height, leading = 1.17 }) {
  if (!text?.trim()) return { lines: [], size: maxSize, height: 0 }
  const paragraphs = text.trim().split(/\r?\n/).map(tokens)
  const widths = new Map()
  const length = (s) => {
    if (!widths.has(s)) widths.set(s, measure(s))
    return widths.get(s)
  }
  const max = Math.max(1, Math.min(16, maxLines))
  const linesAt = (size) => {
    const lines = []
    const limit = width / size
    for (const parts of paragraphs) {
      let line = ''
      for (const part of parts) {
        if (line && length(line + part) > limit) { lines.push(line.trimEnd()); line = '' }
        if (length(part) <= limit) line += line ? part : part.trimStart()
        else {
          for (const letter of graphemes(part)) {
            if (line && length(line + letter) > limit) { lines.push(line); line = '' }
            line += letter
          }
        }
      }
      if (line.trim()) lines.push(line.trim())
    }
    return lines
  }
  let lo = 1, hi = Math.floor(maxSize), best = linesAt(lo)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    const lines = linesAt(mid)
    if (lines.length <= Math.max(max, paragraphs.length) && lines.length * mid * leading <= height &&
        lines.every((v) => length(v) * mid <= width + .01)) {
      lo = mid; best = lines
    } else hi = mid - 1
  }
  // At fixed size, balance a short final line without changing explicit breaks.
  if (best.length > 1 && paragraphs.length === 1) {
    let a = lo, b = Math.max(lo, maxSize * 2)
    for (let i = 0; i < 7; i++) {
      const m = (a + b) / 2, lines = linesAt(m)
      if (lines.length === best.length && lines.every((v) => length(v) * lo <= width)) { best = lines; a = m }
      else b = m
    }
  }
  return { lines: best, size: lo, height: best.length * lo * leading }
}

const cache = new Map()
export function layoutGraphicText(ctx, family, text, weight, box) {
  const key = JSON.stringify([family, text, weight, box])
  if (cache.has(key)) return cache.get(key)
  ctx.save()
  ctx.font = weight + ' 100px ' + family
  const layout = fitLines(text, (s) => ctx.measureText(s).width / 100, box)
  ctx.restore()
  if (cache.size >= 256) cache.delete(cache.keys().next().value)
  cache.set(key, layout)
  return layout
}

const wordSegments = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
const options = {
  unit: ['glyph', 'word', 'line', 'all'],
  order: ['forward', 'reverse', 'center'],
  motion: ['rise', 'slide', 'scale', 'fade', 'still'],
  align: ['auto', 'left', 'center', 'right'],
}
const defaults = Object.freeze({ unit: 'glyph', order: 'forward', motion: 'rise', align: 'auto',
  staggerFrames: 2, durationFrames: 12, easing: 'easeOut', rule: false })

export function typographyOptions(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('typography 需要文字动效参数')
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(defaults, key)) throw Error('未知文字动效参数 ' + key)
    if (Object.hasOwn(options, key) && !options[key].includes(value)) throw Error('文字动效取值无效 ' + key)
    if (key === 'rule' && typeof value !== 'boolean') throw Error('文字装饰线开关必须为布尔值')
    if (key === 'easing' && !isKeyframeEasing(value)) throw Error('不支持的文字缓动')
    if (key === 'staggerFrames' && (!Number.isInteger(value) || value < 0 || value > 120)) throw Error('文字间隔应为 0 至 120 帧')
    if (key === 'durationFrames' && (!Number.isInteger(value) || value < 1 || value > 600)) throw Error('单组文字动效时长应为 1 至 600 帧')
  }
  return { ...defaults, ...input }
}

// Punctuation travels with its word. A grapheme can consist of several
// Unicode code points (combining accents, emoji families, skin tones).
export function textParts(line, unit) {
  if (unit === 'all' || unit === 'line') return [line]
  const pieces = unit === 'word'
    ? (wordSegments ? Array.from(wordSegments.segment(line), (s) => s.segment) : tokens(line))
    : graphemes(line)
  const groups = []
  let leading = ''
  for (const v of pieces) {
    if (unit === 'word' && open.test(v)) { leading += v; continue }
    if (groups.length && (!v.trim() || (unit === 'word' && close.test(v)))) groups[groups.length - 1] += v
    else { groups.push(leading + v); leading = '' }
  }
  if (leading) groups.push(leading)
  return groups
}

export function textSchedule(count, typography, duration, groups = [count]) {
  const { unit, order, durationFrames, staggerFrames } = typography
  // Direction is local to a line. Otherwise long subtitles pull the first
  // word of a centered headline into the middle of a different sentence.
  const ranks = []
  let base = 0
  for (const size of groups) {
    for (let i = 0; i < size; i++) {
      const rank = order === 'reverse' ? size - 1 - i :
        order === 'center' ? Math.floor(Math.abs(i - (size - 1) / 2)) : i
      ranks.push(unit === 'all' ? 0 : base + rank)
    }
    base += order === 'center' ? Math.ceil(size / 2) : size
  }
  const total = Math.max(0, ...ranks) * staggerFrames + durationFrames
  // Reserve a readable hold even for a long sentence in a short shot.
  const available = Math.max(1, Math.floor(duration * .8))
  const scale = Math.min(1, available / total)
  const span = scale * durationFrames
  return ranks.map((rank) => {
    const start = scale * rank * staggerFrames
    return { start, end: start + span }
  })
}

const motions = new Map()
export function animatedTypography(ctx, family, blocks, input, duration) {
  const opts = typographyOptions(input)
  const key = JSON.stringify([family, blocks, opts, duration])
  if (motions.has(key)) return motions.get(key)
  let index = 0
  ctx.save()
  const lines = blocks.map(([block, weight]) => {
    ctx.font = weight + ' ' + block.size + 'px ' + family
    return block.lines.map((line) => {
      const width = ctx.measureText(line).width
      let prefix = '', x = 0
      const groups = textParts(line, opts.unit).map((text) => {
        const start = x
        prefix += text
        x = ctx.measureText(prefix).width
        return { index: index++, text, center: (start + x) / 2 }
      })
      return { line, width, groups }
    })
  })
  ctx.restore()
  const groups = opts.unit === 'line' ? lines.map((block) => block.length) : lines.flat().map((row) => row.groups.length)
  const schedule = textSchedule(index, opts, duration, groups)
  const data = { lines, schedule, opts }
  if (motions.size >= 96) motions.delete(motions.keys().next().value)
  motions.set(key, data)
  return data
}
