// Proofs are local to one project. Keep measured facts, review decisions and
// the image that was actually returned. Never serialize requests, code, chat,
// environment variables or credentials into the review history.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { creativeDirectory, pruneCreativeFiles, readCreativeFile, writeCreativeFile } from './creative-files.js'
import { join } from 'node:path'
import { decisionHash, fileHash, rangeState } from './creative-identity.js'
import { identityOf, dimensions } from './creative-brief.js'
import { clipInterval, creativePolicyOf, overlaps, recommendCreative, resolvedFidelity } from './creative-policy.js'
import { timelineRevision } from './timeline.js'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const version = 1
const runtime = decisionHash(['./creative-evidence.js', './creative-checks.js', './creative-layers.js', './render.js', './adapters/graphic.js', './adapters/web-scene.js', './web-scene.js']
  .map((name) => sha(readFileSync(new URL(name, import.meta.url))))).slice(0, 16)
const maxBytes = 48 * 1024 * 1024
const maxEntries = 32
const maxThumb = 16 * 1024 * 1024
const indexFile = 'history.json'
const error = (message) => { throw new Error('试制记录 · ' + message) }
const keyPattern = /^[a-f0-9]{64}$/
const labels = Object.keys(dimensions)
const known = (v, allowed) => typeof v === 'string' && allowed.includes(v)
const valid = (value) => value && typeof value === 'object' && !Array.isArray(value)
const modelKey = (capabilities) => decisionHash(typeof capabilities?.modelVersion === 'string' ?
  capabilities.modelVersion.trim().slice(0, 160) : '')
function history(dir) {
  const folder = creativeDirectory(dir, 'evidence')
  const bytes = readCreativeFile(folder, indexFile, 2 * 1024 * 1024)
  if (!bytes) return []
  const data = JSON.parse(bytes)
  if (data.version !== version || !Array.isArray(data.entries) || data.entries.length > maxEntries ||
    data.checksum !== decisionHash(data.entries)) error('索引损坏或版本不兼容，已保留原文件')
  return data.entries
}
function publish(dir, entries, image) {
  const folder = creativeDirectory(dir, 'evidence', true)
  let bytes = 0
  const keep = new Set()
  const rows = []
  for (const row of entries) {
    if (rows.length >= maxEntries) break
    const name = row.sheet.sha256 + '.png'
    if (!keep.has(name)) {
      if (row.sheet.bytes + bytes > maxBytes) continue
      bytes += row.sheet.bytes
      keep.add(name)
    }
    rows.push(row)
  }
  const json = JSON.stringify({ version, entries: rows, checksum: decisionHash(rows) })
  if (Buffer.byteLength(json) > 2 * 1024 * 1024) error('索引过大')
  if (image) writeCreativeFile(folder, sha(image) + '.png', image)
  writeCreativeFile(folder, indexFile, json)
  pruneCreativeFiles(folder, /^[0-9a-f]{64}\.png$/, 0, 0, keep)
}

export function proofImage(dir, record) {
  if (!keyPattern.test(record?.sheet?.sha256)) error('没有对应的拼图')
  const bytes = readCreativeFile(creativeDirectory(dir, 'evidence'), record.sheet.sha256 + '.png', maxThumb)
  if (!bytes || sha(bytes) !== record.sheet.sha256) error('原拼图已缺失或变化，请重新试制')
  return bytes
}

export function confirmProofAttachment(dir, evidenceId, digest) {
  const entries = history(dir)
  const row = entries.find((v) => v.evidenceId === evidenceId && v.sheet.sha256 === digest)
  if (!row) error('找不到该拼图')
  if (row.attached) return
  row.attached = true
  publish(dir, entries)
}

function clipFor(timeline, clipId) {
  if (clipId) {
    for (const track of timeline.tracks) {
      const clip = track.clips.find((v) => v.id === clipId)
      if (clip) return clip
    }
    error('目标镜头已变化')
  }
}

