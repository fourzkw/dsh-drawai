// S5 质量闭环：把确定性工程校验、素材检查和已有帧检报告收成一套可定位问题。
//
// 这里不自动修改时间线。AI 根据 issue 里的稳定 ID、revision、证据和建议，
// 仍通过 motion_edit apply 的命令层修复；锁定轨道、baseRevision 与差异回执
// 继续由 S1-S3 的统一提交路径负责。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { clipEnd, normalizeTimeline, recipeOfSource, sourceDurationOf } from './timeline.js'
import { validateProjectTimeline } from './commands.js'
import { parseProjectJson } from './json.js'
import { inspectCreativeDelivery } from './creative-guard.js'
import { inspectTimelineStyleQuality } from './style-engine.js'
import { transitionRowsOf } from './transitions.js'
import { inspectElementLayout } from './overlap.js'

export const QUALITY_REPORT_VERSION = 1
export const QUALITY_LOOP_VERSION = 1
export const MAX_REPAIR_ATTEMPTS = 3

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 }
const FRAME_AUDIO_CHECKS = new Set(['audio', 'audio-peak', 'audio-level', 'audio-silence'])
const RENDER_CONFIDENCE = {
  frames: 1,
  font: 1,
  black: 0.9,
  blank: 0.85,
  content: 0.8,
  energy: 0.78,
  'energy-ppt': 0.82,
  flash: 0.8,
  banding: 0.72,
  aa: 0.68,
  'audio-peak': 0.95,
  'audio-level': 0.95,
  'audio-silence': 0.82,
}

const RECOMMENDATIONS = {
  duplicate_source: '合并重复素材引用，或为不同来源分配新的稳定 ID。',
  missing_source_file: '补齐素材 file 字段，或重新从画布导入素材。',
  main_track_count: '恢复恰好一条主镜头轨；其他画面放入叠加轨。',
  main_track_order: '把主镜头轨移回 tracks[0]，再重新校验。',
  duplicate_track: '合并或重命名重复轨道，避免片段挂到错误轨道。',
  unsupported_track_kind: '当前只有视频语义；把该轨改为 video，或等待音频轨扩展。',
  duplicate_clip: '给片段分配唯一 ID，再修复依赖它的 Scene 与分组。',
  negative_clip_start: '把片段起点移回片长范围内。',
  clip_out_of_range: '缩短片段或前移起点，保证结束帧不超过片长。',
  invalid_source_duration: '重新导入素材并写入有效时长。',
  duplicate_scene: '合并或重命名重复 Scene，并更新片段绑定。',
  duplicate_audio: '合并或重命名重复音轨 ID。',
  missing_audio_file: '补齐音轨 file，或删除失效音轨。',
  invalid_audio_start: '把音轨起点改为不小于 0 的整数帧。',
  invalid_audio_duration: '把音轨时长改为不小于 1 的整数帧。',
  duplicate_subtitle: '给字幕分配唯一 ID，再重新同步旁白引用。',
  missing_clip_source: '恢复或重新导入片段引用的素材，再重新检查。',
  missing_clip_scene: '补建 Scene，或把片段的 sceneId 改为现有 Scene。',
  missing_clip_element: '重新导入包含该节点 ID 的 SVG，或清除该元素动画。',
  empty_element_keyframes: '删除空元素动画，或重新写入有效关键帧。',
  video_clip_too_long: '缩短片段或在素材实际剩余时长内调整裁入点。',
  subtitle_overlap: '调整后一条字幕的起止帧，避免与前一条覆盖。',
  empty_subtitle: '补充字幕文字或删除空字幕。',
  invalid_subtitle: '把字幕限制在片长内，并保证 endFrame 大于 startFrame。',
  invalid_subtitle_word: '重算词时间戳，使其落在字幕的文字时长内。',
  audio_out_of_range: '缩短音轨或前移起点，避免导出时被裁掉。',
  empty_main_track: '先把至少一个可播放素材加入主镜头轨。',
  invalid_scene_range: '调整 Scene 的绑定片段或时间范围。',
  missing_scene_clip: '移除失效 clipId，或恢复被引用的片段。',
  missing_scene_card: '把镜头卡重新导入工程，或清除失效来源引用。',
  source_asset_missing: '重新导入缺失的场景/图片/视频文件，避免导出时失败。',
  audio_asset_missing: '重新导入缺失的音频文件，或删除这条音轨。',
  subtitle_missing_audio_cue: '把 audioCueId 指向现有旁白，或清除失效绑定。',
  subtitle_missing_scene: '把 sceneId 指向现有 Scene，或清除失效引用。',
  subtitle_missing_shot: '把字幕的 shot 指向现有素材，或清除失效引用。',
  scene_without_clips: '把 Scene 绑定到片段，或删除空闲语义对象。',
  render_frames: '重新渲染整片，并确认输出的帧数与时间轴一致。',
  render_black: '如果没有安排黑场，请检查对应镜头的画面和素材。',
  render_blank: '在空白区间加入可见内容，或删除无意义的停留。',
  render_content: '给只有底色的区间加入文字、图形或素材，并重新检查。',
  render_energy: '给该镜头加入可见动作或切点；如果是有意停留，可降低严重性但需复核。',
  'render_energy-ppt': '对照分镜确认停留时间，按需调整动作或时长。',
  render_flash: '检查该帧前后的透明度/亮度关键帧，消除单帧跳变。',
  render_margin: '把文字或主体收回安全区，避免贴边。',
  render_banding: '在渐变色上增加抖动或改用更平滑的色阶。',
  render_aa: '提高采样或累积次数，并确认斜边没有被硬裁。',
  render_font: '注册缺失字体或换用工程内已打包字体。',
  render_audio_peak: '降低对应音轨增益或限幅，避免削顶。',
  render_audio_level: '检查静音/音量命令，恢复对白和配乐电平。',
  render_audio_silence: '确认空拍是有意设计；否则补齐旁白或配乐。',
  render_stale: '工程已变化：重新运行 motion_qa inspect，用当前 revision 的成片复查。',
  render_not_inspected: '先运行 motion_qa inspect 渲染一版并生成帧检报告。',
  invalid_timeline: '修复 timeline.json 结构错误后重新打开工程。',
  element_overlap_text: '确认文字是否互相遮挡，按需用 set_element_keyframes 调整位置或大小。',
  element_overlap: '请核对标签与图形的叠放。若有遮挡，请调整位置或缩小尺寸。若有意叠放，可在素材元素上标记 allowOverlap。',
}

