import { VIDEO_MIN_DURATION } from './timeline-ops.js'
import { graphemes } from './type-layout.js'

// A planning hint for the optional assistant. It is deliberately not a
// rendering constraint: a staccato cut or a long pause can be intentional.
export function suggestedFrames(part, fps) {
  const title = String(part.title ?? '').trim()
  const subtitle = String(part.subtitle ?? '').trim()
  if (!title && !subtitle) return Math.round(fps * 3)
  let seconds = subtitle ? .85 : .6
  for (const value of [title, subtitle]) {
    const text = value.slice(0, 2048).replace(/[\p{Script=Latin}\d]+(?:[.'’-][\p{Script=Latin}\d]+)*/gu, (word) => {
      seconds += Math.max(.28, word.length * .055)
      return ''
    })
    for (const letter of graphemes(text)) {
      if (!letter.trim()) continue
      seconds += /^[，。！？、：,.!?;:]/u.test(letter) ? .085 : .145
    }
  }
  return Math.ceil(Math.max(1.2, seconds) * fps)
}

function fill(rows, available, from, to) {
  const flexible = rows.filter((row) => row.fixed == null)
  for (const row of rows) row.frames = row.fixed ?? VIDEO_MIN_DURATION
  let remaining = available - rows.reduce((sum, row) => sum + row.frames, 0)
  if (remaining < 0) throw new Error('第 ' + (rows[0].index + 1) + ' 段起的区间 [' + from + ', ' + to +
    ') 还缺 ' + -remaining + ' 帧，请调整总长、固定时长或对齐点')
  // Weighted largest remainders, redistributing time from short source
  // videos. Every pass exhausts the budget or saturates at least one source.
  while (remaining > 0) {
    const open = flexible.filter((row) => row.frames < row.limit)
    if (!open.length) break
    const weight = open.reduce((sum, row) => sum + row.suggested, 0)
    const extra = remaining
    for (const row of open) {
      const share = extra * row.suggested / weight
      const give = Math.min(Math.floor(share), row.limit - row.frames)
      row.frames += give
      remaining -= give
      row.remainder = share - Math.floor(share)
    }
    if (open.some((row) => row.frames >= row.limit)) continue
    for (const row of open.sort((a, b) => b.remainder - a.remainder || a.index - b.index)) {
      if (!remaining) break
      row.frames++
      remaining--
    }
  }
  let cursor = from
  for (const row of rows) {
    row.start = cursor
    cursor += row.frames
  }
  return cursor
}

export function planAssistTiming(timeline, input, sections) {
  const start = input.startFrame ?? 0, total = input.totalFrames
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(total) || total < VIDEO_MIN_DURATION ||
      !Number.isSafeInteger(start + total)) throw new Error('辅助编排的 startFrame 与 totalFrames 需要有效的整数帧')
  const end = start + total
  const rows = sections.map((part, index) => {
    const cue = part.cueId && timeline.audio?.find((item) => item.id === part.cueId)
    const asset = part.assetId && timeline.shots.find((item) => item.id === part.assetId)
    if (part.cueId && !cue) throw new Error('找不到对齐音频 ' + part.cueId)
    if (part.assetId && !asset) throw new Error('请先登记可播放素材 ' + part.assetId)
    const anchor = part.startFrame ?? cue?.from
    const fixed = part.durationFrames ?? cue?.durationInFrames
    const limit = ['video', 'sequence'].includes(asset?.recipeId) ? asset.sourceDurationFrames : total
    if (anchor != null && (!Number.isSafeInteger(anchor) || anchor < start || anchor >= end))
      throw new Error('第 ' + (index + 1) + ' 段起点超出指定排期')
    if (fixed != null && (!Number.isSafeInteger(fixed) || fixed < VIDEO_MIN_DURATION))
      throw new Error('第 ' + (index + 1) + ' 段需要有效的整数时长')
    if (asset && ['video', 'sequence'].includes(asset.recipeId) &&
        (!Number.isSafeInteger(limit) || limit < (fixed ?? VIDEO_MIN_DURATION)))
      throw new Error('素材 ' + asset.id + ' 短于目标区间，请缩短该段或调整素材')
    return { index, fixed, anchor, limit, suggested: suggestedFrames(part, timeline.fps) }
  })
  const gaps = []
  let cursor = start
  for (let i = 0; i < rows.length;) {
    const from = rows[i].anchor ?? cursor
    if (from > cursor) gaps.push({ startFrame: cursor, endFrame: from })
    let next = i + 1
    while (next < rows.length && rows[next].anchor == null) next++
    const to = rows[next]?.anchor ?? end
    if (from >= to || from < cursor) throw new Error('辅助镜头区间重叠，请按播放顺序提供镜头和音频')
    cursor = fill(rows.slice(i, next), to - from, from, to)
    i = next
  }
  if (end > cursor) gaps.push({ startFrame: cursor, endFrame: end })
  const gapFrames = gaps.reduce((sum, gap) => sum + gap.endFrame - gap.startFrame, 0)
  return {
    schedule: { startFrame: start, endFrame: end, totalFrames: total, coveredFrames: total - gapFrames, gaps },
    slots: rows.map(({ start, frames, suggested, fixed }) => ({
      startFrame: start, durationFrames: frames, suggestedFrames: suggested, fixed: fixed != null,
    })),
  }
}
