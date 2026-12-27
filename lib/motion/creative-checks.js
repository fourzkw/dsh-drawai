// Host checks only authored values, registered dependencies and actual pixels.
// A matching reference digest or scheduled layer says nothing about occlusion.
import { join } from 'node:path'
import { graphicOptions, animationElements, graphicImages } from './graphics.js'
import { keyframeProperties, keyframeValueAt, THREE_KEYS } from './keyframes.js'
import { resolveTimelineStyles, styleFontFamilies } from './style-resolver.js'
import { webSceneContents } from './web-scene.js'
import { creativePolicyOf, scheduledVisuals, clipInterval } from './creative-policy.js'
import { decisionHash, fileHash } from './creative-identity.js'
import { identityOf, checkDimensions } from './creative-brief.js'

export function graphicTexts(g) {
  const result = []
  if (!g) return result
  if (['title', 'lowerThird', 'bars', 'counter', 'orbit'].includes(g.preset)) result.push(g.title)
  if (['title', 'lowerThird', 'counter', 'orbit'].includes(g.preset)) result.push(g.subtitle)
  if (g.preset === 'html') {
    const { fields } = webSceneContents(g.scene)
    for (const key of ['title', 'subtitle']) if (Object.hasOwn(fields, key)) result.push(g[key])
    result.push(...Object.values(g.texts || {}))
  }
  return result.filter(Boolean)
}

const contains = (v, f) => v && f >= v.startFrame && f < v.endFrame
function totalFrames(ranges) {
  let n = 0, end = 0
  for (const range of ranges.sort((a, b) => a.startFrame - b.startFrame)) {
    n += Math.max(0, range.endFrame - Math.max(end, range.startFrame))
    end = Math.max(end, range.endFrame)
  }
  return n
}

function peak(ranges) {
  const events = ranges.flatMap((r) => [[r.startFrame, 1], [r.endFrame, -1]])
  events.sort(([a, x], [b, y]) => a - b || x - y)
  let count = 0, maximum = 0
  for (const [, change] of events) { count += change; maximum = Math.max(maximum, count) }
  return maximum
}

export function measureColor({ width, height, data }, rule) {
  const [x, y, w, h] = rule.area
  const [red, green, blue] = [1, 3, 5].map((i) => parseInt(rule.color.slice(i, i + 2), 16))
  const x0 = Math.floor(x * width), y0 = Math.floor(y * height)
  const x1 = Math.min(width, Math.ceil((x + w) * width)), y1 = Math.min(height, Math.ceil((y + h) * height))
  const tolerance = rule.tolerance ?? 16
  let found = 0
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
    const k = 4 * (j * width + i)
    if (data[k + 3] > 0 && Math.abs(data[k] - red) <= tolerance &&
      Math.abs(data[k + 1] - green) <= tolerance && Math.abs(data[k + 2] - blue) <= tolerance) found++
  }
  const pixels = (x1 - x0) * (y1 - y0)
  const coverage = found / pixels
  return { coverage, pixels, tolerance, pass: coverage >= rule.min && coverage <= rule.max }
}

function templateCheck(rule, source, sources, pin) {
  const master = sources.get(rule.sourceId)
  if (!master?.sequence || !source?.sequence || pin(rule.sourceId) !== rule.hash)
    return { pass: false, reason: '模板原件或引用已变化' }
  const next = structuredClone(source.sequence)
  const replacements = []
  for (const { field, clipId, allowed, maxLength } of rule.slots) {
    const original = master.sequence.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)
    const clip = next.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)
    if (!clip || !original) return { pass: false, reason: '找不到替换槽 ' + clipId }
    if (field === 'shotId') {
      if (clip.shotId !== original.shotId && (!allowed.includes(clip.shotId) || new Map(rule.allowedHashes).get(clip.shotId) !== pin(clip.shotId)))
        return { pass: false, reason: '图片未获允许或已被替换 ' + clip.shotId }
      replacements.push({ clipId, field, value: clip.shotId })
      clip.shotId = original.shotId
    } else {
      const value = graphicOptions(sources.get(clip.shotId)?.graphic, clip.parameters)[field]
      if (maxLength && [...value].length > maxLength) return { pass: false, reason: '文案超出约定字数 ' + clipId }
      replacements.push({ clipId, field, value })
      if (clip.parameters) delete clip.parameters[field]
      if (original.parameters && Object.hasOwn(original.parameters, field)) {
        clip.parameters ??= {}
        clip.parameters[field] = original.parameters[field]
      }
      if (!original.parameters && !Object.keys(clip.parameters || {}).length) delete clip.parameters
    }
  }
  const pass = decisionHash(next) === decisionHash(master.sequence)
  return { pass, replacements, ...(!pass && { reason: '检查模板布局、时序或替换槽外改动' }) }
}

