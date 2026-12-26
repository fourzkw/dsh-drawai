import { sequenceTimeline, validateSequences } from './sequences.js'
import { codeAssetFiles, checkCodeKeys } from './code-scene.js'
import { graphicOptions, graphicImages } from './graphics.js'
import { frameImage, normalizeAppearance, sourceAdapter } from './source-adapters.js'
import { readTrack } from './audio-plan.js'
// 多轨时间轴：工程数据模型与纯函数编辑操作。
//
// 落盘仍是 timeline.json：version 2 起多了 tracks（主镜头轨 + 画面叠加轨），
// shots 继续保留为“场景来源”清单，旧读取方仍能按原来的字段读到镜头文件与时长。
//
// 时间单位一律是整数帧（全片坐标）。音频条目仍在 audio[]，UI 根据用途和重叠情况排轨。
//
// 主镜头轨规则（首版，测试固定）：
//   - tracks[0] 是主镜头轨（role=main），必须按 startFrame 升序、同轨不重叠；
//   - 重排 = 把片段移到新顺序后，从 0 帧重新连续排布，总长不变；
//   - 左裁 = startFrame 右移、inOffset 同步右移；右裁 = durationFrames 缩短；
//   - 裁剪不 ripple：保留空隙，其他片段绝对位置不动；
//   - 主轨插入/删除可显式 ripple:'all'：同步移动/压缩叠加、音轨与字幕；
//   - 分割 = 左段保留原 start/inOffset，右段 start=播放头、inOffset 增加分割点偏移。
//
// 叠加轨（role=overlay）可以有任意多条，片段可自由落点；同轨重叠按数组顺序后者盖前者。
// 新叠加片段优先放进第一条不重叠的叠加轨，放不下时自动新建一条，避免落点互相覆盖。

import { projectFrameAt, sourceFrameAt } from './timeline-time.js'
import { keyframeProperties, keyframesForRange, normalizeKeyframes } from './keyframes.js'
import { normalizeNativeProduction } from './native-production.js'
import { resolveTimelineStyles } from './style-resolver.js'
import { moveOutgoingTransitions, normalizeTransitions, transitionRowsOf } from './transitions.js'
import { normalizePlaceholders } from './placeholders.js'

export { clipRangeOf, clipSourceRangeOf, containsProjectFrame, projectFrameAt, sourceFrameAt } from './timeline-time.js'
export { KEYFRAME_EASINGS, KEYFRAME_PROPERTIES, clipKeyframeValue, keyframeValueAt, keyframesForRange, normalizeKeyframes } from './keyframes.js'
export { placeholderRowsOf } from './placeholders.js'

export const TIMELINE_VERSION = 2
export const MAIN_TRACK_ID = 'main'
export const OVERLAY_TRACK_ID = 'overlay-1'
export const VIDEO_MIN_DURATION = 2
export const PLAYABLE_RECIPES = new Set(['sequence', 'graphic', 'scene', 'image', 'video'])
export const SOURCE_RECIPES = new Set([...PLAYABLE_RECIPES, 'shotcard', 'mgstyle'])

let clipSequence = 0

/** 浏览器/宿主共用：不依赖 node:crypto，片段 id 只需在单个工程内稳定唯一。 */
export function newClipId(prefix = 'clip') {
  clipSequence += 1
  return prefix + '-' + Date.now().toString(36) + '-' + clipSequence.toString(36) + '-' + Math.random().toString(36).slice(2, 6)
}

const integer = (value, fallback = 0) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : fallback
}

export function sourceDurationOf(shot) {
  return Math.max(1, integer(shot?.sourceDurationFrames ?? shot?.durationFrames, 1))
}

// A graphic has a natural duration, but its drawing function remains valid
// beyond that duration. Keep absolute source time for cuts made on the tail.
function sourceTrimLimit(shot) {
  return shot.recipeId === 'graphic' || frameImage(shot) ? Infinity : sourceDurationOf(shot)
}

function clipInPoint(source, frame, fallback = 0) {
  return isStaticSource(source) ? 0 : Math.max(0, Math.min(integer(frame, fallback), sourceTrimLimit(source) - 1))
}

export function recipeOfSource(source) {
  if (SOURCE_RECIPES.has(source?.recipeId)) return source.recipeId
  if (source?.kind === 'shotcard' || source?.cardId) return 'shotcard'
  if (source?.kind === 'mgstyle' || source?.mgStyleSlug || source?.styleSlug) return 'mgstyle'
  if (source?.kind === 'image' || source?.kind === 'static' || source?.kind === 'video' || source?.kind === 'vector') {
    return source.kind === 'video' ? 'video' : 'image'
  }
  return 'scene'
}

/** 图片/透明 SVG/静态图表是“保持画面”，没有真实的播放时间上限。 */
export function isStaticSource(source) {
  return recipeOfSource(source) === 'image' && !frameImage(source)
}

/** 视频不能超过素材本身；图片和动画场景可以先占住时间轴，时长由剪辑决定。 */
export function maxClipDurationFor(source, inOffset = 0, speed = 1) {
  const recipeId = recipeOfSource(source)
  if (!PLAYABLE_RECIPES.has(recipeId) || !sourceAdapter({ recipeId }).bounded) return Infinity
  if (recipeId === 'sequence') return Math.max(1, sourceDurationOf(source) - inOffset)
  const remaining = sourceDurationOf(source) - Math.max(0, Number(inOffset) || 0)
  return Math.max(speed === 1 ? VIDEO_MIN_DURATION : 1, Math.ceil(remaining / speed))
}

export function isPlayableSource(source) {
  return PLAYABLE_RECIPES.has(recipeOfSource(source))
}

export function clipTransformOf(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const fit = ['contain', 'cover', 'fill'].includes(value.fit) ? value.fit : 'contain'
  const number = (input, fallback) => Number.isFinite(Number(input)) ? Number(input) : fallback
  return {
    x: number(value.x, 0),
    y: number(value.y, 0),
    scale: Math.max(0.01, number(value.scale, 1)),
    rotation: number(value.rotation, 0),
    fit,
  }
}

function normalizeClip(raw, track, timeline, index) {
  if (!raw || typeof raw !== 'object') throw new Error('轨道 ' + track.id + ' 第 ' + (index + 1) + ' 个片段不是对象')
  const shotId = typeof raw.shotId === 'string' ? raw.shotId : typeof raw.sourceId === 'string' ? raw.sourceId : ''
  if (!shotId) throw new Error('轨道 ' + track.id + ' 第 ' + (index + 1) + ' 个片段缺少 shotId')
  const source = timeline.shots.find((shot) => shot.id === shotId)
  if (!source) throw new Error('片段引用了不存在的素材来源：' + shotId)
  if (!isPlayableSource(source)) throw new Error('这个素材不能直接上轨：' + shotId)
  const startFrame = Math.max(0, integer(raw.startFrame ?? raw.start, 0))
  const durationFrames = Math.max(1, integer(raw.durationFrames ?? raw.duration, 1))
  const speed = raw.speed ?? 1
  if (![0.5, 1, 1.5, 2, 3, 4].includes(speed) || (speed !== 1 && source.recipeId !== 'video'))
    throw new Error('视频倍速仅支持 0.5、1、1.5、2、3 或 4')
  const offset = source.recipeId === 'video' && Number.isFinite(raw.inOffset)
    ? Math.round(raw.inOffset * 2) / 2 : integer(raw.inOffset, 0)
  const inOffset = isStaticSource(source) ? 0 : Math.max(0, offset)
  if (!isStaticSource(source) && inOffset >= sourceTrimLimit(source)) throw new Error('片段裁入点超出场景长度：' + (raw.id || shotId))
  // 时长可以超过场景的原始长度：Remotion 场景是帧的纯函数，旁白重排/拉长时按新时长重算
  // （原管线就是这个语义）。sourceDurationFrames 只用来保留右裁后的收尾动画时间。
  const opacity = track.kind === 'video' ? Math.min(1, Math.max(0, Number(raw.opacity ?? 1))) : 1
  const properties = keyframeProperties(source.recipeId === 'graphic' ? source.graphic : null)
  const keyframes = normalizeKeyframes(raw.keyframes, properties).filter((item) => item.frame <= durationFrames)
  checkCodeKeys(source.graphic, keyframes)
  if (source.recipeId === 'graphic' && raw.parameters != null) {
    const effective = graphicOptions(source.graphic, raw.parameters)
    if (graphicImages(effective) && raw.parameters.assets)
      codeAssetFiles({ assets: graphicImages(effective) }, new Map(timeline.shots.map((shot) => [shot.id, shot])))
  }
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newClipId('clip'),
    shotId,
    startFrame,
    durationFrames,
    inOffset,
    ...(speed !== 1 ? { speed } : {}),
    ...normalizeAppearance(raw.appearance),
    ...(raw.parameters && typeof raw.parameters === 'object' && !Array.isArray(raw.parameters) ? { parameters: structuredClone(raw.parameters) } : {}),
    ...(track.kind === 'video' ? { opacity, transform: clipTransformOf(raw.transform) } : {}),
    ...(typeof raw.referenceSourceId === 'string' && raw.referenceSourceId ? { referenceSourceId: raw.referenceSourceId } : {}),
    ...(raw.reference && typeof raw.reference === 'object' ? { reference: structuredClone(raw.reference) } : {}),
    ...(typeof raw.groupId === 'string' && raw.groupId.trim() ? { groupId: raw.groupId.trim() } : {}),
    ...(typeof raw.sceneId === 'string' && raw.sceneId.trim() ? { sceneId: raw.sceneId.trim() } : {}),
    ...(typeof raw.styleSlug === 'string' && raw.styleSlug.trim() ? { styleSlug: raw.styleSlug.trim() } : {}),
    ...(raw.style && typeof raw.style === 'object' && !Array.isArray(raw.style) && Object.keys(raw.style).length
      ? { style: structuredClone(raw.style) }
      : {}),
    ...(raw.elementKeyframes && typeof raw.elementKeyframes === 'object' && !Array.isArray(raw.elementKeyframes)
      ? { elementKeyframes: structuredClone(raw.elementKeyframes) }
      : {}),
    ...(keyframes.length ? { keyframes } : {}),
  }
}

function normalizeTrack(raw, timeline, index) {
  const role = raw?.role === 'overlay' || (typeof raw?.id === 'string' && raw.id.startsWith('overlay-')) ? 'overlay' : 'main'
  const kind = raw?.kind === 'audio' ? 'audio' : 'video'
  const track = {
    id: typeof raw?.id === 'string' && raw.id ? raw.id : index === 0 ? MAIN_TRACK_ID : OVERLAY_TRACK_ID,
    name: typeof raw?.name === 'string' && raw.name ? raw.name : role === 'overlay' ? '画面叠加' : '主镜头',
    kind,
    role,
    clips: Array.isArray(raw?.clips) ? raw.clips.map((clip, clipIndex) => normalizeClip(clip, { id: raw.id || MAIN_TRACK_ID, kind, role }, timeline, clipIndex)) : [],
    locked: raw?.locked === true,
  }
  track.clips.sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))
  return track
}

