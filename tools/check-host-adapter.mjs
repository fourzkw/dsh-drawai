import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createDrawAiHost } from '../lib/drawai-host.js'
import { projectHost } from './project-test-host.mjs'

// Fail even on a developer machine where the SDK happens to be installed.
const isolated = spawnSync(process.execPath, ['--input-type=module', '-e', [
  "import { register } from 'node:module'",
  "register('data:text/javascript,' + encodeURIComponent(\"export function resolve(id, ctx, next) { if(id.startsWith('@deepseek-ai/')) throw Error('unavailable: '+id); return next(id,ctx) }\"), import.meta.url)",
  "const { createDrawAiHost } = await import('./lib/drawai-host.js')",
  "if(typeof createDrawAiHost !== 'function') throw Error('missing host')",
  "await import('./lib/index.js').then(() => { throw Error('missing SDK guard') }, (error) => { if(!/unavailable: @deepseek-ai/.test(error.message)) throw error })",
].join('\n')], { encoding: 'utf8', windowsHide: true })
assert.equal(isolated.status, 0, isolated.stderr)
mkdirSync('.tmp', { recursive: true })
const base = mkdtempSync(resolve('.tmp', 'host-adapter-'))
const dsh = projectHost(base)
const local = projectHost(base, { entry: createDrawAiHost })
const ok = async (promise) => {
  const { payload } = await promise
  assert.ok(payload.ok, payload.error)
  return payload
}
try {
  assert.deepEqual([...local.tools.keys()], [...dsh.tools.keys()])
  assert.deepEqual([...local.routes.keys()], [...dsh.routes.keys()])
  for (const tool of local.tools.values()) assert.equal(typeof tool.execute, 'function')
  dsh.connect('d')
  local.connect('l')
  const { ticket } = await ok(dsh.post('d', 'project-list'))
  const { path, id } = await ok(dsh.post('d', 'project-create', { ticket, title: '共同创作' }))
  await assert.rejects(local.tool('l', 'diagram_read', { path }), /授权/)
  const other = await ok(local.post('l', 'project-list'))
  assert.equal(other.projects[0].id, id)
  assert.equal((await ok(local.post('l', 'project-open', { id, ticket: other.ticket }))).path, path)
  const canvas = await ok(local.post('l', 'read', { path }))
  canvas.doc.nodes.push({ id: 'n', x: 12, y: 20, w: 110, h: 40, label: '接手', style: '' })
  await ok(local.post('l', undefined, { path, doc: canvas.doc, revision: canvas.revision }))
  assert.equal((await ok(dsh.post('d', 'read', { path }))).doc.nodes[0].label, '接手')
  const inspect = async (host, who) => JSON.parse((await host.tool(who, 'motion_project', { action: 'inspect', path })).details)
  const revision = (await inspect(dsh, 'd')).revision
  const { operations } = JSON.parse((await local.tool('l', 'motion_edit', { action: 'assist', path,
    assist: { sections: [{ title: '旋钮', durationFrames: 60 }] } })).details)
  await local.tool('l', 'motion_edit', { action: 'apply', path, baseRevision: revision, operations })
  const saved = await inspect(dsh, 'd')
  assert.notEqual(saved.revision, revision)
  assert.equal(saved.revision, (await inspect(local, 'l')).revision)
  console.log('PASS 无 SDK 载入，共用 ' + dsh.tools.size + ' 个命令、' + dsh.routes.size + ' 个路由，授权隔离与画布、时间线互通')
} finally {
  dsh.dispose()
  local.dispose()
  rmSync(base, { recursive: true, force: true, maxRetries: 8 })
}