function context(dir, timeline, clipId, model) {
  const c = creativePolicyOf(timeline)
  const local = c.clips.find((v) => v.clipId === clipId)
  const relevant = (v) => !clipId || !v.clipId || v.clipId === clipId
  const rules = c.brief?.rules.filter(relevant) || []
  const references = c.brief?.references.filter(relevant) || []
  const memo = new Map()
  const pins = [...references, ...rules, ...(c.requirements.assets || []).map((v) => ({ sourceId: v.id }))]
    .filter((v) => v.sourceId).map((v) => [v.sourceId, identityOf(dir, timeline, v.sourceId, memo)])
  return decisionHash({ runtime, model, clipId, dimensions: [timeline.width, timeline.height, timeline.fps],
    mode: local?.mode || c.mode, fidelity: resolvedFidelity(timeline, clipId),
    direction: local?.direction || c.direction, avoid: c.avoid, requirements: c.requirements,
    style: timeline.style, theme: timeline.theme, reference: c.reference, rules, references, pins })
}

function fingerprint(dir, timeline, clipId, range) {
  const clip = clipFor(timeline, clipId)
  const scope = clip ? clipInterval(clip) : range
  return decisionHash(rangeState(dir, timeline, scope))
}

function compactReport(record) {
  const { evidenceId, clipId, at, revision, draftRevision, range, frames, backend, sheet, attached, elapsedMs,
    results, checks, mode, fidelity, attempts, budget, byDimension, render, comparison, cropped, operationCount } = record
  return { evidenceId, clipId, at, revision, draftRevision, range, frames, backend, sheet, attached, elapsedMs,
    results, checks, mode, fidelity, attempts, budget, byDimension, render, comparison, cropped, operationCount,
    observed: results.some((v) => v.basis === 'visual'), creativeQuality: results.some((v) => v.basis === 'visual') ? 'reported' : 'unrated' }
}

export function getProof(dir, timeline, evidenceId, options = {}) {
  if (creativePolicyOf(timeline).evidence === false) error('本工程已关闭试制记录')
  if (typeof evidenceId !== 'string' || !keyPattern.test(evidenceId)) error('无效的证据 ID')
  const record = history(dir).find((v) => v.evidenceId === evidenceId)
  if (!record) error('记录不存在或已超出保留范围')
  const image = proofImage(dir, record)
  const valid = fresh(dir, timeline, record)
  if (options.requireCurrent && !valid) error('输入、镜头或规范已经变化，请重新试制')
  return { ...compactReport(record), current: valid, image }
}

function fresh(dir, timeline, record) {
  try {
    if (record.context !== context(dir, timeline, record.clipId, record.model)) return false
    const signature = fingerprint(dir, timeline, record.clipId, record.range)
    return [record.baseInputs, record.candidateInputs].includes(signature)
  } catch { return false }
}

function memoryState(rows, suggestion) {
  const byDimension = {}
  for (const label of labels) {
    let failures = 0, passed = false, last
    const unique = new Set()
    for (const r of rows) {
      const matches = r.results.filter((v) => v.dimension === label && ['pass','fail'].includes(v.status))
      const result = matches.find((v) => v.status === 'fail') || matches[0]
      if (!result) continue
      const identity = r.frames.find((v) => v.frame === result.frame)?.sha256 || r.sheet.sha256
      if (unique.has(identity)) continue
      unique.add(identity)
      if (!last) last = { ...result, evidenceId: r.evidenceId, at: r.at }
      if (result.status === 'pass') { passed = failures === 0; break }
      failures++
    }
    const mode = !suggestion.changeAllowed ? suggestion.mode :
      failures >= 2 ? 'stable' : failures ? suggestion.mode === 'stable' ? 'stable' : 'assisted' :
      passed && last.basis === 'visual' && suggestion.mode !== 'stable' ? 'free' : suggestion.mode
    byDimension[label] = { mode, failures, passed, ...(last && { last }),
      ...(failures && { next: failures >= 2 ? '仅为此维度给出可编辑备选，保留原稿。' : '带失败帧与具体差异修正此处。' }) }
  }
  return byDimension
}