function pruneClipGroups(tracks) {
  const counts = new Map()
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (!clip.groupId) continue
      counts.set(clip.groupId, (counts.get(clip.groupId) || 0) + 1)
    }
  }
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.groupId && (counts.get(clip.groupId) || 0) < 2) delete clip.groupId
    }
  }
}

/**
 * 旧版属性面板只夹总片长、不处理同轨冲突，曾把主轨写成前段压住后段。
 * 读取时按磁吸主轨语义把后续片段顺延，保留原来的空隙，不改变叙事顺序。
 */
function repairMainTrackOverlaps(track) {
  let shift = 0
  let previousEnd = 0
  for (const clip of track.clips) {
    clip.startFrame += shift
    if (previousEnd > clip.startFrame) {
      const overrun = previousEnd - clip.startFrame
      shift += overrun
      clip.startFrame += overrun
    }
    previousEnd = clipEnd(clip)
  }
  return previousEnd
}

function clipsFromShots(timeline) {
  return timeline.shots.filter(isPlayableSource).map((shot) => ({
    id: 'clip-' + shot.id,
    shotId: shot.id,
    startFrame: Math.max(0, integer(shot.startFrame, 0)),
    durationFrames: Math.max(1, integer(shot.durationFrames, 1)),
    inOffset: 0,
    opacity: 1,
  }))
}

/**
 * 把任意版本的 timeline 规范成内存模型（不改磁盘）：
 *   - version 1 / 没有 tracks 的旧工程 → 主镜头轨（每个 shot 一个片段）
 *   - 补齐 sourceDurationFrames、opacity、inOffset 等字段
 *   - 修复旧属性面板写入的主轨重叠：后段顺延并延长片长
 *   - 确保有一条空的画面叠加轨（仅内存；保存时才落盘）
 *   - shots 的 startFrame/durationFrames 镜像主镜头轨第一个同源片段（兼容旧读取方）
 */
export function normalizeTimeline(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('timeline 必须是对象')
  const timeline = structuredClone(input)
  delete timeline.revision
  if (!Array.isArray(timeline.shots)) throw new Error('timeline.json 缺少 shots')
  timeline.version = TIMELINE_VERSION
  timeline.width = Math.max(1, integer(timeline.width, 1280))
  timeline.height = Math.max(1, integer(timeline.height, 720))
  timeline.fps = Number(timeline.fps) > 0 ? Number(timeline.fps) : 30
  timeline.durationInFrames = Math.max(1, integer(timeline.durationInFrames, 1))
  const shotIds = new Set()
  for (const [index, shot] of timeline.shots.entries()) {
    if (!shot || typeof shot !== 'object') throw new Error('shots 第 ' + (index + 1) + ' 项不是对象')
    if (typeof shot.id !== 'string' || !shot.id) throw new Error('shots 第 ' + (index + 1) + ' 项缺少 id')
    if (shotIds.has(shot.id)) throw new Error('shot.id 重复：' + shot.id)
    shotIds.add(shot.id)
    shot.recipeId = recipeOfSource(shot)
    if (shot.recipeId === 'graphic') {
      shot.file = ''
      shot.graphic = graphicOptions(shot.graphic)
    }
    const seconds = Number(shot.seconds)
    const inferredFrames = Number.isFinite(seconds) && seconds > 0 ? Math.max(1, Math.round(seconds * timeline.fps)) : 0
    shot.sourceDurationFrames = isPlayableSource(shot)
      ? Number(shot.sourceDurationFrames) > 0
        ? integer(shot.sourceDurationFrames, 1)
        : Number(shot.durationFrames) > 0
          ? integer(shot.durationFrames, 1)
          : inferredFrames > 0
            ? inferredFrames
            : shot.recipeId === 'scene' ? 1 : Math.max(1, Math.round(5 * timeline.fps))
      : 1
    if (typeof shot.file !== 'string') shot.file = ''
    if (!shot.file && shot.recipeId === 'scene') shot.file = 'scene-' + index + '.tsx'
    if (!shot.anchors || typeof shot.anchors !== 'object') shot.anchors = {}
  }

  const programs = timeline.shots.filter((shot) => shot.recipeId === 'graphic' && graphicImages(shot.graphic))
  if (programs.length) {
    const byId = new Map(timeline.shots.map((s) => [s.id, s]))
    for (const item of programs) codeAssetFiles({ assets: graphicImages(item.graphic) }, byId)
  }
  let tracks = Array.isArray(timeline.tracks) && timeline.tracks.length
    ? timeline.tracks.map((track, index) => normalizeTrack(track, timeline, index))
    : [{ id: MAIN_TRACK_ID, name: '主镜头', kind: 'video', role: 'main', clips: clipsFromShots(timeline) }]
  // normalizeTrack 需要 timeline.shots 已经补齐 sourceDurationFrames，所以旧工程要在上面处理完再映射。
  const mainIndex = tracks.findIndex((track) => track.role === 'main')
  if (mainIndex < 0) {
    tracks.unshift({ id: MAIN_TRACK_ID, name: '主镜头', kind: 'video', role: 'main', clips: clipsFromShots(timeline) })
  } else if (mainIndex !== 0) {
    const [main] = tracks.splice(mainIndex, 1)
    tracks.unshift(main)
  }
  if (!tracks.some((track) => track.role === 'overlay')) {
    tracks.push({ id: OVERLAY_TRACK_ID, name: '画面叠加', kind: 'video', role: 'overlay', clips: [], locked: false })
  }
  // 只有一条主镜头轨；多余的同 role 轨按叠加处理，避免“两个主轨”这种无法解释的状态。
  for (const track of tracks) if (track !== tracks[0] && track.role === 'main') track.role = 'overlay'
  timeline.tracks = tracks
  const trackIds = new Set()
  const trackNames = new Set()
  const uniqueTrackId = (role, blocked) => {
    const base = role === 'overlay' ? 'overlay-' : 'main-'
    let index = 1
    while (blocked.has(base + index) || trackIds.has(base + index)) index += 1
    return base + index
  }
  let overlayIndex = 0
  for (const track of tracks) {
    if (track.role === 'overlay') {
      overlayIndex += 1
      track.name = overlayIndex === 1 ? '画面叠加' : '画面叠加 ' + overlayIndex
    } else if (!track.name || trackNames.has(track.name)) {
      track.name = '主镜头'
    }
    let id = track.id
    if (trackIds.has(id)) {
      id = uniqueTrackId(track.role, trackIds)
    }
    track.id = id
    trackIds.add(id)
    trackNames.add(track.name)
  }
  pruneClipGroups(tracks)

  const main = tracks[0]
  timeline.durationInFrames = Math.max(timeline.durationInFrames, repairMainTrackOverlaps(main))
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clipEnd(clip) > timeline.durationInFrames) {
        throw new Error('片段超出片长：' + clip.id + '（' + clipEnd(clip) + ' > ' + timeline.durationInFrames + '）')
      }
    }
  }
  const firstByShot = new Map()
  for (const clip of main.clips) if (!firstByShot.has(clip.shotId)) firstByShot.set(clip.shotId, clip)
  for (const shot of timeline.shots) {
    const clip = firstByShot.get(shot.id)
    if (clip) {
      shot.startFrame = clip.startFrame
      shot.durationFrames = clip.durationFrames
    }
  }
  if (!Array.isArray(timeline.audio)) timeline.audio = []
  if (timeline.transitions !== undefined) timeline.transitions = normalizeTransitions(timeline.transitions, timeline)
  if (timeline.placeholders !== undefined) timeline.placeholders = normalizePlaceholders(timeline.placeholders, timeline.durationInFrames)
  validateSequences(timeline, normalizeTrack, normalizeTransitions)
  return normalizeNativeProduction(timeline)
}

export function mainTrackOf(timeline) {
  return normalizeTimeline(timeline).tracks[0]
}

export function mainClipsOf(timeline) {
  return normalizeTimeline(timeline).tracks[0].clips
}

export function overlayTracksOf(timeline) {
  return normalizeTimeline(timeline).tracks.slice(1)
}

export function sourceOf(timeline, shotId) {
  const shot = timeline.shots.find((item) => item.id === shotId)
  if (!shot) throw new Error('找不到素材来源：' + shotId)
  return shot
}

export function clipById(timeline, clipId) {
  for (const track of timeline.tracks) {
    const clip = track.clips.find((item) => item.id === clipId)
    if (clip) return { track, clip }
  }
  return null
}

function groupMembersOf(timeline, groupId) {
  const rows = []
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (clip.groupId === groupId) rows.push({ track, clip })
    }
  }
  return rows
}

export function clipEnd(clip) {
  return clip.startFrame + clip.durationFrames
}

function assignKeyframes(clip, keyframes) {
  if (Array.isArray(keyframes) && keyframes.length) clip.keyframes = keyframes
  else delete clip.keyframes
}

function assignElementKeyframes(clip, elementKeyframes) {
  if (elementKeyframes && Object.keys(elementKeyframes).length) clip.elementKeyframes = elementKeyframes
  else delete clip.elementKeyframes
}

function elementKeyframesForRange(raw, fromFrame, durationFrames) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result = {}
  for (const [elementId, rows] of Object.entries(raw)) {
    const next = keyframesForRange(rows, fromFrame, durationFrames)
    if (next.length) result[elementId] = next
  }
  return result
}

/** 主镜头轨的“剪辑视图”：每个片段带上场景来源字段，供 QA / 导出 / 旁白按时间定位。 */
export function editShotsOf(timeline) {
  const normalized = normalizeTimeline(timeline)
  return normalized.tracks[0].clips.map((clip) => {
    const source = sourceOf(normalized, clip.shotId)
    return {
      ...source,
      id: clip.id,
      shotId: clip.shotId,
      sourceId: clip.shotId,
      startFrame: clip.startFrame,
      durationFrames: clip.durationFrames,
      inOffset: clip.inOffset,
      ...(clip.speed ? { speed: clip.speed } : {}),
      opacity: clip.opacity,
      sourceDurationFrames: sourceDurationOf(source),
    }
  })
}

/** 时间轴上的所有片段（渲染/预览用），按轨道从下到上排列。 */
export function allClipsOf(timeline) {
  const normalized = normalizeTimeline(timeline)
  return normalized.tracks.flatMap((track, layer) => track.clips.map((clip) => ({
    ...clip, trackId: track.id, trackName: track.name, layer, role: track.role, kind: track.kind, trackLocked: track.locked === true,
    source: sourceOf(normalized, clip.shotId),
  })))
}

function clipsOverlap(startFrame, endFrame, clip) {
  return clip.startFrame < endFrame && clipEnd(clip) > startFrame
}

