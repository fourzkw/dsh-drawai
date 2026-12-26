// Versioned user intent. Keep guidance separate from executable requirements.
// This module runs on the host. No file names or code come from a rule.
import { join } from 'node:path'
import { fontFaces } from './fonts.js'
import { decisionHash, sourceIdentity, fileHash } from './creative-identity.js'
import { KEYFRAME_PROPERTIES, isKeyframeProperty } from './keyframes.js'
import { graphicPresets, graphicImages } from './graphics.js'

export const dimensions = Object.freeze({ visual: '视觉', elements: '元素', assets: '素材', motion: '动态' })
export const checkDimensions = Object.freeze({
  color: 'visual', visibility: 'elements', overlap: 'visual', contrast: 'visual', font: 'visual', element: 'elements', text: 'elements', asset: 'assets',
  pose: 'motion', timing: 'motion', cue: 'motion', template: 'elements',
})
export const briefFields = Object.freeze({
  color: ['color', 'frame', 'area', 'tolerance', 'min', 'max'],
  visibility: ['frame', 'area', 'elementId', 'threshold', 'min', 'max'],
  contrast: ['frame', 'area', 'elementId', 'threshold', 'ratio', 'min', 'max'],
  overlap: ['frame', 'area', 'elementId', 'againstClipId', 'againstElementId', 'threshold', 'min', 'max'],
  font: ['family', 'file'],
  element: ['elementId', 'preset', 'min', 'max', 'frame'],
  text: ['text', 'minFrames'],
  asset: ['sourceId', 'minFrames', 'minWidth', 'minHeight', 'usage'],
  pose: ['elementId', 'property', 'frame', 'value', 'tolerance'],
  timing: ['startFrame', 'endFrame', 'tolerance'],
  cue: ['cueId', 'frame', 'tolerance'],
  template: ['sourceId', 'slots'],
  review: ['dimension', 'frame', 'area'],
})
const fail = (msg) => { throw new Error('创作规范 · ' + msg) }
function shape(value, keys, key) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(key + ' 需要对象')
  for (const field of Object.keys(value)) if (!keys.includes(field)) fail(key + ' 不支持 ' + field)
}
function list(value, limit, key) {
  if (!Array.isArray(value) || value.length > limit) fail(key + ' 需要不超过 ' + limit + ' 项的数组')
  return value
}
function word(value, key, max = 180) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\0]/.test(value)) fail(key + ' 需要有效文本，最多 ' + max + ' 字')
  return value.trim()
}
function choose(v, choices, key) {
  if (!choices.includes(v)) fail(key + ' 可用 ' + choices.join('、'))
  return v
}
function number(v, key, min = 0, max = 1e8, integer = true) {
  if (!Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) fail(key + ' 数值无效')
  return v
}
export function normalArea(v) {
  const area = list(v ?? [0, 0, 1, 1], 4, 'area')
  if (area.length !== 4 || !area.every((x) => Number.isFinite(x) && x >= 0 && x <= 1) ||
    area[2] <= 0 || area[3] <= 0 || area[0] + area[2] > 1.0000001 || area[1] + area[3] > 1.0000001)
    fail('area 为画幅内的 [x,y,width,height]，各值在 0 至 1 之间')
  return area
}

export function identityOf(dir, timeline, sourceId, seen = new Map()) {
  if (seen.has(sourceId)) {
    const digest = seen.get(sourceId)
    if (!digest) fail('来源存在循环引用')
    return digest
  }
  const source = timeline.shots.find((s) => s.id === sourceId)
  if (!source) fail('找不到来源 ' + sourceId)
  seen.set(sourceId, null)
  const children = source.sequence ? source.sequence.tracks.flatMap((t) => t.clips.flatMap((c) => [c.shotId, ...Object.values(c.parameters?.assets || {})])) :
    [...(source.referenceIds || []), ...Object.values(graphicImages(source.graphic) || {})]
  const media = source.sequence ? { sequence: source.sequence } : sourceIdentity(dir, source)
  const digest = decisionHash(children.length ? { media, children: [...new Set(children)].map((id) =>
    [id, identityOf(dir, timeline, id, seen)]) } : media)
  seen.set(sourceId, digest)
  return digest
}

export function referenceInput(timeline, input) {
  shape(input, ['sourceId', 'use', 'ignore', 'frames', 'area', 'clipId', 'confirmed'], '参考')
  const sourceId = word(input.sourceId, 'sourceId')
  const source = timeline.shots.find((s) => s.id === sourceId)
  if (!source) fail('参考未登记 ' + sourceId)
  const out = { sourceId, area: normalArea(input.area), frames: [...new Set(list(input.frames || [], 16, 'frames')
    .map((f) => number(f, 'frames', 0, Math.max(0, (source.sourceDurationFrames || source.durationFrames || source.durationInFrames || 1e8) - 1))))].sort((a, b) => a - b) }
  for (const key of ['use', 'ignore']) if (input[key]) out[key] = word(input[key], key, 800)
  if (input.clipId) out.clipId = clipFor(timeline, input.clipId).id
  if (input.confirmed !== undefined) out.confirmed = choose(input.confirmed, [true, false], 'confirmed')
  return out
}

