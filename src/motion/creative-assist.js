// An explicit planning request produces normal, editable commands. No file
// writes, network calls or forced style selection. The user may use just one
// of the layers, alter the operations, preview them as a candidate, or ignore it.
import { applyTimelineCommands } from './commands.js'
import { decisionHash, guardCreativeCommit, inspectCreativeDelivery } from './creative-guard.js'
import { clipInterval, overlaps } from './creative-policy.js'
import { VIDEO_MIN_DURATION } from './timeline-ops.js'
import { planAssistTiming } from './assist-timing.js'
import { labelPlacements } from './graphics.js'

function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
  return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2]
}
function colors(timeline, input, overlay) {
  const pick = (...values) => values.find((s) => typeof s === 'string' && /^#[a-f0-9]{6}$/i.test(s))
  const palette = timeline.theme || timeline.style?.palette || {}
  const bg = overlay ? '#101727' : pick(input.background, palette.page, palette.paper, '#122237')
  const light = luminance(bg)
  const contrast = (v) => (Math.max(light, luminance(v)) + .05) / (Math.min(light, luminance(v)) + .05)
  const ink = pick(input.color, palette.text, palette.ink, '#fffefa')
  const primary = pick(input.accent, palette.accent, '#ffb268')
  const color = contrast(ink) >= 4.5 ? ink : contrast('#ffffff') > contrast('#000000') ? '#ffffff' : '#000000'
  const accent = contrast(primary) >= 3 ? primary : color
  return { background: overlay ? 'transparent' : bg, color, accent }
}

export function subtitleBands(timeline, range) {
  const bands = new Set()
  for (const row of timeline.subtitles || []) {
    if (typeof row.text !== 'string' || !row.text.trim() || !overlaps(row, range)) continue
    const bottom = Math.max(0, Number(row.style?.bottom) || 72)
    const lines = row.text.split('\n').length
    const height = 20 + Math.max(12, Number(row.style?.fontSize) || 42) * 1.35 * lines
    if (bottom < timeline.height / 2) bands.add('bottom')
    if (bottom + height > timeline.height / 2) bands.add('top')
  }
  return bands
}

export function assistTimeline(dir, timeline, input, suggestions = new Map()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('assist 需要标题或镜头列表')
  if (input.autoPlace !== undefined && typeof input.autoPlace !== 'boolean') throw new Error('autoPlace 必须为布尔值')
  const scenes = input.sections ?? [input]
  if (!Array.isArray(scenes) || !scenes.length || scenes.length > 24) throw new Error('每次辅助编排支持 1 至 24 段')
  if (scenes.some((s) => !s || typeof s !== 'object' || Array.isArray(s))) throw new Error('请逐段提供镜头对象')
  const plan = input.totalFrames == null ? null : planAssistTiming(timeline, input, scenes)
  const operations = [], ranges = [], notes = []
  for (const gap of plan?.schedule.gaps || []) notes.push({ ...gap, code: 'gap',
    message: '第 ' + gap.startFrame + ' 至 ' + (gap.endFrame - 1) + ' 帧没有新增镜头，已保留指定时长和素材边界。' })
  const main = timeline.tracks.find((v) => v.role === 'main')
  const taken = new Set([...timeline.shots.map((s) => s.id), ...timeline.tracks.flatMap((t) => t.clips.map((v) => v.id))])
  let cursor = input.startFrame ?? 0
  for (const [i, part] of scenes.entries()) {
    const cue = part.cueId && timeline.audio?.find((v) => v.id === part.cueId)
    if (part.cueId && !cue) throw new Error('找不到对齐音频 ' + part.cueId)
    const asset = part.assetId && timeline.shots.find((s) => s.id === part.assetId)
    if (part.assetId && (!asset || !['video', 'image', 'scene', 'graphic', 'sequence'].includes(asset.recipeId))) {
      throw new Error('请先登记可播放素材 ' + part.assetId)
    }
    const title = String(part.title ?? '').trim(), subtitle = String(part.subtitle ?? '').trim()
    if ((!title && !asset) || (!title && subtitle)) throw new Error('第 ' + (i + 1) + ' 段缺少标题或素材')
    const slot = plan?.slots[i]
    const startFrame = slot?.startFrame ?? part.startFrame ?? cue?.from ?? cursor
    const durationFrames = slot?.durationFrames ?? part.durationFrames ?? cue?.durationInFrames ??
      Math.min(Math.round(timeline.fps * 3), ...(['video', 'sequence'].includes(asset?.recipeId) ? [asset.sourceDurationFrames] : []))
    if (!Number.isInteger(startFrame) || startFrame < 0 || !Number.isInteger(durationFrames) || durationFrames < VIDEO_MIN_DURATION) {
      throw new Error('第 ' + (i + 1) + ' 段需要有效的整数起点与时长')
    }
    if (['video', 'sequence'].includes(asset?.recipeId) && asset.sourceDurationFrames < durationFrames) {
      throw new Error('素材 ' + asset.id + ' 短于目标区间。请缩短该段或调整素材，不自动更换。')
    }
    const endFrame = startFrame + durationFrames, range = { startFrame, endFrame }
    if (ranges.some((r) => overlaps(r, range))) throw new Error('辅助镜头区间重叠，请核对排期或音频')
    if (i && startFrame < cursor) throw new Error('请按播放顺序提供镜头')
    const mainGap = main.clips.some((c) => c.startFrame >= endFrame)
    const overlay = timeline.tracks.some((t) => t.clips.some((c) => overlaps(clipInterval(c), range)))
    if (asset && overlay && !part.allowOverlay) throw new Error('已有画面，请明确设置 allowOverlay 或选择空闲区间')
    let prefix = 'assist-' + decisionHash([part, startFrame, durationFrames, i]).slice(0, 10)
    while (['-art', '-text', '-label'].some((s) => taken.has(prefix + s))) prefix += 'x'
    const add = (shotId, suffix, layer) => {
      const clipId = prefix + suffix
      taken.add(clipId)
      operations.push({ op: !layer && mainGap ? 'overwrite_clip' : 'insert_clip', role: layer ? 'overlay' : 'main', clipId, shotId, startFrame, durationFrames,
        newTrackId: prefix + suffix + '-track' })
      return clipId
    }
    const artId = asset ? add(asset.id, '-art', overlay) : null
    if (artId && ['image', 'graphic'].includes(asset.recipeId) && part.pushIn !== false) {
      operations.push({ op: 'set_keyframes', clipId: artId, keyframes: [
        { frame: 0, property: 'transform.scale', value: 1, easing: 'easeInOut' },
        { frame: durationFrames - 1, property: 'transform.scale', value: 1.045, easing: 'linear' },
      ] })
    }
    let labelId, placement
    if (title) {
      const layer = !!asset || overlay
      if (part.placement !== undefined && !layer) throw new Error('信息条位置只用于叠加在底图上的标题')
      if (layer) {
        const captions = subtitleBands(timeline, range)
        const preferred = captions.has('bottom') && !captions.has('top') ? 'top-left' : 'bottom-left'
        placement = part.placement ?? suggestions.get(i) ?? preferred
        if (typeof placement !== 'string' || !Object.hasOwn(labelPlacements, placement)) throw new Error('信息条位置无效')
        if (captions.size) notes.push({ index: i, code: 'captions', placement, message: captions.has(placement.split('-')[0])
          ? '信息条与字幕在同一侧，请核对遮挡。' : '信息条已排到字幕另一侧，请复核画面。' })
      }
      const short = durationFrames < (slot?.suggestedFrames ?? timeline.fps * Math.min(5, (title.length + subtitle.length) / 8))
      const simple = slot && short && part.typography === undefined
      const graphic = { preset: layer ? 'lowerThird' : 'title', title, subtitle, fit: true, ...colors(timeline, part, layer),
        ...(placement && placement !== 'bottom-left' && { placement }),
        ...(simple && { typography: { motion: 'still' } }),
        ...(part.typography !== undefined && { typography: part.typography }) }
      if ((part.color && part.color !== graphic.color) || (part.accent && part.accent !== graphic.accent))
        notes.push({ index: i, code: 'contrast', color: graphic.color, accent: graphic.accent,
          message: '已为试排文字提高与背景的对比度，配色可在保存前修改。' })
      operations.push({ op: 'create_graphic', sourceId: prefix + '-text', name: title.slice(0, 40), durationFrames, graphic })
      const placed = add(prefix + '-text', '-label', layer)
      if (layer) labelId = placed
      if (short) {
        notes.push({ index: i, code: 'reading', message: '文字较多，请预览阅读时间。排期保持不变。' +
          (simple ? '已省去入场动画，便于从首帧开始阅读。' : '') })
      }
    }
    cursor = endFrame
    ranges.push({ ...range, cueId: cue?.id, assetId: asset?.id, title,
      ...(labelId && { labelId, placement }),
      ...(slot && { suggestedFrames: slot.suggestedFrames, fixed: slot.fixed }),
      samples: [startFrame, Math.floor((startFrame + endFrame) / 2), endFrame - 1] })
  }
  const tested = applyTimelineCommands(timeline, operations)
  guardCreativeCommit(dir, timeline, tested.timeline, false)
  return { operations, ranges, notes, ...(plan && { schedule: plan.schedule }),
    warnings: tested.warnings, issues: inspectCreativeDelivery(dir, tested.timeline),
    next: '这些操作已经过结构校验，尚未写入。可按需编辑、预览为候选或用 motion_edit apply 提交。' }
}