function preferredId(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function createOverlayTrack(timeline, preferredTrackId = '') {
  const overlayCount = timeline.tracks.filter((track) => track.role === 'overlay').length
  const usedIds = new Set(timeline.tracks.map((track) => track.id))
  const usedNames = new Set(timeline.tracks.map((track) => track.name))
  let index = Math.max(1, overlayCount + 1)
  while (usedIds.has('overlay-' + index) ||
    usedNames.has(index === 1 ? '画面叠加' : '画面叠加 ' + index)) index += 1
  const requestedId = preferredId(preferredTrackId)
  const trackId = requestedId && !usedIds.has(requestedId) ? requestedId : 'overlay-' + index
  const track = {
    id: trackId,
    name: index === 1 ? '画面叠加' : '画面叠加 ' + index,
    kind: 'video',
    role: 'overlay',
    clips: [],
    locked: false,
  }
  timeline.tracks.push(track)
  return track
}

/** 给新叠加片段挑一条不重叠的轨道；没有空位就自动新建，避免把已有画面盖掉。 */
function freeOverlayTrack(timeline, startFrame, endFrame, excludeTrackId = '', preferredTrackId = '') {
  const overlays = timeline.tracks.filter((track) => track.role === 'overlay')
  for (const track of overlays) {
    if (track.id === excludeTrackId) continue
    if (track.locked === true) continue
    if (!track.clips.some((clip) => clipsOverlap(startFrame, endFrame, clip))) return track
  }
  return createOverlayTrack(timeline, preferredTrackId)
}

function sortOverlayClips(track) {
  track.clips.sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))
}

/**
 * 叠加片段可以自由拖动；如果新位置与同轨片段相撞，就自动换到一条空轨，
 * 所有叠加轨都占用时再新建。这样不会像普通 NLE 一样静默覆盖已有画面。
 */
function placeOverlayClip(timeline, hit, preferredTrackId = '') {
  const collision = hit.track.clips.some((clip) =>
    clip.id !== hit.clip.id && clipsOverlap(hit.clip.startFrame, clipEnd(hit.clip), clip))
  if (!collision) {
    sortOverlayClips(hit.track)
    return
  }
  const target = freeOverlayTrack(timeline, hit.clip.startFrame, clipEnd(hit.clip), hit.track.id, preferredTrackId)
  hit.track.clips = hit.track.clips.filter((clip) => clip.id !== hit.clip.id)
  target.clips.push(hit.clip)
  sortOverlayClips(target)
}

function assertMainTrack(track) {
  for (let index = 1; index < track.clips.length; index += 1) {
    const previous = track.clips[index - 1], current = track.clips[index]
    if (clipEnd(previous) > current.startFrame) {
      throw new Error('主镜头轨片段重叠：' + previous.id + ' 与 ' + current.id)
    }
  }
}

function assertTrackUnlocked(track, action) {
  if (track?.locked !== true) return
  throw new Error('轨道「' + track.name + '」已锁定，不能' + action + '；先点轨道头解锁')
}

function assertNoLockedOverlayChanges(timeline, predicate, action) {
  for (const track of timeline.tracks) {
    if (track.role !== 'overlay' || track.locked !== true) continue
    const hit = track.clips.find(predicate)
    if (hit) throw new Error('轨道「' + track.name + '」已锁定，' + action + '会修改片段 ' + hit.id + '；先解锁或改用 ripple:"none"')
  }
}

/**
 * 主轨片段变长时像剪映的磁吸主轨一样，把后面的片段整体顺延；
 * 不把后段搬去叠加轨，因为那会改变叙事顺序。
 */
function rippleMainTail(timeline, track, clip) {
  const index = track.clips.indexOf(clip)
  if (index < 0) return
  const next = track.clips[index + 1]
  if (!next) return
  const overrun = clipEnd(clip) - next.startFrame
  if (overrun <= 0) return
  for (let cursor = index + 1; cursor < track.clips.length; cursor += 1) {
    track.clips[cursor].startFrame += overrun
  }
  timeline.durationInFrames = Math.max(timeline.durationInFrames,
    ...timeline.tracks.flatMap((item) => item.clips.map(clipEnd)))
}

function wantsRipple(value) {
  return value === true || value === 'all'
}

function ripplePartId(id, phase, frame) {
  return String(id) + '--ripple-' + phase + '-' + Math.max(0, integer(frame, 0))
}

function sortSubtitles(timeline) {
  if (!Array.isArray(timeline.subtitles)) return
  timeline.subtitles.sort((a, b) => Number(a.startFrame) - Number(b.startFrame))
}

/** 插入腾出时间后，所有“从编辑点开始”的跨轨内容一起后移。跨越编辑点的对象保持锚定。 */
function rippleLaterContent(timeline, at, duration) {
  for (const track of timeline.tracks) {
    if (track.role === 'main') continue
    for (const clip of track.clips) {
      if (clip.startFrame >= at) clip.startFrame += duration
    }
    sortOverlayClips(track)
  }
  if (Array.isArray(timeline.audio)) {
    for (const cue of timeline.audio) {
      if (integer(cue.from, 0) >= at) cue.from = integer(cue.from, 0) + duration
    }
    timeline.audio.sort((a, b) => a.from - b.from)
  }
  if (Array.isArray(timeline.subtitles)) {
    for (const row of timeline.subtitles) {
      if (integer(row.startFrame, 0) >= at) {
        row.startFrame = integer(row.startFrame, 0) + duration
        row.endFrame = integer(row.endFrame, 0) + duration
      }
    }
    sortSubtitles(timeline)
  }
  for (const row of timeline.placeholders || []) {
    if (row.startFrame >= at) {
      row.startFrame += duration
      row.endFrame += duration
    }
  }
}

function removeRangeFromTrack(timeline, track, start, end) {
  const delta = end - start
  const keep = []
  const added = []
  for (const clip of track.clips) {
    const clipStart = clip.startFrame
    const clipFinish = clipEnd(clip)
    const originalKeyframes = clip.keyframes
    const originalElementKeyframes = clip.elementKeyframes
    if (clipFinish <= start) {
      keep.push(clip)
      continue
    }
    if (clipStart >= end) {
      clip.startFrame -= delta
      keep.push(clip)
      continue
    }
    if (clipStart >= start && clipFinish <= end) continue
    const source = sourceOf(timeline, clip.shotId)
    const staticSource = isStaticSource(source)
    if (clipStart < start && clipFinish > end) {
      const rightDuration = clipFinish - end
      if (rightDuration >= VIDEO_MIN_DURATION) {
        const right = {
          ...structuredClone(clip),
          id: ripplePartId(clip.id, 'delete', end),
          startFrame: start,
          durationFrames: rightDuration,
          inOffset: sourceFrameAt(clip, end, { staticSource }),
        }
        assignKeyframes(right, keyframesForRange(originalKeyframes, end - clipStart, rightDuration))
        assignElementKeyframes(right, elementKeyframesForRange(originalElementKeyframes, end - clipStart, rightDuration))
        added.push(right)
      }
      const leftDuration = start - clipStart
      if (leftDuration >= VIDEO_MIN_DURATION) {
        clip.durationFrames = leftDuration
        assignKeyframes(clip, keyframesForRange(originalKeyframes, 0, leftDuration))
        assignElementKeyframes(clip, elementKeyframesForRange(originalElementKeyframes, 0, leftDuration))
        keep.push(clip)
      }
      continue
    }
    if (clipStart < start) {
      const duration = start - clipStart
      if (duration >= VIDEO_MIN_DURATION) {
        clip.durationFrames = duration
        assignKeyframes(clip, keyframesForRange(originalKeyframes, 0, duration))
        assignElementKeyframes(clip, elementKeyframesForRange(originalElementKeyframes, 0, duration))
        keep.push(clip)
      }
      continue
    }
    const duration = clipFinish - end
    if (duration >= VIDEO_MIN_DURATION) {
      const inOffset = sourceFrameAt(clip, end, { staticSource })
      clip.startFrame = start
      clip.durationFrames = duration
      clip.inOffset = inOffset
      assignKeyframes(clip, keyframesForRange(originalKeyframes, end - clipStart, duration))
      assignElementKeyframes(clip, elementKeyframesForRange(originalElementKeyframes, end - clipStart, duration))
      keep.push(clip)
    }
  }
  track.clips = keep.concat(added)
  sortOverlayClips(track)
}

function removeRangeFromAudio(timeline, start, end) {
  const delta = end - start
  const fps = Number(timeline.fps) || 30
  const keep = []
  const added = []
  for (const cue of timeline.audio || []) {
    const from = integer(cue.from, 0)
    const duration = Math.max(1, integer(cue.durationInFrames, 1))
    const finish = from + duration
    if (finish <= start) {
      keep.push(cue)
      continue
    }
    if (from >= end) {
      keep.push({ ...cue, from: from - delta })
      continue
    }
    if (from >= start && finish <= end) continue
    if (from < start && finish <= end) {
      const leftDuration = start - from
      if (leftDuration >= 1) keep.push({ ...cue, durationInFrames: leftDuration, fadeOut: 0 })
      continue
    }
    if (from >= start) {
      const rightDuration = finish - end
      if (rightDuration >= 1) {
        keep.push({
          ...cue,
          from: start,
          durationInFrames: rightDuration,
          trimStart: Math.max(0, Number(cue.trimStart) || 0) + (end - from) / fps,
          fadeIn: 0,
        })
      }
      continue
    }
    const leftDuration = start - from
    const rightDuration = finish - end
    if (leftDuration >= 1) {
      keep.push({
        ...cue,
        durationInFrames: leftDuration,
        trimStart: Math.max(0, Number(cue.trimStart) || 0),
        fadeOut: 0,
      })
    }
    if (rightDuration >= 1) {
      added.push({
        ...structuredClone(cue),
        id: ripplePartId(cue.id, 'delete', end),
        from: start,
        durationInFrames: rightDuration,
        trimStart: Math.max(0, Number(cue.trimStart) || 0) + (end - from) / fps,
        fadeIn: 0,
      })
    }
  }
  timeline.audio = keep.concat(added)
  timeline.audio.sort((a, b) => a.from - b.from)
}

function removeRangeFromSubtitles(timeline, start, end) {
  const delta = end - start
  const keep = []
  for (const row of timeline.subtitles || []) {
    const rowStart = integer(row.startFrame, 0)
    const rowEnd = integer(row.endFrame, 0)
    if (rowEnd <= start) {
      keep.push(row)
      continue
    }
    if (rowStart >= end) {
      keep.push({ ...row, startFrame: rowStart - delta, endFrame: rowEnd - delta })
      continue
    }
    if (rowStart >= start && rowEnd <= end) continue
    const nextStart = rowStart < start ? rowStart : start
    const nextEnd = rowEnd > end ? rowEnd - delta : start
    if (nextEnd > nextStart) keep.push({ ...row, startFrame: nextStart, endFrame: nextEnd })
  }
  timeline.subtitles = keep
  sortSubtitles(timeline)
}

function rippleRemoveRange(timeline, start, end) {
  const delta = end - start
  for (const track of timeline.tracks) {
    if (track.role !== 'main') removeRangeFromTrack(timeline, track, start, end)
  }
  removeRangeFromAudio(timeline, start, end)
  removeRangeFromSubtitles(timeline, start, end)
  if (timeline.placeholders) {
    const collapse = (frame) => frame <= start ? frame : Math.max(start, frame - delta)
    timeline.placeholders = timeline.placeholders.map((row) => ({
      ...row, startFrame: collapse(row.startFrame), endFrame: collapse(row.endFrame),
    })).filter((row) => row.endFrame > row.startFrame)
  }
  fitContentDuration(timeline, timeline.durationInFrames - delta)
}