const stableHash = (value) => {
  let hash = 2166136261
  for (const char of String(value)) {
    hash ^= char.codePointAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36).padStart(7, '0')
}

const integer = (value, fallback = 0) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : fallback
}

const text = (value) => String(value ?? '')

function safeRange(startFrame, endFrame) {
  const start = Math.max(0, integer(startFrame, 0))
  const end = Math.max(start + 1, integer(endFrame, start + 1))
  return { startFrame: start, endFrame: end }
}

function clipRows(timeline) {
  return timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ track, clip })))
}

function byId(rows, key = 'id') {
  const map = new Map()
  for (const row of rows) if (row?.[key]) map.set(String(row[key]), row)
  return map
}

function findIdInMessage(message, ids) {
  return [...ids].filter(Boolean)
    .sort((left, right) => String(right).length - String(left).length)
    .find((id) => String(message).includes(String(id))) || ''
}

function subtitleAtMessage(timeline, message) {
  const ordinal = /字幕第\s*(\d+)\s*条/.exec(message)
  if (!ordinal) return null
  return (timeline.subtitles || [])[Number(ordinal[1]) - 1] || null
}

function clipForSource(rows, sourceId) {
  return rows.find(({ clip }) => clip.shotId === sourceId) || null
}

function clipAtFrame(rows, frame) {
  const value = integer(frame, -1)
  if (value < 0) return null
  return rows.find(({ clip }) => value >= clip.startFrame && value < clipEnd(clip)) || null
}

function rangeOfHit(type, item) {
  if (!item) return null
  if (type === 'clip') return safeRange(item.startFrame, clipEnd(item))
  if (type === 'subtitle') return safeRange(item.startFrame, item.endFrame)
  if (type === 'audio') {
    return safeRange(item.from, integer(item.from, 0) + integer(item.durationInFrames, 1))
  }
  if (type === 'scene') return safeRange(item.startFrame, item.endFrame)
  return null
}

function validationKind(code) {
  if (['duplicate_source', 'missing_source_file', 'invalid_source_duration'].includes(code)) return 'asset'
  if (['duplicate_track', 'unsupported_track_kind'].includes(code)) return 'track'
  if ([
    'duplicate_clip', 'negative_clip_start', 'clip_out_of_range', 'video_clip_too_long',
    'missing_clip_source', 'missing_clip_scene', 'missing_clip_element', 'empty_element_keyframes',
  ].includes(code)) return 'clip'
  if (['duplicate_scene', 'invalid_scene_range', 'missing_scene_clip', 'missing_scene_card'].includes(code)) return 'scene'
  if ([
    'duplicate_audio', 'missing_audio_file', 'invalid_audio_start', 'invalid_audio_duration',
    'audio_out_of_range',
  ].includes(code)) return 'audio'
  if ([
    'duplicate_subtitle', 'empty_subtitle', 'invalid_subtitle', 'invalid_subtitle_word',
    'subtitle_overlap',
  ].includes(code)) return 'subtitle'
  return ''
}