function clipFor(timeline, id) {
  const clip = timeline.tracks.flatMap((v) => v.clips).find((v) => v.id === word(id, 'clipId', 250))
  if (!clip) fail('镜头不存在 ' + id)
  return clip
}

function templateSlots(timeline, rule) {
  const template = timeline.shots.find((s) => s.id === rule.sourceId)?.sequence
  if (!template) fail('模板需要可编辑的子序列原版')
  const slots = list(rule.slots || [], 24, 'slots')
  const unique = new Set()
  for (const slot of slots) {
    shape(slot, ['clipId', 'field', 'maxLength', 'allowed'], '模板替换槽')
    const child = template.tracks.flatMap((t) => t.clips).find((v) => v.id === word(slot.clipId, 'clipId'))
    if (!child) fail('模板替换槽找不到片段 ' + slot.clipId)
    choose(slot.field, ['title', 'subtitle', 'shotId'], 'field')
    const key = JSON.stringify([slot.clipId, slot.field])
    if (unique.has(key)) fail('重复替换槽 ' + slot.clipId)
    unique.add(key)
    const source = timeline.shots.find((s) => s.id === child.shotId)
    if (slot.field === 'shotId') {
      if (source?.recipeId !== 'image' || !list(slot.allowed, 16, 'allowed').length || slot.maxLength !== undefined)
        fail('图片替换槽需要允许的图片 ID')
      for (const id of slot.allowed) if (!timeline.shots.some((s) => s.id === id && s.recipeId === 'image')) fail('替换图片未登记')
    } else {
      if (!['title', 'lowerThird'].includes(source?.graphic?.preset) || slot.allowed !== undefined) fail('文案替换槽需要可编辑标题或信息条')
      if (slot.maxLength !== undefined) number(slot.maxLength, 'maxLength', 1, 4000)
    }
  }
  return slots
}

