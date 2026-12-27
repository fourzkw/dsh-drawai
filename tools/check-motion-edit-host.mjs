// motion_edit 宿主回归：AI 时间线命令必须原子、带版本校验，并能被工作台轮询读到。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { apply } from '../lib/index.js'
import { buildCanvas } from '../src/canvas-format.js'
import { timelineRevision } from '../src/motion/timeline.js'
import { writeTimeline } from '../src/motion/project.js'
import { canvasProjectDir } from '../src/motion/canvas-project.js'
import { movingBadge } from './motion-lottie-fixture.mjs'
import { movingScene, notationScene } from './motion-html-fixture.mjs'
import { glbFixture } from './motion-glb-fixture.mjs'

const root = mkdtempSync(join(tmpdir(), 'drawai-motion-edit-host-'))
const assetRoot = join(root, 'runtime-assets')
mkdirSync(join(assetRoot, 'fonts'), { recursive: true })
mkdirSync(join(assetRoot, 'media-library'), { recursive: true })
process.env.DRAWAI_ASSETS_DIR = assetRoot

const canvasPath = join(root, 'edit.drawai')
const canvasText = buildCanvas({
  meta: {},
  nodes: [],
  edges: [],
  layers: [{ id: '1' }],
}, { format: 'drawai', name: '命令层画布' }).text
writeFileSync(canvasPath, canvasText, 'utf8')
const projectId = JSON.parse(canvasText).id

const routes = []
const tools = []
const session = { header: { cwd: root }, requestHeader: () => ({ config: {} }) }
let readOnly = false
const ctx = {
  tools: { register(tool) { tools.push(tool); return () => {} } },
  webServer: { register(route) { routes.push(route); return () => {} } },
  fs: {
    resolve: async (path, options) => typeof path === 'object' ? path : { path: resolve(options?.cwd || root, path) },
    processPath: (target) => typeof target === 'string' ? target : target.path,
    contains: (base, target) => {
      const rel = relative(base.path, target.path)
      return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../')
    },
    stat: async (target) => existsSync(target.path) ? { size: readFileSync(target.path).length } : undefined,
    readText: async (target) => readFileSync(target.path, 'utf8'),
    writeText: async (target, text) => writeFileSync(target.path, text),
  },
  sessions: { get: (id) => id === 's' ? session : undefined },
  sandboxPolicy: { resolve: () => ({ mode: readOnly ? 'read-only' : 'workspace-write', workspaceRoot: root }) },
  effect(fn) { return fn() },
  get() { return undefined },
}
apply(ctx)

const editTool = tools.find((tool) => tool.name === 'motion_edit')
const projectTool = tools.find((tool) => tool.name === 'motion_project')
assert.ok(editTool && projectTool, 'motion_edit 与 motion_project 都必须注册')
assert.equal(tools.length, 21)
const exec = { agent: { id: 's' } }
const edit = (args) => editTool.execute({ path: 'edit.drawai', ...args }, exec)
const detailsOf = (result) => JSON.parse(result.details)

// 无工程、无会话时仍可按需读取工具说明，不触发工程初始化。
const help = detailsOf(await editTool.execute({ action: 'help' }, {}))
assert.match(help.code, /create_code_scene/)
assert.match(help.editing, /add_audio/)
for (const [select, recipe] of [['project', /baseDigest/], ['assist', /totalFrames/], ['media', /import_html/]]) {
  const topic = detailsOf(await editTool.execute({ action: 'help', select }, {}))
  assert.deepEqual(topic, { [select]: help[select] })
  assert.match(topic[select], recipe)
  assert.ok(editTool.parameters.properties.select.description.includes(select))
}
assert.deepEqual(detailsOf(await edit({ action: 'help', select: 'code' })), { code: help.code })
await assert.rejects(edit({ action: 'help', select: 'constructor' }), /帮助主题/)
assert.ok(editTool.description.length + editTool.parameters.properties.operations.description.length < 1000)