export function memoryOverview(dir, timeline, capabilities, clipId, suggestion) {
  if (creativePolicyOf(timeline).evidence === false) return { enabled: false, recent: [] }
  try {
    const all = history(dir)
    const gallery = all.filter((v) => !clipId || !v.clipId || v.clipId === clipId).slice(0, 5)
      .map(({ evidenceId, at, frames, clipId, draftRevision }) => ({ evidenceId, at, frames: frames.map(({ frame }) => ({ frame })), clipId, draftRevision }))
    const scope = all.filter((v) => v.clipId === (clipId || '') && v.model === modelKey(capabilities))
    if (scope.length) {
      const current = context(dir, timeline, clipId || '', modelKey(capabilities))
      const memo = new Map()
      const matching = scope.filter((v) => {
        if (v.context !== current) return false
        const k = clipId || JSON.stringify(v.range)
        if (!memo.has(k)) memo.set(k, fingerprint(dir, timeline, clipId, v.range))
        if (![v.baseInputs, v.candidateInputs].includes(memo.get(k))) return false
        try {
          return keyPattern.test(v.sheet.sha256) &&
            fileHash(dir, join('.out', 'creative', 'evidence', v.sheet.sha256 + '.png')) === v.sheet.sha256
        } catch { return false }
      })
      suggestion.byDimension = memoryState(matching, suggestion)
      if (Object.values(suggestion.byDimension).some((v) => v.failures)) suggestion.reasons.push(
        suggestion.changeAllowed ? '仅提高有失败证据的维度的指导程度' : '保留指定模式，单列待修正的维度')
      return { enabled: true, matching: matching.length, recent: matching.slice(0, 4).map(compactReport),
        stale: scope.length - matching.length, entries: all.length, gallery }
    }
    return { enabled: true, matching: 0, recent: [], entries: all.length, gallery }
  } catch (err) { return { enabled: true, recent: [], warning: err.message } }
}

function trialOptions(input) {
  if (input === undefined) return null
  if (!valid(input) || Object.keys(input).some((k) => !['id', 'limit', 'maxMs'].includes(k)) ||
    typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(input.id)) error('trial.id 需要简短、稳定的标识')
  const { limit = 3, maxMs = 180000 } = input
  if (!Number.isInteger(limit) || limit < 1 || limit > 3 || !Number.isInteger(maxMs) || maxMs < 1000 || maxMs > 600000)
    error('试制最多 3 次，累计渲染时间在 1 至 600 秒内')
  return { id: input.id, limit, maxMs }
}

function budgetState(entries, series, requested, requestHash) {
  const related = entries.filter((r) => r.series === series)
  const original = related[0]?.budget || requested
  const budget = { id: requested.id, maxMs: Math.min(original.maxMs, requested.maxMs), limit: Math.min(original.limit, requested.limit) }
  const elapsedMs = related.reduce((n, r) => n + r.elapsedMs, 0)
  const replay = related.find((v) => v.requestHash === requestHash)
  if (!replay && (related.length >= budget.limit || elapsedMs >= budget.maxMs)) error('已到本次自动试制的预算，请保留候选与未决问题。仍可直接预览')
  return { budget, attempts: related.length, remainingMs: Math.max(0, budget.maxMs - elapsedMs), replay }
}

