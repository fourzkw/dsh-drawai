import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { buildCanvas } from '../src/canvas-format.js'
import { motionNodeData } from '../src/motion-core.js'
import { canvasProjectDir } from '../lib/motion/canvas-project.js'
import { readTimeline, writeTimeline } from '../lib/motion/project.js'
import { apply } from '../lib/index.js'

mkdirSync('.tmp', { recursive: true })
const root = mkdtempSync(resolve('.tmp/pilot-host-'))
process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(root, 'runtime-not-installed')
try {
  const node = (id) => ({ id, label: id, x: 0, y: 0, w: 320, h: 180, style: '', data: motionNodeData() })
  const first = JSON.parse(buildCanvas({
    meta: {},
    nodes: [
      node('video'),
      { id: 'group', label: '图表组', x: 100, y: 100, w: 360, h: 200, style: 'group;container=1;fillColor=none;strokeColor=#445566;', data: {} },
      { id: 'group-copy', label: '组内文字', x: 125, y: 125, w: 180, h: 44, parent: 'group', style: 'text;html=1;', data: {} },
      { id: 'group-shape', label: '形状', x: 285, y: 190, w: 110, h: 55, parent: 'group', style: 'rounded=0;fillColor=#ffcc00;strokeColor=#223344;', data: {} },
      { id: 'outside', label: '不该出现', x: 1200, y: 100, w: 160, h: 50, style: '', data: {} },
    ],
    edges: [
      { id: 'group-edge', from: 'group-copy', to: 'group-shape', style: 'edgeStyle=orthogonalEdgeStyle;rounded=1;endArrow=classic;' },
      { id: 'outside-edge', from: 'group-shape', to: 'outside', style: 'edgeStyle=orthogonalEdgeStyle;' },
    ],
    layers: [{ id: '1' }],
  }, { format: 'drawai' }).text)
  const documentId = first.id
  first.pages.push({ id: 'page-two', name: '第二页', doc: { meta: {}, nodes: [node('second-page')], edges: [], layers: [{ id: '1' }] } })
  writeFileSync(join(root, 'first.drawai'), JSON.stringify(first, null, 2) + '\n')
  writeFileSync(join(root, 'other.drawai'), buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] }, { format: 'drawai' }).text)
  const tools = [], session = { header: { cwd: root } }
  const ctx = { tools: { register(tool) { tools.push(tool); return () => {} } }, webServer: { register() { return () => {} } },
    fs: { resolve: async (p, o) => typeof p === 'object' ? p : { path: resolve(o?.cwd || root, p) },
      processPath: (target) => typeof target === 'string' ? target : target.path,
      contains: (a, b) => { const p = relative(a.path, b.path); return !isAbsolute(p) && p !== '..' && !/^[.][.][\\/]/.test(p) },
      stat: async (target) => existsSync(target.path) ? { size: readFileSync(target.path).length } : undefined,
      readText: async (target) => readFileSync(target.path, 'utf8'), writeText: async (target, text) => writeFileSync(target.path, text) },
    sessions: { get: (id) => id === 's' ? session : undefined }, sandboxPolicy: { resolve: () => ({ mode: 'workspace-write', workspaceRoot: root }) },
    get() { return undefined }, effect(fn) { return fn() } }
  apply(ctx)
  const call = (name, args) => tools.find((tool) => tool.name === name).execute({ path: 'first.drawai', ...args }, { agent: { id: 's' } })
  const open = async (path, page = 0) => JSON.parse((await call('motion_project', { action: 'open', path, page })).details).dir
  const details = async (path, page = 0) => JSON.parse((await call('motion_project', { action: 'open', path, page })).details)

  const pageOne = await details('first.drawai', 0)
  const pageTwo = await open('first.drawai', 1)
  const [parallelOne, parallelTwo] = await Promise.all([open('first.drawai', 0), open('first.drawai', 1)])
  const other = await open('other.drawai', 0)
  const expected = canvasProjectDir(root, documentId)
  assert.equal(pageOne.dir, expected, '工程目录必须由画布持久 ID 决定')
  assert.equal(pageTwo, pageOne.dir, '翻页必须复用同一工程')
  assert.equal(parallelOne, pageOne.dir, '并发打开必须复用同一工程')
  assert.equal(parallelTwo, pageOne.dir, '并发翻页不得重建工程')
  assert.notEqual(other, pageOne.dir, '两份画布必须使用不同工程')
  assert.equal(pageOne.projectId, documentId)
  assert.equal(pageOne.timeline.tracks[0].clips.length, 0, '空白画布工程也能打开，时间轴从零开始')
  assert.ok(existsSync(join(pageOne.dir, 'timeline.json')))
  assert.ok(existsSync(join(other, 'timeline.json')), '没有节点的空白画布也要能建工程')

  const sceneSource = 'export default function Scene(){return null}\n'
  writeFileSync(join(pageOne.dir, 'scene-0.tsx'), sceneSource)
  const seeded = readTimeline(pageOne.dir)
  seeded.width = 640
  seeded.height = 360
  seeded.fps = 30
  seeded.durationInFrames = 90
  seeded.shots.push({ id: 'scene-old', recipeId: 'scene', kind: 'scene', label: '旧场景', name: '旧场景',
    file: 'scene-0.tsx', sourceDurationFrames: 90, startFrame: 0, durationFrames: 90 })
  seeded.tracks[0].clips.push({ id: 'clip-scene-old', shotId: 'scene-old', startFrame: 0, durationFrames: 90,
    inOffset: 0, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'cover' } })
  writeTimeline(pageOne.dir, seeded)
  await call('motion_project', { action: 'create', path: 'first.drawai', page: 0,
    spec: { width: 960, height: 540, fps: 24, duration: 4 }, prompt: '只更新规格，不清空已有时间轴' })
  const preserved = readTimeline(pageOne.dir)
  assert.ok(preserved.shots.some((source) => source.id === 'scene-old'), 'create 不能清空已有动画场景来源')
  assert.ok(preserved.tracks[0].clips.some((clip) => clip.id === 'clip-scene-old'), 'create 不能清空已有主轨片段')
  assert.equal(readFileSync(join(pageOne.dir, 'scene-0.tsx'), 'utf8'), sceneSource, 'create 不能重建或改写已有场景文件')
  assert.deepEqual([preserved.width, preserved.height, preserved.fps], [960, 540, 24], '显式规格仍应更新')

  renameSync(join(root, 'first.drawai'), join(root, 'moved.drawai'))
  const moved = await details('moved.drawai', 1)
  assert.equal(moved.dir, pageOne.dir, '同工作区移动/改名后必须定位到原工程')
  assert.equal(moved.projectId, documentId)

  const groupImport = await call('motion_project', { action: 'import', path: 'moved.drawai', page: 0, nodeIds: ['group'] })
  const groupImportDetails = JSON.parse(groupImport.details)
  const groupSource = groupImportDetails.sources[0]
  assert.equal(groupSource.kind, 'static')
  assert.ok(groupSource.width <= 380 && groupSource.height <= 220, '分组素材应按选区边界裁切：' + groupSource.width + '×' + groupSource.height)
  assert.ok(groupSource.sourceNodeIds.includes('group-copy') && groupSource.sourceNodeIds.includes('group-shape'),
    'motion_project import 选容器时必须带上子节点')
  const groupSvg = readFileSync(join(pageOne.dir, 'assets', groupSource.file), 'utf8')
  assert.match(groupSvg, /组内文字/, '分组素材丢了文字')
  assert.match(groupSvg, /data-edge-id="group-edge"/, '分组素材丢了内部连线')
  assert.equal(groupSvg.includes('不该出现'), false, '分组素材带进了选区外的节点')
  assert.equal(groupSvg.includes('outside-edge'), false, '分组素材带进了选区外的连线')
  assert.equal(/<rect[^>]*\/>/.test(groupSvg.split('<g ')[0]), false, '静态素材应保持透明背景')

  await assert.rejects(call('motion_render', { action: 'apply', jobId: 'anything' }), /不支持动作|没有 apply|must be one of/)
  // A self-contained TSX scene no longer needs the legacy video runtime.
  // Render one actual frame and verify that the legacy nodeId cannot change
  // where the result is stored or insert a blank node into the document.
  const before = readFileSync(join(root,'moved.drawai'))
  const start = JSON.parse((await call('motion_render', {
    action:'start', nodeId:'video', path:'moved.drawai', frames:[15],
  })).details)
  assert.equal(start.backend,'drawai')
  assert.equal(start.kind,'still')
  let job
  for (let n = 0; n < 600; n++) {
    job = JSON.parse((await call('motion_render',{action:'status',path:'moved.drawai',jobId:start.jobId})).details)
    if (!['queued','running'].includes(job.status)) break
    await delay(100)
  }
  assert.equal(job.status,'done',job.error)
  assert.equal(job.nodeId,documentId)
  assert.equal(job.frames[0].frame,15)
  assert.match(job.frames[0].sha256,/^[a-f0-9]{64}$/)
  assert.deepEqual(readFileSync(join(root,'moved.drawai')),before)
  console.log('Pilot host: one canvas → one project, cross-page/move/concurrent reuse and no blank-video-node/apply entry passed.')
} finally { rmSync(root, { recursive: true, force: true }) }
