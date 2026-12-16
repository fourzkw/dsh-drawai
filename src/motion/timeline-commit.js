// 时间线唯一提交入口：文档锁、revision 检查、结构校验和原子写盘在同一段临界区完成。
// 调用方只描述“要写什么”，不再各自复制锁与冲突处理。

import { syncCreativeNotes } from './creative-notes.js'
import { guardCreativeCommit } from './creative-guard.js'
import { withCanvasProjectLock } from './project-lock.js'
import { applyTimelineCommands, validateProjectTimeline } from './commands.js'
import { detachVideoPreviews } from './preview-media.js'
import { readTimeline, timelineExists, writeTimeline } from './timeline-store.js'
import { normalizeTimeline, timelineRevision } from './timeline.js'

function validationError(report) {
  const error = new Error('工程校验失败：' + report.errors.map((item) => item.message).join('；'))
  error.code = 'invalid_timeline'
  error.errors = report.errors
  error.warnings = report.warnings
  return error
}

function mergeWarnings(...groups) {
  const seen = new Set()
  const merged = []
  for (const group of groups) {
    for (const warning of Array.isArray(group) ? group : []) {
      const key = String(warning?.code || '') + '\n' + String(warning?.message || warning)
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(warning)
    }
  }
  return merged
}

/**
 * 在文档锁内读取当前时间线并提交一次修改。
 *
 * options:
 * - baseRevision: 调用方看到的 revision；不匹配时返回 conflict，不写盘。
 * - requireBase: 为 true 时缺失 baseRevision 直接拒绝。
 * - force: 显式覆盖 revision 检查；仍会做结构校验。
 * - operations: 执行一批 L1 命令。
 * - timeline: 提交整份规范化时间线。
 * - mutate(current): 读取当前值后返回新时间线，适合音频/旁白等领域操作。
 * - createIfMissing: 文件不存在时创建；已存在时只读取并返回，不覆盖。
 * - afterCommit(saved, context): 时间线写入成功后的同锁副作用。
 * - dryRun: 只校验并返回结果，不写盘。
 * - assumeLock: 调用方已经持有同一文档锁；只供包住多步素材处理的内部入口使用。
 */
export async function commitTimeline(dir, options = {}) {
  if (options.assumeLock === true) return commitTimelineUnlocked(dir, options)
  return withCanvasProjectLock(options.lockKey || dir, () => commitTimelineUnlocked(dir, options))
}

async function commitTimelineUnlocked(dir, options) {
  const missing = !timelineExists(dir)
  if (missing && options.createIfMissing !== true) readTimeline(dir)
  let current = missing ? null : readTimeline(dir)
  const previousRevision = current ? timelineRevision(current) : null
  const decisions = current ? { creative: structuredClone(current.creative) } : null

  if (missing && options.createIfMissing === true) {
    current = null
  } else if (!missing && options.createIfMissing === true) {
    return {
      conflict: false,
      created: false,
      previousRevision,
      revision: previousRevision,
      current,
      timeline: current,
      applied: [],
      warnings: [],
    }
  }

  if (options.requireBase === true && (typeof options.baseRevision !== 'string' || !options.baseRevision)) {
    const error = new Error('本次修改需要 baseRevision：请先读取当前工程 revision')
    error.code = 'base_revision_required'
    throw error
  }
  if (!options.force && typeof options.baseRevision === 'string' && options.baseRevision
    && options.baseRevision !== previousRevision) {
    return {
      conflict: true,
      previousRevision,
      revision: previousRevision,
      current,
      timeline: current,
      applied: [],
      warnings: [],
    }
  }

  let next
  let applied = []
  let commandWarnings = []
  if (Array.isArray(options.operations)) {
    if (!current) throw new Error('工程还没有时间线，不能执行命令集')
    const result = applyTimelineCommands(current, options.operations)
    next = result.timeline
    applied = result.applied
    commandWarnings = result.warnings
  } else if (typeof options.mutate === 'function') {
    if (!current) throw new Error('工程还没有时间线，不能执行增量修改')
    next = await options.mutate(current)
  } else if (options.timeline && typeof options.timeline === 'object') {
    next = options.timeline
  } else {
    throw new Error('commitTimeline 需要 operations、timeline 或 mutate')
  }

  try {
    next = normalizeTimeline(next)
  } catch (cause) {
    const error = new Error('工程校验失败：' + (cause?.message || String(cause)))
    error.code = 'invalid_timeline'
    error.errors = [{ code: 'invalid_timeline', message: cause?.message || String(cause) }]
    error.cause = cause
    throw error
  }
  detachVideoPreviews(next)
  if (decisions?.creative && !Object.hasOwn(next, 'creative')) next.creative = decisions.creative
  guardCreativeCommit(dir, decisions, next, options.creativeChange === true)
  const report = validateProjectTimeline(next)
  if (report.errors.length) throw validationError(report)
  const warnings = mergeWarnings(commandWarnings, report.warnings)
  const nextRevision = timelineRevision(next)
  if (options.reviewedRevision && options.reviewedRevision !== nextRevision)
    throw Error('时间线与试绘版本不一致，未写入，请重新提交')
  const context = {
    dir,
    current,
    previousRevision,
    revision: nextRevision,
    applied,
    warnings,
  }

  if (options.dryRun === true) {
    return {
      conflict: false,
      dryRun: true,
      created: Boolean(missing && options.createIfMissing === true),
      previousRevision,
      revision: nextRevision,
      timeline: next,
      applied,
      warnings,
    }
  }

  if (options.lockKey?.checkpoint && current && previousRevision !== nextRevision) {
    // Mutators may have edited current in place. Snapshot the actual previous head.
    const previous = readTimeline(dir)
    if (timelineRevision(previous) !== previousRevision) throw new Error('revision conflict，时间线已变化')
    await options.lockKey.checkpoint(previous)
    options.lockKey.verify()
    if (timelineRevision(readTimeline(dir)) !== previousRevision) throw new Error('revision conflict，时间线已变化')
  }
  if (next.creative?.locks?.length) guardCreativeCommit(dir, decisions, next, options.creativeChange === true)
  options.beforeWrite?.()
  const saved = writeTimeline(dir, next)
  if (typeof options.afterCommit === 'function') {
    await options.afterCommit(saved, { ...context, revision: timelineRevision(saved) })
  }
  if (previousRevision !== nextRevision && (options.creativeChange || decisions?.creative?.version === 2 ||
      saved.creative?.version === 2 || JSON.stringify(decisions?.creative) !== JSON.stringify(saved.creative))) {
    try { syncCreativeNotes(dir, saved) }
    catch (error) { warnings.push({ code: 'creative_notes', message: '工程已保存，创作摘要未更新。' + error.message }) }
  }
  return {
    conflict: false,
    created: Boolean(missing && options.createIfMissing === true),
    previousRevision,
    revision: timelineRevision(saved),
    timeline: saved,
    applied,
    warnings,
  }
}
