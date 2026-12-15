// Local assignment ledger. The hidden file is excluded from project exports.
// A task gives no additional access to a timeline or a connection. The owner
// still reviews every proposal through the normal candidate workflow.
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkedPath } from '../project-transfer.js'
import { clipInterval } from './creative-policy.js'
import { decisionHash } from './creative-guard.js'
import { proposalDependencies, proposalTarget } from './proposal-scope.js'
import { withCanvasProjectLock } from './project-lock.js'
import { readTimeline } from './timeline-store.js'
import { timelineRevision } from './timeline.js'

const fileOf = (dir) => checkedPath(dir, join(dir, '.agent-assignments.json'), true)
const fileInfo = (file) => lstatSync(file, { throwIfNoEntry: false })
const active = (row) => ['open', 'claimed', 'review'].includes(row.status)
const stateError = (message) => Object.assign(new Error(message), { code: 'assignment_conflict' })
const denied = () => stateError('任务不存在或不在本次授权范围内')
const key = (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(v)
const digest = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const ttl = 30 * 60 * 1000
const limit = 1024 * 1024
const invalid = () => new Error('协作记录无效或版本不兼容，已保留原文件')
const text = (v, max) => typeof v === 'string' && v.length <= max && v.trim()
export const assignmentRoute = (id) => decisionHash(['drawai-agent', id])
export const assignmentActor = (sessionId, access) => ({
  owner: decisionHash([access ? 'external' : 'dsh', access?.principal || sessionId]),
  route: access ? assignmentRoute(access.principal) : 'dsh',
  label: String(access?.author || 'DSH').trim().slice(0, 48) || 'Agent',
  clipId: access?.clipId || '',
})
function validRow(v) {
  return key(v?.id) && text(v.clipId, 256) && text(v.brief, 1200) &&
    text(v.routeLabel, 80) && (['all', 'dsh'].includes(v.route) || digest(v.route)) &&
    Number.isSafeInteger(v.attempt) && v.attempt > 0 && Number.isSafeInteger(v.createdAt) &&
    Number.isSafeInteger(v.updatedAt) && Number.isSafeInteger(v.range?.startFrame) &&
    Number.isSafeInteger(v.range?.endFrame) && v.range.startFrame >= 0 && v.range.endFrame > v.range.startFrame &&
    text(v.baseRevision, 128) && digest(v.fingerprint) && digest(v.specification) && digest(v.request) &&
    ['open', 'claimed', 'review', 'accepted', 'rejected', 'cancelled'].includes(v.status) &&
    (!v.used || (Array.isArray(v.used) && v.used.length <= 16 && v.used.every(digest))) &&
    (v.author === undefined || text(v.author, 48)) && (v.candidateId === undefined || key(v.candidateId)) &&
    (v.status !== 'claimed' ? v.claim === undefined : (digest(v.claim?.owner) && key(v.claim.id) &&
      digest(v.claim.request) && Number.isSafeInteger(v.claim.expiresAt)))
}

function read(dir) {
  const file = fileOf(dir), info = fileInfo(file)
  if (!info) return []
  if (!info.isFile() || info.size > limit) throw invalid()
  let data
  try { data = JSON.parse(readFileSync(file, 'utf8')) } catch { throw invalid() }
  if (data?.version !== 1 || !Array.isArray(data.tasks) || data.tasks.length > 128 ||
      !data.tasks.every(validRow) || new Set(data.tasks.map((v) => v.id)).size !== data.tasks.length) throw invalid()
  return data.tasks
}

function save(dir, rows) {
  const live = rows.filter(active)
  if (live.length > 64) throw new Error('当前最多保留 64 项活动任务，请完成或取消部分任务')
  const history = rows.filter((row) => !active(row)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 50)
  const tasks = [...live, ...history]
  if (!tasks.every(validRow)) throw invalid()
  const raw = JSON.stringify({ version: 1, tasks })
  if (Buffer.byteLength(raw) > limit) throw new Error('协作记录过大，请精简任务说明')
  const file = fileOf(dir), tmp = checkedPath(dir, join(dir, '.assignment-' + randomUUID() + '.tmp'), true)
  try {
    writeFileSync(tmp, raw, { flag: 'wx', mode: 0o600, flush: true })
    renameSync(tmp, file)
  } finally { try { unlinkSync(tmp) } catch {} }
}

function expire(row, now) {
  if (row.status === 'claimed' && row.claim.expiresAt <= now) {
    row.updatedAt = row.claim.expiresAt
    row.status = 'open'
    delete row.claim
    delete row.author
  }
}

// The durable candidate is authoritative. If a process exits after its
// commit and before updating the task, readers can reconstruct that link
// without reapplying the command or issuing a second lease.
function reconcile(rows, candidates) {
  let changed = false
  for (const row of rows) {
    const linked = candidates.find((v) => v.assignmentId === row.id && v.assignmentAttempt === row.attempt)
    if (!linked || linked.clipId !== row.clipId) continue
    const status = ['pending', 'applying'].includes(linked.status) ? 'review' : linked.status
    if (row.candidateId === linked.id && row.status === status) continue
    Object.assign(row, { status, candidateId: linked.id, author: linked.author, updatedAt: linked.decidedAt || linked.createdAt })
    delete row.claim
    changed = true
  }
  return changed
}

export function syncAssignments(dir, candidates) {
  if (!candidates.some((v) => v.assignmentId)) return
  const rows = read(dir)
  if (reconcile(rows, candidates)) save(dir, rows)
}

function allowed(row, actor) {
  return !actor || ((!actor.clipId || actor.clipId === row.clipId) && (row.route === 'all' || row.route === actor.route))
}

function view(row, actor) {
  const { id, clipId, brief, status, createdAt, updatedAt, baseRevision, attempt, routeLabel, author, candidateId } = row
  return { id, clipId, brief, status, createdAt, updatedAt, baseRevision, attempt, routeLabel, author, candidateId,
    range: { startFrame: row.range.startFrame, endFrame: row.range.endFrame },
    ...(row.claim && { expiresAt: row.claim.expiresAt, ...(actor && { mine: row.claim.owner === actor.owner }) }),
    ...(!actor && { route: row.route, tag: decisionHash(row) }) }
}

function current(dir, candidates, now) {
  const rows = read(dir)
  reconcile(rows, candidates)
  for (const row of rows) expire(row, now)
  return rows
}

export function listAssignments(dir, { candidates = [], actor, now = Date.now() } = {}) {
  return current(dir, candidates, now).filter((v) => allowed(v, actor)).map((row) => view(row, actor))
}

function fields(dir, timeline, clipId) {
  const target = proposalTarget(timeline, clipId)
  const range = clipInterval(target)
  return { range, baseRevision: timelineRevision(timeline), fingerprint: proposalDependencies(dir, timeline, range) }
}

function verifyTarget(dir, timeline, row) {
  const info = fields(dir, timeline, row.clipId)
  if (info.fingerprint !== row.fingerprint || decisionHash(info.range) !== decisionHash(row.range))
    throw stateError('任务覆盖的画面、素材、声音或创作要求已变化，请用户核对后重新派发')
}

function setBrief(row, input, routes) {
  const brief = text(input.brief, 1200)
  if (!brief) throw new Error('请填写 1 至 1200 字的镜头要求')
  const target = routes.find((v) => v.id === (input.route || 'all') && (!v.clipId || v.clipId === row.clipId))
  if (!target) throw new Error('目标连接已失效或未获该片段的提案权限')
  Object.assign(row, { brief, route: target.id, routeLabel: target.label })
}

// Management is exposed only by the user's workbench. A grant can never
// acquire a wider role by requesting an assignment.
export function manageAssignments(dir, options) {
  return withCanvasProjectLock(options.lockKey || dir, () => {
    options.verify?.()
    const now = Date.now()
    const rows = current(dir, options.candidates(), now)
    const timeline = readTimeline(dir)
    if (timelineRevision(timeline) !== options.baseRevision) throw stateError('工程版本已变化，请重新加载后派发')
    const routes = options.routes()
    const changed = []
    if (options.action === 'create') {
      if (!Array.isArray(options.items) || !options.items.length || options.items.length > 24)
        throw new Error('一次可派发 1 至 24 个镜头任务')
      if (!key(options.requestId)) throw new Error('派发任务需要唯一请求号')
      const request = decisionHash([options.requestId, options.baseRevision])
      const specification = decisionHash(options.items)
      const previous = rows.filter((row) => row.request === request)
      if (previous.length) {
        if (previous.some((row) => row.specification !== specification)) throw stateError('请求号已用于另一组任务')
        return { tasks: previous.map((row) => view(row)), replayed: true }
      }
      for (const item of options.items) {
        if (!text(item?.clipId, 256)) throw new Error('请选择片段')
        const row = { id: randomUUID(), clipId: item.clipId, createdAt: now, updatedAt: now, attempt: 1,
          status: 'open', request, specification, ...fields(dir, timeline, item.clipId) }
        setBrief(row, item, routes)
        changed.push(row)
      }
      rows.unshift(...changed)
    } else {
      const row = rows.find((v) => v.id === options.id)
      if (!row || options.tag !== decisionHash(row)) throw stateError('任务已变化，请刷新后再操作')
      if (row.status === 'review') throw stateError('已有候选，请先比较并采用或拒绝')
      if (options.action === 'cancel' && active(row)) {
        row.status = 'cancelled'
      } else if (options.action === 'reopen') {
        setBrief(row, options, routes)
        Object.assign(row, fields(dir, timeline, row.clipId), { status: 'open', attempt: row.attempt + 1 })
        delete row.author
        delete row.candidateId
      } else throw stateError('任务状态不允许该操作')
      delete row.claim
      delete row.last
      row.updatedAt = now
      changed.push(row)
    }
    options.verify?.()
    save(dir, rows)
    return { tasks: changed.map((row) => view(row)) }
  })
}

function owned(row, actor, claimId) {
  if (!claimId || row.status !== 'claimed' || row.claim?.id !== claimId || row.claim.owner !== actor.owner)
    throw stateError('领取已失效或属于其他连接，请重新查看任务')
}

export function workAssignment(dir, options) {
  const { actor, action, id, requestId, claimId } = options
  if (!actor?.owner || !key(requestId) || !key(id) || !['claim', 'renew', 'release'].includes(action))
    throw new Error('任务操作需要有效的 assignmentId、requestId 和动作')
  return withCanvasProjectLock(options.lockKey || dir, () => {
    options.verify?.()
    const now = Date.now()
    const rows = current(dir, options.candidates(), now)
    const row = rows.find((v) => v.id === id)
    if (!row || !allowed(row, actor)) throw denied()
    const request = decisionHash([actor.owner, requestId])
    const reply = (replayed = false) => ({ task: view(row, actor), ...(replayed && { replayed }),
      ...(row.claim && { claimId: row.claim.id }), revision: timelineRevision(readTimeline(dir)) })
    if (row.last?.request === request && row.last?.action === action &&
        ((action === 'claim' && row.claim?.request === request) ||
         (action === 'release' && row.status === 'open' && row.last.token === decisionHash(claimId || '')) ||
         (action === 'renew' && row.claim?.id === claimId && row.claim?.owner === actor.owner))) return reply(true)
    if (row.used?.includes(request)) throw stateError('请求号已使用，请查阅任务当前状态')
    if (action === 'claim') {
      if (row.status !== 'open') throw stateError('任务已被领取或已处理，请刷新后选择其他任务')
      verifyTarget(dir, readTimeline(dir), row)
      row.status = 'claimed'
      row.author = actor.label
      row.claim = { id: randomUUID(), owner: actor.owner, request, expiresAt: now + ttl }
    } else {
      owned(row, actor, claimId)
      if (action === 'release') {
        row.status = 'open'
        delete row.author
        delete row.claim
      } else {
        verifyTarget(dir, readTimeline(dir), row)
        row.claim.expiresAt = now + ttl
      }
    }
    row.last = { action, request, token: decisionHash(claimId || '') }
    row.used = [...(row.used || []), request].slice(-16)
    row.updatedAt = now
    options.verify?.()
    save(dir, rows)
    return reply()
  })
}

// Called under the same cross-process project lock as candidate creation.
// A past claim, an unrelated clip or a changed layer must never satisfy it.
export function submissionLink(dir, currentTimeline, candidates, binding, clipId) {
  if (!binding) return {}
  const { actor, assignmentId, claimId } = binding
  const row = current(dir, candidates, Date.now()).find((v) => v.id === assignmentId)
  if (!row || !actor?.owner || !allowed(row, actor) || row.clipId !== clipId) throw denied()
  owned(row, actor, claimId)
  verifyTarget(dir, currentTimeline, row)
  return { assignmentId: row.id, assignmentAttempt: row.attempt }
}