function fitContentDuration(timeline, duration) {
  const contentEnds = [
    ...timeline.tracks.flatMap((track) => track.clips.map(clipEnd)),
    ...(timeline.audio || []).map((cue) => integer(cue.from, 0) + Math.max(1, integer(cue.durationInFrames, 1))),
    ...(timeline.subtitles || []).map((row) => integer(row.endFrame, 0)),
    ...(timeline.placeholders || []).map((row) => row.endFrame),
  ]
  timeline.durationInFrames = Math.max(1, duration, ...contentEnds)
}

export function addOverlayClip(timeline, { shotId, startFrame, durationFrames, inOffset = 0, opacity = 1, clipId = '', trackId = '' }) {
  const next = normalizeTimeline(timeline)
  const source = sourceOf(next, shotId)
  if (!isPlayableSource(source)) throw new Error('这个素材不能直接上轨：' + shotId)
  const start = Math.max(0, integer(startFrame, 0))
  const duration = Math.max(1, integer(durationFrames, 1))
  const offset = clipInPoint(source, inOffset)
  const safeDuration = Math.min(duration, maxClipDurationFor(source, offset))
  const overlay = freeOverlayTrack(next, start, start + safeDuration, '', trackId)
  const clip = { id: preferredId(clipId) || newClipId('overlay'), shotId, startFrame: start, durationFrames: safeDuration, inOffset: offset,
    opacity: Math.min(1, Math.max(0, Number(opacity))), transform: clipTransformOf() }
  overlay.clips.push(clip)
  sortOverlayClips(overlay)
  next.durationInFrames = Math.max(next.durationInFrames, start + safeDuration)
  return next
}

/** 把素材添加到播放头。主轨会为插入点腾出时长；叠加轨直接叠在播放头。 */
export function addClipAtPlayhead(timeline, {
  shotId, role = 'overlay', startFrame, durationFrames, inOffset = 0, opacity = 1,
  clipId = '', splitRightClipId = '', trackId = '', ripple = 'none',
}) {
  const next = normalizeTimeline(timeline)
  const previousDuration = next.durationInFrames
  const source = sourceOf(next, shotId)
  if (!isPlayableSource(source)) throw new Error('这个素材不能直接上轨：' + source.id)
  const sourceDuration = sourceDurationOf(source)
  const offset = clipInPoint(source, inOffset)
  const start = Math.max(0, integer(startFrame, 0))
  const recipeId = recipeOfSource(source)
  const fallback = ['sequence', 'graphic', 'video', 'scene'].includes(recipeId)
    ? Math.max(VIDEO_MIN_DURATION, sourceDuration - offset)
    : Math.max(VIDEO_MIN_DURATION, Math.round(next.fps * 5))
  const duration = Math.min(
    maxClipDurationFor(source, offset),
    Math.max(VIDEO_MIN_DURATION, integer(durationFrames, fallback)),
  )
  if (role === 'overlay') {
    const overlay = freeOverlayTrack(next, start, start + duration, '', trackId)
    const clip = { id: preferredId(clipId) || newClipId('overlay'), shotId, startFrame: start, durationFrames: duration, inOffset: offset,
      opacity: Math.min(1, Math.max(0, Number(opacity))), transform: clipTransformOf() }
    overlay.clips.push(clip)
    sortOverlayClips(overlay)
    next.durationInFrames = Math.max(next.durationInFrames, start + duration)
    return next
  }
  const main = next.tracks.find((track) => track.role === 'main') || next.tracks[0]
  assertTrackUnlocked(main, '插入主轨片段')
  if (wantsRipple(ripple)) {
    assertNoLockedOverlayChanges(next, (clip) => clip.startFrame >= start, '主轨插入联动')
  }
  const clips = []
  for (const clip of main.clips) {
    const end = clipEnd(clip)
    if (end <= start) { clips.push(clip); continue }
    if (clip.startFrame >= start) {
      clips.push({ ...clip, startFrame: clip.startFrame + duration })
      continue
    }
    const leftDuration = start - clip.startFrame
    const rightDuration = end - start
    if (leftDuration >= VIDEO_MIN_DURATION) clips.push({ ...clip, durationFrames: leftDuration })
    if (rightDuration >= VIDEO_MIN_DURATION) {
      const id = preferredId(splitRightClipId) || newClipId('clip')
      clips.push({ ...clip, id, startFrame: start + duration, durationFrames: rightDuration,
        inOffset: sourceFrameAt(clip, start, { staticSource: isStaticSource(sourceOf(next, clip.shotId)) }) })
      moveOutgoingTransitions(next, clip.id, id)
    }
  }
  clips.push({ id: preferredId(clipId) || newClipId('clip'), shotId, startFrame: start, durationFrames: duration, inOffset: offset,
    opacity: Math.min(1, Math.max(0, Number.isFinite(Number(opacity)) ? Number(opacity) : 1)), transform: clipTransformOf() })
  clips.sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))
  main.clips = clips
  if (wantsRipple(ripple)) rippleLaterContent(next, start, duration)
  const ends = next.tracks.flatMap((track) => track.clips.map(clipEnd))
  next.durationInFrames = wantsRipple(ripple)
    ? Math.max(previousDuration + duration, start + duration, ...ends)
    : Math.max(next.durationInFrames, start + duration, ...ends)
  return next
}

function overwritePartId(id, start, end) {
  return String(id) + '--overwrite-' + Math.max(0, integer(start, 0)) + '-' + Math.max(0, integer(end, 0))
}

/** 覆盖只裁掉目标轨上的占用区间，不搬动其它片段；与主轨插入的 ripple 语义明确分开。 */
function replaceRangeInTrack(timeline, track, start, end) {
  const keep = []
  const added = []
  for (const clip of track.clips) {
    const clipStart = clip.startFrame
    const clipFinish = clipEnd(clip)
    const originalKeyframes = clip.keyframes
    const originalElementKeyframes = clip.elementKeyframes
    if (clipFinish <= start || clipStart >= end) {
      keep.push(clip)
      continue
    }
    const source = sourceOf(timeline, clip.shotId)
    const staticSource = isStaticSource(source)
    if (clipStart < start) {
      const leftDuration = start - clipStart
      if (leftDuration >= VIDEO_MIN_DURATION) {
        clip.durationFrames = leftDuration
        assignKeyframes(clip, keyframesForRange(originalKeyframes, 0, leftDuration))
        assignElementKeyframes(clip, elementKeyframesForRange(originalElementKeyframes, 0, leftDuration))
        keep.push(clip)
      }
    }
    if (clipFinish > end) {
      const cut = Math.max(0, end - clipStart)
      const rightDuration = clipFinish - end
      if (rightDuration >= VIDEO_MIN_DURATION) {
        const right = {
          ...structuredClone(clip),
          id: overwritePartId(clip.id, start, end),
          startFrame: end,
          durationFrames: rightDuration,
          inOffset: sourceFrameAt(clip, end, { staticSource }),
        }
        assignKeyframes(right, keyframesForRange(originalKeyframes, cut, rightDuration))
        assignElementKeyframes(right, elementKeyframesForRange(originalElementKeyframes, cut, rightDuration))
        if (track.role === 'main') moveOutgoingTransitions(timeline, clip.id, right.id)
        added.push(right)
      }
    }
  }
  track.clips = keep.concat(added)
  track.clips.sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))
}

/** 覆盖落点：替换 [start, start+duration) 内的目标轨片段，不移动后续内容。 */
export function overwriteClipAt(timeline, {
  shotId, role = 'main', startFrame, durationFrames, inOffset = 0, opacity = 1,
  clipId = '', trackId = '',
}) {
  const next = normalizeTimeline(timeline)
  const source = sourceOf(next, shotId)
  if (!isPlayableSource(source)) throw new Error('这个素材不能直接上轨：' + shotId)
  const start = Math.max(0, integer(startFrame, 0))
  const sourceDuration = sourceDurationOf(source)
  const offset = clipInPoint(source, inOffset)
  const fallback = ['video', 'scene', 'graphic', 'sequence'].includes(recipeOfSource(source))
    ? Math.max(VIDEO_MIN_DURATION, sourceDuration - offset)
    : Math.max(VIDEO_MIN_DURATION, Math.round(next.fps * 5))
  const duration = Math.min(
    maxClipDurationFor(source, offset),
    Math.max(VIDEO_MIN_DURATION, integer(durationFrames, fallback)),
  )
  let track
  if (role === 'main') {
    track = next.tracks.find((item) => item.role === 'main') || next.tracks[0]
    if (preferredId(trackId) && preferredId(trackId) !== track.id) {
      throw new Error('覆盖主轨时 trackId 必须是 ' + track.id)
    }
  } else if (role === 'overlay') {
    const requested = preferredId(trackId)
    track = requested
      ? next.tracks.find((item) => item.id === requested)
      : next.tracks.find((item) => item.role === 'overlay')
    if (!track) throw new Error('找不到叠加轨：' + (requested || '（没有可用叠加轨）'))
    if (track.role !== 'overlay') throw new Error('覆盖叠加片段必须指定叠加轨：' + track.id)
  } else {
    throw new Error('覆盖片段的 role 只能是 main 或 overlay')
  }
  assertTrackUnlocked(track, '覆盖片段')
  replaceRangeInTrack(next, track, start, start + duration)
  track.clips.push({
    id: preferredId(clipId) || newClipId(track.role === 'overlay' ? 'overlay' : 'clip'),
    shotId,
    startFrame: start,
    durationFrames: duration,
    inOffset: offset,
    opacity: Math.min(1, Math.max(0, Number.isFinite(Number(opacity)) ? Number(opacity) : 1)),
    transform: clipTransformOf(),
  })
  track.clips.sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))
  if (track.role === 'main') assertMainTrack(track)
  next.durationInFrames = Math.max(next.durationInFrames,
    start + duration,
    ...next.tracks.flatMap((item) => item.clips.map(clipEnd)))
  return next
}

/** 重排主镜头：移到 toIndex 后从 0 帧连续排布，总长不变。 */
export function reorderMainClip(timeline, clipId, toIndex) {
  const next = normalizeTimeline(timeline)
  const track = next.tracks[0]
  assertTrackUnlocked(track, '重排片段')
  const from = track.clips.findIndex((clip) => clip.id === clipId)
  if (from < 0) throw new Error('找不到片段：' + clipId)
  const [clip] = track.clips.splice(from, 1)
  const to = Math.max(0, Math.min(track.clips.length, Math.round(Number(toIndex) || 0)))
  track.clips.splice(to, 0, clip)
  let cursor = 0
  for (const item of track.clips) {
    item.startFrame = cursor
    cursor += item.durationFrames
  }
  if (cursor > next.durationInFrames) throw new Error('重排后超出片长：' + cursor + ' > ' + next.durationInFrames)
  return next
}

