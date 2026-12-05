import { clipRangeOf } from './timeline-time.js'

export function normalizePlaceholders(raw, durationInFrames) {
  if (!Array.isArray(raw)) throw new Error('素材占位必须是数组')
  const ids = new Set()
  const rows = raw.map((item) => {
    const id = typeof item?.id === 'string' ? item.id.trim() : ''
    const name = typeof item?.name === 'string' ? item.name.trim() : ''
    const { startFrame, endFrame } = item || {}
    if (!id || ids.has(id)) throw new Error('素材占位 ID 缺失或重复：' + id)
    if (!name) throw new Error('素材占位需要名称：' + id)
    if (!Number.isSafeInteger(startFrame) || !Number.isSafeInteger(endFrame)
      || startFrame < 0 || endFrame <= startFrame || endFrame > durationInFrames) {
      throw new Error('素材占位范围必须位于片长内：' + id)
    }
    ids.add(id)
    const row = { id, name, startFrame, endFrame }
    for (const field of ['script', 'notes', 'aspectRatio', 'framing', 'annotations']) {
      if (typeof item[field] === 'string' && item[field].trim()) row[field] = item[field].trim()
    }
    return row
  }).sort((left, right) => left.startFrame - right.startFrame)
  for (const [index, row] of rows.entries()) {
    if (index && row.startFrame < rows[index - 1].endFrame) {
      throw new Error('素材占位范围重叠：' + rows[index - 1].name + ' / ' + row.name)
    }
  }
  return rows
}

/** 在半开帧区间内扣除已覆盖范围。``ranges`` 可以来自片段、字幕或留白标记。 */
export function uncoveredRanges({ startFrame, endFrame }, ranges) {
  const covered = ranges.filter((range) => range.startFrame < endFrame && range.endFrame > startFrame)
    .sort((left, right) => left.startFrame - right.startFrame)
  const gaps = []
  let cursor = startFrame
  for (const range of covered) {
    if (range.startFrame > cursor) gaps.push({ startFrame: cursor, endFrame: range.startFrame })
    cursor = Math.max(cursor, range.endFrame)
  }
  if (cursor < endFrame) gaps.push({ startFrame: cursor, endFrame })
  return gaps
}

export function placeholderRowsOf(timeline) {
  const clips = timeline.tracks.find((track) => track.role === 'main')?.clips || []
  const ranges = clips.map(clipRangeOf)
  return (timeline.placeholders || []).map((row) => {
    const remaining = uncoveredRanges(row, ranges)
    const remainingFrames = remaining.reduce((total, range) => total + range.endFrame - range.startFrame, 0)
    return {
      ...row,
      status: remainingFrames === 0 ? 'filled' : remainingFrames < row.endFrame - row.startFrame ? 'partial' : 'pending',
      remainingFrames,
      remaining,
    }
  })
}

/** 已有画面或字幕覆盖的帧仍走常规画面质检。 */
export function reservedBlankRanges(timeline) {
  const clips = timeline.tracks ? timeline.tracks.flatMap((track) => track.clips) : timeline.shots || []
  const covered = clips.map(clipRangeOf).concat(timeline.subtitles || [])
  return (timeline.placeholders || []).flatMap((row) => uncoveredRanges(row, covered))
}
