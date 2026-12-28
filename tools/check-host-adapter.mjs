import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createDrawAiHost, DIAGNOSTICS_PATH } from '../lib/drawai-host.js'
import { createLocalEditor } from '../lib/studio/local.js'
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
const previousHome = process.env.DRAWAI_HOME
const previousLegacy = process.env.DSH_HOME
let studio
const ok = async (promise) => {
  const { payload } = await promise
  assert.ok(payload.ok, payload.error)
  return payload
}
try {
  process.env.DRAWAI_HOME = resolve(base, 'profile')
  process.env.DSH_HOME = resolve(base, 'legacy')
  studio = createLocalEditor({ workspace: resolve(base, 'studio'), projectLibrary: resolve(base, 'library') })
  // Check the shipped Studio adapter too. Sharing a missing registration in
  // both synthetic hosts must not make this comparison pass.
  const names = [...dsh.tools.keys()]
  assert.deepEqual(names, [
    'shotcraft_search', 'mg_style', 'audio_asset', 'diagram_read', 'diagram_export', 'motion_task',
    'motion_project', 'motion_edit', 'motion_spec', 'motion_setup', 'motion_preview', 'motion_render',
    'motion_qa', 'motion_export', 'motion_assets', 'motion_sfx', 'motion_audio', 'motion_sync',
    'motion_audio_verify', 'motion_voice', 'diagram_apply',
  ])
  assert.deepEqual([...dsh.routes.keys()], [
    '/drawai/creator-previews', '/drawai/workbench', '/drawai/workbench/api', '/drawai/workbench/media',
    '/drawai/workbench/preview-media', '/drawai/workbench/output', '/drawai/workbench/bundle',
    '/drawai/api/diagnostics', '/drawai/api/save',
  ])
  const diagnostics = await studio.post(undefined, {}, DIAGNOSTICS_PATH)
  assert.deepEqual(diagnostics.registered, names)
  assert.deepEqual(diagnostics.pending, [])
  assert.deepEqual(diagnostics.failed, [])
  for (const [path, route] of dsh.routes) {
    const actual = studio.routeFor(path)
    assert.equal(actual?.path, path)
    assert.equal(actual.kind, route.kind)
  }
  assert.deepEqual([...local.tools.keys()], names)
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
  await assert.rejects(studio.tool('diagram_read', { path }), /文件不在当前工作目录或已打开工程内/)
  assert.equal((await studio.open(id)).path, path)
  assert.equal((await studio.post('read', { path })).doc.nodes[0].label, '接手')
  const fromStudio = await studio.tool('motion_project', { action: 'inspect', path })
  assert.equal(JSON.parse(fromStudio.details).revision, saved.revision)
  console.log('PASS 无 SDK 载入，共用 ' + dsh.tools.size + ' 个命令、' + dsh.routes.size + ' 个路由，授权隔离与画布、时间线互通')
} finally {
  dsh.dispose()
  local.dispose()
  studio?.close()
  if (previousHome === undefined) delete process.env.DRAWAI_HOME
  else process.env.DRAWAI_HOME = previousHome
  if (previousLegacy === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousLegacy
  rmSync(base, { recursive: true, force: true, maxRetries: 8 })
}
