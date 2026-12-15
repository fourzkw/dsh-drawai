// Host-only checks for decisions that survive model, window and session changes.
// No source-code keyword matching: a required media file is bound to its bytes.
import { createHash } from 'node:crypto'
import { closeSync, lstatSync, openSync, readSync, readdirSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { stableStringify } from './timeline.js'
import { webSceneContents } from './web-scene.js'
import { graphicOptions } from './graphics.js'
import { audibleInterval, clipInterval, creativeModes, creativePolicyOf, overlaps, recommendCreative, referenceModes, scheduledVisuals } from './creative-policy.js'

export const decisionHash = (value) => createHash('sha256').update(stableStringify(value)).digest('hex')
const digests = new Map()
const conflict = (message) => Object.assign(new Error(message), { code: 'creative_lock' })

function fileHash(base, name) {
  if (!name || typeof name !== 'string' || isAbsolute(name) || /(^|[\\/])\.\.([\\/]|$)|[:\0]/.test(name)) throw new Error('素材路径无效')
  const path = resolve(base, name)
  const local = relative(base, path)
  if (!local || local.startsWith('..' + sep) || isAbsolute(local)) throw new Error('素材不在工程中')
  let cursor = base, stat
  for (const part of ['', ...local.split(sep)]) {
    cursor = join(cursor, part)
    stat = lstatSync(cursor, { throwIfNoEntry: false })
    if (!stat || stat.isSymbolicLink()) throw new Error('缺少素材或路径不受支持 ' + name)
  }
  if (!stat.isFile()) throw new Error('素材必须是文件 ' + name)
  const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
  if (stat.size > 1024 * 1024 && digests.get(path)?.stamp === stamp) return digests.get(path).hash
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(Math.min(stat.size || 1, 1024 * 1024))
  const fd = openSync(path, 'r')
  try {
    let n
    while ((n = readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, n))
  } finally { closeSync(fd) }
  const digest = hash.digest('hex')
  if (stat.size > 1024 * 1024) {
    if (digests.size >= 512) digests.delete(digests.keys().next().value)
    digests.set(path, { stamp, hash: digest })
  }
  return digest
}

// Scene imports can refer to shared components. Include the editable source
// tree conservatively, without touching output folders, history or packages.
function componentTree(dir, folder = '', depth = 0) {
  if (depth > 16) throw new Error('组件层级过深')
  const out = []
  for (const row of readdirSync(join(dir, folder), { withFileTypes: true })) {
    const name = join(folder, row.name)
    if (row.name.startsWith('.') || row.name === 'node_modules') continue
    if (row.isSymbolicLink()) throw new Error('场景引用了不支持的链接')
    if (row.isDirectory() && (folder || row.name === 'components')) out.push(...componentTree(dir, name, depth + 1))
    if (row.isFile() && /\.(?:tsx?|jsx?|css|mjs|glsl|wgsl)$/i.test(row.name) && (folder || !row.name.startsWith('scene-')) &&
        !/\.gen\./.test(row.name)) out.push([name, fileHash(dir, name)])
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]))
}

export function sourceIdentity(dir, source) {
  if (!source) throw new Error('找不到所需素材')
  if (source.recipeId === 'scene') return { file: fileHash(dir, source.file), components: componentTree(dir) }
  if (['image', 'video'].includes(source.recipeId)) return { file: fileHash(dir, join('assets', source.file)) }
  if (source.graphic?.model === 'glb') return { glb: decisionHash(source.graphic.glb) }
  if (source.recipeId === 'graphic') return { graphic: decisionHash(source.graphic) }
  throw new Error('请指定可直接渲染的素材 ' + source.id)
}

function audioState(dir, cue) {
  return [cue, fileHash(dir, join('assets', cue.file))]
}

