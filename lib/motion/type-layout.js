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
