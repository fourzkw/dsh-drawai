import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join, relative, isAbsolute } from 'node:path'
import { buildCanvas } from '../src/canvas-format.js'
import { motionNodeData } from '../src/motion-core.js'
import { apply } from '../lib/index.js'

const parent = mkdtempSync(resolve('.tmp/motion-boundaries-'))
const root = join(parent, 'workspace')
const outside = join(parent, 'outside.svg')
mkdirSync(root)
writeFileSync(outside, '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')
process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(root, '.runtime-not-installed')
const node = (id) => ({ id, label: id, x: 0, y: 0, w: 320, h: 180, style: '', data: motionNodeData() })
const first = JSON.parse(buildCanvas({ meta: {}, nodes: [node('shared')], edges: [], layers: [{ id: '1' }] }, { format: 'drawai' }).text)
first.pages.push({ id: 'page-two', name: '第二页', doc: { meta: {}, nodes: [node('shared'), node('second')], edges: [], layers: [{ id: '1' }] } })
writeFileSync(join(root, 'first.drawai'), JSON.stringify(first, null, 2) + '\n')
writeFileSync(join(root, 'other.drawai'), buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] }, { format: 'drawai' }).text)

let readonly = false
const tools = [], session = { header: { cwd: root } }
const ctx = { tools: { register: (tool) => { tools.push(tool); return () => {} } }, webServer: { register: () => () => {} },
  fs: { resolve: async (p, o) => typeof p === 'object' ? p : { path: resolve(o?.cwd || root, p) },
    processPath: (target) => typeof target === 'string' ? target : target.path,
    contains: (a, b) => { const rel = relative(a.path, b.path); return !isAbsolute(rel) && !rel.startsWith('..') },
    stat: async (target) => existsSync(target.path) ? { size: readFileSync(target.path).length } : undefined,
    readText: async (target) => readFileSync(target.path, 'utf8'), writeText: async (target, text) => writeFileSync(target.path, text) },
  sessions: { get: (id) => id === 's' ? session : undefined },
  sandboxPolicy: { resolve: () => ({ mode: readonly ? 'read-only' : 'workspace-write', workspaceRoot: root }) },
  effect(fn) { return fn() } }

try {
  apply(ctx)
  const project = tools.find((x) => x.name === 'motion_project')
  const assets = tools.find((x) => x.name === 'motion_assets')
  const audio = tools.find((x) => x.name === 'motion_audio')
  const qa = tools.find((x) => x.name === 'motion_qa')
  const preview = tools.find((x) => x.name === 'motion_preview')
  const render = tools.find((x) => x.name === 'motion_render')
  const exec = { agent: { id: 's' } }
  const create = async (path, page) => JSON.parse((await project.execute({ action: 'create', path, page, prompt: 'page ' + page }, exec)).details)
  const a = await create('first.drawai', 0)
  const b = await create('first.drawai', 1)
  const c = await create('other.drawai', 0)
  assert.equal(a.dir, b.dir, '同一画布跨页只有一个工程')
  assert.notEqual(a.dir, c.dir, '不同画布必须隔离工程')
  assert.equal(a.projectId, b.projectId)
  assert.notEqual(a.projectId, c.projectId)
  assert.match(readFileSync(join(a.dir, 'BRIEF.md'), 'utf8'), /page 1/, '同工程更新会保留最后一份说明')
  assert.match(readFileSync(join(c.dir, 'BRIEF.md'), 'utf8'), /page 0/)
  await assert.rejects(assets.execute({ action: 'capture', path: 'first.drawai', page: 0, file: outside }, exec), /超出工作区/)
  await assert.rejects(audio.execute({ action: 'add', path: 'first.drawai', page: 0, file: outside }, exec), /超出工作区/)
  assert.ok(preview.parameters.properties.page && render.parameters.properties.page)
  await assert.rejects(preview.execute({ path: 'first.drawai', page: 0, frames: [0] }, exec), /环境未就绪|视频运行时|FFmpeg/)

  const report = join(a.dir, '.out', 'qa', 'framecq', 'previous.txt')
  mkdirSync(join(a.dir, '.out', 'qa', 'framecq'), { recursive: true })
  writeFileSync(report, 'unchanged')
  readonly = true
  await assert.rejects(qa.execute({ action: 'inspect', path: 'first.drawai', page: 0 }, exec), /只读/)
  await assert.rejects(preview.execute({ path: 'first.drawai', page: 0, frames: [0] }, exec), /只读/)
  assert.equal(readFileSync(report, 'utf8'), 'unchanged')
  console.log('工程跨画布隔离、同画布跨页复用、工作区路径和只读保护通过')
} finally { rmSync(parent, { recursive: true, force: true }) }
