// 时间线唯一提交入口：文档锁、revision 检查、结构校验和原子写盘在同一段临界区完成。
// 调用方只描述“要写什么”，不再各自复制锁与冲突处理。

import { syncCreativeNotes } from './creative-notes.js'
import { guardCreativeCommit } from './creative-guard.js'
import { withCanvasProjectLock } from './project-lock.js'
import { prepareTimeline, readTimeline, timelineExists, writePreparedTimeline } from './timeline-store.js'
import { timelineRevision } from './timeline.js'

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
  const current = missing ? null : readTimeline(dir)
  const previousRevision = current ? timelineRevision(current) : null
  const decisions = current ? { creative: structuredClone(current.creative) } : null

  if (!missing && options.createIfMissing === true) {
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

  const operations = Array.isArray(options.operations) ? options.operations : undefined
  let input
  if (operations) {
    if (!current) throw new Error('工程还没有时间线，不能执行命令集')
    input = current
  } else if (typeof options.mutate === 'function') {
    if (!current) throw new Error('工程还没有时间线，不能执行增量修改')
    input = await options.mutate(current)
  } else if (options.timeline && typeof options.timeline === 'object') {
    input = options.timeline
  } else {
    throw new Error('commitTimeline 需要 operations、timeline 或 mutate')
  }

  const { timeline: next, applied, warnings } = prepareTimeline(input, { operations })
  if (decisions?.creative && !Object.hasOwn(next, 'creative')) next.creative = decisions.creative
  guardCreativeCommit(dir, decisions, next, options.creativeChange === true)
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
    if (next.creative?.locks?.length) guardCreativeCommit(dir, decisions, next, options.creativeChange === true)
  }
  options.beforeWrite?.()
  const saved = writePreparedTimeline(dir, next, nextRevision)
  if (typeof options.afterCommit === 'function') {
    await options.afterCommit(saved, context)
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
    revision: nextRevision,
    timeline: saved,
    applied,
    warnings,
  }
}