function pose(rule, clip, source) {
  const local = rule.frame - clip.startFrame
  let keys = clip.keyframes
  const [group, key] = rule.property.split('.')
  let fallback = rule.property === 'opacity' || key === 'scale' ? 1 : 0
  if (rule.elementId) {
    if (!animationElements(source).some((v) => v.id === rule.elementId)) return { pass: false, reason: '未找到元素 ' + rule.elementId }
    keys = clip.elementKeyframes?.[rule.elementId]
  } else {
    const g = source.graphic && graphicOptions(source.graphic, clip.parameters)
    if (!keyframeProperties(g).includes(rule.property)) return { pass: false, reason: '属性不可编辑' }
    if (group === 'transform') fallback = clip.transform?.[key] ?? fallback
    else if (group === 'opacity') fallback = clip.opacity ?? fallback
    else if (group === 'param') fallback = g.props[key]
    else {
      // Composed playback/automatic orbit is not an authored channel.
      if (!keys?.some((v) => v.property === rule.property) &&
        (rule.property === 'model.progress' || (key === 'yaw' && g.turns))) return { pass: null, reason: '自动模型运动需要取帧复核' }
      fallback = g[key] ?? THREE_KEYS[rule.property]?.initial ?? fallback
    }
  }
  const actual = keyframeValueAt(keys, rule.property, local, fallback)
  return { actual, local, pass: Math.abs(actual - rule.value) <= (rule.tolerance ?? .01) }
}

function contradictions(rules) {
  const conflicts = new Map()
  for (const r of rules) {
    if (r.level !== 'required') continue
    const axes = r.check === 'timing' ? ['startFrame', 'endFrame'].filter((k) => r[k] !== undefined) : [r.check]
    for (const axis of axes) {
      const identity = [axis, r.clipId, r.elementId, r.property, r.preset, r.cueId, r.area, r.color, r.except, r.threshold, r.againstClipId, r.againstElementId,
        r.check === 'cue' ? undefined : r.frame, r.check === 'color' ? r.tolerance ?? 16 : undefined]
      const v = r.check === 'timing' ? r[axis] : r.check === 'pose' ? r.value : r.check === 'cue' ? r.frame : undefined
      const t = r.tolerance ?? (r.check === 'pose' ? .01 : 0)
      if (v === undefined && r.min === undefined) continue
      const key = JSON.stringify(identity)
      const rows = conflicts.get(key) || []
      rows.push({ id: r.id, min: v === undefined ? r.min : v - t, max: v === undefined ? r.max : v + t })
      conflicts.set(key, rows)
    }
  }
  return [...conflicts.values()].filter((v) => Math.max(...v.map((r) => r.min)) > Math.min(...v.map((r) => r.max)))
    .map((v) => v.map((r) => r.id))
}