/** 在 clipId 的播放头处分割；返回 null 表示播放头不在片段内部。 */
export function splitClipAt(timeline, clipId, frame, rightClipId = '') {
  const next = normalizeTimeline(timeline)
  const hit = clipById(next, clipId)
  if (!hit) throw new Error('找不到片段：' + clipId)
  assertTrackUnlocked(hit.track, '分割片段')
  const at = integer(frame, 0)
  const local = at - hit.clip.startFrame
  if (local <= 0 || local >= hit.clip.durationFrames) return null
  const source = sourceOf(next, hit.clip.shotId)
  if (!isStaticSource(source)) {
    if (hit.clip.inOffset >= sourceTrimLimit(source)) return null
    if (sourceFrameAt(hit.clip, at) >= sourceTrimLimit(source)) return null
  }
  const right = {
    ...structuredClone(hit.clip),
    id: preferredId(rightClipId) || newClipId(hit.track.role === 'overlay' ? 'overlay' : 'clip'),
    startFrame: at,
    durationFrames: hit.clip.durationFrames - local,
    inOffset: sourceFrameAt(hit.clip, at, { staticSource: isStaticSource(source) }),
  }
  const originalKeyframes = hit.clip.keyframes
  const originalElementKeyframes = hit.clip.elementKeyframes
  assignKeyframes(hit.clip, keyframesForRange(originalKeyframes, 0, local))
  assignKeyframes(right, keyframesForRange(originalKeyframes, local, right.durationFrames))
  assignElementKeyframes(hit.clip, elementKeyframesForRange(originalElementKeyframes, 0, local))
  assignElementKeyframes(right, elementKeyframesForRange(originalElementKeyframes, local, right.durationFrames))
  hit.clip.durationFrames = local
  const index = hit.track.clips.indexOf(hit.clip)
  hit.track.clips.splice(index + 1, 0, right)
  if (hit.track.role === 'main') {
    moveOutgoingTransitions(next, hit.clip.id, right.id)
    hit.track.clips.sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))
    assertMainTrack(hit.track)
  } else sortOverlayClips(hit.track)
  return next
}

/**
 * 拖动片段边缘。
 * edge='left'：保持右端不动，start/inOffset 一起右移（可回到更早的源帧）；
 * edge='right'：保持左端不动，只改长度。
 */
// Shortening a master is opt-in. Do not discard complete clips/cues or
// move protected beats. The caller can preview this exact plan before edit.
export function trimProjectTail(timeline, end) {
  const next = normalizeTimeline(timeline)
  if (!Number.isSafeInteger(end) || end < 1 || end >= next.durationInFrames)
    throw Error('裁短片尾需要早于当前片尾的正整数结束帧')
  const changes = { clips: [], audio: [], subtitles: [], scenes: [], placeholders: [] }
  const anchors = [...(next.sync?.anchors || []), ...(next.sync?.resolved || [])]
  if (anchors.some((r) => r.frame >= end)) throw Error('片尾包含卡点绑定，请先调整绑定')
  const sfx = new Set(anchors.flatMap((r) => (r.sfx || []).map((v) => v.cueId)))
  const transitions = new Set(transitionRowsOf(next).filter((v) => !v.problem).map((v) => v.id))
  const keeps = (id, start, min = 1) => {
    if (end - start < min) throw Error('片尾将整段移除或只剩一帧，请先处理 ' + id)
  }
  for (const track of next.tracks) for (const clip of track.clips) {
    if (clipEnd(clip) <= end) continue
    assertTrackUnlocked(track, '裁短片尾')
    keeps(clip.id, clip.startFrame, VIDEO_MIN_DURATION)
    const length = end - clip.startFrame
    clip.durationFrames = length
    assignKeyframes(clip, keyframesForRange(clip.keyframes, 0, length))
    assignElementKeyframes(clip, elementKeyframesForRange(clip.elementKeyframes, 0, length))
    changes.clips.push(clip.id)
  }
  for (const cue of next.audio || []) {
    if (cue.from + cue.durationInFrames <= end) continue
    keeps(cue.id, cue.from)
    if (sfx.has(cue.id)) throw Error('片尾包含绑定的音效，请先调整绑定 ' + cue.id)
    cue.durationInFrames = end - cue.from
    for (const k of ['fadeIn','fadeOut']) if (cue[k] > cue.durationInFrames) cue[k] = cue.durationInFrames
    changes.audio.push(cue.id)
  }
  for (const kind of ['subtitles', 'scenes', 'placeholders']) {
    for (const row of next[kind] || []) {
      if (row.endFrame <= end) continue
      keeps(row.id, row.startFrame)
      row.endFrame = end
      if (kind === 'subtitles' && row.words?.length) {
        const length = end - row.startFrame
        row.words = row.words.filter((v) => v.offsetFrames < length)
          .map((v) => ({ ...v, durationFrames: Math.min(v.durationFrames, length - v.offsetFrames) }))
      }
      changes[kind].push(row.id)
    }
  }
  next.durationInFrames = end
  const result = normalizeTimeline(next)
  for (const row of transitionRowsOf(result)) if (row.problem && transitions.has(row.id))
    throw Error('片尾会切断已有转场 ' + row.id + '，请先缩短转场')
  return { timeline: result, changes }
}

export function trimClipAt(timeline, clipId, edge, frame, options = {}) {
  const next = normalizeTimeline(timeline)
  const hit = clipById(next, clipId)
  if (!hit) throw new Error('找不到片段：' + clipId)
  assertTrackUnlocked(hit.track, '裁剪片段')
  const source = sourceOf(next, hit.clip.shotId)
  const sourceDuration = sourceTrimLimit(source)
  const at = integer(frame, 0)
  const right = hit.clip.startFrame + hit.clip.durationFrames
  const index = hit.track.clips.indexOf(hit.clip)
  const previousClip = hit.track.role === 'main' ? hit.track.clips[index - 1] : null
  const nextClip = hit.track.role === 'main' ? hit.track.clips[index + 1] : null
  if (edge === 'left') {
    const minStart = previousClip ? previousClip.startFrame + previousClip.durationFrames : 0
    let start = Math.max(minStart, Math.min(at, right - VIDEO_MIN_DURATION))
    if (!isStaticSource(source) && sourceFrameAt(hit.clip, start) < 0) start = projectFrameAt(hit.clip, 0)
    const finalDelta = start - hit.clip.startFrame
    const duration = right - start
    if (duration < VIDEO_MIN_DURATION) throw new Error('片段太短')
    if (!isStaticSource(source) && sourceFrameAt(hit.clip, start) >= sourceDuration) throw new Error('左裁超出场景素材长度')
    const nextOffset = sourceFrameAt(hit.clip, start, { staticSource: isStaticSource(source) })
    const originalKeyframes = hit.clip.keyframes
    const originalElementKeyframes = hit.clip.elementKeyframes
    const trimmedFrom = start - hit.clip.startFrame
    hit.clip.startFrame = start
    hit.clip.durationFrames = duration
    hit.clip.inOffset = nextOffset
    assignKeyframes(hit.clip, keyframesForRange(originalKeyframes, trimmedFrom, duration))
    assignElementKeyframes(hit.clip, elementKeyframesForRange(originalElementKeyframes, trimmedFrom, duration))
  } else {
    const staticSource = isStaticSource(source)
    const sourceEnd = staticSource || !Number.isFinite(sourceDuration) ? Infinity : projectFrameAt(hit.clip, sourceDuration)
    const trackEnd = nextClip ? nextClip.startFrame : Infinity
    const maxEnd = Math.min(trackEnd, sourceEnd)
    const end = Math.max(hit.clip.startFrame + VIDEO_MIN_DURATION, Math.min(at, maxEnd))
    const duration = end - hit.clip.startFrame
    hit.clip.durationFrames = duration
    assignKeyframes(hit.clip, keyframesForRange(hit.clip.keyframes, 0, duration))
    assignElementKeyframes(hit.clip, elementKeyframesForRange(hit.clip.elementKeyframes, 0, duration))
    next.durationInFrames = Math.max(next.durationInFrames, clipEnd(hit.clip))
  }
  if (hit.track.role === 'main') assertMainTrack(hit.track)
  else placeOverlayClip(next, hit, options.newTrackId)
  return next
}

export function moveClipAt(timeline, clipId, startFrame, options = {}) {
  const next = normalizeTimeline(timeline)
  const hit = clipById(next, clipId)
  if (!hit) throw new Error('找不到片段：' + clipId)
  assertTrackUnlocked(hit.track, '移动片段')
  if (hit.track.role === 'main') throw new Error('主镜头轨请用重排，不要自由拖动')
  const start = Math.max(0, integer(startFrame, 0))
  hit.clip.startFrame = start
  placeOverlayClip(next, hit, options.newTrackId)
  next.durationInFrames = Math.max(next.durationInFrames, clipEnd(hit.clip))
  return next
}

export function updateClipAt(timeline, clipId, patch = {}, options = {}) {
  const next = normalizeTimeline(timeline)
  const hit = clipById(next, clipId)
  if (!hit) throw new Error('找不到片段：' + clipId)
  assertTrackUnlocked(hit.track, '修改片段')
  if (hit.track.role === 'main' && patch.startFrame !== undefined) {
    throw new Error('主镜头轨请用重排改变起点；可以直接改片段长度，后续片段会自动顺延')
  }
  const source = sourceOf(next, hit.clip.shotId)
  const originalDuration = hit.clip.durationFrames
  if (patch.speed !== undefined) {
    if (recipeOfSource(source) !== 'video' || ![0.5, 1, 1.5, 2, 3, 4].includes(patch.speed)) throw new Error('不支持的素材类型或视频倍速')
    const span = hit.clip.durationFrames * (hit.clip.speed || 1)
    hit.clip.speed = patch.speed
    patch = { ...patch, durationFrames: patch.durationFrames ?? Math.ceil(span / patch.speed) }
  }
  if (patch.opacity !== undefined) hit.clip.opacity = Math.min(1, Math.max(0, Number(patch.opacity)))
  if (patch.inOffset !== undefined) {
    hit.clip.inOffset = clipInPoint(source, patch.inOffset, hit.clip.inOffset)
    if (patch.durationFrames === undefined) {
      hit.clip.durationFrames = Math.min(hit.clip.durationFrames, maxClipDurationFor(source, hit.clip.inOffset, hit.clip.speed))
    }
  }
  if (patch.durationFrames !== undefined) {
    const duration = Math.max(VIDEO_MIN_DURATION, integer(patch.durationFrames, hit.clip.durationFrames))
    hit.clip.durationFrames = Math.min(duration, maxClipDurationFor(source, hit.clip.inOffset, hit.clip.speed))
    assignKeyframes(hit.clip, keyframesForRange(hit.clip.keyframes, 0, hit.clip.durationFrames))
    assignElementKeyframes(hit.clip, elementKeyframesForRange(hit.clip.elementKeyframes, 0, hit.clip.durationFrames))
    if (hit.track.role === 'main') {
      if (patch.speed === undefined) rippleMainTail(next, hit.track, hit.clip)
      else {
        // Preserve the gaps around a retimed shot, including an intentional
        // tail. Independent audio, overlays and captions keep their times.
        const delta = hit.clip.durationFrames - originalDuration
        for (const later of hit.track.clips.slice(hit.track.clips.indexOf(hit.clip) + 1)) later.startFrame += delta
        fitContentDuration(next, Math.max(next.durationInFrames + delta, ...(next.scenes || []).map((s) => integer(s.endFrame, 0))))
      }
    }
  }
  if (patch.startFrame !== undefined) {
    const start = Math.max(0, integer(patch.startFrame, hit.clip.startFrame))
    hit.clip.startFrame = start
  }
  if (patch.appearance !== undefined) {
    delete hit.clip.appearance
    Object.assign(hit.clip, normalizeAppearance(patch.appearance))
  }
  if (patch.parameters !== undefined) {
    if (patch.parameters == null) delete hit.clip.parameters
    else if (source.graphic?.preset === 'code' || (source.graphic?.preset === 'html' && source.graphic.assets)) {
      // Patch the two independent sets separately. Each supplied set replaces
      // that set, so {} explicitly resets its overrides to the master values.
      graphicOptions(source.graphic, patch.parameters)
      hit.clip.parameters = { ...hit.clip.parameters, ...structuredClone(patch.parameters) }
    } else hit.clip.parameters = structuredClone(patch.parameters)
  }
  if (patch.transform !== undefined) hit.clip.transform = clipTransformOf({ ...hit.clip.transform, ...patch.transform })
  if (patch.referenceSourceId !== undefined) hit.clip.referenceSourceId = String(patch.referenceSourceId || '')
  if (patch.reference !== undefined) {
    if (patch.reference === null) delete hit.clip.reference
    else hit.clip.reference = structuredClone(patch.reference)
  }
  if (patch.sceneId !== undefined) {
    if (patch.sceneId) hit.clip.sceneId = String(patch.sceneId)
    else delete hit.clip.sceneId
  }
  if (hit.track.role === 'main') {
    hit.track.clips.sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))
    assertMainTrack(hit.track)
  } else placeOverlayClip(next, hit, options.newTrackId)
  next.durationInFrames = Math.max(next.durationInFrames,
    ...next.tracks.flatMap((track) => track.clips.map(clipEnd)))
  return next
}

