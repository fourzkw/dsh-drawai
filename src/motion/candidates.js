// A suggestion is a single-clip command list, never a second project. Re-run
// the same validation and lock checks at review and commit, even after restart.
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkedPath } from '../project-transfer.js'
import { clipInterval } from './creative-policy.js'
import { decisionHash, rangeState } from './creative-guard.js'
import { withCanvasProjectLock } from './project-lock.js'
import { commitTimeline } from './timeline-commit.js'
import { readTimeline } from './timeline-store.js'
import { timelineRevision } from './timeline.js'
import { diffTimelines } from './operation-loop.js'
import { appendTransaction } from './transaction-history.js'

const MAX_PENDING = 24
const MAX_BYTES = 8 * 1024 * 1024
const conflict = (reason) => Object.assign(new Error(reason), { code: 'candidate_conflict' })
const pathOf = (dir) => checkedPath(dir, join(dir, 'candidates.json'), true)
const statusOf = (file) => lstatSync(file, { throwIfNoEntry: false })
export function candidateRevision(dir) {
  try {
    const info = statusOf(pathOf(dir))
    return info ? [info.ino, info.size, info.mtimeMs].join('-') : ''
  } catch { return 'unknown' }
}

function load(dir) {
  const file = pathOf(dir)
  const info = statusOf(file)
  if (!info) return []
  if (!info.isFile() || info.size > MAX_BYTES) throw Error('候选记录无效或过大')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  if (data.version !== 1 || !Array.isArray(data.entries) || data.entries.length > 100 ||
    data.entries.some((v) => typeof v?.id !== 'string' || typeof v.clipId !== 'string' ||
      typeof v.author !== 'string' || typeof v.description !== 'string' ||
      !Array.isArray(v.actions) || !v.actions.every((a) => candidateActions.includes(a)) ||
      !Number.isSafeInteger(v.range?.startFrame) || !Number.isSafeInteger(v.range?.endFrame) ||
      !['pending', 'applying', 'accepted', 'rejected'].includes(v.status))) {
    throw Error('候选记录版本不兼容或格式无效，原记录已保留')
  }
  return data.entries
}

function save(dir, entries) {
  const file = pathOf(dir)
  const tmp = join(dir, '.candidates-' + randomUUID() + '.tmp')
  const queue = entries.filter((v) => ['pending', 'applying'].includes(v.status))
  const history = entries.filter((v) => ['accepted', 'rejected'].includes(v.status))
    .sort((a, b) => b.decidedAt - a.decidedAt).slice(0, 50)
  const payload = JSON.stringify({ version: 1, entries: [...queue, ...history] })
  if (Buffer.byteLength(payload) > MAX_BYTES) throw Error('候选记录过大，请先整理待审方案')
  try {
    writeFileSync(tmp, payload, { flag: 'wx', flush: true, mode: 0o600 })
    renameSync(tmp, file)
  } finally { try { unlinkSync(tmp) } catch {} }
}

function publicRow(row) {
  const { id, clipId, range, author, description, createdAt, status, baseRevision, actions, decidedAt, revision } = row
  return { id, clipId, range, author, description, createdAt, status, baseRevision, actions, decidedAt, revision }
}

function head(rows, id) {
  const row = rows.find((v) => v.id === id)
  if (!row || !['pending', 'applying'].includes(row.status)) throw conflict('候选已处理或不存在，请刷新列表')
  return row
}

export function listCandidates(dir) {
  return load(dir).map(publicRow)
}

export const candidateActions = Object.freeze(['shift_keyframes', 'set_motion_path', 'set_element_keyframes',
  'apply_animation_preset', 'set_keyframes', 'transform_clip', 'update_clip'])
export function candidateOperations(operations) {
  const id = operations?.[0]?.clipId
  if (!Array.isArray(operations) || !operations.length || operations.length > 200 ||
    !id || typeof id !== 'string' || Buffer.byteLength(JSON.stringify(operations)) > 192 * 1024) {
    throw Error('每份候选需要同一片段的 1 至 200 个操作，最大 192 KiB')
  }
  for (const cmd of operations) {
    if (!candidateActions.includes(cmd?.op) || cmd.clipId !== id || (cmd.op === 'update_clip' &&
      Object.keys(cmd.patch || {}).some((k) => !['appearance', 'opacity', 'parameters', 'transform'].includes(k)))) {
      throw Error('一份候选只能调整一个片段的动画、变换、外观或可编辑参数')
    }
  }
  return id
}

function target(timeline, id) {
  for (const track of timeline.tracks) {
    const clip = track.clips.find((c) => c.id === id)
    if (clip) {
      if (track.locked) throw conflict('目标轨道已锁定')
      return clip
    }
  }
  throw conflict('目标片段已移除或移动至其他合成')
}

// Include media contents, nested graphics, audio, transitions and approvals.
// A disjoint edit is allowed. Changing the visible result inside the same
// interval, even on another layer, requires a new proposal.
function dependencies(dir, timeline, range) {
  const state = rangeState(dir, timeline, range)
  const rows = new Set(state.rows.map((v) => v.id))
  const layers = timeline.tracks.filter((t) => rows.has(t.id)).map(({ clips, ...rest }) => rest)
  return decisionHash({ state, layers, creative: timeline.creative, audioMix: timeline.audioMix })
}

async function simulate(dir, current, operations, revision, lockKey) {
  const id = candidateOperations(operations)
  const original = target(current, id)
  const result = await commitTimeline(dir, { assumeLock: true, lockKey, operations, dryRun: true,
    baseRevision: revision, requireBase: true })
  if (result.conflict || timelineRevision(current) !== revision) throw conflict('revision conflict，工程已变化，请重新检查')
  if (result.revision === revision) throw Error('候选没有可见的参数变化')
  const changed = target(result.timeline, id)
  const expected = { ...current, tracks: current.tracks.map((t) => ({
    ...t, clips: t.clips.map((clip) => clip.id === id ? changed : clip),
  })) }
  if (result.revision !== timelineRevision(expected)) throw Error('本次操作会修改片段之外的内容')
  return { ...result, id, range: clipInterval(original), output: decisionHash(changed) }
}