const common = ['id', 'origin', 'level', 'description', 'check', 'clipId', 'except', 'reason']
function normalizeRule(timeline, input) {
  if (!input || !Object.hasOwn(briefFields, input.check)) fail('未知检查 ' + input?.check)
  shape(input, [...common, ...briefFields[input.check]], '规则')
  const rule = { ...input, id: word(input.id, 'id', 80), description: word(input.description, 'description', 800),
    origin: choose(input.origin ?? 'inferred', ['user', 'inferred', 'reference'], 'origin'),
    level: choose(input.level ?? 'guide', ['required', 'guide'], 'level') }
  const { check } = rule
  if (rule.level === 'required' && (rule.origin !== 'user' || check === 'review'))
    fail('只有用户明确指定的可测项目可设为 required。主观判断或推断请使用 guide')
  if (rule.reason !== undefined) word(rule.reason, 'reason', 500)
  if (rule.except !== undefined) {
    if (rule.clipId || !['text', 'asset', 'element'].includes(check)) fail('except 仅用于整片的 text、asset 或 element')
    rule.except = [...new Set(list(rule.except, 24, 'except').map((id) => clipFor(timeline, id).id))]
  }
  if (rule.clipId !== undefined) rule.clipId = clipFor(timeline, rule.clipId).id
  if (['pose', 'timing', 'template', 'visibility', 'overlap', 'contrast'].includes(check) && !rule.clipId) fail(check + ' 需要 clipId')
  if (['color', 'pose', 'cue'].includes(check) || rule.frame !== undefined) number(rule.frame, 'frame')
  if (rule.area !== undefined) rule.area = normalArea(rule.area)
  if (rule.tolerance !== undefined) number(rule.tolerance, 'tolerance', 0, check === 'color' ? 255 : 1e8, check !== 'pose')
  if (rule.elementId !== undefined) word(rule.elementId, 'elementId', 250)
  if (check === 'review') choose(rule.dimension, Object.keys(dimensions), 'dimension')
  if (check === 'asset' || check === 'template') rule.sourceId = word(rule.sourceId, 'sourceId')
  if (check === 'template') rule.slots = templateSlots(timeline, rule)
  if (check === 'visibility' || check === 'overlap' || check === 'contrast') {
    number(rule.frame, 'frame', 0, timeline.durationInFrames - 1)
    rule.area = normalArea(rule.area)
    const contrast = check === 'contrast'
    if (contrast) rule.ratio = number(rule.ratio ?? 3, 'ratio', 1, 21, false)
    rule.threshold = number(rule.threshold ?? (contrast ? 2 : 16), 'threshold', 0, 254)
    const minimum = contrast ? .8 : check === 'visibility' ? .001 : 0
    rule.min = number(rule.min ?? (rule.max === undefined ? minimum : 0), 'min', 0, 1, false)
    rule.max = number(rule.max ?? (check === 'overlap' ? 0 : 1), 'max', rule.min, 1, false)
    if (check === 'overlap') {
      rule.againstClipId = clipFor(timeline, rule.againstClipId).id
      if (rule.againstElementId !== undefined) word(rule.againstElementId, 'againstElementId', 250)
      if (rule.againstClipId === rule.clipId && (!rule.elementId || !rule.againstElementId || rule.elementId === rule.againstElementId))
        fail('同片段重叠检查需要两个不同的元素')
    }
  }
  if (check === 'color' || check === 'element') {
    const color = check === 'color'
    if (color) {
      if (typeof rule.color !== 'string' || !/^#[a-f0-9]{6}$/i.test(rule.color)) fail('color 使用 #RRGGBB')
      rule.color = rule.color.toLowerCase()
      rule.area = normalArea(rule.area)
    } else {
      if (!rule.preset && !rule.elementId) fail('element 需要 preset 或 elementId')
      if (rule.preset) choose(rule.preset, [...Object.keys(graphicPresets), 'image', 'video', 'scene'], 'preset')
    }
    const cap = color ? 1 : 100000
    rule.min = number(rule.min ?? (rule.max !== undefined ? 0 : color ? .01 : 1), 'min', 0, cap, !color)
    rule.max = number(rule.max ?? cap, 'max', rule.min, cap, !color)
  }
  if (check === 'timing') {
    if (rule.startFrame === undefined && rule.endFrame === undefined) fail('timing 需要时间锚点')
    if (rule.startFrame !== undefined) number(rule.startFrame, 'startFrame')
    if (rule.endFrame !== undefined) number(rule.endFrame, 'endFrame', (rule.startFrame || 0) + 1)
  }
  if (check === 'cue') word(rule.cueId, 'cueId')
  if (check === 'text') word(rule.text, 'text', 2000)
  if (check === 'font') {
    rule.family = word(rule.family, 'family')
    if (rule.file !== undefined && !fontFaces().some((v) => v.file === rule.file && v.family === rule.family))
      fail('请指定已登记的同名字体文件')
  }
  if (check === 'asset' && rule.usage !== undefined) choose(rule.usage, ['layer', 'dependency'], 'usage')
  if (check === 'pose') {
    const property = word(rule.property, 'property')
    if (rule.elementId ? !KEYFRAME_PROPERTIES.includes(property) : !isKeyframeProperty(property)) fail('无法识别的动画属性 ' + property)
    number(rule.value, 'value', -1e9, 1e9, false)
  }
  for (const key of ['minFrames', 'minWidth', 'minHeight']) if (rule[key] !== undefined) number(rule[key], key, 1)
  return rule
}

export function emptyBrief() { return { version: 1, references: [], rules: [] } }

export function changeBrief(dir, timeline, current, patch, desktop) {
  shape(patch, ['rules', 'references', 'remove', 'removeReferences'], 'brief')
  if (JSON.stringify(patch).length > 96000) fail('单次规范更新过大，请分开提交')
  const brief = structuredClone(current || emptyBrief())
  const memo = new Map()
  const pin = (id) => identityOf(dir, timeline, id, memo)
  for (const id of list(patch.remove ?? [], 64, 'remove')) {
    const rule = brief.rules.find((r) => r.id === id)
    if (!desktop && rule && (rule.origin !== 'inferred' || rule.level !== 'guide')) fail('请在工作台移除已指定的规则')
    brief.rules = brief.rules.filter((r) => r.id !== id)
  }
  for (const id of list(patch.removeReferences ?? [], 8, 'removeReferences')) {
    if (!desktop) fail('请在工作台移除原参考')
    brief.references = brief.references.filter((r) => r.sourceId !== id)
  }
  function upsert(rows, row, key) {
    const i = rows.findIndex((v) => v[key] === row[key])
    if (i < 0) rows.push(row)
    else if (desktop || decisionHash(rows[i]) === decisionHash(row) || (row.origin === 'inferred' && rows[i].origin === 'inferred')) rows[i] = row
    else fail('已记录依据 ' + row[key] + '，请在工作台调整')
  }
  for (const input of list(patch.references ?? [], 8, 'references')) {
    const ref = referenceInput(timeline, input)
    upsert(brief.references, { ...ref, hash: pin(ref.sourceId) }, 'sourceId')
  }
  for (const input of list(patch.rules ?? [], 64, 'rules')) {
    const rule = normalizeRule(timeline, input)
    if (rule.sourceId) rule.hash = pin(rule.sourceId)
    if (rule.file) rule.hash = fileHash(dir, join('assets', 'fonts', rule.file))
    if (rule.slots) rule.allowedHashes = [...new Set(rule.slots.flatMap((slot) => slot.allowed || []))].map((id) => [id, pin(id)])
    upsert(brief.rules, rule, 'id')
  }
  list(brief.rules, 64, 'rules')
  list(brief.references, 8, 'references')
  if (brief.rules.filter((r) => ['visibility', 'overlap', 'contrast'].includes(r.check)).length > 8) fail('可见性、对比与重叠检查合计最多 8 项')
  if (brief.rules.filter((r) => r.check === 'color').length > 16) fail('最多 16 项画面取色')
  if (JSON.stringify(brief).length > 128000) fail('规范合计超出上限')
  return brief
}