function locateValidationIssue(timeline, item, severity) {
  if (item.code === 'inactive_transition') {
    const row = transitionRowsOf(timeline).find((transition) => transition.id === item.transitionId)
    return {
      severity, code: item.code, message: item.message, detector: 'timeline',
      objectType: 'transition', objectId: item.transitionId, clipId: row?.fromClipId,
      range: row?.cutFrame != null ? safeRange(row.startFrame ?? row.cutFrame, row.endFrame ?? row.cutFrame + 1) : null,
      evidence: { fromClipId: row?.fromClipId, toClipId: row?.toClipId, reason: row?.problem },
      recommendation: '调整切点两侧的片段或用 motion_edit 的 update_transition 修改转场。',
      confidence: 1,
    }
  }
  const rows = clipRows(timeline)
  const clipMap = new Map(rows.map(({ track, clip }) => [clip.id, { track, clip }]))
  const trackMap = new Map(timeline.tracks.map((track) => [track.id, track]))
  const sceneMap = byId(timeline.scenes || [])
  const audioMap = byId(timeline.audio || [])
  const subtitleMap = byId(timeline.subtitles || [])
  const sourceMap = byId(timeline.shots || [])
  const message = text(item.message)
  const clippedClipId = findIdInMessage(message, clipMap.keys())
  const foundSceneId = findIdInMessage(message, sceneMap.keys())
  const foundAudioId = findIdInMessage(message, audioMap.keys())
  const foundSourceId = findIdInMessage(message, sourceMap.keys())
  const foundTrackId = findIdInMessage(message, trackMap.keys())
  const foundSubtitleId = findIdInMessage(message, subtitleMap.keys())
  const foundSubtitle = subtitleMap.get(foundSubtitleId) || subtitleAtMessage(timeline, message)
  const elementMatch = /(?:不存在的元素|元素)\s+([^\s，。；;]+)/.exec(message)
  const elementId = item.code === 'missing_clip_element' || item.code === 'empty_element_keyframes'
    ? elementMatch?.[1] || ''
    : ''
  const referencedClipId = /(?:片段|clip)\s+([^\s，。；;]+)/i.exec(message)?.[1] || ''
  const kind = validationKind(item.code)

  let hitType = kind
  let hit = null
  if (kind === 'asset') hit = sourceMap.get(foundSourceId)
  else if (kind === 'track') hit = trackMap.get(foundTrackId)
  else if (kind === 'clip') hit = clipMap.get(clippedClipId || referencedClipId) || null
  else if (kind === 'scene') hit = sceneMap.get(foundSceneId)
  else if (kind === 'audio') hit = audioMap.get(foundAudioId)
  else if (kind === 'subtitle') hit = foundSubtitle

  if (!kind) {
    if (clippedClipId) { hitType = 'clip'; hit = clipMap.get(clippedClipId) }
    else if (foundSubtitle) { hitType = 'subtitle'; hit = foundSubtitle }
    else if (foundAudioId) { hitType = 'audio'; hit = audioMap.get(foundAudioId) }
    else if (foundSceneId) { hitType = 'scene'; hit = sceneMap.get(foundSceneId) }
    else if (foundSourceId) { hitType = 'asset'; hit = sourceMap.get(foundSourceId) }
    else if (foundTrackId) { hitType = 'track'; hit = trackMap.get(foundTrackId) }
    else hitType = 'timeline'
  }

  const clipHit = hitType === 'clip' ? hit : null
  const sceneHit = hitType === 'scene' ? hit : null
  const subtitleHit = hitType === 'subtitle' ? hit : null
  const audioHit = hitType === 'audio' ? hit : null
  const assetHit = hitType === 'asset' ? hit : null
  const usedClip = clipHit || (subtitleHit?.shot ? clipForSource(rows, subtitleHit.shot) : null)
    || (assetHit ? clipForSource(rows, assetHit.id) : null)
  const clipId = clipHit?.clip?.id || (item.code === 'missing_scene_clip' ? referencedClipId : '')
    || usedClip?.clip?.id || ''
  const sceneId = sceneHit?.id || clipHit?.clip?.sceneId || subtitleHit?.sceneId || ''
  const trackId = clipHit?.track?.id || usedClip?.track?.id || (hitType === 'track' ? hit?.id : '')
    || (audioHit ? 'audio' : '')
  const objectId = hitType === 'timeline'
    ? ''
    : hitType === 'clip'
      ? clipId
      : hitType === 'subtitle'
        ? subtitleHit?.id || foundSubtitleId
        : hitType === 'audio'
          ? audioHit?.id || foundAudioId
          : hitType === 'scene'
            ? sceneHit?.id || foundSceneId
            : hitType === 'asset'
              ? assetHit?.id || foundSourceId
              : hitType === 'track'
                ? hit?.id || foundTrackId
                : ''
  let range = rangeOfHit(hitType, hit)
  if (!range && usedClip) range = safeRange(usedClip.clip.startFrame, clipEnd(usedClip.clip))

  return {
    severity,
    code: item.code,
    message,
    detector: 'timeline',
    objectType: hitType,
    objectId,
    ...(sceneId ? { sceneId } : {}),
    ...(clipId ? { clipId } : {}),
    ...(elementId ? { elementId } : {}),
    ...(trackId ? { trackId } : {}),
    ...(range ? { range } : {}),
    evidence: { validationCode: item.code, message },
    recommendation: RECOMMENDATIONS[item.code] || '检查该对象并重新运行质量审计。',
    confidence: 1,
  }
}