export function rangeState(dir, timeline, range) {
  const { width, height, fps, tracks, shots, transitions = [], audio = [], subtitles = [], scenes = [] } = timeline
  const ids = new Set(), used = new Set(), sceneIds = new Set()
  const sourceMap = new Map(shots.map((s) => [s.id, s]))
  function include(sourceId) {
    if (used.has(sourceId)) return
    used.add(sourceId)
    const source = sourceMap.get(sourceId)
    if (!source) throw new Error('缺少镜头源 ' + sourceId)
    for (const row of source.sequence?.tracks || []) for (const clip of row.clips) include(clip.shotId)
    if (source.graphic?.preset === 'code') for (const id of Object.values(source.graphic.program.assets)) include(id)
  }
  const rows = tracks.flatMap((track) => {
    const clips = track.clips.filter((clip) => overlaps(clipInterval(clip), range))
    for (const clip of clips) {
      ids.add(clip.id)
      include(clip.shotId)
      if (clip.sceneId) sceneIds.add(clip.sceneId)
    }
    return clips.length ? [{ id: track.id, role: track.role, clips }] : []
  })
  const cuts = transitions.filter((t) => ids.has(t.fromClipId) || ids.has(t.toClipId))
  const neighbors = new Set(cuts.flatMap((t) => [t.fromClipId, t.toClipId]))
  const adjacent = tracks.flatMap((row) => row.clips.filter((v) => !ids.has(v.id) && neighbors.has(v.id)))
  for (const clip of adjacent) include(clip.shotId)
  const sources = [...used].sort().map((id) => {
    const source = sourceMap.get(id)
    return source.recipeId === 'sequence' ? [source] : [source, sourceIdentity(dir, source)]
  })
  return { range, width, height, fps, style: timeline.style, theme: timeline.theme, rows, sources, adjacent, cuts,
    scenes: scenes.filter((s) => sceneIds.has(s.id)), subtitles: subtitles.filter((v) => overlaps(v, range)),
    audio: audio.filter((v) => overlaps(audibleInterval(v, timeline.durationInFrames), range)).map((v) => audioState(dir, v)) }
}

function lockState(dir, timeline, kind, id) {
  if (kind === 'clip') {
    const clip = timeline.tracks.flatMap((v) => v.clips).find((v) => v.id === id)
    if (clip) return rangeState(dir, timeline, clipInterval(clip))
  } else if (kind === 'audio') {
    const cue = timeline.audio?.find((v) => v.id === id)
    if (cue) return { fps: timeline.fps, range: audibleInterval(cue, timeline.durationInFrames), cue: audioState(dir, cue) }
  } else if (kind === 'subtitle') {
    const row = timeline.subtitles?.find((v) => v.id === id)
    if (row) return { fps: timeline.fps, row, range: { startFrame: row.startFrame, endFrame: row.endFrame } }
  }
  throw new Error('找不到可锁定的对象 ' + id)
}

function list(value, name, max = 50) {
  if (!Array.isArray(value) || value.length > max) throw new Error(name + ' 必须是至多 ' + max + ' 项的数组')
  return value
}
function string(value, name, max = 4000) {
  if (typeof value !== 'string' || value.length > max) throw new Error(name + ' 必须是最多 ' + max + ' 字的文本')
  return value.trim()
}
function ids(values, label) {
  return [...new Set(list(values, label).map((v) => string(v, label, 500)).filter(Boolean))]
}
function rejectUnknown(data, allowed, label) {
  if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error(label + ' 需要对象')
  for (const key of Object.keys(data)) if (!allowed.includes(key)) throw new Error(label + ' 不支持字段 ' + key)
}
function choice(data, value) {
  if (typeof value !== 'string' || !Object.hasOwn(data, value)) throw new Error('未知创作偏好 ' + value)
  return value
}

function changeRequirements(dir, timeline, current, patch, desktop) {
  rejectUnknown(patch, ['durationFrames', 'texts', 'audioRoles', 'assetIds', 'threeD', 'minLayers'], '交付要求')
  const next = { ...current }
  for (const key of ['durationFrames', 'minLayers']) {
    if (!Object.hasOwn(patch, key)) continue
    const value = patch[key]
    if (value === null && desktop) { delete next[key]; continue }
    if (!Number.isSafeInteger(value) || value < 1 || (key === 'minLayers' && value > 32)) throw new Error(key + ' 必须为正整数')
    if (!desktop && next[key] && (key === 'durationFrames' ? value !== next[key] : value < next[key])) throw conflict('请在工作台修改已确认的交付要求')
    next[key] = value
  }
  if (Object.hasOwn(patch, 'threeD')) {
    if (typeof patch.threeD !== 'boolean') throw new Error('threeD 需要布尔值')
    if (current.threeD && !patch.threeD && !desktop) throw conflict('请在工作台更改三维要求')
    next.threeD = patch.threeD
  }
  for (const key of ['texts', 'audioRoles', 'assetIds']) {
    if (!Object.hasOwn(patch, key)) continue
    const values = ids(patch[key], key)
    const previous = key === 'assetIds' ? (current.assets || []).map((v) => v.id) : current[key] || []
    if (!desktop && previous.some((v) => !values.includes(v))) throw conflict('请在工作台移除已指定的内容')
    if (key === 'audioRoles' && values.some((v) => !['voice', 'bgm', 'sfx'].includes(v))) throw new Error('音轨角色应为 voice、bgm 或 sfx')
    if (key === 'assetIds') {
      next.assets = values.map((id) => current.assets?.find((v) => v.id === id) ||
        { id, hash: decisionHash(sourceIdentity(dir, timeline.shots.find((s) => s.id === id))) })
    } else next[key] = values
  }
  return next
}