export function prepareProof(dir, timeline, options = {}) {
  const trial = trialOptions(options.trial)
  if (creativePolicyOf(timeline).evidence === false) {
    if (trial) error('记录已关闭，无法累计试制预算。可使用直接预览')
    return null
  }
  const clipId = options.clipId || ''
  const clip = clipFor(timeline, clipId)
  const frames = options.frames
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > 9 ||
    frames.some((v) => !Number.isInteger(v) || v < 0 || v >= (options.video || timeline).durationInFrames)) error('取样帧无效')
  const range = { startFrame: Math.min(...frames), endFrame: Math.max(...frames) + 1 }
  if (clip && !frames.some((f) => overlaps({ startFrame: f, endFrame: f + 1 }, clipInterval(clip)))) error('没有目标镜头的证据帧')
  const model = modelKey(options.capabilities)
  const ctx = context(dir, timeline, clipId, model)
  const revision = timelineRevision(timeline)
  const baseInputs = fingerprint(dir, timeline, clipId, range)
  const candidateInputs = options.video ? fingerprint(dir, options.video, clipId, range) : baseInputs
  const series = trial ? decisionHash([ctx, trial.id]) : undefined
  const outside = clip && (range.startFrame < clip.startFrame || range.endFrame > clip.startFrame + clip.durationFrames)
  const extra = outside ? [fingerprint(dir, timeline, '', range), fingerprint(dir, options.video || timeline, '', range)] : []
  const requestHash = decisionHash([ctx, baseInputs, candidateInputs, extra, options.render, options.compare, frames, options.crop, options.backend])
  const stats = trial ? budgetState(history(dir), series, trial, requestHash) : {}
  const suggestion = recommendCreative(timeline, options.capabilities, clipId)
  memoryOverview(dir, timeline, options.capabilities, clipId, suggestion)
  return { revision, context: ctx, clipId, model, range, baseInputs, candidateInputs, series, requestHash,
    mode: suggestion.mode, fidelity: suggestion.fidelity,
    byDimension: Object.fromEntries(labels.map((k) => [k, suggestion.byDimension?.[k]?.mode || suggestion.mode])),
    ...stats }
}

function facts(report, prepared, frames) {
  const checks = [], results = []
  for (const item of report.results) {
    if (prepared.clipId && item.clipId && item.clipId !== prepared.clipId) continue
    if (item.frame != null && !frames.some((f) => f.inScope && f.frame === item.frame)) continue
    const { id, check, status, dimension, frame, coverage, level } = item
    const actual = ['string','number'].includes(typeof item.actual) ? item.actual : undefined
    checks.push({ id, check, status, dimension, frame, coverage, level, actual,
      ...(['overlap', 'visibility', 'contrast'].includes(check) && { pixels:item.pixels, bounds:item.bounds, threshold:item.threshold,
        overlap:item.overlap, ratio:item.ratio, qualifying:item.qualifying, scope:item.scope, reason:item.reason }) })
    if (status === 'pending' || level !== 'required') continue
    // Structural failures can focus a repair. Only real color measurements
    // or a review of visible pixels count as visual feedback.
    if (['color', 'pose', 'visibility', 'overlap', 'contrast'].includes(check) && frame != null) {
      results.push({ dimension, frame, status, ruleId: id, basis: 'measured', detail: (item.description + (item.reason ? ' · ' + item.reason : '')).slice(0, 280) })
    }
  }
  return { results, checks }
}

