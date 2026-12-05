import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join, relative, isAbsolute } from 'node:path'
import { buildCanvas } from '../src/canvas-format.js'
import { buildComposition, readTimeline } from '../lib/motion/project.js'
import { apply } from '../lib/index.js'

const root = mkdtempSync(resolve('.tmp/media-host-'))
process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(root, '.runtime-not-installed')
const canvas = join(root, 'test.drawai')
writeFileSync(canvas, buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] }, { format: 'drawai' }).text)
const registered = [], skills = [], session = { header: { cwd: root } }
const ctx = { tools: { register(tool) { registered.push(tool); return () => {} } }, webServer: { register() { return () => {} } },
  fs: { resolve: async (p, o) => typeof p === 'object' ? p : { path: resolve(o?.cwd || root, p) },
    processPath: (target) => typeof target === 'string' ? target : target.path,
    contains: (a, b) => { const p = relative(a.path, b.path); return !isAbsolute(p) && !p.startsWith('..') },
    stat: async (target) => existsSync(target.path) ? { size: readFileSync(target.path).length } : undefined,
    readText: async (target) => readFileSync(target.path, 'utf8'),
    writeText: async (target, text) => writeFileSync(target.path, text) },
  sessions: { get: (id) => id === 's' ? session : undefined },
  sandboxPolicy: { resolve: () => ({ mode: 'workspace-write', workspaceRoot: root }) },
  get(name) { return name === 'skills' ? { register(skill) { skills.push(skill); return () => {} } } : undefined },
  effect(fn) { return fn() } }
try {
  apply(ctx)
  const videoSkill = skills.find((skill) => skill.name === 'drawai-video')
  assert.ok(videoSkill !== undefined, '插件应注册 drawai-video')
  assert.ok(videoSkill.content.includes('motion_assets {action:"list"}'), '内嵌技能应指引 AI 查看当前画布工程素材')
  assert.ok(videoSkill.content.includes('{action:"library",query:"纸张"}'), '内嵌技能应指引 AI 搜索插件素材库')
  assert.ok(videoSkill.content.includes('不要猜测插件或上游目录、从其他工程复制同名文件'), '内嵌技能应要求从插件素材库导入')
  assert.ok(videoSkill.content.includes('旧 motion_task 记录只用于查看和清理历史'), '内嵌技能应把旧任务限定为迁移记录')
  assert.ok(videoSkill.content.includes('同一份时间轴') || videoSkill.content.includes('同一时间轴'), '内嵌技能应说明预览与导出共用时间轴')

  const args = { path: 'test.drawai' }
  const exec = { agent: { id: 's' } }
  const tool = registered.find((x) => x.name === 'motion_assets')
  const projectTool = registered.find((x) => x.name === 'motion_project')
  const opened = JSON.parse((await projectTool.execute({ ...args, action: 'open' }, exec)).details)
  const project = opened.dir
  assert.ok(existsSync(join(project, 'timeline.json')), '无节点的空白画布也能定位工程')

  const list = await tool.execute({ ...args, action: 'library', query: '钢琴' }, exec)
  const soundId = JSON.parse(list.details)[0].id
  const imported = JSON.parse((await tool.execute({ ...args, action: 'use', assetId: soundId }, exec)).details)
  assert.equal(imported.kind, 'audio')
  assert.ok(existsSync(join(project, 'assets', imported.file)))
  assert.match(imported.use, /motion_audio|时间轴/)
  const audio = registered.find((x) => x.name === 'motion_audio')
  await audio.execute({ ...args, action: 'add', file: imported.file, role: 'sfx', at: 0 }, exec)
  assert.equal(readTimeline(project).audio[0].file, imported.file)
  assert.equal(buildComposition(project).audio[0].file, imported.file)

  const paperList = await tool.execute({ ...args, action: 'library', query: '纸张' }, exec)
  const image = JSON.parse((await tool.execute({ ...args, action: 'use', assetId: JSON.parse(paperList.details)[0].id }, exec)).details)
  assert.equal(image.kind, 'image')
  assert.equal(image.use, '在剪辑工作台把素材添加到播放头')
  assert.ok(existsSync(join(project, 'assets', image.file)))
  const listed = JSON.parse((await tool.execute({ ...args, action: 'list' }, exec)).details)
  assert.ok(listed.some((item) => item.file === imported.file))
  assert.ok(listed.some((item) => item.file === image.file))

  await assert.rejects(registered.find((x) => x.name === 'motion_render').execute({ ...args, action: 'apply', jobId: 'old' }, exec), /不支持动作|没有 apply|must be one of/)
  console.log('宿主素材库：空画布工程定位、图片/音频导入、时间轴登记和旧 apply 拒绝通过')
} finally { rmSync(root, { recursive: true, force: true }) }
