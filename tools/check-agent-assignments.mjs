import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
import { createConnection, revokeConnection } from '../lib/studio/connections.js'
import { connectAgent } from '../lib/studio/agent.js'
import { agentFixture, client } from './check-agent-bridge.mjs'

const f = await agentFixture()
const { move, grant, command, id, path, host, read, post } = f
const alt = createConnection({ projectId: id, clipId: 'radio-1', label: '分镜师', propose: true })
const viewer = createConnection({ projectId: id, label: '访客' })
const cli = fileURLToPath(new URL('../lib/studio/cli.js', import.meta.url))
const server = client(process.execPath, [cli, 'mcp', '--connection', alt.id])
const connections = []
try {
  const { url, dir } = await post('workbench-session', { path })
  const token = new URL(url, 'http://localhost').searchParams.get('token')
  const ledger = join(dir, '.agent-assignments.json')
  const workbench = async (action, fields) => {
    const { payload } = await host.workbench(token, action, fields)
    if (!payload.ok) throw Error(payload.error)
    return payload
  }
  const manage = (args) => workbench('agent-assignments', args)
  const task = async (id) => (await manage()).tasks.find((v) => v.id === id)
  const local = async (action, args = {}) => JSON.parse((await host.tool('dsh', 'motion_edit', { path, action, ...args })).details)
  const agents = await Promise.all([grant, alt, viewer].map((g) => connectAgent({ connection: g.id })))
  connections.push(...agents)
  const [a, b, ro] = agents
  const { routes, revision } = await manage()
  const route = routes.find((v) => v.label === 'Codex')?.id
  assert.ok(route, JSON.stringify(routes))
  assert.equal(routes.length, 4)
  assert.ok(!JSON.stringify(routes).includes(grant.id))
  await assert.rejects(ro.call('assignments', {}), /授权/)
  await assert.rejects(ro.call('assignment', {}), /授权/)
  const make = { verb: 'create', requestId: 'batch', baseRevision: revision, items: [
    { clipId: 'radio-1', brief: '调频速度快一点' },
    { clipId: 'radio-1', route, brief: '特殊指示' },
    { clipId: 'radio-2', route: 'dsh', brief: '末尾落幅' },
    { clipId: 'radio-0', brief: '起幅再收敛一点' },
  ] }
  await assert.rejects(manage({ ...make, items: [...make.items, { ...make.items[2], route }] }), /权限/)
  assert.equal((await manage()).tasks.length, 0)
  const { tasks } = await manage(make)
  const [pool, secret, dsh, intro] = tasks
  assert.equal(tasks.length, 4)
  assert.deepEqual((await manage(make)).tasks, tasks)
  await assert.rejects(manage({ ...make, items: make.items.slice(1) }), /请求号/)
  assert.deepEqual((await a.call('assignments', {})).tasks.map((v) => v.id), [pool.id, secret.id])
  const shown = (await b.call('assignments', {})).tasks
  assert.deepEqual(shown.map((v) => v.id), [pool.id])
  assert.ok(!JSON.stringify(shown).includes('特殊指示'))
  assert.deepEqual((await local('assignments')).tasks.map((v) => v.id), [pool.id, dsh.id, intro.id])
  const claim = (row, requestId = 'claim') => ({ assignmentId: row.id, requestId, taskAction: 'claim' })
  await assert.rejects(b.call('assignment', claim(secret)), /范围/)
  await assert.rejects(local('assignment', claim(secret)), /范围/)
  await assert.rejects(b.call('assignment', claim(intro)), /范围/)
  console.log('PASS 用户批量派发、幂等性、指定连接、DSH 与镜头范围隔离')
  const run = (g, args) => command('assignment', '--connection', g.id, '--json', JSON.stringify(args))
  const results = await Promise.allSettled([run(grant, claim(pool)), run(alt, claim(pool))])
  assert.equal(results.filter((v) => v.status === 'fulfilled').length, 1, results.map((v) => v.reason).join(' '))
  const win = results.findIndex((v) => v.status === 'fulfilled')
  assert.match(results[1 - win].reason.message, /已被领取/)
  const { claimId } = results[win].value
  const owner = agents[win], other = agents[1 - win]
  assert.ok(claimId)
  const retry = await owner.call('assignment', claim(pool))
  assert.ok(retry.replayed && retry.claimId === claimId)
  const assigned = await task(pool.id)
  const userList = JSON.stringify(await manage())
  assert.ok(!userList.includes(claimId) && !userList.includes(grant.id) && !userList.includes(alt.id))
  await assert.rejects(manage({ verb: 'cancel', id: pool.id, tag: pool.tag, baseRevision: revision }), /刷新/)
  const bind = { assignmentId: pool.id, claimId }
  const renew = { ...bind, requestId: 'extend', taskAction: 'renew' }
  await assert.rejects(other.call('assignment', renew), /其他连接/)
  await assert.rejects(other.call('propose', { ...move, ...bind }), /其他连接/)
  const extended = await owner.call('assignment', renew)
  assert.ok(extended.task.expiresAt >= assigned.expiresAt)
  assert.ok((await owner.call('assignment', renew)).replayed)
  const release = { ...bind, requestId: 'release', taskAction: 'release' }
  assert.equal((await owner.call('assignment', release)).task.status, 'open')
  assert.ok((await owner.call('assignment', release)).replayed)
  await assert.rejects(owner.call('assignment', claim(pool)), /已使用/)
  await assert.rejects(owner.call('propose', { ...move, ...bind }), /已失效/)
  console.log('PASS 两个独立 CLI 进程竞领同一镜头仅一方成功，身份校验、续期、归还、重试')
  await server.call('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'assignment-check', version: '1.0' } })
  server.notify('notifications/initialized')
  const names = (await server.call('tools/list')).tools.map((v) => v.name)
  assert.ok(names.includes('drawai_assignments') && names.includes('drawai_assignment') && !names.includes('drawai_edit'))
  const tool = async (name, args) => {
    const result = await server.call('tools/call', { name: 'drawai_' + name, arguments: args })
    if (result.isError) throw Error(result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  const lease = await tool('assignment', claim(pool, 'claimMCP'))
  assert.equal((await tool('assignments', {})).tasks[0].mine, true)
  assert.equal((await a.call('assignments', {})).tasks[0].mine, false)
  const before = readFileSync(ledger, 'utf8')
  const edit = await local('apply', { baseRevision: revision, operations: f.restricted.operations })
  const submit = { ...move, requestId: 'proposal1', baseRevision: edit.revision, assignmentId: pool.id, claimId: lease.claimId }
  const result = await tool('propose', submit)
  const candidate = result.candidate
  assert.equal(candidate.assignmentId, pool.id)
  assert.equal(candidate.assignmentAttempt, 1)
  assert.equal((await tool('propose', submit)).candidate.id, candidate.id)
  assert.ok(!JSON.stringify(result).includes(lease.claimId))
  assert.ok(!readFileSync(join(dir, 'candidates.json'), 'utf8').includes(lease.claimId))
  assert.equal((await read()).revision, edit.revision)
  assert.equal(JSON.parse(readFileSync(ledger, 'utf8')).tasks.find((v) => v.id === pool.id).status, 'review')
  // Simulate abrupt exit after the candidate was persisted, before the ledger rename.
  writeFileSync(ledger, before)
  const pending = await task(pool.id)
  assert.equal(pending.status, 'review')
  assert.equal(pending.candidateId, candidate.id)
  await assert.rejects(manage({ verb: 'cancel', id: pool.id, tag: pending.tag, baseRevision: edit.revision }), /候选/)
  await assert.rejects(b.call('assignment', claim(pool, 'again')), /已处理/)
  const preview = await workbench('review-candidate', { id: candidate.id })
  const accepted = await workbench('decide-candidate', { id: candidate.id, decision: 'accept',
    baseRevision: edit.revision, reviewKey: preview.reviewKey })
  assert.notEqual(accepted.revision, edit.revision)
  assert.equal((await task(pool.id)).status, 'accepted')
  assert.equal((await tool('assignments', {})).tasks[0].status, 'accepted')
  await assert.rejects(a.call('assignment', claim(secret)), /已变化/)
  await assert.rejects(local('assignment', claim(dsh)), /已变化/)
  console.log('PASS MCP 交稿、跨镜头编辑兼容、审核前原稿保持不变、双写中断恢复、同镜头变更失效')

  const reopen = (row, route, brief = row.brief) => manage({ verb: 'reopen', id: row.id, tag: row.tag,
    brief, route, baseRevision: accepted.revision })
  const next = (await reopen(await task(pool.id), 'dsh', '调频旋钮提前 6 帧')).tasks[0]
  assert.equal(next.attempt, 2)
  assert.equal((await task(next.id)).status, 'open')
  assert.ok(!(await a.call('assignments', {})).tasks.some((v) => v.id === next.id))
  const dshLease = await local('assignment', claim(next, 'dshClaim'))
  const dshArgs = { baseRevision: accepted.revision, assignmentId: next.id, claimId: dshLease.claimId }
  await assert.rejects(local('propose', { ...dshArgs, requestId: 'wrongShot', operations: [
    { op: 'update_clip', clipId: 'radio-2', patch: { opacity: .88 } },
  ] }), /范围/)
  const second = await local('propose', { ...dshArgs, requestId: 'second', operations: [
    { op: 'update_clip', clipId: 'radio-1', patch: { opacity: .88 } },
  ] })
  assert.equal(second.candidate.assignmentAttempt, 2)
  await workbench('decide-candidate', { id: second.candidate.id, decision: 'reject' })
  assert.equal((await task(next.id)).status, 'rejected')
  assert.equal((await read()).revision, accepted.revision)
  const open = (await reopen(await task(secret.id), route)).tasks[0]
  const stale = await a.call('assignment', claim(open, 'late'))
  const json = JSON.parse(readFileSync(ledger, 'utf8'))
  json.tasks.find((v) => v.id === open.id).claim.expiresAt = Date.now() - 1
  writeFileSync(ledger, JSON.stringify(json))
  assert.equal((await task(open.id)).status, 'open')
  await assert.rejects(a.call('assignment', { taskAction: 'renew', requestId: 'lateAgain', assignmentId: open.id,
    claimId: stale.claimId }), /失效/)
  const reclaim = await a.call('assignment', claim(open, 'reclaim'))
  assert.notEqual(reclaim.claimId, stale.claimId)
  revokeConnection(grant.id, id)
  await assert.rejects(a.call('assignments', {}), /撤回|授权/)
  const claimed = await task(open.id)
  await assert.rejects(reopen(claimed, route), /失效/)
  const recast = (await reopen(claimed, 'all')).tasks[0]
  assert.equal(recast.status, 'open')
  assert.ok(!recast.author && !recast.expiresAt)
  await manage({ verb: 'cancel', id: recast.id, tag: recast.tag, baseRevision: accepted.revision })
  assert.equal((await task(recast.id)).status, 'cancelled')
  host.connect('reader', 'other', 'read-only')
  const readOnlyPost = async (action, fields) => {
    const { payload } = await host.post('reader', action, fields)
    assert.ok(payload.ok, payload.error)
    return payload
  }
  const { ticket } = await readOnlyPost('project-list')
  await readOnlyPost('project-open', { ticket, id })
  const reader = await readOnlyPost('workbench-session', { path })
  const readToken = new URL(reader.url, 'http://localhost').searchParams.get('token')
  const readonly = (fields) => host.workbench(readToken, 'agent-assignments', fields)
  const snapshot = (await readonly()).payload
  assert.deepEqual(snapshot.routes, [])
  assert.equal(snapshot.tasks.length, 4)
  assert.match((await readonly({ ...make, baseRevision: accepted.revision })).payload.error, /只读/)
  writeFileSync(ledger, '{"version":99}')
  await assert.rejects(manage(make), /版本不兼容/)
  assert.equal(readFileSync(ledger, 'utf8'), '{"version":99}')
  assert.equal((await read()).revision, accepted.revision)
  console.log('PASS DSH 二次派发及退稿、过期、撤权、收回、只读及损坏文件保护')
} finally {
  await server.close()
  for (const a of connections) a.close()
  await f.close()
}