/** 全量替换一个片段的关键帧；空数组表示清除动画。 */
export function setClipKeyframesAt(timeline, clipId, keyframes) {
  const next = normalizeTimeline(timeline)
  const hit = clipById(next, clipId)
  if (!hit) throw new Error('找不到片段：' + clipId)
  assertTrackUnlocked(hit.track, '修改关键帧')
  const source = sourceOf(next, hit.clip.shotId)
  const rows = normalizeKeyframes(keyframes, keyframeProperties(source.recipeId === 'graphic' ? source.graphic : null))
  checkCodeKeys(source.graphic, rows)
  const outside = rows.find((item) => item.frame > hit.clip.durationFrames)
  if (outside) {
    throw new Error('关键帧 ' + outside.property + '@' + outside.frame + ' 超出片段长度 ' + hit.clip.durationFrames)
  }
  assignKeyframes(hit.clip, rows)
  return next
}

/** 轨道状态只有锁定字段；锁定本身必须始终允许切换，否则轨道无法解锁。 */
export function updateTrackAt(timeline, trackId, patch = {}) {
  const next = normalizeTimeline(timeline)
  const track = next.tracks.find((item) => item.id === trackId)
  if (!track) throw new Error('找不到轨道：' + trackId)
  const keys = Object.keys(patch || {})
  if (!keys.length) throw new Error('轨道 patch 不能为空')
  const unknown = keys.filter((key) => key !== 'locked')
  if (unknown.length) throw new Error('轨道 patch 不支持字段：' + unknown.join('、'))
  if (typeof patch.locked !== 'boolean') throw new Error('轨道 locked 必须是布尔值')
  track.locked = patch.locked
  return next
}

const AUDIO_PATCH_KEYS = new Set(['role', 'from', 'durationInFrames', 'gainDb', 'fadeIn', 'fadeOut', 'trimStart', 'loop', 'duck'])
const AUDIO_ROLES = new Set(['bgm', 'voice', 'sfx'])

/** 按用途内的开始帧排轨，片段结束帧可以直接接下一段。 */
export function audioLanesOf(cues) {
  const lanes = [[]]
  const ends = [0]
  for (const cue of [...cues].sort((a, b) => a.from - b.from)) {
    let index = ends.findIndex((end) => end <= cue.from)
    if (index === -1) {
      index = lanes.length
      lanes.push([])
    }
    lanes[index].push(cue)
    ends[index] = cue.from + cue.durationInFrames
  }
  return lanes
}

/** 新增音轨只登记时间线引用；文件复制由素材导入层完成。 */
export function addAudioCueAt(timeline, input = {}) {
  const next = normalizeTimeline(timeline)
  const file = typeof input.file === 'string' ? input.file.replace(/\\/g, '/') : ''
  if (!file || file.includes('..')) throw new Error('音轨 file 必须是 assets/ 内的相对路径')
  const role = input.role === undefined ? 'sfx' : input.role
  if (!AUDIO_ROLES.has(role)) throw new Error('音轨 role 只能是 bgm、voice 或 sfx')
  const cueId = preferredId(input.cueId) || newClipId('cue')
  if ((next.audio || []).some((cue) => cue.id === cueId)) throw new Error('音轨 id 已存在：' + cueId)
  const from = integer(input.from, 0)
  if (!Number.isFinite(Number(input.from ?? 0)) || from < 0) throw new Error('音轨 from 必须是不小于 0 的整数帧')
  const requestedDuration = input.durationInFrames === undefined
    ? Math.max(1, Math.round(Number(next.fps) || 30))
    : integer(input.durationInFrames, NaN)
  if (!Number.isFinite(Number(requestedDuration)) || requestedDuration < 1) {
    throw new Error('音轨 durationInFrames 必须是正整数')
  }
  const duration = Math.min(requestedDuration, Math.max(1, next.durationInFrames - from))
  const gainDb = input.gainDb === undefined ? (role === 'bgm' ? -10 : 0) : Number(input.gainDb)
  if (!Number.isFinite(gainDb)) throw new Error('音轨 gainDb 必须是数字')
  const fadeIn = integer(input.fadeIn, 0)
  const fadeOut = integer(input.fadeOut, 0)
  if (!Number.isFinite(Number(input.fadeIn ?? 0)) || fadeIn < 0
    || !Number.isFinite(Number(input.fadeOut ?? 0)) || fadeOut < 0) {
    throw new Error('音轨淡入淡出必须是不小于 0 的整数帧')
  }
  const trimStart = Number(input.trimStart ?? 0)
  if (!Number.isFinite(trimStart) || trimStart < 0) throw new Error('音轨 trimStart 必须是不小于 0 的秒数')
  if (input.loop !== undefined && typeof input.loop !== 'boolean') throw new Error('音轨 loop 必须是布尔值')
  if (input.duck !== undefined && typeof input.duck !== 'boolean') throw new Error('音轨 duck 必须是布尔值')
  const cue = {
    id: cueId,
    file,
    role,
    from: Math.min(from, Math.max(0, next.durationInFrames - 1)),
    durationInFrames: duration,
    gainDb: Math.max(-60, Math.min(24, gainDb)),
    fadeIn: Math.min(fadeIn, duration),
    fadeOut: Math.min(fadeOut, duration),
    trimStart,
    loop: input.loop === true,
    duck: role === 'bgm' ? input.duck !== false : false,
  }
  next.audio.push(cue)
  next.audio.sort((a, b) => a.from - b.from)
  return { timeline: next, cue }
}

export function removeAudioCueAt(timeline, cueId) {
  const next = normalizeTimeline(timeline)
  const id = preferredId(cueId)
  const index = (next.audio || []).findIndex((cue) => cue.id === id)
  if (index < 0) throw new Error('找不到音轨：' + id)
  const [cue] = next.audio.splice(index, 1)
  return { timeline: next, cue }
}

/** 音轨编辑也走命令层；位置和时长夹在片长内，避免 UI/宿主各写一套边界。 */
export function updateAudioCue(timeline, cueId, patch = {}) {
  const next = normalizeTimeline(timeline)
  const cue = (next.audio || []).find((item) => item.id === cueId)
  if (!cue) throw new Error('找不到音轨：' + cueId)
  const keys = Object.keys(patch || {})
  if (!keys.length) throw new Error('音轨 patch 不能为空')
  const unknown = keys.filter((key) => !AUDIO_PATCH_KEYS.has(key))
  if (unknown.length) throw new Error('音轨 patch 不支持字段：' + unknown.join('、'))
  if (patch.role !== undefined) {
    if (!AUDIO_ROLES.has(patch.role)) throw new Error('音轨 role 只能是 bgm、voice 或 sfx')
    cue.role = patch.role
  }
  if (patch.from !== undefined) {
    const from = integer(patch.from, NaN)
    if (!Number.isFinite(Number(patch.from)) || from < 0) throw new Error('音轨 from 必须是不小于 0 的整数帧')
    cue.from = Math.min(from, Math.max(0, next.durationInFrames - 1))
  }
  if (patch.durationInFrames !== undefined) {
    const duration = integer(patch.durationInFrames, NaN)
    if (!Number.isFinite(Number(patch.durationInFrames)) || duration < 1) throw new Error('音轨 durationInFrames 必须是正整数')
    cue.durationInFrames = duration
  }
  cue.durationInFrames = Math.max(1, Math.min(
    integer(cue.durationInFrames, Math.max(1, next.fps)),
    Math.max(1, next.durationInFrames - integer(cue.from, 0)),
  ))
  if (patch.gainDb !== undefined) {
    const gain = Number(patch.gainDb)
    if (!Number.isFinite(gain)) throw new Error('音轨 gainDb 必须是数字')
    cue.gainDb = Math.max(-60, Math.min(24, gain))
  }
  for (const key of ['fadeIn', 'fadeOut']) {
    if (patch[key] === undefined) continue
    const frames = integer(patch[key], NaN)
    if (!Number.isFinite(Number(patch[key])) || frames < 0) throw new Error('音轨 ' + key + ' 必须是不小于 0 的整数帧')
    cue[key] = Math.min(frames, cue.durationInFrames)
  }
  if (patch.trimStart !== undefined) {
    const trim = Number(patch.trimStart)
    if (!Number.isFinite(trim) || trim < 0) throw new Error('音轨 trimStart 必须是不小于 0 的秒数')
    cue.trimStart = trim
  }
  if (patch.loop !== undefined) {
    if (typeof patch.loop !== 'boolean') throw new Error('音轨 loop 必须是布尔值')
    cue.loop = patch.loop
  }
  if (patch.duck !== undefined) {
    if (typeof patch.duck !== 'boolean') throw new Error('音轨 duck 必须是布尔值')
    cue.duck = cue.role === 'bgm' ? patch.duck : false
  }
  if (cue.role !== 'bgm') cue.duck = false
  next.audio.sort((a, b) => a.from - b.from)
  return next
}