function resolveProjectFile(projectDir, file, assetsRelative = true) {
  const value = text(file).replace(/\\/g, '/')
  if (!value || isAbsolute(value)) return value
  if (value.startsWith('assets/')) return join(projectDir, value)
  return assetsRelative ? join(projectDir, 'assets', value) : join(projectDir, value)
}

function addAssetIssues(issues, timeline, projectDir) {
  if (!projectDir) return
  const rows = clipRows(timeline)
  for (const source of timeline.shots) {
    const recipe = recipeOfSource(source)
    if (!['scene', 'image', 'video'].includes(recipe) || !source.file) continue
    const file = resolveProjectFile(projectDir, source.file, recipe !== 'scene')
    if (existsSync(file)) continue
    const used = clipForSource(rows, source.id)
    issues.push({
      severity: 'error',
      code: 'source_asset_missing',
      message: '素材文件不存在：' + source.file,
      detector: 'timeline',
      objectType: 'asset',
      objectId: source.id,
      ...(used ? {
        clipId: used.clip.id,
        ...(used.clip.sceneId ? { sceneId: used.clip.sceneId } : {}),
        trackId: used.track.id,
        range: safeRange(used.clip.startFrame, clipEnd(used.clip)),
      } : {}),
      evidence: { file, recipeId: recipe, sourceDurationFrames: sourceDurationOf(source) },
      recommendation: RECOMMENDATIONS.source_asset_missing,
      confidence: 1,
    })
  }
  for (const cue of timeline.audio || []) {
    if (!cue.file) continue
    const file = resolveProjectFile(projectDir, cue.file, true)
    if (existsSync(file)) continue
    issues.push({
      severity: 'error',
      code: 'audio_asset_missing',
      message: '音频文件不存在：' + cue.file,
      detector: 'audio',
      objectType: 'audio',
      objectId: cue.id,
      trackId: 'audio',
      range: safeRange(cue.from, integer(cue.from, 0) + integer(cue.durationInFrames, 1)),
      evidence: { file, role: cue.role },
      recommendation: RECOMMENDATIONS.audio_asset_missing,
      confidence: 1,
    })
  }
}

function addReferenceIssues(issues, timeline) {
  const rows = clipRows(timeline)
  const audio = new Set((timeline.audio || []).map((cue) => cue.id))
  const scenes = new Set((timeline.scenes || []).map((scene) => scene.id))
  const sources = new Set(timeline.shots.map((source) => source.id))
  for (const subtitle of timeline.subtitles || []) {
    const used = subtitle.shot ? clipForSource(rows, subtitle.shot) : null
    const base = {
      detector: 'timeline',
      objectType: 'subtitle',
      objectId: subtitle.id,
      ...(subtitle.sceneId ? { sceneId: subtitle.sceneId } : {}),
      ...(used ? { clipId: used.clip.id } : {}),
      range: safeRange(subtitle.startFrame, subtitle.endFrame),
    }
    if (subtitle.audioCueId && !audio.has(subtitle.audioCueId)) {
      issues.push({
        ...base,
        severity: 'error',
        code: 'subtitle_missing_audio_cue',
        message: '字幕 ' + subtitle.id + ' 引用了不存在的旁白 ' + subtitle.audioCueId,
        evidence: { audioCueId: subtitle.audioCueId },
        recommendation: RECOMMENDATIONS.subtitle_missing_audio_cue,
        confidence: 1,
      })
    }
    if (subtitle.sceneId && !scenes.has(subtitle.sceneId)) {
      issues.push({
        ...base,
        severity: 'error',
        code: 'subtitle_missing_scene',
        message: '字幕 ' + subtitle.id + ' 引用了不存在的 Scene ' + subtitle.sceneId,
        evidence: { sceneId: subtitle.sceneId },
        recommendation: RECOMMENDATIONS.subtitle_missing_scene,
        confidence: 1,
      })
    }
    if (subtitle.shot && !sources.has(subtitle.shot)) {
      issues.push({
        ...base,
        severity: 'warning',
        code: 'subtitle_missing_shot',
        message: '字幕 ' + subtitle.id + ' 引用了不存在的素材 ' + subtitle.shot,
        evidence: { shot: subtitle.shot },
        recommendation: RECOMMENDATIONS.subtitle_missing_shot,
        confidence: 1,
      })
    }
  }
  for (const scene of timeline.scenes || []) {
    const clipIds = new Set(scene.clipIds || [])
    for (const { clip } of rows) if (clip.sceneId === scene.id) clipIds.add(clip.id)
    if (clipIds.size) continue
    issues.push({
      severity: 'warning',
      code: 'scene_without_clips',
      message: 'Scene ' + scene.id + ' 没有绑定任何片段',
      detector: 'timeline',
      objectType: 'scene',
      objectId: scene.id,
      sceneId: scene.id,
      range: safeRange(scene.startFrame, scene.endFrame),
      evidence: { clipIds: [] },
      recommendation: RECOMMENDATIONS.scene_without_clips,
      confidence: 1,
    })
  }
}