function fixture() {
  return {
    version: 2,
    width: 1280,
    height: 720,
    fps: 30,
    durationInFrames: 150,
    shots: [
      { id: 'scene-a', recipeId: 'scene', file: 'scene-0.tsx', sourceDurationFrames: 90 },
      { id: 'scene-b', recipeId: 'scene', file: 'scene-1.tsx', sourceDurationFrames: 90 },
      { id: 'still', recipeId: 'image', kind: 'image', file: 'still.svg', sourceDurationFrames: 1 },
    ],
    tracks: [
      {
        id: 'main', name: '主镜头', kind: 'video', role: 'main',
        clips: [
          { id: 'main-a', shotId: 'scene-a', startFrame: 0, durationFrames: 60, inOffset: 0, opacity: 1,
            transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'contain' } },
          { id: 'main-b', shotId: 'scene-b', startFrame: 60, durationFrames: 60, inOffset: 0, opacity: 1,
            transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'contain' } },
        ],
      },
      { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', clips: [] },
    ],
    audio: [],
  }
}

function routeOf(kind, path) {
  return routes.find((route) => route.kind === kind && route.path === path)
}

async function call(route, { body, headers = {} } = {}) {
  const listeners = {}
  const req = {
    method: 'POST',
    url: route.path,
    headers: { host: '127.0.0.1:3000', ...headers },
    on(event, fn) { listeners[event] = fn; return this },
  }
  const chunks = []
  let status = 0
  const res = {
    writeHead(code) { status = code },
    on() { return this }, once() { return this }, emit() { return false }, removeListener() {}, destroy() {},
    write(chunk) { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); return true },
    end(chunk) { if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))) },
  }
  queueMicrotask(() => {
    listeners.data?.(Buffer.from(JSON.stringify(body || {})))
    listeners.end?.()
  })
  await route.handler(req, res)
  const text = Buffer.concat(chunks).toString('utf8')
  let payload = null
  try { payload = JSON.parse(text) } catch { /* 非 JSON 响应 */ }
  return { status, payload, text }
}

