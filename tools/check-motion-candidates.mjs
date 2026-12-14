import assert from 'node:assert/strict'
import { agentFixture } from './check-agent-bridge.mjs'
import { createConnection, revokeConnection } from '../lib/studio/connections.js'
import { connectAgent } from '../lib/studio/agent.js'
import { agentTools } from '../lib/studio/mcp.js'
import { withFileLease } from '../lib/motion/file-lease.js'
import { dirname } from 'node:path'

const f = await agentFixture()
const { host, path, post, command, read, restricted, move, id, knob, revision } = f
const tool = async (args) => JSON.parse((await host.tool('dsh', 'motion_edit', { path, ...args })).details)
const session = await post('workbench-session', { path })
let token = new URL(session.url, 'http://localhost').searchParams.get('token')
const wb = async (action, data) => {
  const { payload } = await host.workbench(token, action, data)
  if (!payload.ok) throw Error(payload.error)
  return payload
}
const list = async () => (await wb('candidates')).candidates
const preview = (id) => wb('review-candidate', { id })
const accept = (review, fields = {}) => wb('decide-candidate', { decision: 'accept',
  id: review.candidate.id, reviewKey: review.reviewKey, baseRevision: review.revision, ...fields })
const reject = (id) => wb('decide-candidate', { decision: 'reject', id })
const clips = (project) => project.timeline.tracks.flatMap((t) => t.clips)
const authorize = (n, label) => createConnection({ projectId: id, clipId: 'radio-' + n, label, propose: true })
const grant = authorize(1, '摄影')
const alt = authorize(2, '美术')
const agent = await connectAgent({ connection: grant.id })
const submit = (connection, params) => command('propose', '--connection', connection.id, '--json', JSON.stringify(params))
try {
  const names = agentTools(agent.grant).map((t) => t.name)
  assert.ok(names.includes('drawai_propose') && !names.includes('drawai_edit') && !names.includes('drawai_export'))
  await assert.rejects(agent.call('edit', move), /授权/)
  await assert.rejects(agent.call('propose', restricted), /授权/)
  await assert.rejects(agent.call('propose', { ...move, operations: [
    { op: 'update_clip', clipId: 'radio-1', patch: { startFrame: 2 } },
  ] }), /授权/)
  await assert.rejects(tool({ ...move, action: 'propose', operations: [...move.operations, ...restricted.operations] }), /一个片段/)
  assert.equal((await list()).length, 0)
  const [a, b, replay] = await Promise.all([submit(grant, move), submit(alt, restricted), submit(grant, move)])
  assert.equal(a.candidate.id, replay.candidate.id)
  assert.ok(replay.replayed || a.replayed)
  assert.equal((await list()).length, 2)
  assert.equal((await read()).revision, revision)
  const rows = (await agent.call('proposals')).candidates
  assert.equal(rows.length, 1)
  assert.equal(rows[0].author, '摄影')
  await assert.rejects(agent.call('frame', { frame: 45, candidateId: b.candidate.id }), /授权/)
  await assert.rejects(agent.call('propose', { ...move, description: '覆盖' }), /requestId/)
  console.log('PASS 两个进程提交独立候选、同请求去重、单片段授权与无副本试制')

  const dshVersion = await tool({ ...move, action: 'propose', requestId: 'dsh-version', description: 'DSH 试制' })
  const left = await preview(a.candidate.id)
  const right = await preview(b.candidate.id)
  assert.equal(left.rebased, false)
  assert.deepEqual(clips(left)[1].elementKeyframes[knob].map((v) => v.frame), [0, 36, 39])
  assert.deepEqual(clips({ timeline: left.current })[1].elementKeyframes[knob].map((v) => v.frame), [0, 24, 39])
  await assert.rejects(accept(left, { reviewKey: 'stale' }), /重新比较/)
  host.sessions.get('dsh').mode = 'read-only'
  await assert.rejects(accept(left), /只读|权限|授权/)
  await assert.rejects(reject(dshVersion.candidate.id), /只读|权限|授权/)
  host.sessions.get('dsh').mode = 'workspace-write'
  await assert.rejects(accept(left), /授权|失效/)
  const { ticket } = await post('project-list')
  await post('project-open', { ticket, id })
  token = new URL((await post('workbench-session', { path })).url, 'http://localhost').searchParams.get('token')
  const accepted = await accept(left)
  assert.ok(accepted.transactionId)
  await assert.rejects(accept(right), /版本已变化/)
  await assert.rejects(preview(dshVersion.candidate.id), /已变化/)
  assert.equal((await list()).find((v) => v.id === dshVersion.candidate.id).status, 'pending')
  const next = await preview(b.candidate.id)
  assert.equal(next.rebased, true)
  const attempts = await Promise.allSettled([accept(next), accept(next)])
  assert.equal(attempts.filter((item) => item.status === 'fulfilled').length, 1)
  const combined = await read()
  assert.deepEqual(clips(combined)[1].elementKeyframes[knob].map((v) => v.frame), [0, 36, 39])
  assert.equal(clips(combined)[2].opacity, .66)
  assert.equal((await reject(dshVersion.candidate.id)).candidate.status, 'rejected')
  assert.equal((await read()).revision, combined.revision)
  await tool({ action: 'undo', baseRevision: combined.revision })
  assert.equal((await read()).revision, accepted.revision)
  console.log('PASS 同片段变化保留冲突、不同片段重新比较后采用、拒绝和持久撤销')

  // Revocation while another window holds the write lease must fence the
  // queued operation, including the last check immediately before disk I/O.
  const { revision: baseRevision } = await read()
  const holder = Promise.withResolvers()
  const acquired = Promise.withResolvers()
  const lease = withFileLease(dirname(path), () => { acquired.resolve(); return holder.promise })
  await acquired.promise
  const queued = assert.rejects(agent.call('propose', { requestId: 'held', baseRevision, operations: [
    { op: 'update_clip', clipId: 'radio-1', patch: { opacity: .75 } },
  ] }), /撤回|授权/)
  try {
    await new Promise((resolve) => setTimeout(resolve, 180))
    revokeConnection(grant.id, id)
  } finally { holder.resolve() }
  await Promise.all([queued, lease])
  assert.equal((await list()).length, 3)
  console.log('PASS 在工程锁等待期间撤回 Agent，不产生过期候选')
} finally {
  agent.close()
  await f.close()
}