function secondsRange(message, fps) {
  const values = [...text(message).matchAll(/(-?\d+(?:\.\d+)?)s/g)].map((match) => Number(match[1]))
  if (values.length >= 2) {
    return safeRange(
      Math.round(Math.min(values[0], values[1]) * fps),
      Math.round(Math.max(values[0], values[1]) * fps),
    )
  }
  if (values.length === 1) {
    const frame = Math.max(0, Math.round(values[0] * fps))
    return safeRange(frame, frame + 1)
  }
  return null
}

function rangeFromDetail(detail, fps) {
  if (!Array.isArray(detail)) return null
  const rows = detail.filter((item) => Number.isFinite(Number(item?.from)) || Number.isFinite(Number(item?.to)))
  if (!rows.length) return null
  const from = Math.min(...rows.map((item) => Number(item.from) || 0))
  const to = Math.max(...rows.map((item) => Number(item.to) || item.from || 0))
  return safeRange(Math.round(from * fps), Math.round(Math.max(to, from + 1 / fps) * fps))
}

function frameRecommendation(checkId, code) {
  if (RECOMMENDATIONS[code]) return RECOMMENDATIONS[code]
  if (RECOMMENDATIONS['render_' + checkId]) return RECOMMENDATIONS['render_' + checkId]
  if (String(checkId).startsWith('margin')) return RECOMMENDATIONS.render_margin
  if (String(checkId).startsWith('audio')) return RECOMMENDATIONS.render_audio_level
  return '根据帧检证据定位该区间并局部修复。'
}

function addFrameIssues(issues, timeline, frameReport) {
  if (!frameReport) return
  const rows = clipRows(timeline)
  const clipIds = new Set(rows.map(({ clip }) => clip.id))
  const sourceIds = new Set(timeline.shots.map((source) => source.id))
  const fps = Number(timeline.fps) || 30
  for (const check of frameReport.checks || []) {
    if (!['fail', 'warn', 'info'].includes(check.level)) continue
    const detailText = typeof check.detail === 'string' ? check.detail : ''
    const message = text(check.message || check.id || '帧检问题')
    const haystack = message + ' ' + detailText
    const clipId = findIdInMessage(haystack, clipIds)
    const shotId = findIdInMessage(haystack, sourceIds)
    let range = rangeFromDetail(check.detail, fps)
      || secondsRange(message, fps)
    let hit = clipId ? rows.find(({ clip }) => clip.id === clipId) : null
    if (!hit && shotId) hit = clipForSource(rows, shotId)
    if (!hit && range) hit = clipAtFrame(rows, range.startFrame)
    if (!range && hit) range = safeRange(hit.clip.startFrame, clipEnd(hit.clip))
    const checkId = text(check.id || 'unknown')
    const code = 'render_' + checkId.replace(/[^a-z0-9]+/gi, '_')
    // Old frame reports classified intentional stills and fades as failures.
    const advisory = checkId === 'black' || checkId === 'energy-ppt' ||
      (checkId === 'font' && timeline.creative?.reference !== 'strict')
    issues.push({
      severity: check.level === 'info' ? 'info' : check.level === 'fail' && !advisory ? 'error' : 'warning',
      code,
      message,
      detector: FRAME_AUDIO_CHECKS.has(checkId) ? 'audio' : 'frame',
      objectType: hit ? 'clip' : shotId ? 'asset' : 'timeline',
      objectId: hit?.clip.id || shotId || '',
      ...(hit?.clip.sceneId ? { sceneId: hit.clip.sceneId } : {}),
      ...(hit ? { clipId: hit.clip.id, trackId: hit.track.id } : {}),
      ...(range ? { range } : {}),
      evidence: {
        frameCheckId: checkId,
        level: check.level,
        detail: check.detail ?? null,
        message,
      },
      recommendation: frameRecommendation(checkId, code),
      confidence: RENDER_CONFIDENCE[checkId] ?? 0.75,
    })
  }
}