/** 叠加轨数组顺序就是层级：整轨上移会盖住原上方素材，下移则相反。 */
export function moveOverlayTrackLayer(timeline, trackId, direction) {
  const next = normalizeTimeline(timeline)
  const overlays = next.tracks.filter((track) => track.role === 'overlay')
  const index = overlays.findIndex((track) => track.id === trackId)
  if (index < 0) throw new Error('找不到叠加轨：' + trackId)
  const target = Math.max(0, Math.min(overlays.length - 1, index + (Number(direction) < 0 ? -1 : 1)))
  if (target === index) return next
  const fromTrack = overlays[index], toTrack = overlays[target]
  assertTrackUnlocked(fromTrack, '调整轨道层级')
  assertTrackUnlocked(toTrack, '调整轨道层级')
  const fromIndex = next.tracks.indexOf(fromTrack), toIndex = next.tracks.indexOf(toTrack)
  next.tracks[fromIndex] = toTrack
  next.tracks[toIndex] = fromTrack
  return next
}

/** 主动换掉片段的来源，在源素材可用范围内尽量保留位置、长度、裁入与变换。 */
export function replaceClipSource(timeline, clipId, shotId) {
  const next = normalizeTimeline(timeline)
  const hit = clipById(next, clipId)
  if (!hit) throw new Error('找不到片段：' + clipId)
  assertTrackUnlocked(hit.track, '替换片段素材')
  const source = sourceOf(next, shotId)
  if (!isPlayableSource(source)) throw new Error('目标不是可上轨素材：' + shotId)
  if (hit.clip.shotId !== shotId && (source.recipeId === 'graphic' || sourceOf(next, hit.clip.shotId).recipeId === 'graphic')) {
    delete hit.clip.parameters
    delete hit.clip.elementKeyframes
    const supported = keyframeProperties(source.recipeId === 'graphic' ? source.graphic : null)
    assignKeyframes(hit.clip, hit.clip.keyframes?.filter((row) => supported.includes(row.property)))
  }
  hit.clip.shotId = shotId
  // 最短片段为 2 帧；裁入点再靠后就不够读完新素材，不能只夹到最后一帧。
  if (recipeOfSource(source) !== 'video') {
    delete hit.clip.speed
    hit.clip.inOffset = Math.round(hit.clip.inOffset)
  }
  const maxOffset = isStaticSource(source) ? 0 : Math.max(0, sourceTrimLimit(source) - VIDEO_MIN_DURATION * (hit.clip.speed || 1))
  hit.clip.inOffset = isStaticSource(source) ? 0 : Math.min(Number(hit.clip.inOffset) || 0, maxOffset)
  hit.clip.durationFrames = Math.min(hit.clip.durationFrames, maxClipDurationFor(source, hit.clip.inOffset, hit.clip.speed))
  if (hit.track.role === 'overlay') placeOverlayClip(next, hit)
  return next
}

export function removeClip(timeline, clipId, options = {}) {
  const next = normalizeTimeline(timeline)
  const hit = clipById(next, clipId)
  if (!hit) return next
  assertTrackUnlocked(hit.track, '删除片段')
  if (hit.track.role === 'main' && wantsRipple(options.ripple)) {
    const start = hit.clip.startFrame
    const end = clipEnd(hit.clip)
    assertNoLockedOverlayChanges(next, (clip) => clipEnd(clip) > start, '主轨删除联动')
    hit.track.clips = hit.track.clips.filter((clip) => clip.id !== clipId)
    for (const clip of hit.track.clips) {
      if (clip.startFrame >= end) clip.startFrame -= end - start
    }
    rippleRemoveRange(next, start, end)
    assertMainTrack(hit.track)
  } else {
    for (const track of next.tracks) track.clips = track.clips.filter((clip) => clip.id !== clipId)
  }
  return next
}

/** 把若干片段设成同一持久分组；选择、删除和叠加轨平移会沿用这个 ID。 */
export function groupClips(timeline, clipIds, groupId = '') {
  const next = normalizeTimeline(timeline)
  if (!Array.isArray(clipIds) || clipIds.length < 2) throw new Error('编组至少需要 2 个片段')
  const ids = []
  for (const value of clipIds) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('编组里的片段 ID 必须是非空字符串')
    const id = value.trim()
    if (ids.includes(id)) throw new Error('编组里的片段 ID 不能重复：' + id)
    ids.push(id)
  }
  const hits = ids.map((id) => {
    const hit = clipById(next, id)
    if (!hit) throw new Error('找不到片段：' + id)
    return hit
  })
  for (const hit of hits) assertTrackUnlocked(hit.track, '编组片段')
  const preferred = typeof groupId === 'string' ? groupId.trim() : ''
  if (preferred) {
    for (const track of next.tracks) {
      for (const clip of track.clips) {
        if (clip.groupId === preferred && !ids.includes(clip.id)) {
          throw new Error('分组 ID 已被其他片段使用：' + preferred)
        }
      }
    }
  }
  const actual = preferred || newClipId('group')
  for (const hit of hits) hit.clip.groupId = actual
  pruneClipGroups(next.tracks)
  return next
}

export function ungroupClips(timeline, groupId) {
  const next = normalizeTimeline(timeline)
  const id = typeof groupId === 'string' ? groupId.trim() : ''
  if (!id) throw new Error('缺少分组 ID')
  const members = groupMembersOf(next, id)
  if (!members.length) throw new Error('找不到片段分组：' + id)
  for (const member of members) assertTrackUnlocked(member.track, '解除片段分组')
  for (const member of members) delete member.clip.groupId
  return next
}

/** 叠加轨分组保持相对间距整体平移；主轨是磁吸轨，不在这里自由移动。 */
export function moveGroupAt(timeline, groupId, anchorClipId, startFrame) {
  const next = normalizeTimeline(timeline)
  const id = typeof groupId === 'string' ? groupId.trim() : ''
  if (!id) throw new Error('缺少分组 ID')
  const members = groupMembersOf(next, id)
  if (!members.length) throw new Error('找不到片段分组：' + id)
  for (const member of members) assertTrackUnlocked(member.track, '移动片段分组')
  if (members.some((member) => member.track.role !== 'overlay')) {
    throw new Error('包含主轨片段的分组不能自由移动；请调整主轨顺序或先解组')
  }
  const anchor = members.find((member) => member.clip.id === anchorClipId)
  if (!anchor) throw new Error('分组里找不到锚点片段：' + anchorClipId)
  const target = Math.max(0, integer(startFrame, 0))
  const delta = target - anchor.clip.startFrame
  if (!delta) return next
  const moving = new Set(members.map((member) => member.clip.id))
  const nextStarts = new Map()
  for (const member of members) {
    const start = member.clip.startFrame + delta
    if (start < 0) throw new Error('分组不能移动到时间轴起点之前')
    nextStarts.set(member.clip.id, start)
    for (const other of member.track.clips) {
      if (moving.has(other.id)) continue
      if (start < clipEnd(other) && other.startFrame < start + member.clip.durationFrames) {
        throw new Error('分组移动后会与轨道片段 ' + other.id + ' 重叠')
      }
    }
  }
  for (const member of members) member.clip.startFrame = nextStarts.get(member.clip.id)
  const tracks = new Set(members.map((member) => member.track))
  for (const track of tracks) sortOverlayClips(track)
  next.durationInFrames = Math.max(next.durationInFrames,
    ...next.tracks.flatMap((track) => track.clips.map(clipEnd)))
  return next
}

export function removeGroup(timeline, groupId, options = {}) {
  const next = normalizeTimeline(timeline)
  const id = typeof groupId === 'string' ? groupId.trim() : ''
  if (!id) throw new Error('缺少分组 ID')
  const members = groupMembersOf(next, id)
  if (!members.length) throw new Error('找不到片段分组：' + id)
  for (const member of members) assertTrackUnlocked(member.track, '删除片段分组')
  const ids = new Set(members.map((member) => member.clip.id))
  const ranges = members
    .filter((member) => member.track.role === 'main')
    .map((member) => [member.clip.startFrame, clipEnd(member.clip)])
  if (wantsRipple(options.ripple)) {
    for (const [start] of ranges) {
      assertNoLockedOverlayChanges(next, (clip) => clipEnd(clip) > start, '分组删除联动')
    }
  }
  for (const track of next.tracks) track.clips = track.clips.filter((clip) => !ids.has(clip.id))
  if (wantsRipple(options.ripple) && ranges.length) {
    const main = next.tracks[0]
    ranges.sort((a, b) => b[0] - a[0])
    for (const [start, end] of ranges) {
      const delta = end - start
      for (const clip of main.clips) if (clip.startFrame >= end) clip.startFrame -= delta
      rippleRemoveRange(next, start, end)
      assertMainTrack(main)
    }
  }
  pruneClipGroups(next.tracks)
  return next
}

/** 素材来源的占用情况：直接上轨、镜头/动效参考，以及其它来源对它的引用。 */
export function sourceUsageOf(timeline, sourceId) {
  const next = normalizeTimeline(timeline)
  const clips = []
  const references = []
  for (const track of next.tracks) {
    for (const clip of track.clips) {
      if (clip.shotId === sourceId) clips.push({ trackId: track.id, clipId: clip.id })
      else if (clip.referenceSourceId === sourceId || clip.reference?.sourceId === sourceId) {
        references.push({ trackId: track.id, clipId: clip.id })
      }
    }
  }
  const sourceReferences = next.shots
    .filter((source) => source.id !== sourceId && Array.isArray(source.referenceIds) && source.referenceIds.includes(sourceId))
    .map((source) => source.id)
  return { clips, references, sourceReferences }
}

/**
 * 从工程素材列表移除一条来源。
 * 被片段或参考占用时拒绝删除，避免留下无法预览/导出的断引用。
 */
export function removeSource(timeline, sourceId) {
  const next = normalizeTimeline(timeline)
  const index = next.shots.findIndex((source) => source.id === sourceId)
  if (index < 0) throw new Error('找不到剪辑素材：' + sourceId)
  if (next.shots.some((s) => s.recipeId === 'sequence' && s.sequence.tracks.some((track) =>
    track.clips.some((c) => c.shotId === sourceId || c.referenceSourceId === sourceId)))) throw new Error('子序列仍在使用该素材')
  const usage = sourceUsageOf(next, sourceId)
  if (usage.clips.length) {
    throw new Error('素材仍在时间轴中使用（' + usage.clips.length + ' 个片段）。先删除或替换这些片段，再删除素材。')
  }
  if (usage.references.length) {
    throw new Error('素材仍是 ' + usage.references.length + ' 个镜头的动效参考。先更换参考，再删除素材。')
  }
  if (usage.sourceReferences.length) {
    throw new Error('其它素材仍引用这条来源。先移除引用，再删除素材。')
  }
  const [removed] = next.shots.splice(index, 1)
  return { timeline: next, removed }
}

/**
 * 清掉撤销/重做快照里对已删除素材的引用。
 * 删除只允许发生在当前时间轴不再引用该素材时，但旧快照仍可能保留片段；
 * 直接回滚这些快照会带回来源缺失的片段，所以在删除成功后先剪掉它们。
 */