export async function proposeCandidate(dir, options) {
  const { lockKey = dir, baseRevision, operations, author, description, requestKey, verify } = options
  return withCanvasProjectLock(lockKey, async () => {
    verify?.()
    const entries = load(dir)
    const requestHash = decisionHash({ baseRevision, operations, description })
    const existing = requestKey && entries.find((v) => v.requestKey === requestKey)
    if (existing) {
      if (existing.requestHash !== requestHash) throw Error('requestId 已用于另一项建议')
      return { candidate: publicRow(existing), replayed: true }
    }
    if (entries.filter((v) => ['pending', 'applying'].includes(v.status)).length >= MAX_PENDING) {
      throw Error('已有 24 份待审候选，请在工作台先处理部分方案')
    }
    const current = readTimeline(dir)
    const { id, range, output } = await simulate(dir, current, operations, baseRevision, lockKey)
    const row = { id: randomUUID(), clipId: id, range, baseRevision, status: 'pending', createdAt: Date.now(),
      author: String(author || 'Agent').trim().slice(0, 48), description: String(description || '').trim().slice(0, 400),
      actions: [...new Set(operations.map((v) => v.op))], operations, output,
      fingerprint: dependencies(dir, current, range), requestKey, requestHash }
    verify?.()
    save(dir, [row, ...entries])
    return { candidate: publicRow(row) }
  })
}

function checkDependencies(dir, current, row) {
  const targetRange = clipInterval(target(current, row.clipId))
  if (decisionHash(targetRange) !== decisionHash(row.range)) throw conflict('片段时间范围已变化，需要重新试制')
  if (dependencies(dir, current, targetRange) !== row.fingerprint) {
    throw conflict('片段、同段图层、素材、音轨或创作要求已变化。保留当前版本，请重新试制')
  }
}

async function compare(dir, current, row, lockKey) {
  const revision = timelineRevision(current)
  if (row.status === 'applying' && row.previous !== revision) {
    throw conflict(row.next === revision ? '上次已写入此方案，请核对画面后归档' : '上次采用中断，请先核对当前版本和修改历史')
  }
  checkDependencies(dir, current, row)
  const result = await simulate(dir, current, row.operations, revision, lockKey)
  if (result.id !== row.clipId || result.output !== row.output) throw conflict('动画计算结果与提案时不同，请重新试制')
  const reviewKey = decisionHash({ row, revision, output: result.revision })
  return { candidate: publicRow(row), revision, reviewKey, operations: row.operations,
    current, timeline: result.timeline, nextRevision: result.revision, rebased: revision !== row.baseRevision }
}

export function reviewCandidate(dir, { lockKey = dir, id }) {
  return withCanvasProjectLock(lockKey, () => compare(dir, readTimeline(dir), head(load(dir), id), lockKey))
}

function resolveRow(row, status, revision) {
  const { operations, previous, next, ...summary } = row
  return { ...summary, revision, status, decidedAt: Date.now() }
}

export function decideCandidate(dir, { lockKey = dir, id, baseRevision, reviewKey, decision, verify }) {
  return withCanvasProjectLock(lockKey, async () => {
    verify?.()
    const entries = load(dir)
    const row = head(entries, id)
    const index = entries.indexOf(row)
    const current = readTimeline(dir)
    const revision = timelineRevision(current)
    if (decision === 'reject') {
      const persisted = row.status === 'applying' && row.next === revision
      entries[index] = resolveRow(row, persisted ? 'accepted' : 'rejected', revision)
      save(dir, entries)
      return { candidate: publicRow(entries[index]), revision }
    }
    if (decision !== 'accept' || revision !== baseRevision) throw conflict('工程版本已变化，请重新比较后采用')
    const preview = await compare(dir, current, row, lockKey)
    if (typeof reviewKey !== 'string' || preview.reviewKey !== reviewKey) throw conflict('候选或预览版本已变化，请重新比较')
    let transactionId
    const committed = await commitTimeline(dir, {
      assumeLock: true, lockKey, baseRevision, requireBase: true, operations: row.operations,
      beforeWrite() {
        verify?.()
        checkDependencies(dir, current, row)
        // If the process dies between these two atomic files, the next review
        // can distinguish "not written" from "possibly applied". Never replay
        // an uncertain relative edit automatically.
        entries[index] = { ...row, status: 'applying', previous: revision, next: preview.nextRevision }
        save(dir, entries)
      },
      afterCommit(saved, context) {
        entries[index] = resolveRow(row, 'accepted', context.revision)
        try { save(dir, entries) } catch {
          context.warnings.push({ code: 'candidate_pending', message: '时间线已采用，候选状态待核对' })
        }
        try {
          transactionId = appendTransaction(dir, {
            kind: 'edit', description: '采用 ' + row.author + ' · ' + (row.description || row.clipId),
            baseRevision: revision, revision: context.revision, operations: row.operations,
            applied: context.applied, affected: diffTimelines(current, saved), before: current, after: saved,
          }).id
        } catch {
          context.warnings.push({ code: 'history_write_failed', message: '修改已保存，未能写入事务历史' })
        }
      },
    })
    if (committed.conflict) throw conflict('工程版本已变化，请重新比较')
    return { candidate: publicRow(entries[index]), revision: committed.revision, warnings: committed.warnings,
      transactionId, timeline: committed.timeline }
  })
}
