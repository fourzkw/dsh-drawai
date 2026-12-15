import { applyTimelineCommands } from './commands.js'
import { assistTimeline, subtitleBands } from './creative-assist.js'
import { labelPlacements } from './graphics.js'
import { graphemes } from './type-layout.js'
import { samplePixels } from './pilot-review.js'

const placements = Object.keys(labelPlacements)
const rounded = (n) => Math.round(n * 100) / 100
const chars = (text) => graphemes(text || '').reduce((n, s) => n + (/^[\x00-\x7f]+$/.test(s) ? .6 : 1), 0)

// Estimate the fitted title's footprint with a conservative margin. Exact
// glyph shaping is left to the workbench's font renderer.
function footprint(width, height, part) {
  const scale = Math.min(width, height) / 1080
  const w = width / scale, h = height / scale
  const max = Math.min(.78 * w, 1320)
  const title = chars(part.title) * 70, subtitle = chars(part.subtitle) * 36
  const lines = (value) => Math.min(3, Math.ceil(value / max))
  return { width: (Math.min(max, Math.max(title, subtitle, 340)) + 116) / w,
    height: (88 + 82 * lines(title) + (subtitle ? 25 + 43 * lines(subtitle) : 0)) / h }
}

function textureCost(image, area, placement) {
  const { width: w, height: h, pixels } = image
  const x = Math.round(w * (placement.endsWith('left') ? .07 : .93 - area.width))
  const y = Math.round(h * (placement.startsWith('top') ? .08 : .92 - area.height))
  const right = Math.min(w, Math.ceil(x + w * area.width)), bottom = Math.min(h, Math.ceil(y + h * area.height))
  let edges = 0, count = 0, sum = 0, sum2 = 0
  for (let j = Math.max(1, y); j < bottom; j++) {
    for (let i = Math.max(1, x); i < right; i++) {
      const at = (j * w + i) * 4
      for (let channel = 0; channel < 3; channel++) {
        const k = at + channel, color = pixels[k]
        edges += Math.abs(color - pixels[k - 4]) + Math.abs(color - pixels[k - 4 * w])
      }
      const luma = .21 * pixels[at] + .72 * pixels[at + 1] + .07 * pixels[at + 2]
      sum += luma
      sum2 += luma * luma
      count++
    }
  }
  if (!count) return 0
  return edges / (6 * count) + .12 * Math.sqrt(Math.max(0, sum2 / count - (sum / count) ** 2))
}

export function scoreCorners(images, part, captions, fallback) {
  const costs = placements.map((placement) => {
    const values = images.map((image) => textureCost(image, footprint(image.width, image.height, part), placement))
    const score = .6 * Math.max(...values) + .4 * values.reduce((n, v) => n + v, 0) / values.length
    return { placement, detail: rounded(score), caption: captions.has(placement.split('-')[0]) }
  })
  // Small score differences shouldn't move a title from its usual corner.
  const cost = (row) => row.detail + (row.caption ? 512 : 0) + (row.placement === fallback ? 0 : .6)
  const best = costs.reduce((a, b) => cost(b) < cost(a) ? b : a)
  return { placement: best.placement, costs }
}

function selectRows(rows) {
  if (rows.length <= 9) return rows
  return Array.from({ length: 9 }, (_, i) => rows[Math.round(i * (rows.length - 1) / 8)])
}

export async function assistWithPlacement(dir, timeline, input, options = {}) {
  const draft = assistTimeline(dir, timeline, input)
  if (input.autoPlace !== true) return draft
  const parts = input.sections ?? [input]
  const targets = draft.ranges.map((range, index) => ({ range, index, part: parts[index] }))
    .filter(({ range, part }) => range.labelId && part.placement == null)
  if (!targets.length) return { ...draft, placementReview: { frames: [], results: [],
    message: '没有需要自动定位的信息条，已保留标题排版或指定位置。' } }
  const selected = selectRows(targets)
  const selectedIds = new Set(selected.map(({ range }) => range.labelId))
  // Sample the actual proposed background, including newly placed assets.
  // Existing labels and subtitles remain visible during measurement.
  const baseOps = draft.operations.filter((op) => !selectedIds.has(op.clipId))
  const bottom = applyTimelineCommands(timeline, baseOps).timeline
  const ratio = Math.min(1, 400 / bottom.width, 320 / bottom.height)
  const width = Math.max(1, Math.round(bottom.width * ratio)), height = Math.max(1, Math.round(bottom.height * ratio))
  const fractions = selected.length <= 3 ? [.2, .5, .8] : selected.length === 4 ? [.3, .7] : [.5]
  const samples = new Set()
  for (const row of selected) {
    const { startFrame, endFrame } = row.range
    row.frames = [...new Set(fractions.map((t) => Math.round(startFrame + t * (endFrame - startFrame - 1))))]
    for (const frame of row.frames) samples.add(frame)
  }
  const frames = [...samples]
  const check = () => { options.verify?.(); options.signal?.throwIfAborted() }
  check()
  let pixels
  try {
    pixels = await samplePixels(dir, bottom, frames.map((frame) => ({ frame })), { width, height }, options)
  } catch (error) {
    check()
    return { ...draft, placementReview: { frames: [], results: [], message: '底图抽检未完成，保留字幕避让和人工设置。' },
      notes: [...draft.notes, { code: 'placement-unavailable', message: error.message?.includes('兼容引擎')
        ? '此工程需要兼容引擎，请在工作台预览。' : '原生取帧未完成，请在工作台检查素材与预览。' }] }
  }
  check()
  const suggestions = new Map()
  const results = selected.map(({ index, part, range, frames }) => {
    const images = frames.map((frame) => ({ pixels: pixels.get(frame).pixels, width, height }))
    const scored = scoreCorners(images, part, subtitleBands(timeline, range), range.placement)
    suggestions.set(index, scored.placement)
    return { index, frames, ...scored }
  })
  const result = assistTimeline(dir, timeline, input, suggestions)
  return { ...result, placementReview: { frames, results, unmeasured: targets.length - selected.length,
    message: '先避开字幕，再比较各角落抽检帧的边缘和明暗细节。未识别主体语义，请用试制图确认。' } }
}
