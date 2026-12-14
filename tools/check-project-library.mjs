import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { projectHost } from './project-test-host.mjs'
import { buildCanvas, parseCanvas } from '../lib/canvas-format.js'
import { canvasProjectDir, blankTimeline } from '../lib/motion/canvas-project.js'
import { writeTimeline } from '../lib/motion/timeline-store.js'

mkdirSync('.tmp', { recursive: true })
const base = mkdtempSync(resolve('.tmp', 'drawai-projects-'))
const host = projectHost(base)
const { connect, post, workbench, tool, library } = host
const ok = async (promise) => {
  const { status, payload } = await promise
  assert.equal(status, 200, payload?.error)
  assert.equal(payload.ok, true, payload.error)
  return payload
}
const denied = async (promise, pattern) => {
  const { payload } = await promise
  assert.equal(payload.ok, false, JSON.stringify(payload).slice(0, 200))
  if (pattern) assert.match(payload.error, pattern)
}
const tokenOf = ({ url }) => new URL(url, 'http://localhost').searchParams.get('token')
const root = connect('a').header.cwd
const b = connect('b')
const peer = connect('peer', 'b')
const reader = connect('reader', 'b', 'read-only')
try {
  const aTicket = (await ok(post('a', 'project-list'))).ticket
  const bTicket = (await ok(post('b', 'project-list'))).ticket
  assert.ok(aTicket && bTicket && aTicket !== bTicket)
  assert.equal(existsSync(library), false, '打开工程中心是只读的')
  await denied(post('a', 'project-list', {}, { origin: 'https://unrelated.invalid' }), /cross-origin/)
  await denied(post('b', 'project-create', { title: 'bad', ticket: aTicket }), /授权/)
  const original = await ok(post('a', 'project-create', { title: '拾音', ticket: aTicket }))
  const { id, path } = original
  assert.equal(host.sessions.get('a').roots.size, 1)
  assert.ok(host.sessions.get('a').roots.has(dirname(path)))
  const aCanvas = await ok(post('a', 'read', { path }))
  assert.equal(aCanvas.globalProject.title, '拾音')
  assert.equal(aCanvas.projectId, id)
  await denied(post('b', 'read', { path }))
  await assert.rejects(tool('b', 'motion_project', { action: 'inspect', path }), /授权/)
  await assert.rejects(tool('b', 'diagram_read', { path }), /授权/)
  await denied(post('b', 'workbench-session', { path }))
  await denied(post('b', 'project-open', { ticket: bTicket, id: '../../outside' }))
  const listing = (await ok(post('b', 'project-list'))).projects
  assert.equal(listing[0].linked, false)
  assert.ok(!JSON.stringify(listing).includes('Canvas.drawai'))
  const inB = await ok(post('b', 'project-open', { ticket: bTicket, id }))
  assert.equal(inB.path, path)
  assert.equal((await ok(post('b', 'project-list'))).projects[0].linked, true)
  await denied(post('b', 'read', { path: join(dirname(path), 'motion', 'timeline.json') }))
  await ok(post('b', 'focus', { path }))
  const first = await ok(post('a', 'workbench-session', { path }))
  const second = await ok(post('b', 'workbench-session', { path }))
  assert.equal(first.dir, second.dir)
  assert.equal(first.dir, join(dirname(path), 'motion'))
  const snapshot = await ok(workbench(tokenOf(first), 'reload'))
  const inspection = JSON.parse((await tool('b', 'motion_project', { action: 'inspect' })).details)
  assert.equal(inspection.revision, snapshot.revision)
  assert.equal(existsSync(join(b.header.cwd, '.drawai-motion')), false)
  const edited = await ok(workbench(tokenOf(second), 'save', { baseRevision: snapshot.revision,
    timeline: { ...snapshot.timeline, durationInFrames: 312 } }))
  assert.notEqual(edited.revision, snapshot.revision)
  const stale = await workbench(tokenOf(first), 'save', { baseRevision: snapshot.revision,
    timeline: { ...snapshot.timeline, durationInFrames: 600 } })
  assert.equal(stale.payload.conflict, true)
  assert.equal((await ok(workbench(tokenOf(first), 'reload'))).timeline.durationInFrames, 312)
  const canvasB = await ok(post('b', 'read', { path }))
  canvasB.doc.nodes.push({ id: 'mark', label: '拾音', x: 20, y: 30, w: 90, h: 36, style: '' })
  await ok(post('b', undefined, { path, doc: canvasB.doc, revision: canvasB.revision }))
  await denied(post('a', undefined, { path, doc: aCanvas.doc, revision: aCanvas.revision }), /conflict/)
  await denied(post('a', undefined, { path, doc: aCanvas.doc }), /版本/)
  const fresh = await ok(post('a', 'read', { path }))
  assert.equal(fresh.doc.nodes[0].label, '拾音')
  const approved = await ok(post('a', 'project-inventory', { ticket: aTicket, path }))
  assert.equal(approved.managed, true)
  await denied(post('a', 'project-import', { ticket: aTicket, path, title: '同名', version: approved.version }), /同一|已登记/)
  const copy = await ok(post('a', 'project-fork', { ticket: aTicket, path, title: '拾音·副本', version: approved.version }))
  assert.notEqual(copy.id, id)
  assert.equal(copy.fork, true)
  const other = await ok(post('a', 'workbench-session', { path: copy.path }))
  assert.notEqual(other.dir, first.dir)
  assert.equal((await ok(workbench(tokenOf(other), 'reload'))).revision, edited.revision)
  const copyCanvas = await ok(post('a', 'read', { path: copy.path }))
  copyCanvas.doc.nodes[0].label = '副本'
  await ok(post('a', undefined, { path: copy.path, doc: copyCanvas.doc, revision: copyCanvas.revision }))
  assert.equal((await ok(post('a', 'read', { path }))).doc.nodes[0].label, '拾音')
  const readTicket = (await ok(post('reader', 'project-list'))).ticket
  await ok(post('reader', 'project-open', { id, ticket: readTicket }))
  assert.equal(reader.roots.size, 0)
  await denied(post('reader', 'project-create', { title: 'readonly', ticket: readTicket }), /只读/)
  await denied(post('reader', undefined, { path, doc: fresh.doc, revision: fresh.revision }), /只读/)
  const peerTicket = (await ok(post('peer', 'project-list'))).ticket
  await ok(post('peer', 'project-open', { id, ticket: peerTicket }))
  assert.equal(peer.roots.size, 1)
  await ok(post('b', 'project-unlink', { ticket: bTicket, id }))
  assert.equal(b.roots.size + peer.roots.size, 0, '只撤销同一工作区的活动授权')
  await denied(post('peer', 'read', { path }))
  await denied(workbench(tokenOf(second), 'reload'))
  await denied(post('b', 'read', { path }))
  await ok(post('a', 'read', { path }))
  await ok(post('b', 'project-open', { ticket: bTicket, id }))
  await denied(workbench(tokenOf(second), 'reload'), /授权/)
  const newB = connect('b')
  await denied(post('b', 'read', { path }), /授权/)
  assert.equal(b.roots.size + newB.roots.size, 0)
  await denied(post('b', 'project-open', { ticket: bTicket, id }), /授权/)
  const file = join(first.dir, 'timeline.json')
  renameSync(file, file + '.bak')
  assert.equal((await ok(post('a', 'project-list'))).projects.find((row) => row.id === id).offline, true)
  await denied(post('a', 'workbench-session', { path }), /离线/)
  assert.equal(existsSync(file), false, '离线不能变成一条新时间线')
  renameSync(file + '.bak', file)
  await ok(post('a', 'project-open', { ticket: aTicket, id }))
  await ok(post('a', 'project-rename', { ticket: aTicket, id, title: '收音机' }))
  assert.equal((await ok(post('a', 'project-list'))).projects.find((row) => row.id === id).title, '收音机')

  const legacyPath = join(root, 'legacy.drawai')
  const native = buildCanvas({ nodes: [], edges: [] }, { format: 'drawai' }).text
  const legacyId = parseCanvas(native).projectId
  writeFileSync(legacyPath, native)
  const legacyDir = canvasProjectDir(root, legacyId)
  const inventory = () => ok(post('a', 'project-inventory', { path: legacyPath, ticket: aTicket }))
  const empty = await inventory()
  assert.equal(empty.timelineRevision, null)
  assert.equal(existsSync(legacyDir), false)
  mkdirSync(join(legacyDir, 'assets'), { recursive: true })
  mkdirSync(join(legacyDir, '.out'))
  const media = legacyPath + '.media'
  mkdirSync(join(media, 'clip-1'), { recursive: true })
  writeFileSync(join(legacyDir, 'assets', 'poster.png'), 'image')
  writeFileSync(join(media, 'clip-1', 'source.mp4'), 'clip')
  writeFileSync(join(legacyDir, '.out', 'cache.ts'), 'cache')
  writeFileSync(join(legacyDir, 'scene-intro.tsx'), 'export default () => null')
  writeFileSync(join(legacyDir, '.env'), 'discard')
  writeTimeline(legacyDir, { ...blankTimeline(), durationInFrames: 123,
    shots: [{ id: 'intro', recipeId: 'scene', file: 'scene-intro.tsx', sourceDurationFrames: 36 }] })
  const marker = await inventory()
  const migrate = (summary) => post('a', 'project-import', { ticket: aTicket, path: legacyPath, title: '导入', version: summary.version })
  writeFileSync(join(legacyDir, 'scene-intro.tsx'), 'export default () => "updated"')
  await denied(migrate(marker), /盘点/)
  const summary = await inventory()
  const imported = await ok(migrate(summary))
  assert.equal(imported.id, legacyId)
  const importedDir = dirname(imported.path)
  assert.equal(readFileSync(join(importedDir, 'motion', 'scene-intro.tsx'), 'utf8'), 'export default () => "updated"')
  assert.equal(readFileSync(join(importedDir, 'motion', 'assets', 'poster.png'), 'utf8'), 'image')
  assert.equal(readFileSync(join(imported.path + '.media', 'clip-1', 'source.mp4'), 'utf8'), 'clip')
  assert.equal(existsSync(join(importedDir, 'motion', '.out')), false)
  assert.equal(existsSync(join(importedDir, 'motion', '.env')), false)
  assert.equal(readFileSync(legacyPath, 'utf8'), native)
  await denied(post('a', 'workbench-session', { path: legacyPath }), /全局工程/)
  const legacy = await ok(post('a', 'read', { path: legacyPath }))
  await denied(post('a', undefined, { path: legacyPath, doc: legacy.doc, revision: legacy.revision }), /全局工程/)
  writeFileSync(join(importedDir, 'motion', 'assets', 'poster.png'), 'copy')
  assert.equal(readFileSync(join(legacyDir, 'assets', 'poster.png'), 'utf8'), 'image')
  symlinkSync(b.header.cwd, join(legacyDir, 'assets', 'outside'), 'junction')
  await assert.rejects(inventory(), /符号链接|目录联接/)
  assert.equal(readdirSync(join(library, 'projects')).some((name) => name.startsWith('.stage-')), false)
  host.dispose()
  assert.equal(host.sessions.get('a').roots.size, 0)
  const next = projectHost(base)
  try {
    next.connect('a')
    await denied(next.post('a', 'read', { path }))
    const catalog = await ok(next.post('a', 'project-list'))
    assert.equal(catalog.projects.length, 3)
    await ok(next.post('a', 'project-open', { ticket: catalog.ticket, id }))
    assert.equal((await ok(next.post('a', 'read', { path }))).doc.nodes[0].label, '拾音')
  } finally { next.dispose() }
  const older = projectHost(base, { legacy: true })
  try {
    older.connect('a')
    assert.equal((await ok(older.post('a', 'project-list'))).enabled, false)
    await ok(older.post('a', 'read', { path: legacyPath }))
  } finally { older.dispose() }
  console.log('PASS project center, two workspaces, conflict, media, import, independent fork, unlink, restart, offline and legacy isolation')
} finally {
  host.dispose()
  rmSync(base, { recursive: true, force: true, maxRetries: 3 })
}