function finishIssue(issue) {
  const normalized = {
    ...issue,
    evidence: issue.evidence && typeof issue.evidence === 'object'
      ? issue.evidence
      : { message: issue.message || '' },
    recommendation: issue.recommendation || RECOMMENDATIONS[issue.code] || '检查该对象并重新运行质量审计。',
    confidence: Math.max(0, Math.min(1, Number(issue.confidence) || 0)),
  }
  for (const key of ['sceneId', 'clipId', 'elementId', 'trackId', 'objectId']) {
    if (!normalized[key]) delete normalized[key]
  }
  normalized.issueId = 'qi-' + stableHash([
    normalized.detector,
    normalized.code,
    normalized.objectType,
    normalized.objectId || '',
    normalized.sceneId || '',
    normalized.clipId || '',
    normalized.elementId || '',
    normalized.trackId || '',
    normalized.range?.startFrame ?? '',
    normalized.range?.endFrame ?? '',
    normalized.message || '',
  ].join('|')).slice(0, 10)
  return normalized
}

function finalizeIssues(issues) {
  const seen = new Set()
  const unique = []
  for (const issue of issues.map((row) => finishIssue(row))) {
    if (seen.has(issue.issueId)) continue
    seen.add(issue.issueId)
    unique.push(issue)
  }
  unique.sort((left, right) => SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity]
    || (left.range?.startFrame ?? -1) - (right.range?.startFrame ?? -1)
    || left.code.localeCompare(right.code)
    || left.issueId.localeCompare(right.issueId))
  return unique
}

function countsOf(issues) {
  const summary = { error: 0, warning: 0, info: 0, total: issues.length }
  for (const issue of issues) summary[issue.severity] += 1
  return summary
}

function baseReport() {
  return {
    version: QUALITY_REPORT_VERSION,
    generatedAt: new Date().toISOString(),
    revision: '',
    verdict: 'fail',
    summary: { error: 1, warning: 0, info: 0, total: 1 },
    issues: [],
    analysis: {
      deterministic: { timelineValidation: false, projectFiles: false, elementLayout: false },
      heuristic: { frameQa: false, frameVerdict: '', frameRevision: '', frameStale: false },
      timeline: false,
      frameQa: false,
    },
    repairPolicy: {
      maxAttempts: MAX_REPAIR_ATTEMPTS,
      requiresBaseRevision: true,
      diffVia: 'motion_edit.apply',
    },
  }
}

/** 只读审计：确定性校验 + 素材/引用检查 + 可选的既有帧检报告。 */
export function auditTimelineQuality(input, options = {}) {
  let timeline
  try {
    timeline = normalizeTimeline(input)
  } catch (error) {
    const issue = finishIssue({
      severity: 'error',
      code: 'invalid_timeline',
      message: error?.message || String(error),
      detector: 'timeline',
      objectType: 'timeline',
      evidence: { error: error?.message || String(error) },
      recommendation: RECOMMENDATIONS.invalid_timeline,
      confidence: 1,
    })
    return {
      ...baseReport(),
      revision: text(options.revision),
      issues: [issue],
      summary: countsOf([issue]),
    }
  }

  const issues = []
  const validation = validateProjectTimeline(timeline)
  for (const item of validation.errors) issues.push(locateValidationIssue(timeline, item, 'error'))
  for (const item of validation.warnings) issues.push(locateValidationIssue(timeline, item, 'warning'))
  addAssetIssues(issues, timeline, options.projectDir || '')
  addReferenceIssues(issues, timeline)
  if (options.projectDir) issues.push(...inspectCreativeDelivery(options.projectDir, timeline))
  // 元素重叠是确定性的几何判定，不依赖成片：没有帧检报告时同样能抓出"字压字"。
  const layout = inspectElementLayout(timeline)
  issues.push(...layout.issues)
  if (options.projectDir && (timeline.style || timeline.scenes.some((scene) => scene.styleSlug || Object.keys(scene.style).length)
    || clipRows(timeline).some(({ clip }) => clip.styleSlug || clip.style))) {
    issues.push(...inspectTimelineStyleQuality(options.projectDir, timeline).issues)
  }

  const frameReport = options.frameReport || null
  const frameRevision = text(frameReport?.timelineRevision)
  const currentRevision = text(options.revision)
  const frameStale = !!(frameReport && frameRevision && currentRevision && frameRevision !== currentRevision)
  if (frameReport && !frameStale) addFrameIssues(issues, timeline, frameReport)
  if (frameStale) {
    issues.push({
      severity: 'warning',
      code: 'render_stale',
      message: '帧检报告对应 revision ' + frameRevision + '，当前工程是 ' + currentRevision + '；旧帧检不再作为有效证据。',
      detector: 'frame',
      objectType: 'timeline',
      evidence: { frameRevision, currentRevision, frameGeneratedAt: frameReport.generatedAt || '' },
      recommendation: RECOMMENDATIONS.render_stale,
      confidence: 1,
    })
  } else if (!frameReport) {
    issues.push({
      severity: 'info',
      code: 'render_not_inspected',
      message: '还没有渲染帧检报告，本轮只审计了时间线和工程引用。',
      detector: 'frame',
      objectType: 'timeline',
      evidence: { analyzed: false },
      recommendation: RECOMMENDATIONS.render_not_inspected,
      confidence: 1,
    })
  }

  const unique = finalizeIssues(issues)
  const summary = countsOf(unique)
  return {
    version: QUALITY_REPORT_VERSION,
    generatedAt: new Date().toISOString(),
    revision: currentRevision,
    verdict: summary.error ? 'fail' : summary.warning ? 'warn' : 'pass',
    summary,
    issues: unique,
    analysis: {
      deterministic: {
        timelineValidation: true,
        projectFiles: !!options.projectDir,
        elementLayout: layout.coverage.clips.some((clip) => clip.status !== 'unverified'),
        elementLayoutCoverage: layout.coverage,
      },
      heuristic: {
        frameQa: !!frameReport && !frameStale,
        frameVerdict: frameReport?.verdict || '',
        frameRevision,
        frameStale,
        frameGeneratedAt: frameReport?.generatedAt || '',
        frameFile: options.frameFile || frameReport?.file || '',
      },
      timeline: true,
      frameQa: !!frameReport && !frameStale,
      frameVerdict: frameReport?.verdict || '',
      frameRevision,
      frameStale,
      frameGeneratedAt: frameReport?.generatedAt || '',
      frameFile: options.frameFile || frameReport?.file || '',
    },
    timeline: {
      fps: timeline.fps,
      durationInFrames: timeline.durationInFrames,
      clipCount: clipRows(timeline).length,
      sceneCount: (timeline.scenes || []).length,
      subtitleCount: (timeline.subtitles || []).length,
      audioCount: (timeline.audio || []).length,
    },
    repairPolicy: {
      maxAttempts: MAX_REPAIR_ATTEMPTS,
      requiresBaseRevision: true,
      diffVia: 'motion_edit.apply',
    },
  }
}