export function checkBrief(dir, timeline, frames = new Map(), { requiredOnly = false } = {}) {
  const brief = creativePolicyOf(timeline).brief
  const rules = requiredOnly ? brief?.rules.filter((r) => r.level === 'required') : brief?.rules
  const refs = requiredOnly ? [] : brief?.references
  if (!rules?.length && !refs?.length) return { results: [], conflicts: [], references: [] }
  const memo = new Map(), pin = (id) => identityOf(dir, timeline, id, memo)
  const sources = new Map(timeline.shots.map((v) => [v.id, v]))
  const clips = new Map(timeline.tracks.flatMap((t) => t.clips.map((v) => [v.id, v])))
  const visuals = rules.length ? scheduledVisuals(timeline) : []
  const styles = resolveTimelineStyles(timeline)
  const graphics = new Map(), elements = new Map()
  const visual = (v) => {
    if (!v.source.graphic) return null
    if (!graphics.has(v.clip)) graphics.set(v.clip, graphicOptions(v.source.graphic, v.clip.parameters))
    return graphics.get(v.clip)
  }
  const references = refs.map(({ sourceId, hash }) => {
    try { return { sourceId, status: pin(sourceId) === hash ? 'pinned' : 'changed' } }
    catch (err) { return { sourceId, status: 'missing', message: err.message } }
  })
  function inspect(rule) {
    const { check, frame, clipId } = rule
    const clip = clips.get(clipId)
    if (clipId && !clip) return { pass: false, reason: '目标镜头已移除 ' + clipId }
    if (frame != null && (frame >= timeline.durationInFrames || (clip && !contains(clipInterval(clip), frame))))
      return { pass: false, reason: '锚点不在目标区间内' }
    if (check === 'visibility' || check === 'overlap' || check === 'contrast') {
      if (check === 'overlap' && !clips.has(rule.againstClipId)) return { pass:false, reason:'对照片段已移除 ' + rule.againstClipId }
      return frames.get(frame)?.measurements?.get(rule.id) ||
        { pass:null, reason:'请用 motion_preview 取第 ' + frame + ' 帧进行分层复核' }
    }
    if (check === 'review') return { pass: null, reason: '需要看实际画面或听声音' }
    if (check === 'color') return frames.has(frame) ? (frames.get(frame).measurements?.get(rule.id) ?? measureColor(frames.get(frame), rule)) :
      { pass: null, reason: '请用 motion_preview 取第 ' + frame + ' 帧' }
    if (check === 'pose') return pose(rule, clip, sources.get(clip.shotId))
    if (check === 'timing') {
      const actual = clipInterval(clip)
      return { actual, pass: Object.keys(actual).every((k) => rule[k] === undefined || Math.abs(rule[k] - actual[k]) <= (rule.tolerance ?? 0)) }
    }
    if (check === 'cue') {
      const cue = timeline.audio?.find((v) => v.id === rule.cueId)
      if (!cue || cue.muted || cue.gainDb <= -96) return { pass: false, reason: '声音不存在或已静音' }
      const sha256 = fileHash(dir, join('assets', cue.file))
      return { actual: cue.from, sha256, pass: Math.abs(cue.from - frame) <= (rule.tolerance || 0) }
    }
    if (check === 'template') return templateCheck(rule, sources.get(clip.shotId), sources, pin)
    if (check === 'font') {
      const actual = [...styleFontFamilies([clip ? styles.clip(clip).resolvedStyle : styles.project])]
      const hash = rule.file ? fileHash(dir, join('assets', 'fonts', rule.file)) : undefined
      return { actual, hash, pass: actual.includes(rule.family.toLowerCase()) && (!rule.file || hash === rule.hash),
        scope: rule.file ? '风格声明与字体文件，实际字形另验' : '风格字体声明，实际字形另验' }
    }
    const rows = visuals.filter((v) => (!clipId || v.rootId === clipId) && !rule.except?.includes(v.rootId) &&
      (frame === undefined || contains(v.range, frame)))
    if (check === 'text') {
      const all = rows.filter((v) => graphicTexts(visual(v)).includes(rule.text)).map((v) => v.range)
      if (!clipId) for (const sub of timeline.subtitles || []) if (sub.text === rule.text) all.push({
        startFrame: Math.max(0, sub.startFrame), endFrame: Math.min(timeline.durationInFrames, sub.endFrame) })
      const actual = totalFrames(all)
      return { actual, pass: actual >= (rule.minFrames ?? 1), scope: '画面或字幕文字的排期帧数' }
    }
    if (check === 'element') {
      const matching = rows.filter((v) => {
        if (rule.preset && (v.source.graphic?.preset || v.source.recipeId) !== rule.preset) return false
        if (!rule.elementId) return true
        if (!elements.has(v.source)) elements.set(v.source, new Set(animationElements(v.source).map((el) => el.id)))
        if (!elements.get(v.source).has(rule.elementId)) return false
        return frame === undefined || keyframeValueAt(v.clip.elementKeyframes?.[rule.elementId], 'opacity', frame - v.origin, 1) > 0
      })
      const actual = peak(matching.map((v) => v.range))
      return { actual, pass: actual >= rule.min && actual <= rule.max, scope: '同时排期的图层或可编辑元素数量' }
    }
    if (check === 'asset') {
      const source = sources.get(rule.sourceId)
      const hash = pin(rule.sourceId)
      const actual = totalFrames(rows.filter((v) => v.source.id === rule.sourceId || (rule.usage === 'dependency' &&
        [...(v.source.referenceIds || []), ...Object.values(graphicImages(visual(v)) || {})].includes(rule.sourceId))).map((v) => v.range))
      const { width, height } = source
      const pass = hash === rule.hash && actual >= (rule.minFrames ?? 1) && (!rule.minWidth || width >= rule.minWidth) &&
        (!rule.minHeight || height >= rule.minHeight)
      return { actual, hash, width, height, pass, scope: rule.usage === 'dependency' ? '登记依赖和排期，不代表已绘制' : '原件内容与独立上轨帧数' }
    }
    throw new Error('检查版本不支持，请升级 DrawAI')
  }
  const results = rules.map((rule) => {
    let measurement
    try { measurement = inspect(rule) }
    catch (error) { measurement = { pass: false, reason: error.message } }
    const { pass, ...data } = measurement
    return { id: rule.id, dimension: rule.dimension || checkDimensions[rule.check], check: rule.check, level: rule.level,
      clipId: rule.clipId, frame: rule.frame, description: rule.description,
      status: pass === null ? 'pending' : pass ? 'pass' : 'fail', ...data }
  })
  return { results, conflicts: contradictions(rules), references }
}

export function briefIssues(report) {
  const issues = report.conflicts.map((ids) => ({ code: 'brief_conflict', objectType: 'timeline',
    message: '要求相互冲突，请保留依据并核对 ' + ids.join('、'), rules: ids }))
  for (const r of report.results) if (r.level === 'required' && r.status === 'fail') {
    issues.push({ code: 'brief_' + r.check, objectId: r.clipId, objectType: r.clipId ? 'clip' : 'timeline',
      frame: r.frame, ruleId: r.id, message: r.id + ' · ' + r.description + (r.reason ? '，' + r.reason :
        r.actual != null ? '，实际 ' + JSON.stringify(r.actual) : r.coverage != null ? '，实际占比 ' + r.coverage.toFixed(4) : '') })
  }
  return issues
}