export function reviseCreative(dir, timeline, patch, { desktop = false } = {}) {
  rejectUnknown(patch, ['direction', 'avoid', 'mode', 'reference', 'clips', 'requirements', 'lock', 'unlock'], '创作设置')
  const next = structuredClone(creativePolicyOf(timeline))
  for (const field of ['mode', 'reference']) {
    if (!Object.hasOwn(patch, field)) continue
    if (!desktop && next[field] !== patch[field] && ((field === 'reference' && next.reference === 'strict') ||
      (field === 'mode' && next.mode !== 'auto'))) throw conflict('已有明确偏好，请在工作台调整')
    next[field] = choice(field === 'mode' ? creativeModes : referenceModes, patch[field])
  }
  for (const key of ['direction', 'avoid']) if (Object.hasOwn(patch, key)) next[key] = string(patch[key], key)
  if (patch.clips !== undefined) {
    const clips = timeline.tracks.flatMap((v) => v.clips)
    for (const input of list(patch.clips, 'clips', 200)) {
      rejectUnknown(input, ['clipId', 'mode', 'direction'], '镜头偏好')
      const clipId = string(input.clipId, 'clipId', 250)
      if (!clips.some((v) => v.id === clipId)) throw new Error('镜头不存在 ' + clipId)
      const current = next.clips.find((v) => v.clipId === clipId)
      if (!desktop && current && input.mode && input.mode !== current.mode) throw conflict('请在工作台修改已有镜头偏好')
      next.clips = next.clips.filter((v) => v.clipId !== clipId)
      if (input.mode !== 'inherit') next.clips.push({ clipId, mode: choice(creativeModes, input.mode || current?.mode || 'auto'),
        direction: string(input.direction ?? current?.direction ?? '', '镜头方向', 1000) })
    }
  }
  if (patch.requirements !== undefined) next.requirements = changeRequirements(dir, timeline, next.requirements, patch.requirements, desktop)
  if (patch.unlock !== undefined) {
    if (!desktop) throw conflict('只有工作台可以解除已确认的锁定')
    for (const { kind, id } of list(patch.unlock, 'unlock')) {
      next.locks = next.locks.filter((v) => v.id !== id || v.kind !== kind)
    }
  }
  for (const { kind, id } of list(patch.lock ?? [], 'lock')) {
    if (next.locks.some((v) => v.kind === kind && v.id === id)) continue
    const state = lockState(dir, timeline, kind, id)
    next.locks.push({ kind, id, hash: decisionHash(state), range: state.range })
  }
  if (next.locks.length > 200) throw new Error('最多支持 200 项锁定')
  return { ...timeline, creative: next }
}

function lockIssues(dir, timeline, locks) {
  const issues = []
  for (const lock of locks) {
    let changed = true, reason = ''
    try { changed = decisionHash(lockState(dir, timeline, lock.kind, lock.id)) !== lock.hash }
    catch (error) { reason = '，' + error.message }
    if (changed) issues.push({ code: 'creative_lock', objectType: lock.kind, objectId: lock.id, range: lock.range,
      message: '已锁定的' + ({ clip: '画面段', audio: '音轨', subtitle: '字幕' }[lock.kind] || '内容') + ' ' + lock.id + ' 会发生变化' + reason })
  }
  return issues
}

export function guardCreativeCommit(dir, previous, next, allowed) {
  if (!previous) return
  if (!allowed && stableStringify(previous.creative) !== stableStringify(next.creative)) {
    throw conflict('创作要求已变化，请先刷新。只能通过创作设置修改要求')
  }
  const policy = creativePolicyOf(next)
  if (!policy.locks.length) return
  const issues = lockIssues(dir, next, policy.locks)
  if (issues.length) throw conflict(issues[0].message + '。保留原稿或在工作台明确解锁')
}