// Called under the project lease after checking the base revision again.
export function saveProof(dir, timeline, prepared, options) {
  if (!prepared) return { enabled: false }
  const { replay, remainingMs, ...identity } = prepared
  if (timelineRevision(timeline) !== prepared.revision || !fresh(dir, timeline, prepared)) error('试制期间输入已变化')
  if (options.video && fingerprint(dir, options.video, prepared.clipId, prepared.range) !== prepared.candidateInputs)
    error('试制期间候选依赖已变化')
  const { image, attached, report, review, elapsedMs, draftRevision, backend, render, cropped, operationCount } = options
  if (!image || image.length > maxThumb || image.length < 32 || !image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a','hex'))) error('无有效预览图')
  const target = clipFor(timeline, identity.clipId)
  const frames = report.frames.map(({ frame, sha256, beforeSha256 }) => ({ frame, sha256, beforeSha256,
    inScope: !target || overlaps(clipInterval(target), { startFrame: frame, endFrame: frame + 1 }) }))
  if (frames.some((v) => !keyPattern.test(v.sha256))) error('没有实帧摘要')
  const sheet = { sha256: sha(image), bytes: image.length, width: image.readUInt32BE(16), height: image.readUInt32BE(20) }
  const evidenceId = decisionHash([identity.requestHash, identity.series, frames, sheet.sha256])
  const entries = history(dir)
  const previous = entries.find((r) => r.evidenceId === evidenceId)
  if (previous) {
    if (attached && !previous.attached) previous.attached = true
    publish(dir, entries, image)
    return { ...compactReport(previous), replay: true }
  }
  if (prepared.series) {
    const stats = budgetState(entries, prepared.series, prepared.budget, prepared.requestHash)
    if (stats.replay) error('相同试制请求的画面发生变化，请检查确定性和原件')
    identity.attempts = stats.attempts + 1
  }
  const row = { ...identity, evidenceId, draftRevision, frames, sheet, backend,
    render: { samples: render?.samples ?? 1, shutter: render?.shutter ?? .5, sampleCaptions: !!render?.sampleCaptions },
    attached: !!attached, comparison: frames.some((f) => !!f.beforeSha256), cropped: !!cropped,
    operationCount, elapsedMs: Math.round(elapsedMs), at: new Date().toISOString(), ...facts(review, prepared, frames) }
  publish(dir, [row, ...entries], image)
  return compactReport(row)
}

export function addFeedback(dir, timeline, input, { desktop = false } = {}) {
  if (creativePolicyOf(timeline).evidence === false) error('试制记录已关闭')
  if (timelineRevision(timeline) !== input.baseRevision) error('revision conflict，请读取当前版本')
  const entries = history(dir)
  const row = entries.find((v) => v.evidenceId === input.evidenceId)
  if (!row || !fresh(dir, timeline, row)) error('没有当前版本可用的证据，输入或规范可能已变化')
  proofImage(dir, row)
  if (!Array.isArray(input.results) || !input.results.length || input.results.length > 4) error('每次提交 1 至 4 条实帧反馈')
  const target = clipFor(timeline, row.clipId)
  const first = decisionHash(row.results)
  for (const result of input.results) {
    if (!valid(result) || Object.keys(result).some((k) => !['dimension', 'frame', 'detail', 'status', 'observed'].includes(k)))
      error('复核记录格式无效')
    const { dimension, frame, detail, status } = result
    if (!known(dimension, labels) || !known(status, ['pass', 'fail', 'blocked', 'unrated'])) error('复核维度或结论无效')
    if (!Number.isInteger(frame) || !row.frames.some((v) => v.frame === frame) || (target &&
      !overlaps(clipInterval(target), { startFrame: frame, endFrame: frame + 1 }))) error('反馈必须对应试制的目标镜头实帧')
    if (typeof detail !== 'string' || !detail.trim() || detail.length > 320) error('请用 320 字以内描述具体差异')
    const rating = ['pass','fail'].includes(status)
    if (rating && ((!desktop && !row.attached) || result.observed !== true)) error('没有图像附件或未实际看图，请标记 unrated 或 blocked')
    const entry = { dimension, status, frame, detail: detail.trim(), basis: rating ? 'visual' : 'unverified',
      reviewer: desktop ? 'workbench' : 'dsh' }
    const index = row.results.findIndex((v) => v.basis !== 'measured' && v.dimension === dimension && v.frame === frame)
    if (index >= 0) {
      const old = row.results[index]
      if (!desktop && old.basis === 'visual' && decisionHash(entry) !== decisionHash(old)) error('同一帧的该维度已有结论，请用改动后的画面复测')
      row.results[index] = entry
    } else row.results.push(entry)
  }
  const replay = first === decisionHash(row.results)
  if (!replay) publish(dir, entries)
  return { ...compactReport(row), replay }
}