export function qualityDir(dir) {
  return join(dir, '.out', 'qa', 'quality')
}

export function qualityReportPath(dir) {
  return join(qualityDir(dir), 'report.json')
}

export function qualityMarkdownPath(dir) {
  return join(qualityDir(dir), 'report.md')
}

export function qualityLoopPath(dir) {
  return join(qualityDir(dir), 'loop.json')
}

function objectLabel(issue) {
  const label = issue.objectId ? issue.objectType + ':' + issue.objectId : issue.objectType
  const refs = [
    issue.sceneId ? 'scene=' + issue.sceneId : '',
    issue.clipId ? 'clip=' + issue.clipId : '',
    issue.elementId ? 'element=' + issue.elementId : '',
  ].filter(Boolean)
  return label + (refs.length ? '（' + refs.join('，') + '）' : '')
}

export function renderQualityMarkdown(report) {
  const repair = report.repair
  const lines = [
    '# 工程质量报告',
    '',
    '结论：**' + report.verdict + '**　（error ' + report.summary.error
      + ' / warning ' + report.summary.warning + ' / info ' + report.summary.info + '）',
    'revision：`' + (report.revision || '未记录') + '`　生成：' + report.generatedAt,
  ]
  if (repair) {
    lines.push('修复轮次：' + repair.attempts + ' / ' + repair.maxAttempts
      + '，状态：`' + repair.status + '`'
      + (repair.exhausted ? '；已达上限，需要人工介入。' : '。'))
  }
  const deterministic = report.analysis?.deterministic || {}
  const heuristic = report.analysis?.heuristic || {}
  const layoutClips = deterministic.elementLayoutCoverage?.clips || []
  if (deterministic.elementLayoutCoverage) {
    const sampled = layoutClips.filter((clip) => clip.status === 'sampled').length
    const partial = layoutClips.filter((clip) => clip.status === 'partial').length
    lines.push('布局抽样（仅同片段）：' + sampled + ' 段已抽样、' + partial + ' 段部分抽样、'
      + (layoutClips.length - sampled - partial) + ' 段未验证；跨轨叠放未验证。')
  }
  lines.push(
    '确定性检查：' + (deterministic.timelineValidation ? '已运行' : '未运行')
      + (deterministic.projectFiles ? '，素材文件已检查' : '，素材文件未检查'),
    '视觉/音频检查：' + (heuristic.frameQa
      ? '已纳入帧检 `' + (heuristic.frameVerdict || 'unknown') + '`'
      : heuristic.frameStale ? '旧帧检已过期，未纳入' : '尚未运行帧检'),
    '',
    '## 问题',
    '',
  )
  if (!report.issues.length) {
    lines.push('没有发现问题。')
  } else {
    lines.push(
      '| ID | 严重性 | 来源 | 对象 | 范围（帧） | 置信度 | 问题 | 建议 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
    )
    for (const issue of report.issues.slice(0, 100)) {
      const range = issue.range ? issue.range.startFrame + '–' + issue.range.endFrame : '—'
      const clean = (value) => text(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
      lines.push('| `' + issue.issueId + '` | ' + issue.severity + ' | ' + issue.detector + ' | '
        + clean(objectLabel(issue)) + ' | ' + range + ' | ' + issue.confidence + ' | '
        + clean(issue.message) + ' | ' + clean(issue.recommendation) + ' |')
    }
    if (report.issues.length > 100) lines.push('', '其余 ' + (report.issues.length - 100) + ' 条见 report.json。')
  }
  lines.push(
    '',
    '修复必须通过 `motion_edit apply` 携带 `baseRevision` 提交；工具层会返回受影响对象和帧范围，'
      + '锁定轨道与无关内容由命令层继续保护。',
    '',
  )
  return lines.join('\n')
}

/** 写入独立报告、Markdown 和 .out/qa/report.json 的 quality 字段。 */
export function writeQualityReport(dir, report) {
  const directory = qualityDir(dir)
  mkdirSync(directory, { recursive: true })
  const payload = {
    ...report,
    files: {
      json: qualityReportPath(dir),
      markdown: qualityMarkdownPath(dir),
      loop: qualityLoopPath(dir),
    },
  }
  writeFileSync(qualityReportPath(dir), JSON.stringify(payload, null, 2) + '\n', 'utf8')
  writeFileSync(qualityMarkdownPath(dir), renderQualityMarkdown(payload), 'utf8')
  try {
    const merged = join(dir, '.out', 'qa', 'report.json')
    const base = existsSync(merged) ? parseProjectJson(readFileSync(merged, 'utf8')) : {}
    base.quality = payload
    writeFileSync(merged, JSON.stringify(base, null, 2) + '\n', 'utf8')
  } catch { /* 合并失败不影响独立质量报告 */ }
  return payload
}

export function readQualityReport(dir) {
  const file = qualityReportPath(dir)
  if (existsSync(file)) return parseProjectJson(readFileSync(file, 'utf8'))
  try {
    const merged = join(dir, '.out', 'qa', 'report.json')
    if (existsSync(merged)) return parseProjectJson(readFileSync(merged, 'utf8')).quality || null
  } catch { /* 旧报告损坏时按没有质量报告处理 */ }
  return null
}

export function readQualityLoop(dir) {
  const file = qualityLoopPath(dir)
  if (!existsSync(file)) return null
  try {
    return parseProjectJson(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function repairSummary(state) {
  return {
    version: state.version,
    status: state.status,
    attempts: state.attempts,
    maxAttempts: state.maxAttempts,
    attemptsRemaining: Math.max(0, state.maxAttempts - state.attempts),
    exhausted: state.status === 'exhausted',
    startRevision: state.startRevision,
    revision: state.revision,
    lastAuditAt: state.lastAuditAt,
    history: state.history,
  }
}

/**
 * 同一 revision 的重复审计不增加修复轮次；每次 revision 变化只记一轮。
 * 通过后下一轮新工程版本自动重新计数；到上限仍有问题则标 exhausted。
 */
export function recordQualityAudit(dir, report) {
  const now = new Date().toISOString()
  const revision = text(report.revision)
  const issueIds = report.issues.slice(0, 200).map((issue) => issue.issueId)
  let state = readQualityLoop(dir)
  if (!state || (state.status === 'passed' && state.revision !== revision)) {
    state = {
      version: QUALITY_LOOP_VERSION,
      status: 'active',
      startRevision: revision,
      revision,
      attempts: 1,
      maxAttempts: MAX_REPAIR_ATTEMPTS,
      lastAuditAt: now,
      history: [],
    }
  } else if (state.revision !== revision) {
    state.attempts += 1
    state.revision = revision
  }
  state.lastAuditAt = now
  state.status = report.verdict !== 'fail'
    ? 'passed'
    : state.attempts >= state.maxAttempts ? 'exhausted' : 'active'
  const entry = {
    attempt: state.attempts,
    revision,
    at: now,
    verdict: report.verdict,
    summary: report.summary,
    issueIds,
  }
  const previous = state.history[state.history.length - 1]
  if (previous && previous.revision === revision) state.history[state.history.length - 1] = entry
  else state.history.push(entry)
  state.history = state.history.slice(-20)
  mkdirSync(qualityDir(dir), { recursive: true })
  writeFileSync(qualityLoopPath(dir), JSON.stringify(state, null, 2) + '\n', 'utf8')
  return writeQualityReport(dir, { ...report, repair: repairSummary(state) })
}