function requiredContent(timeline, dir, requirements) {
  const failures = []
  const fail = (code, message, objectId) => failures.push({ code, message, objectId, objectType: 'timeline' })
  if (requirements.durationFrames && timeline.durationInFrames !== requirements.durationFrames) {
    fail('required_duration', '要求 ' + requirements.durationFrames + ' 帧，当前为 ' + timeline.durationInFrames + ' 帧')
  }
  const visuals = scheduledVisuals(timeline)
  const graphics = visuals.filter((v) => v.source.recipeId === 'graphic')
    .map(({ source, clip }) => graphicOptions(source.graphic, clip.parameters))
  if (requirements.threeD && !graphics.some((v) => v.preset === 'three')) {
    fail('required_3d', '要求可验证的三维层。请将 Three.js 图层或 GLB 模型放入实际播放区间，源码中的文字无法验证三维效果')
  }
  if (requirements.minLayers) {
    const events = visuals.flatMap(({ range }) => [[range.startFrame, 1], [range.endFrame, -1]])
      .sort(([a, x], [b, y]) => a - b || x - y)
    let peak = 0, active = 0
    for (const [, change] of events) { active += change; peak = Math.max(peak, active) }
    if (peak < requirements.minLayers) fail('required_layers', '要求至少 ' + requirements.minLayers + ' 个可独立编辑的同步画面层，当前最多 ' + peak + ' 个')
  }
  const texts = new Set((timeline.subtitles || [])
    .filter((v) => v.startFrame < timeline.durationInFrames && v.endFrame > v.startFrame)
    .map((v) => v.text))
  for (const g of graphics) {
    if (['title', 'lowerThird', 'bars', 'counter', 'orbit'].includes(g.preset)) texts.add(g.title)
    if (['title', 'lowerThird', 'counter', 'orbit'].includes(g.preset)) texts.add(g.subtitle)
    if (g.preset === 'html') {
      const { fields } = webSceneContents(g.scene)
      for (const key of ['title', 'subtitle']) if (Object.hasOwn(fields, key)) texts.add(g[key])
      for (const text of Object.values(g.texts || {})) texts.add(text)
    }
  }
  for (const text of requirements.texts || []) {
    if (!texts.has(text)) fail('required_text', '缺少指定的可核对文案「' + text + '」。请保留完整字幕或可编辑文字层')
  }
  for (const role of requirements.audioRoles || []) {
    const available = (timeline.audio || []).some((cue) => {
      if (cue.role !== role || cue.from >= timeline.durationInFrames || cue.gainDb <= -96 || cue.muted) return false
      try { return !!audioState(dir, cue) } catch { return false }
    })
    if (!available) fail('required_audio', '缺少可播放区间内的指定音轨 ' + role)
  }
  for (const expected of requirements.assets || []) {
    const rows = visuals.filter((v) => v.source.id === expected.id)
    try {
      if (rows.length && decisionHash(sourceIdentity(dir, rows[0].source)) === expected.hash) continue
    } catch {}
    fail('required_asset', '指定原件 ' + expected.id + ' 未上轨、不可读取或已被替换', expected.id)
  }
  return failures
}

export function inspectCreativeDelivery(dir, timeline) {
  const policy = creativePolicyOf(timeline)
  const issues = lockIssues(dir, timeline, policy.locks)
  if (Object.keys(policy.requirements).length) issues.push(...requiredContent(timeline, dir, policy.requirements))
  return issues.map((item) => ({ ...item, severity: 'error', detector: 'creative', confidence: 1,
    recommendation: '核对工程的创作要求，修复该项或由用户在工作台调整。仍可单独预览和试制。' }))
}

export function assertCreativeDelivery(dir, timeline) {
  const issues = inspectCreativeDelivery(dir, timeline)
  if (issues.length) throw Object.assign(new Error('交付要求尚未满足。' + issues.map((v) => v.message).join('。') +
    '。可以先试制一段，完整导出前请核对。'), { code: 'creative_delivery', issues })
}

export function creativeOverview(dir, timeline, capabilities, clipId) {
  const policy = creativePolicyOf(timeline)
  if (clipId && !timeline.tracks.some((v) => v.clips.some((c) => c.id === clipId))) throw new Error('找不到镜头 ' + clipId)
  return { policy, legacy: !timeline.creative, suggestion: recommendCreative(timeline, capabilities, clipId),
    issues: inspectCreativeDelivery(dir, timeline), checks: '结构检查只核对排期、素材和可编辑数据。请用实际帧与声音复核可见性、听感和美术方向。' }
}