export function removeSourceLinks(timeline, sourceId) {
  if (!timeline || typeof timeline !== 'object' || Array.isArray(timeline)) return timeline
  const next = structuredClone(timeline)
  next.shots = (Array.isArray(next.shots) ? next.shots : []).filter((source) => source?.id !== sourceId)
  for (const source of next.shots) {
    if (!Array.isArray(source.referenceIds) || !source.referenceIds.includes(sourceId)) continue
    const referenceIds = source.referenceIds.filter((id) => id !== sourceId)
    if (referenceIds.length) source.referenceIds = referenceIds
    else delete source.referenceIds
  }
  for (const track of Array.isArray(next.tracks) ? next.tracks : []) {
    if (!Array.isArray(track?.clips)) continue
    track.clips = track.clips
      .filter((clip) => clip.shotId !== sourceId)
      .map((clip) => {
        const referenceSource = clip.referenceSourceId === sourceId
        const reference = clip.reference?.sourceId === sourceId
        if (!referenceSource && !reference) return clip
        const cleaned = { ...clip }
        if (referenceSource) delete cleaned.referenceSourceId
        if (reference) delete cleaned.reference
        return cleaned
      })
  }
  return normalizeTimeline(next)
}

/** 主镜头轨重排时的目标下标：按片段中线判断。 */
export function mainReorderIndex(timeline, xFrame, excludeId) {
  const clips = mainClipsOf(timeline).filter((clip) => clip.id !== excludeId)
  let index = 0
  for (const clip of clips) {
    const middle = clip.startFrame + clip.durationFrames / 2
    if (xFrame >= middle) index += 1
  }
  return index
}

/** 交互吸附候选：时间轴首尾、片段边界、音频/字幕边界和当前播放头。 */
export function snapTargetsOf(timeline, options = {}) {
  const normalized = normalizeTimeline(timeline)
  const excludeClipId = preferredId(options.excludeClipId)
  const excludedClips = new Set([excludeClipId, ...(Array.isArray(options.excludeClipIds) ? options.excludeClipIds : [])]
    .map(preferredId).filter(Boolean))
  const excludeCueId = preferredId(options.excludeCueId)
  const excludeSubtitleId = preferredId(options.excludeSubtitleId)
  const targets = new Set([0, normalized.durationInFrames])
  if (Number.isFinite(Number(options.playhead))) targets.add(integer(options.playhead, 0))
  for (const track of normalized.tracks) {
    for (const clip of track.clips) {
      if (excludedClips.has(clip.id)) continue
      targets.add(clip.startFrame)
      targets.add(clipEnd(clip))
    }
  }
  for (const cue of normalized.audio || []) {
    if (cue.id === excludeCueId) continue
    targets.add(integer(cue.from, 0))
    targets.add(integer(cue.from, 0) + Math.max(1, integer(cue.durationInFrames, 1)))
  }
  for (const row of normalized.subtitles || []) {
    if (row.id === excludeSubtitleId) continue
    targets.add(integer(row.startFrame, 0))
    targets.add(integer(row.endFrame, 0))
  }
  for (const row of normalized.placeholders || []) {
    targets.add(row.startFrame)
    targets.add(row.endFrame)
  }
  return [...targets].filter((frame) => Number.isFinite(frame) && frame >= 0).sort((a, b) => a - b)
}

/** 编辑吸附只改交互落点；命令层最终仍写整数帧。 */
export function snapFrameToTargets(frame, targets, toleranceFrames = 4) {
  const raw = integer(frame, 0)
  const tolerance = Math.max(0, integer(toleranceFrames, 4))
  let best = null
  for (const value of targets || []) {
    const target = integer(value, NaN)
    if (!Number.isFinite(target)) continue
    const distance = Math.abs(target - raw)
    if (distance > tolerance) continue
    if (!best || distance < best.distance || (distance === best.distance && target < best.target)) {
      best = { frame: target, target, distance, snapped: true }
    }
  }
  return best || { frame: raw, target: null, distance: Infinity, snapped: false }
}

/** 拖动整段时同时允许首端和尾端吸附，取距离更近的一端。 */
export function snapClipStart(startFrame, durationFrames, targets, toleranceFrames = 4) {
  const start = integer(startFrame, 0)
  const duration = Math.max(1, integer(durationFrames, 1))
  const head = snapFrameToTargets(start, targets, toleranceFrames)
  const tail = snapFrameToTargets(start + duration, targets, toleranceFrames)
  const tailStart = tail.snapped ? tail.target - duration : start
  if (!head.snapped && !tail.snapped) return { frame: start, target: null, edge: '', distance: Infinity, snapped: false }
  if (head.snapped && (!tail.snapped || head.distance <= tail.distance)) {
    return { ...head, frame: head.target, edge: 'start' }
  }
  return { ...tail, frame: Math.max(0, tailStart), edge: 'end' }
}

/** 去掉派生字段，得到可安全回传/写盘的时间轴。 */
export function serializeTimeline(timeline) {
  const next = normalizeTimeline(timeline)
  delete next.revision
  if (next.sync && typeof next.sync === 'object') {
    next.sync = structuredClone(next.sync)
    delete next.sync.resolved
  }
  return next
}

export function validateTimeline(timeline) {
  try { return validateNormalizedTimeline(normalizeTimeline(timeline)).errors.map((item) => item.message) }
  catch (error) { return [error.message || String(error)] }
}

export function validateNormalizedTimeline(normalized) {
  const errors = []
  const clipIds = new Set()
  let cursor = -1
  for (const track of normalized.tracks) {
    for (const clip of track.clips) {
      if (clipIds.has(clip.id)) errors.push({ code: 'duplicate_clip', message: '片段 id 重复：' + clip.id })
      clipIds.add(clip.id)
      if (track === normalized.tracks[0]) {
        if (clip.startFrame < cursor) errors.push({ code: 'timeline', message: '主镜头轨片段重叠：' + clip.id })
        cursor = clip.startFrame + clip.durationFrames
      }
    }
  }
  return { errors, clipIds }
}

/** 给工作台/预览用的场景来源清单（去重）。 */
export function uniqueSources(timeline) {
  const normalized = normalizeTimeline(timeline)
  const seen = new Map()
  for (const shot of normalized.shots) {
    if (!seen.has(shot.id)) seen.set(shot.id, shot)
  }
  return [...seen.values()]
}

/**
 * 工作台收到的卡点绑定回执 → UI 使用的索引。
 * cuts 必须是 Map（时间轴的边界判断按帧号查），不能把整个回执再包一层。
 */
export function cueBindingsOf(bindings) {
  const cuts = new Map()
  for (const item of bindings?.cuts || []) cuts.set(integer(item?.frame, 0), item)
  return {
    cuts,
    sfx: new Set(bindings?.sfxCueIds || []),
    musicCueId: typeof bindings?.musicCueId === 'string' ? bindings.musicCueId : '',
  }
}

/**
 * 离线预览与正式渲染共用的镜头实例清单。
 * 字段必须和 buildComposition() 对齐：入口组件按同一份 plan 排版，预览才不是另一条片子。
 */
export function compileTimeline(timeline, { fontFaces = [], legacyTheme, decorate = () => ({}) } = {}) {
  const styles = resolveTimelineStyles(timeline, legacyTheme)
  const sources = new Map(timeline.shots.map((shot) => [shot.id, shot]))
  const shots = []
  for (const [layer, track] of timeline.tracks.entries()) {
    for (const clip of track.clips) {
      const source = sources.get(clip.shotId)
      if (!source) throw new Error('片段引用了不存在的场景来源：' + clip.shotId)
      const recipeId = recipeOfSource(source)
      const effective = recipeId === 'graphic' ? graphicOptions(source.graphic, clip.parameters) : null
      const fields = recipeId === 'sequence'
        ? { childPlan: compileTimeline(sequenceTimeline(timeline, source), { fontFaces, legacyTheme, decorate }) }
        : effective ? { graphic: effective,
          ...(graphicImages(effective) && { codeAssets: codeAssetFiles({ assets: graphicImages(effective) }, sources) }) }
        : decorate(source, recipeId)
      shots.push({
        ...fields,
        id: clip.id,
        clipId: clip.id,
        sourceId: source.id,
        file: source.file,
        ...(recipeId === 'scene' ? { sceneFile: source.file, sceneImages: Object.fromEntries((source.referenceIds || [])
          .map((id) => sources.get(id)).filter((item) => item?.recipeId === 'image' && /\.(?:png|jpe?g|webp)$/i.test(item.file))
          .map((item) => [item.id, item.file])) } : { assetFile: source.file }),
        recipeId,
        startFrame: clip.startFrame,
        durationFrames: clip.durationFrames,
        sourceDurationFrames: sourceDurationOf(source),
        // 场景自己看到的长度：右裁时保留原始收尾动画；拉长时按新长度重算。
        sceneDurationFrames: Math.max(sourceDurationOf(source), clip.inOffset + clip.durationFrames),
        inOffset: clip.inOffset,
        ...(clip.speed ? { speed: clip.speed } : {}),
        opacity: track.kind === 'video' ? clip.opacity ?? 1 : 1,
        transform: clipTransformOf(clip.transform),
        ...(clip.appearance ? { appearance: clip.appearance } : {}),
        ...(clip.parameters ? { parameters: clip.parameters } : {}),
        ...(Array.isArray(clip.keyframes) && clip.keyframes.length ? { keyframes: clip.keyframes } : {}),
        ...(clip.elementKeyframes && Object.keys(clip.elementKeyframes).length
          ? { elementKeyframes: structuredClone(clip.elementKeyframes) }
          : {}),
        ...(Array.isArray(source.elements) && source.elements.length ? { elements: structuredClone(source.elements) } : {}),
        ...(clip.sceneId ? { sceneId: clip.sceneId } : {}),
        ...styles.clip(clip),
        ...(clip.referenceSourceId ? { referenceSourceId: clip.referenceSourceId } : {}),
        ...(clip.reference ? { reference: clip.reference } : {}),
        trackId: track.id,
        trackRole: track.role,
        layer,
        referenceIds: Array.isArray(source.referenceIds) ? source.referenceIds : [],
        anchors: source.anchors || {},
        ...(source.generator ? { generator: source.generator } : {}),
        ...(source.cardId ? { cardId: source.cardId } : {}),
        ...(source.motionCards ? { motionCards: source.motionCards } : {}),
      })
    }
  }
  return {
    version: timeline.version,
    width: timeline.width,
    height: timeline.height,
    fps: timeline.fps,
    bundledFonts: false,
    fontFaces,
    durationFrames: timeline.durationInFrames,
    shots,
    tracks: timeline.tracks.map((track) => ({ id: track.id, name: track.name, kind: track.kind, role: track.role, clips: track.clips.length })),
    audio: readTrack(timeline),
    subtitles: timeline.subtitles || [],
    scenes: timeline.scenes || [],
    transitions: transitionRowsOf(timeline).filter((row) => !row.problem),
    narration: timeline.narration || null,
    ...(timeline.render ? { render: timeline.render } : {}),
  }
}

export function workbenchPlanOf(timeline, fontFaces = [], legacyTheme) {
  const plan = compileTimeline(normalizeTimeline(timeline), {
    fontFaces, legacyTheme,
    decorate: (source) => ({ ...source, sceneFile: source.file, preview: true }),
  })
  return { render: {}, ...plan }
}