try {
  const inspect = () => projectTool.execute({ action: 'inspect', path: 'edit.drawai' }, exec)
  readOnly = true
  await assert.rejects(inspect(), /motion_project create/)
  assert.equal(existsSync(canvasProjectDir(root, projectId)), false)
  readOnly = false
  const opened = await projectTool.execute({ action: 'open', path: 'edit.drawai' }, exec)
  assert.match(opened.summary, /剪辑工程/)
  const dir = canvasProjectDir(root, projectId)
  const timelineFile = join(dir, 'timeline.json')
  assert.ok(existsSync(timelineFile))

  const blank = detailsOf(await edit({ action: 'get' }))
  assert.equal(blank.clipCount, 0, '空白工程也要能通过 motion_edit 读取')
  assert.equal(blank.timeline, undefined, '默认轻量视图不能把完整 timeline 塞回上下文')
  assert.equal(typeof blank.revision, 'string')

  const seeded = writeTimeline(dir, fixture())
  const seededBytes = readFileSync(timelineFile)
  const seededDetails = detailsOf(await edit({ action: 'get' }))
  assert.equal(seededDetails.clipCount, 2)
  assert.equal(seededDetails.revision, timelineRevision(seeded))

  await assert.rejects(edit({
    action: 'apply',
    operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.5 } }],
  }), /baseRevision/)
  assert.ok(readFileSync(timelineFile).equals(seededBytes), '缺少 baseRevision 不能写盘')

  const dryRun = detailsOf(await edit({
    action: 'apply',
    baseRevision: seededDetails.revision,
    dryRun: true,
    operations: [
      { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 20, durationFrames: 30 },
      { op: 'split_clip', clipId: 'main-a', frame: 30 },
    ],
  }))
  assert.equal(dryRun.dryRun, true)
  assert.equal(dryRun.applied.length, 2)
  assert.ok(readFileSync(timelineFile).equals(seededBytes), 'dryRun 不能改磁盘')
  assert.equal(detailsOf(await edit({ action: 'get' })).revision, seededDetails.revision, 'dryRun 不能推进 revision')

  const stringDryRun = detailsOf(await edit({
    action: 'apply',
    baseRevision: seededDetails.revision,
    dryRun: true,
    operations: JSON.stringify([{ op: 'update_clip', clipId: 'main-b', patch: { opacity: 0.7 } }]),
  }))
  assert.equal(stringDryRun.applied.length, 1, '宿主把 operations 序列化成字符串时也要能还原')
  assert.ok(readFileSync(timelineFile).equals(seededBytes), '字符串 operations 的 dryRun 同样不能写盘')

  await assert.rejects(edit({
    action: 'apply',
    baseRevision: 'stale-revision',
    operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.5 } }],
  }), /revision conflict/)
  assert.ok(readFileSync(timelineFile).equals(seededBytes), 'revision 冲突不能覆盖磁盘')

  await assert.rejects(edit({
    action: 'apply',
    baseRevision: seededDetails.revision,
    operations: [
      { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 0, durationFrames: 12 },
      { op: 'split_clip', clipId: 'missing', frame: 4 },
    ],
  }), /找不到片段/)
  assert.ok(readFileSync(timelineFile).equals(seededBytes), '批次中途失败不能留下第一项的半成品')

  const applied = detailsOf(await edit({
    action: 'apply',
    baseRevision: seededDetails.revision,
    operations: [
      { op: 'split_clip', clipId: 'main-a', frame: 30 },
      { op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.4, transform: { x: 12 } } },
      { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 90, durationFrames: 20 },
    ],
  }))
  assert.equal(applied.applied.length, 3)
  assert.notEqual(applied.revision, seededDetails.revision)

  const afterApply = detailsOf(await edit({ action: 'get', includeTimeline: true }))
  const main = afterApply.timeline.tracks.find((track) => track.role === 'main')
  const mainA = main.clips.find((clip) => clip.id === 'main-a')
  const overlay = afterApply.timeline.tracks.find((track) => track.role === 'overlay').clips[0]
  assert.equal(main.clips.length, 3, '分割后主轨多出一段')
  assert.equal(mainA.opacity, 0.4)
  assert.deepEqual(mainA.transform, { x: 12, y: 0, scale: 1, rotation: 0, fit: 'contain' },
    'AI 局部 transform 不能重置未提供的字段')
  assert.equal(overlay.startFrame, 90)
  assert.equal(afterApply.timeline.revision, undefined, 'includeTimeline 也不能返回落盘派生字段')

  const validated = detailsOf(await edit({ action: 'validate' }))
  assert.deepEqual(validated.errors, [])
  assert.ok(Array.isArray(validated.warnings))

  readOnly = true
  const beforeReadOnlyReject = readFileSync(timelineFile)
  await assert.rejects(edit({
    action: 'apply',
    baseRevision: afterApply.revision,
    operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.2 } }],
  }), /只读/)
  assert.ok(readFileSync(timelineFile).equals(beforeReadOnlyReject), '只读会话不能改时间线')
  readOnly = false

  const saveRoute = routeOf('exact', '/drawai/api/save')
  const apiRoute = routeOf('prefix', '/drawai/workbench/api')
  assert.ok(saveRoute && apiRoute)
  const created = await call(saveRoute, {
    headers: { 'x-drawai-save': '1' },
    body: { action: 'workbench-session', sessionId: 's', path: 'edit.drawai', page: 0 },
  })
  assert.equal(created.status, 200, created.payload?.error)
  const token = new URL('http://x' + created.payload.url).searchParams.get('token')
  const reloaded = await call(apiRoute, { body: { action: 'reload', token } })
  assert.equal(reloaded.status, 200, reloaded.payload?.error)
  assert.equal(reloaded.payload.revision, afterApply.revision, '工作台轮询要看到 AI 写入后的 revision')
  assert.equal(reloaded.payload.timeline.tracks.find((track) => track.role === 'overlay').clips.length, 1,
    '工作台 reload 要载入 AI 新增的叠加片段')

  const operationsBase = reloaded.payload.revision
  const beforeOperations = readFileSync(timelineFile)
  const missingBase = await call(apiRoute, { body: { action: 'save', token,
    operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.5 } }] } })
  assert.equal(missingBase.status, 400)
  assert.match(missingBase.payload?.error || '', /baseRevision/)
  assert.ok(readFileSync(timelineFile).equals(beforeOperations), '变更集缺少 baseRevision 不能写盘')

  const emptyOperations = await call(apiRoute, { body: { action: 'save', token, baseRevision: operationsBase, operations: [] } })
  assert.equal(emptyOperations.status, 400)
  assert.match(emptyOperations.payload?.error || '', /operations 不能为空/)
  const malformedOperations = await call(apiRoute, { body: { action: 'save', token, baseRevision: operationsBase,
    operations: { op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.5 } } } })
  assert.equal(malformedOperations.status, 400)
  assert.match(malformedOperations.payload?.error || '', /必须是数组/)
  assert.ok(readFileSync(timelineFile).equals(beforeOperations), '非法变更集不能写盘')

  const staleOperations = await call(apiRoute, { body: { action: 'save', token, baseRevision: 'stale-revision',
    operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.3 } }] } })
  assert.equal(staleOperations.status, 200)
  assert.equal(staleOperations.payload.ok, false)
  assert.equal(staleOperations.payload.conflict, true)
  assert.equal(staleOperations.payload.revision, operationsBase)
  assert.ok(readFileSync(timelineFile).equals(beforeOperations), '工作台变更集 revision 冲突不能覆盖磁盘')

  const failedOperations = await call(apiRoute, { body: { action: 'save', token, baseRevision: operationsBase,
    operations: [
      { op: 'update_clip', clipId: 'main-b', patch: { opacity: 0.2 } },
      { op: 'split_clip', clipId: 'missing', frame: 10 },
    ] } })
  assert.equal(failedOperations.status, 400)
  assert.match(failedOperations.payload?.error || '', /找不到片段/)
  assert.ok(readFileSync(timelineFile).equals(beforeOperations), '工作台批次中途失败不能留下第一项的半成品')

  const operationsSaved = await call(apiRoute, { body: { action: 'save', token, baseRevision: operationsBase,
    operations: [
      { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 90, durationFrames: 10,
        clipId: 'wb-stable-overlay', newTrackId: 'wb-overlay' },
      { op: 'split_clip', clipId: 'main-b', frame: 90, rightClipId: 'wb-main-b-right' },
      { op: 'update_clip', clipId: 'main-b', patch: { opacity: 0.65 } },
      { op: 'set_keyframes', clipId: 'main-b', keyframes: [
        { frame: 0, property: 'opacity', value: 0.2, easing: 'linear' },
        { frame: 30, property: 'opacity', value: 1, easing: 'easeInOut' },
      ] },
      { op: 'add_audio', cueId: 'wb-cue', file: 'hit.wav', role: 'sfx', from: 10, durationInFrames: 20 },
      { op: 'update_audio', cueId: 'wb-cue', patch: { gainDb: -5, fadeIn: 3, fadeOut: 4 } },
    ] } })
  assert.equal(operationsSaved.status, 200, operationsSaved.payload?.error)
  assert.equal(operationsSaved.payload.ok, true)
  assert.equal(operationsSaved.payload.applied, 6)
  assert.deepEqual(operationsSaved.payload.warnings, [])
  assert.notEqual(operationsSaved.payload.revision, operationsBase)
  assert.ok(operationsSaved.payload.bindings && Array.isArray(operationsSaved.payload.bindings.cuts))
  assert.equal(typeof operationsSaved.payload.bundleStale, 'boolean')
  const savedIds = operationsSaved.payload.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id))
  assert.ok(savedIds.includes('wb-stable-overlay'), '变更集插入要保留调用方片段 ID')
  assert.ok(savedIds.includes('wb-main-b-right'), '变更集分割要保留调用方右段 ID')
  assert.ok(operationsSaved.payload.timeline.tracks.some((track) => track.id === 'wb-overlay'),
    '变更集碰撞换轨要保留调用方轨道 ID')
  assert.equal(operationsSaved.payload.timeline.tracks[0].clips.find((clip) => clip.id === 'main-b').opacity, 0.65)
  assert.equal(operationsSaved.payload.timeline.tracks[0].clips.find((clip) => clip.id === 'main-b').keyframes.length, 2,
    '工作台变更集要能写入关键帧')
  assert.deepEqual((({ gainDb, fadeIn, fadeOut }) => ({ gainDb, fadeIn, fadeOut }))(
    operationsSaved.payload.timeline.audio.find((cue) => cue.id === 'wb-cue')),
  { gainDb: -5, fadeIn: 3, fadeOut: 4 }, '工作台变更集要能新增并更新音轨')
  const operationsDisk = readFileSync(timelineFile)

  const afterOperations = await call(apiRoute, { body: { action: 'reload', token } })
  assert.equal(afterOperations.status, 200, afterOperations.payload?.error)
  assert.equal(afterOperations.payload.revision, operationsSaved.payload.revision)
  assert.ok(afterOperations.payload.timeline.tracks.flatMap((track) => track.clips)
    .some((clip) => clip.id === 'wb-main-b-right'), '工作台重新载入要看到变更集写入结果')
  assert.equal(afterOperations.payload.timeline.tracks[0].clips.find((clip) => clip.id === 'main-b').keyframes.length, 2)
  assert.ok(afterOperations.payload.timeline.audio.some((cue) => cue.id === 'wb-cue' && cue.gainDb === -5),
    '工作台重新载入要看到音轨新增与更新')

  const lateConflict = await call(apiRoute, { body: { action: 'save', token, baseRevision: operationsBase,
    operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.1 } }] } })
  assert.equal(lateConflict.payload.conflict, true)
  assert.ok(readFileSync(timelineFile).equals(operationsDisk), '已推进的 revision 不能再接受旧变更集')

  const wholeDraft = structuredClone(operationsSaved.payload.timeline)
  wholeDraft.tracks[0].clips[0].opacity = 0.33
  const wholeSaved = await call(apiRoute, { body: { action: 'save', token, timeline: wholeDraft,
    baseRevision: operationsSaved.payload.revision } })
  assert.equal(wholeSaved.status, 200, wholeSaved.payload?.error)
  assert.equal(wholeSaved.payload.ok, true)
  assert.equal(wholeSaved.payload.timeline.tracks[0].clips[0].opacity, 0.33, '整份 timeline 保存回退仍然可用')

  readOnly = true
  const beforeReadOnlyOperations = readFileSync(timelineFile)
  const readOnlySave = await call(apiRoute, { body: { action: 'save', token, baseRevision: wholeSaved.payload.revision,
    operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.2 } }] } })
  assert.equal(readOnlySave.status, 400)
  assert.match(readOnlySave.payload?.error || '', /只读/)
  assert.ok(readFileSync(timelineFile).equals(beforeReadOnlyOperations), '只读会话不能保存变更集')
  readOnly = false

  const register = (args) => projectTool.execute({ path: 'edit.drawai', action: 'register_scene', reveal: false, ...args }, exec)
  const sceneFile = join(dir, 'scene-intro.tsx')
  writeFileSync(sceneFile, 'export default function Intro() { return <div>开场</div> }\n', 'utf8')
  const scene = detailsOf(await register({ file: 'scene-intro.tsx', name: '片头', durationFrames: 90 }))
  assert.equal(scene.source.recipeId, 'scene')
  assert.equal(scene.source.id, scene.sourceId)
  const placed = detailsOf(await edit({ action: 'apply', baseRevision: scene.revision, operations: [
    { op: 'insert_clip', shotId: scene.sourceId, role: 'overlay', clipId: 'intro-test', startFrame: 20, durationFrames: 90 },
  ] }))
  const beforeUpdate = (await call(apiRoute, { body: { action: 'sources', token } })).payload
  const clip = beforeUpdate.timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === 'intro-test')
  writeFileSync(sceneFile, 'export default function Intro() { return <div>新版开场</div> }\n', 'utf8')
  await assert.rejects(register({ file: 'scene-intro.tsx', baseRevision: scene.revision }), /revision conflict/)
  const updatedScene = detailsOf(await register({ file: 'scene-intro.tsx', baseRevision: placed.revision }))
  assert.equal(updatedScene.sourceId, scene.sourceId)
  assert.notEqual(updatedScene.source.sha256, scene.source.sha256)
  const afterUpdate = (await call(apiRoute, { body: { action: 'sources', token } })).payload
  assert.equal(afterUpdate.timeline.shots.filter((source) => source.file === 'scene-intro.tsx').length, 1)
  assert.deepEqual(afterUpdate.timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clip.id), clip)
  writeFileSync(join(dir, 'scene-invalid.tsx'), 'export const Invalid = null\n', 'utf8')
  await assert.rejects(register({ file: 'scene-invalid.tsx' }), /默认导出/)
  await assert.rejects(register({ file: '../scene-external.tsx' }), /工程根目录/)
  assert.equal(detailsOf(await edit({ action: 'get' })).revision, updatedScene.revision)

  const longTimeline = writeTimeline(dir, {
    ...afterUpdate.timeline, durationInFrames: 6900,
    shots: [...afterUpdate.timeline.shots, { id: 'short-video', recipeId: 'video', file: 'short.mp4', sourceDurationFrames: 150 }],
  })
  const reserve = await call(apiRoute, { body: { action: 'save', token, baseRevision: timelineRevision(longTimeline), operations: [
    { op: 'insert_clip', role: 'main', shotId: scene.sourceId, clipId: 'long-tail', startFrame: 6450, durationFrames: 450 },
    { op: 'add_placeholder', placeholderId: 'montage', name: '多风格混剪', startFrame: 2520, endFrame: 3270,
      script: '就像这样——', notes: '混剪和拉远', aspectRatio: '16:9', framing: '全屏', annotations: '工作台时间线' },
  ] } })
  assert.equal(reserve.payload.ok, true, reserve.payload?.error)
  assert.equal(reserve.payload.timeline.placeholders[0].script, '就像这样——')
  const fill = detailsOf(await edit({ action: 'apply', baseRevision: reserve.payload.revision, operations: [
    { op: 'fill_placeholder', placeholderId: 'montage', shotId: 'short-video', clipId: 'montage-take' },
  ] }))
  const [placeholder] = detailsOf(await edit({ action: 'query', query: { select: 'placeholders' } })).items
  assert.equal(placeholder.status, 'partial')
  assert.deepEqual(placeholder.remaining, [{ startFrame: 2670, endFrame: 3270 }])
  assert.equal(fill.affected.placeholders[0].id, 'montage')
  const filled = (await call(apiRoute, { body: { action: 'reload', token } })).payload.timeline
  assert.equal(filled.durationInFrames, 6900)
  assert.equal(filled.tracks[0].clips.find((item) => item.id === 'long-tail').startFrame, 6450)
  assert.equal(filled.tracks[0].clips.find((item) => item.id === 'montage-take').durationFrames, 150)
  await assert.rejects(edit({ action: 'apply', baseRevision: fill.revision,
    operations: [{ op: 'update_placeholder', placeholderId: 'montage', patch: { endFrame: 6901 } }],
  }), /范围必须位于片长内/)

  const importLottie = (file, baseRevision) => projectTool.execute({ path: 'edit.drawai', action: 'import_lottie',
    file, reveal: false, ...(baseRevision && { baseRevision }) }, exec)
  writeFileSync(join(root, 'badge.json'), '\uFEFF' + JSON.stringify(movingBadge()))
  writeFileSync(join(root, 'invalid.json'), JSON.stringify({ ...movingBadge(), assets: [{ p: 'external.png' }] }))
  writeFileSync(join(root, 'external.json'), JSON.stringify({ ...movingBadge(),
    assets: [{ id: 'external', e: 1, w: 16, h: 16, p: 'external.png' }] }))
  const beforeLottie = readFileSync(timelineFile)
  await assert.rejects(importLottie('invalid.json'), /素材 ID/)
  await assert.rejects(importLottie('external.json'), /拒绝外部图片/)
  await assert.rejects(importLottie('badge.json', 'stale'), /revision conflict/)
  await assert.rejects(importLottie('../outside.json'), /工作区/)
  readOnly = true
  await assert.rejects(importLottie('badge.json'), /只读/)
  readOnly = false
  assert.ok(readFileSync(timelineFile).equals(beforeLottie))
  const imported = detailsOf(await importLottie('badge.json', fill.revision))
  assert.equal(imported.fps, 30)
  assert.equal(imported.name, 'badge')
  const lottie = detailsOf(await edit({ action: 'get' })).sources.find((s) => s.id === imported.sourceId)
  assert.equal(lottie.graphic.preset, 'lottie')
  assert.equal(lottie.graphic.animation, undefined)
  await edit({ action: 'apply', baseRevision: imported.revision, operations: [{
    op: 'insert_clip', clipId: 'new-lottie', shotId: imported.sourceId, role: 'overlay', startFrame: 23,
  }] })
  const published = (await call(apiRoute, { body: { action: 'reload', token } })).payload.timeline
  assert.equal(published.shots.find((s) => s.id === lottie.id).graphic.animation.layers.length, 1)
  assert.ok(published.tracks.some((t) => t.clips.some((clip) => clip.id === 'new-lottie')))
  console.log('PASS local Lottie import, read-only, stale revision, external asset rejection and source reuse')
  const importHtml = (file, baseRevision) => projectTool.execute({ path: 'edit.drawai', action: 'import_html',
    file, reveal: false, ...(baseRevision && { baseRevision }) }, exec)
  writeFileSync(join(root, 'card.html'), '\uFEFF' + notationScene)
  writeFileSync(join(root, 'script.html'), movingScene + '<script>throw Error()</script>')
  writeFileSync(join(root, 'large.html'), ' '.repeat(192 * 1024 + 1))
  const beforeHtml = readFileSync(timelineFile)
  await assert.rejects(importHtml('script.html'), /不支持/)
  await assert.rejects(importHtml('large.html'), /192 KiB/)
  await assert.rejects(importHtml('card.html', 'stale'), /revision conflict/)
  await assert.rejects(importHtml('../outside.html'), /工作区/)
  await assert.rejects(importHtml('badge.json'), /HTML 文件/)
  readOnly = true
  await assert.rejects(importHtml('card.html'), /只读/)
  const review = detailsOf(await inspect())
  assert.equal(review.projectId, projectId)
  assert.equal(review.revision, timelineRevision(published))
  assert.ok(review.engines.includes('lottie'))
  assert.ok(review.samples.length >= 1 && review.samples.length <= 9)
  assert.ok(!JSON.stringify(review).includes('"layers"'))
  console.log('PASS read-only review of visible sources, version, sample frames and no implicit project creation')
  readOnly = false
  assert.ok(readFileSync(timelineFile).equals(beforeHtml))
  const card = detailsOf(await importHtml('card.html', timelineRevision(published)))
  assert.equal(card.name, 'card')
  assert.equal(card.width, 480)
  assert.equal(card.height, 270)
  const cardSummary = detailsOf(await edit({ action: 'get' })).sources.find((s) => s.id === card.sourceId)
  assert.equal(cardSummary.graphic.preset, 'html')
  assert.equal(cardSummary.graphic.title, '第一章')
  assert.equal(cardSummary.graphic.scene, undefined)
  assert.equal(cardSummary.graphic.tweenCount, 3)
  assert.ok(!readFileSync(timelineFile, 'utf8').includes('gsap.min.js'))
  console.log('PASS HTML import, byte limit, rejection of scripts, read-only mode, stale revision and compact summary')
  const importModel = (file, baseRevision) => projectTool.execute({ path: 'edit.drawai', action: 'import_glb',
    file, reveal: false, ...(baseRevision && { baseRevision }) }, exec)
  writeFileSync(join(root, 'product.glb'), glbFixture())
  writeFileSync(join(root, 'linked.glb'), glbFixture((d) => { d.buffers[0].uri = 'extra.bin' }))
  writeFileSync(join(root, 'large.glb'), Buffer.alloc(1048577))
  const beforeModel = readFileSync(timelineFile)
  await assert.rejects(importModel('linked.glb'), /外部缓冲/)
  await assert.rejects(importModel('large.glb'), /1 MiB/)
  await assert.rejects(importModel('product.glb', 'stale'), /revision conflict/)
  await assert.rejects(importModel('../outside.glb'), /工作区/)
  readOnly = true
  await assert.rejects(importModel('product.glb'), /只读/)
  readOnly = false
  assert.ok(beforeModel.equals(readFileSync(timelineFile)))
  const model = detailsOf(await importModel('product.glb', card.revision))
  assert.equal(model.geometry.triangles, 6)
  assert.equal(model.name, 'product')
  const modelSummary = detailsOf(await edit({ action: 'get' })).sources.find((s) => s.id === model.sourceId)
  assert.equal(modelSummary.graphic.model, 'glb')
  assert.equal(modelSummary.graphic.glb, undefined)
  assert.equal(modelSummary.graphic.geometry.materials, 2)
  assert.equal(JSON.parse(readFileSync(timelineFile)).shots.find((s) => s.id === model.sourceId).graphic.glb.data,
    glbFixture().toString('base64'))
  console.log('PASS GLB workspace import, embedded data, read-only mode, size, stale revision and compact AI response')
  console.log('Motion edit host checks passed: light reads, atomic batch writes, revision conflicts, dry runs, read-only guards, and workbench reload')
} finally {
  rmSync(root, { recursive: true, force: true })
}
