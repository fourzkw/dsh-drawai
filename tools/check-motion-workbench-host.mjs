// 宿主侧剪辑工作台回归：一文档一工程、画布素材导入、多轨保存、特殊素材、
// 独立成片与只读边界。这里不启动真实浏览器渲染；真实 Remotion 由 E2E 脚本验证。
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve, isAbsolute } from 'node:path'
import { buildCanvas, parseCanvas } from '../src/canvas-format.js'
import { clipDirFor, emptyManifest, writeManifest } from '../src/media.js'
import { mgStyleCatalog, shotCardCatalog } from '../src/motion-library.js'
import { mgStyleData } from '../src/mgstyle-core.js'
import { shotCardData } from '../src/shotcard-core.js'
import { audioNodeData } from '../src/motion-core.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { videoRuntimeCacheKey, videoRuntimeFingerprint } from '../src/motion/video-runtime.js'
import { orderedWorkbenchVideoSources, prepareWorkbenchPreviewMedia, videoNeedsPreview } from '../lib/motion/preview-media.js'
import { canvasProjectDir } from '../lib/motion/canvas-project.js'
import { apply } from '../lib/index.js'

const root = mkdtempSync(join(tmpdir(), 'drawai-workbench-host-'))
const runtimeRoot = join(root, 'runtime')
process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(runtimeRoot, 'not-installed')
const assetsRoot = join(root, 'motion-assets')
const fontFaces = [
  { family: 'Noto Sans SC', file: 'NotoSansSC-Regular.ttf', weight: 400, style: 'normal' },
  { family: 'Noto Serif SC', file: 'NotoSerifSC-Regular.ttf', weight: 400, style: 'normal' },
]
mkdirSync(join(assetsRoot, 'fonts'), { recursive: true })
mkdirSync(join(assetsRoot, 'media-library'), { recursive: true })
writeFileSync(join(assetsRoot, 'fonts', 'font-faces.json'), JSON.stringify({ faces: fontFaces }, null, 2))
for (const face of fontFaces) writeFileSync(join(assetsRoot, 'fonts', face.file), Buffer.from('drawai-test-font-' + face.file))
process.env.DRAWAI_ASSETS_DIR = assetsRoot

const card = shotCardCatalog.cards.find((item) => Array.isArray(item.styles) && item.styles.length)
const styleKey = card.styles[0].key
const mgStyle = mgStyleCatalog.styles[0]

const videoFixture = join(root, 'video-source.mp4')
const largeVideoFixture = join(root, 'large-video-source.mp4')
const audioFixture = join(root, 'audio-source.wav')
const imageFixture = join(root, 'image-source.png')
const alternateImageFixture = join(root, 'alternate-image-source.png')
const largeImageFixture = join(root, 'large-image-source.png')
const fixtureA = join(root, 'film-a.mp4')
const fixtureB = join(root, 'film-b.mp4')
await makeVideo(videoFixture, '0x1b6cff', 2)
await makeVideo(largeVideoFixture, '0x244a73', 1, '1920x1080')
await makeVideo(fixtureA, '0x1b6cff', 1)
await makeVideo(fixtureB, '0xff6a2a', 1)
await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi',
  '-i', 'sine=frequency=440:duration=1', audioFixture], { cwd: root })
await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi',
  '-i', 'color=c=0xffffff:s=32x18:d=1', '-frames:v', '1', imageFixture], { cwd: root })
await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi',
  '-i', 'color=c=0xffffff:s=16x9:d=1', '-frames:v', '1', alternateImageFixture], { cwd: root })
await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi',
  '-i', 'testsrc2=s=1920x1080:d=1', '-frames:v', '1', largeImageFixture], { cwd: root })

const videoNode = {
  id: 'video-node', label: '蓝色视频', x: 0, y: 0, w: 320, h: 180, style: '',
  data: { drawaiMedia: '1', mediaKind: 'raster', mediaClip: 'clip-video',
    mediaFps: '30', mediaW: '320', mediaH: '180', mediaPosterFrame: '0' },
}
const shotNode = {
  id: 'shot-card', label: '镜头卡测试', x: 360, y: 0, w: 240, h: 140, style: '',
  data: shotCardData(shotCardCatalog, card.id, styleKey),
}
const styleNode = {
  id: 'style-card', label: '风格卡测试', x: 0, y: 220, w: 240, h: 140, style: '',
  data: mgStyleData(mgStyleCatalog, mgStyle.slug),
}
const chartNode = { id: 'chart', label: '图表 v1', x: 0, y: 400, w: 240, h: 120, style: '', data: {} }
const imageNode = { id: 'image', label: '图片', x: 280, y: 400, w: 80, h: 45, style: '', data: { mediaClip: 'clip-image' } }
const audioNode = {
  id: 'audio-node', label: '提示音', x: 0, y: 560, w: 280, h: 110, style: '',
  data: {
    ...audioNodeData('bgm'), audioClip: 'clip-audio', audioName: '提示音.wav', audioDuration: '1',
    audioGainDb: '-20', audioTrimStart: '0.1', audioTrimEnd: '0.8', audioAt: '3',
    audioFadeIn: '0.1', audioFadeOut: '0.1', audioLoop: '0',
  },
}
const pageTwoNode = { id: 'page-two-chart', label: '第二页图表', x: 0, y: 0, w: 200, h: 100, style: '', data: {} }

const firstText = buildCanvas({ meta: {}, nodes: [videoNode, shotNode, styleNode, chartNode, imageNode, audioNode],
  edges: [], layers: [{ id: '1' }] }, { format: 'drawai', name: '第一页' }).text
const firstProject = JSON.parse(firstText)
const secondPageDoc = JSON.parse(buildCanvas({ meta: {}, nodes: [pageTwoNode, { ...videoNode, id: 'image' }], edges: [], layers: [{ id: '1' }] },
  { format: 'drawai', name: '第二页' }).text).pages[0].doc
firstProject.pages.push({ id: 'page-two', name: '第二页', doc: secondPageDoc })
writeFileSync(join(root, 'first.drawai'), JSON.stringify(firstProject, null, 2) + '\n', 'utf8')
writeFileSync(join(root, 'other.drawai'),
  buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] }, { format: 'drawai', name: '空白画布' }).text)

const videoClipDir = clipDirFor(join(root, 'first.drawai'), videoNode.data.mediaClip)
mkdirSync(videoClipDir, { recursive: true })
copyFileSync(videoFixture, join(videoClipDir, 'source.mp4'))
writeManifest(videoClipDir, { ...emptyManifest({ kind: 'raster', width: 320, height: 180, fps: 30, source: 'source.mp4' }),
  duration: 2 })
const imageClipDir = clipDirFor(join(root, 'first.drawai'), imageNode.data.mediaClip)
mkdirSync(imageClipDir, { recursive: true })
copyFileSync(imageFixture, join(imageClipDir, 'source.png'))
writeManifest(imageClipDir, { ...emptyManifest({ kind: 'raster', width: 32, height: 18, fps: 30, source: 'source.png' }) })
const audioClipDir = clipDirFor(join(root, 'first.drawai'), audioNode.data.audioClip)
mkdirSync(audioClipDir, { recursive: true })
copyFileSync(audioFixture, join(audioClipDir, 'source.wav'))
writeManifest(audioClipDir, { ...emptyManifest({ kind: 'audio', source: 'source.wav' }), duration: 1 })

const routes = []
const tools = []
const session = { header: { cwd: root }, requestHeader: () => ({ config: {} }) }
const workbenchHooks = {}
let policyMode = 'workspace-write'
apply({
  tools: { register(tool) { tools.push(tool); return () => {} } },
  webServer: { register(route) { routes.push(route); return () => {} } },
  fs: {
    resolve: async (p, options) => typeof p === 'object' ? p : { path: resolve(options?.cwd || root, p) },
    processPath: (target) => typeof target === 'string' ? target : target.path,
    contains: (a, b) => { const rel = relative(a.path, b.path); return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + '\\') && !rel.startsWith('../') },
    stat: async (target) => existsSync(target.path) ? { size: readFileSync(target.path).length } : undefined,
    readText: async (target) => readFileSync(target.path, 'utf8'),
    writeText: async (target, text) => writeFileSync(target.path, text),
  },
  sessions: { get: (id) => id === 's' ? session : undefined },
  sandboxPolicy: { resolve: () => ({ mode: policyMode, workspaceRoot: root }) },
  effect(fn) { const cleanup = fn(); return cleanup },
  get(name) { return name === 'drawai.motion-workbench' ? workbenchHooks : undefined },
})

const routeOf = (kind, path) => routes.find((route) => route.kind === kind && route.path === path)
const exactPage = routeOf('exact', '/drawai/workbench')
const api = routeOf('prefix', '/drawai/workbench/api')
const media = routeOf('prefix', '/drawai/workbench/media')
const previewMedia = routeOf('prefix', '/drawai/workbench/preview-media')
const output = routeOf('prefix', '/drawai/workbench/output')
const bundle = routeOf('prefix', '/drawai/workbench/bundle')
const save = routes[routes.length - 1]
assert.ok(exactPage && api && media && previewMedia && output && bundle,
  '工作台页面、API、素材、预览代理、成片与 bundle 路由都要注册')
assert.equal(save.path, '/drawai/api/save', '写回路由必须最后注册')
assert.equal(videoNeedsPreview({ recipeId: 'video', file: 'large.mp4', width: 2560, height: 1440 }), true,
  '高于 720p 的视频要使用预览代理')
assert.equal(videoNeedsPreview({ recipeId: 'video', file: 'small.mp4', width: 320, height: 180 }), false,
  '已经足够小的视频不要重复转码')
{
  const large = (id) => ({ id, recipeId: 'video', file: id + '.mp4', width: 1920, height: 1080 })
  const rows = orderedWorkbenchVideoSources({
    shots: ['unused', 'second', 'first'].map(large),
    tracks: [{ clips: [{ shotId: 'second', startFrame: 90 }] },
      { clips: [{ shotId: 'first', startFrame: 10 }, { shotId: 'second', startFrame: 130 }] }],
  })
  assert.deepEqual(rows.map((row) => row.id), ['first', 'second', 'unused'], '按真正上轨时间预处理，未上轨的素材排最后')
}

async function call(route, { method = 'POST', body, raw, url = route.path, headers = {} } = {}) {
  const listeners = {}
  const req = { method, url, headers: { host: '127.0.0.1:3000', ...headers },
    async *[Symbol.asyncIterator]() { if (raw) yield raw },
    on(event, fn) { listeners[event] = fn; return this } }
  const chunks = []
  let status, responseHeaders = {}
  const res = {
    writeHead(code, headers = {}) { status = code; responseHeaders = { ...headers } },
    on() { return this }, once() { return this }, emit() { return false }, removeListener() { return this },
    destroy() {},
    write(chunk) { if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); return true },
    end(value) { if (value !== undefined) chunks.push(Buffer.isBuffer(value) ? value : Buffer.from(String(value))) },
  }
  if (method === 'POST' && raw === undefined) queueMicrotask(() => { listeners.data?.(Buffer.from(JSON.stringify(body || {}))); listeners.end?.() })
  await route.handler(req, res)
  const buffer = Buffer.concat(chunks)
  const text = buffer.toString('utf8')
  let payload = null
  try { payload = JSON.parse(text) } catch { /* binary/plain response */ }
  return { status, headers: responseHeaders, payload, buffer, text }
}

async function sessionFor(path, page = 0) {
  const created = await call(save, { headers: { 'x-drawai-save': '1' },
    body: { action: 'workbench-session', sessionId: 's', path, page } })
  assert.equal(created.status, 200, created.payload?.error)
  const token = new URL('http://x' + created.payload.url).searchParams.get('token')
  return { token, dir: created.payload.dir, projectId: created.payload.projectId, created: created.payload, page }
}

async function openSession(sessionInfo) {
  const opened = await call(api, { body: { action: 'open', token: sessionInfo.token } })
  assert.equal(opened.status, 200, opened.payload?.error)
  return opened.payload
}

async function importItems(items, page = 0, path = 'first.drawai', options = {}) {
  const imported = await call(save, { headers: { 'x-drawai-save': '1' },
    body: { action: 'workbench-import', sessionId: 's', path, page, items, ...options } })
  assert.equal(imported.status, 200, imported.payload?.error)
  return imported.payload
}

async function saveTimeline(token, timeline, baseRevision, force = false) {
  return call(api, { body: { action: 'save', token, timeline, baseRevision, ...(force ? { force: true } : {}) } })
}

async function sourcesOf(token) {
  const result = await call(api, { body: { action: 'sources', token } })
  assert.equal(result.status, 200, result.payload?.error)
  return result.payload
}

async function waitJob(token, jobId, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs
  do {
    const result = await call(api, { body: { action: 'job', token, jobId } })
    assert.equal(result.status, 200, result.payload?.error)
    if (!['queued', 'running'].includes(result.payload.job.status)) return result.payload.job
    await new Promise((done) => setTimeout(done, 10))
  } while (Date.now() < deadline)
  throw new Error('渲染任务没有在测试预算内结束：' + jobId)
}

function installFakeRuntime() {
  const directory = join(runtimeRoot, 'ready')
  const manifest = JSON.parse(readFileSync('src/motion/runtime/package.json', 'utf8'))
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    const packageDir = join(directory, 'node_modules', ...name.split('/'))
    mkdirSync(packageDir, { recursive: true })
    writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name, version, main: 'index.js' }))
    writeFileSync(join(packageDir, 'index.js'), name === '@remotion/bundler'
      ? "const fs=require('node:fs'),path=require('node:path');exports.bundle=async({outDir,onProgress})=>{fs.mkdirSync(outDir,{recursive:true});fs.writeFileSync(path.join(outDir,'index.html'),'');fs.writeFileSync(path.join(outDir,'bundle.js'),'window.__DRAWAI_TEST_BUNDLE__=true;');onProgress?.(100)}"
      : 'module.exports={}')
  }
  writeFileSync(join(directory, '.ready.json'), JSON.stringify({
    fingerprint: videoRuntimeFingerprint(), key: videoRuntimeCacheKey(),
  }))
  process.env.DRAWAI_VIDEO_RUNTIME_DIR = directory
}

const snapshots = {
  chartV1: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120">'
    + '<rect width="240" height="120" fill="none"/><path d="M20 100 L80 40 L140 70 L220 20" fill="none" stroke="#2b6fff" stroke-width="8"/>'
    + '<text x="20" y="116" font-size="12" fill="#102040">chart-v1</text></svg>',
  chartV2: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120">'
    + '<rect width="240" height="120" fill="none"/><path d="M20 40 L80 90 L140 30 L220 80" fill="none" stroke="#ff5a2a" stroke-width="8"/>'
    + '<text x="20" y="116" font-size="12" fill="#102040">chart-v2</text></svg>',
  pageTwo: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">'
    + '<rect width="200" height="100" fill="none"/><text x="20" y="55" font-size="18" fill="#19243a">page-two</text></svg>',
  shot: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140" viewBox="0 0 240 140">'
    + '<rect x="2" y="2" width="236" height="136" rx="12" fill="none" stroke="#d0a04a"/>'
    + '<text x="24" y="76" font-size="20" fill="#5a421c">shot reference</text></svg>',
  style: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140" viewBox="0 0 240 140">'
    + '<rect width="240" height="140" fill="none"/><circle cx="70" cy="70" r="42" fill="#2b6fff"/>'
    + '<circle cx="170" cy="70" r="42" fill="#e4bc48"/></svg>',
}

try {
  const page = await call(exactPage, { method: 'GET' })
  assert.equal(page.status, 200)
  assert.match(page.text, /DrawAI 剪辑工作台/)
  assert.match(page.text, /drawai-workbench-back/)

  const denied = await call(api, { body: { action: 'open', token: 'nope' } })
  assert.equal(denied.status, 403)

  const firstInfo = await sessionFor('first.drawai', 0)
  const firstOpened = await openSession(firstInfo)
  const documentId = firstProject.id
  assert.equal(firstInfo.projectId, documentId)
  assert.equal(firstInfo.dir, canvasProjectDir(root, documentId), '工程目录只由画布持久 ID 决定')
  assert.equal(firstOpened.project.projectId, documentId)
  assert.equal(firstOpened.project.page, 1)
  assert.equal(firstOpened.project.canvas, 'first.drawai')
  assert.equal(firstOpened.project.nodeId, undefined, '工程身份不能再来自视频节点')
  assert.equal(firstOpened.timeline.tracks[0].clips.length, 0, '空白时间轴也能打开')
  assert.ok(existsSync(join(firstInfo.dir, 'timeline.json')))
  assert.equal(firstOpened.bundleError, '')
  assert.equal(firstOpened.nativeOnly, true, '运行时未就绪时启用独立工作台')
  assert.ok(firstOpened.editorUrl && firstOpened.bundleUrl, '空工程也能直接编辑和预览')
  for (const url of [firstOpened.editorUrl, firstOpened.bundleUrl]) {
    const standalone = await call(bundle, { method: 'GET', url })
    assert.equal(standalone.status, 200)
    assert.ok(standalone.text.length > 10000, '独立工作台已随插件打包')
  }
  assert.equal(firstOpened.fontFaces.length, 0, '运行时未就绪时不下载也不登记字体')
  assert.deepEqual(firstOpened.previewMedia, { pending: false, warnings: [], videos: [] },
    '空工程不启动后台代理')
  const proxyState = await call(api, { body: { action: 'preview-media-status', token: firstInfo.token } })
  assert.equal(proxyState.status, 200, proxyState.payload?.error)
  assert.deepEqual(proxyState.payload.previewMedia, firstOpened.previewMedia,
    '代理状态单独读取，不改工程或回传整个时间轴')

  const [secondPage, parallelOne, parallelTwo] = await Promise.all([
    sessionFor('first.drawai', 1), sessionFor('first.drawai', 0), sessionFor('first.drawai', 1),
  ])
  assert.equal(secondPage.dir, firstInfo.dir, '翻页复用同一工程')
  assert.equal(parallelOne.dir, firstInfo.dir, '并发打开复用同一工程')
  assert.equal(parallelTwo.dir, firstInfo.dir)
  const secondOpened = await openSession(secondPage)
  assert.equal(secondOpened.project.page, 2, '工作台保存当前画布页')
  assert.equal(secondOpened.previewMediaBase,
    '/drawai/workbench/preview-media/' + secondPage.token + '/', '预览 iframe 要拿到代理资源根路径')

  // Disk management operates on exact reviewed cache files in this project.
  const cacheDir = join(firstInfo.dir, '.out', 'workbench', 'preview-media', 'videos')
  mkdirSync(cacheDir, { recursive: true })
  const rangeFiles = ['a', 'b'].map((id) => 'range-' + id.repeat(64) + '.mp4')
  for (const name of rangeFiles) {
    const file = join(cacheDir, name)
    writeFileSync(file, 'preview')
    const date = new Date(Date.now() - 2 * 86400000)
    utimesSync(file, date, date)
  }
  const cacheRequest = (approval) => call(api, { body: {
    action: approval ? 'clean-preview-storage' : 'preview-storage', targetMiB: 0, approval, token: firstInfo.token,
  } })
  const two = (await cacheRequest()).payload.storage
  assert.equal(two.selectedCount, 2)
  const protectedRange = await call(previewMedia, { method: 'GET',
    url: previewMedia.path + '/' + secondPage.token + '/__preview/videos/' + rangeFiles[0] })
  assert.equal(protectedRange.status, 200)
  assert.match((await cacheRequest(two.approval)).payload.error, /清单/)
  policyMode = 'read-only'
  const one = (await cacheRequest()).payload.storage
  assert.equal(one.selectedCount, 1, '第二个窗口中使用的分段仍受保护')
  assert.match((await cacheRequest(one.approval)).payload.error, /只读/)
  policyMode = 'workspace-write'
  assert.deepEqual((await cacheRequest(one.approval)).payload.removed, { bytes: 7, count: 1, skipped: 0 })
  assert.ok(existsSync(join(cacheDir, rangeFiles[0])) && !existsSync(join(cacheDir, rangeFiles[1])))
  assert.equal((await cacheRequest()).payload.storage.selectedCount, 0)
  assert.equal((await sourcesOf(firstInfo.token)).revision, firstOpened.revision)
  console.log('PASS workbench storage read-only mode, cross-window protection and reviewed cleanup without an edit')

  const otherInfo = await sessionFor('other.drawai', 0)
  const otherOpened = await openSession(otherInfo)
  assert.notEqual(otherInfo.dir, firstInfo.dir, '两份画布工程隔离')
  assert.equal(otherOpened.timeline.tracks[0].clips.length, 0, '空白画布也能进入工作台')

  // 新建空白画布、没有任何视频节点时，工程工具和可选的规格文字块都必须能直接工作。
  const motionProjectTool = tools.find((tool) => tool.name === 'motion_project')
  const motionSpecTool = tools.find((tool) => tool.name === 'motion_spec')
  assert.ok(motionProjectTool && motionSpecTool)
  for (const name of ['motion_project', 'motion_spec', 'motion_preview', 'motion_render', 'motion_qa', 'motion_export']) {
    const schema = tools.find((tool) => tool.name === name).parameters
    assert.equal(schema.nodeId?.required, undefined, name + ' 不能把视频节点作为必填参数')
  }
  const blankProject = await motionProjectTool.execute({ action: 'open', path: 'other.drawai' }, { agent: { id: 's' } })
  assert.match(blankProject.summary, /剪辑工程|工程/)
  const blankSpec = await motionSpecTool.execute({
    action: 'scaffold', path: 'other.drawai', storyboard: [{ intent: '空白画布的开场', onScreen: '标题' }],
  }, { agent: { id: 's' } })
  const blankSpecDetails = JSON.parse(blankSpec.details)
  assert.ok(blankSpecDetails.ops.length > 0, '空白画布必须能生成可选的规格文字块')
  assert.ok(blankSpecDetails.ops.every((op) => op.op === 'addNode'), '规格规划不依赖任何视频节点')

  const alternateImageData = 'data:image/png;base64,' + readFileSync(alternateImageFixture).toString('base64')
  const imported = await importItems([
    { type: 'static', label: '图表', nodeIds: ['chart'], originKey: 'selection:chart', width: 240, height: 120, snapshot: snapshots.chartV1 },
    { type: 'image', label: '图片', nodeIds: ['image'], dataUri: alternateImageData, mediaClip: 'clip-image', originKey: 'media:clip-image' },
    { type: 'video', label: '蓝色视频', nodeIds: ['video-node'], mediaClip: 'clip-video', originKey: 'media:clip-video' },
    { type: 'shotcard', label: '镜头卡测试', nodeIds: ['shot-card'], snapshot: snapshots.shot },
    { type: 'mgstyle', label: '风格卡测试', nodeIds: ['style-card'], snapshot: snapshots.style },
  ])
  assert.equal(imported.projectId, documentId)
  assert.equal(imported.sources.length, 5)
  const chart = imported.sources.find((item) => item.label === '图表')
  const image = imported.sources.find((item) => item.label === '图片')
  const video = imported.sources.find((item) => item.label === '蓝色视频')
  const shot = imported.sources.find((item) => item.kind === 'shotcard')
  const style = imported.sources.find((item) => item.kind === 'mgstyle')
  assert.ok(chart && image && video && shot && style)
  assert.equal(chart.kind, 'static')
  assert.equal(chart.previewKind, 'vector')
  assert.equal(image.kind, 'image')
  assert.equal(image.width, 32, '图片同时有 data URI 和原文件时优先原文件')
  assert.equal(image.height, 18)
  assert.match(image.previewFile, /^thumb-/, '图片要生成独立缩略图，不能把原图塞进素材卡预览')
  assert.notEqual(image.previewFile, image.file)
  assert.ok(existsSync(join(firstInfo.dir, 'assets', image.previewFile)), '图片缩略图要落在工程素材目录')
  assert.ok(readFileSync(join(firstInfo.dir, 'assets', image.file)).equals(readFileSync(imageFixture)),
    '图片导入必须复制原文件字节，而不是画布 data URI')
  const smallPreview = await call(previewMedia, { method: 'GET',
    url: previewMedia.path + '/' + firstInfo.token + '/' + encodeURIComponent(image.file) })
  assert.equal(smallPreview.status, 200, '没有降采样副本的图片要回退原始素材')
  assert.ok(smallPreview.buffer.equals(readFileSync(imageFixture)))
  copyFileSync(largeImageFixture, join(firstInfo.dir, 'assets', 'scene-large.png'))
  // The test disables Remotion. Prepare the image fixture explicitly rather than expecting open to do hidden work.
  const imagePreparation = await prepareWorkbenchPreviewMedia(firstInfo.dir, { shots: [] })
  assert.deepEqual(imagePreparation.warnings, [])
  const largePreview = await call(previewMedia, { method: 'GET',
    url: previewMedia.path + '/' + firstInfo.token + '/scene-large.png' })
  assert.equal(largePreview.status, 200, '高分辨率场景图要能走预览代理')
  assert.ok(largePreview.buffer.length < readFileSync(largeImageFixture).length,
    '预览服务器要为高分辨率图片返回降采样副本')
  assert.equal(video.kind, 'video')
  assert.ok(video.seconds >= 1.9, '视频要读真实时长')
  assert.equal(video.width, 320)
  assert.equal(video.height, 180)
  assert.ok(video.previewFile, '视频要有缩略图')
  assert.equal(video.previewVideo, undefined, '小视频直接使用原片，不生成冗余代理')
  assert.ok(existsSync(join(firstInfo.dir, 'assets', video.file)))
  assert.equal(shot.cardId, card.id)
  assert.equal(shot.styleKey, styleKey)
  assert.ok(shot.recipe)
  assert.equal(style.styleSlug, mgStyle.slug)
  assert.equal(style.style.slug, mgStyle.slug)
  assert.ok(style.style.palette)

  const assetsDir = join(firstInfo.dir, 'assets')
  const filesBeforeDuplicate = readdirSync(assetsDir).sort()
  const manifestBeforeDuplicate = JSON.parse(readFileSync(join(assetsDir, 'manifest.json'), 'utf8')).items
  const duplicateVideo = await importItems([
    { type: 'video', label: '蓝色视频副本', nodeIds: ['video-node'], sourceNodeId: 'video-node',
      mediaClip: 'clip-video', originKey: 'media:clip-video' },
  ])
  assert.equal(duplicateVideo.duplicates.length, 1, '重复导入要回传命中的旧素材')
  assert.equal(duplicateVideo.sources[0].id, video.id)
  assert.deepEqual(readdirSync(assetsDir).sort(), filesBeforeDuplicate, '重复视频导入不能留下孤立缩略图')
  assert.deepEqual(JSON.parse(readFileSync(join(assetsDir, 'manifest.json'), 'utf8')).items, manifestBeforeDuplicate,
    '重复导入不能重复登记素材清单')

  // 同一文档的两页都有 image。第一页是图片，第二页是视频。
  const version = parseCanvas(readFileSync(join(root, 'first.drawai'), 'utf8')).doc.revision
  const pageItem = { type: 'video', label: '第二页视频', sourceNodeId: 'image', nodeIds: ['image'],
    mediaClip: 'clip-video', originKey: 'media:clip-video' }
  const pageImport = await importItems([pageItem], 1, 'first.drawai', { revision: version, projectId: documentId })
  assert.equal(pageImport.sources[0].id, video.id)
  await assert.rejects(importItems([pageItem], 0), /视频素材已被删除或改变/)
  await assert.rejects(importItems([pageItem], 1, 'first.drawai', { revision: 'stale' }), /画布已更新/)
  const importPage = async (page) => JSON.parse((await motionProjectTool.execute({
    action: 'import', path: 'first.drawai', page, nodeIds: ['image'], reveal: false,
  }, { agent: { id: 's' } })).details)
  assert.equal((await importPage(0)).sources[0].id, image.id, '工具从第一页导入原图')
  assert.equal((await importPage(1)).sources[0].id, video.id, '第二页同名节点对应视频')
  const audioImport = await importItems([
    { type: 'audio', label: '画布配乐', nodeIds: ['audio-node'], sourceNodeId: 'audio-node',
      mediaClip: 'clip-audio', settings: { role: 'sfx', gainDb: 18, trimStart: 0, trimEnd: 0, fadeIn: 0, fadeOut: 0, loop: true },
      atFrame: 18 },
  ])
  assert.equal(audioImport.sources.length, 0, '音频进入音轨，不占画面素材区')
  assert.equal(audioImport.added.length, 0)
  assert.equal(audioImport.duplicates.length, 0)
  assert.equal(audioImport.cues.length, 1)
  const importedCue = audioImport.cues[0]
  assert.deepEqual({
    role: importedCue.role, gainDb: importedCue.gainDb, from: importedCue.from,
    durationInFrames: importedCue.durationInFrames, trimStart: importedCue.trimStart,
    fadeIn: importedCue.fadeIn, fadeOut: importedCue.fadeOut, loop: importedCue.loop, duck: importedCue.duck,
  }, {
    role: 'bgm', gainDb: -20, from: 18, durationInFrames: 21, trimStart: 0.1,
    fadeIn: 3, fadeOut: 3, loop: false, duck: true,
  }, '音频参数必须取宿主重新读取的节点设置，落点取工作台播放头帧')
  const audioDisk = await sourcesOf(firstInfo.token)
  assert.ok(audioDisk.timeline.audio.some((cue) => cue.id === importedCue.id && cue.from === 18))
  assert.ok(existsSync(join(assetsDir, importedCue.file)), '音频源文件已复制进工程')

  const beforeBadAudio = structuredClone(audioDisk.timeline.audio)
  const badAudio = await call(save, { headers: { 'x-drawai-save': '1' },
    body: { action: 'workbench-import', sessionId: 's', path: 'first.drawai', page: 0, atFrame: 4,
      items: [{ type: 'audio', label: '错误音频', nodeIds: ['video-node'], sourceNodeId: 'video-node', mediaClip: 'clip-video' }] } })
  assert.equal(badAudio.status, 400)
  assert.match(badAudio.payload?.error || '', /音频节点/)
  assert.deepEqual((await sourcesOf(firstInfo.token)).timeline.audio, beforeBadAudio, '失败导入不能改动已有音轨')

  const beforeFailureFiles = readdirSync(assetsDir).sort()
  const beforeFailureManifest = JSON.parse(readFileSync(join(assetsDir, 'manifest.json'), 'utf8')).items
  const failedBatch = await call(save, { headers: { 'x-drawai-save': '1' },
    body: { action: 'workbench-import', sessionId: 's', path: 'first.drawai', items: [
      { type: 'static', label: '临时失败素材', nodeIds: ['chart'], sourceNodeId: 'chart',
        snapshot: snapshots.chartV1.replace('</svg>', '<!-- transient --></svg>') },
      { type: 'static', label: '坏快照', nodeIds: ['chart'], sourceNodeId: 'chart', snapshot: 'not svg' },
    ] } })
  assert.equal(failedBatch.status, 400)
  assert.match(failedBatch.payload?.error || '', /导入第 2 项失败/)
  assert.deepEqual(readdirSync(assetsDir).sort(), beforeFailureFiles, '批量失败要删除本次已写入的素材文件')
  assert.deepEqual(JSON.parse(readFileSync(join(assetsDir, 'manifest.json'), 'utf8')).items, beforeFailureManifest,
    '批量失败要恢复导入前的素材清单')
  assert.ok(!(await sourcesOf(firstInfo.token)).timeline.shots.some((source) => source.label === '临时失败素材'))

  const disposableImport = await importItems([
    { type: 'static', label: '待删除素材', nodeIds: ['disposable'], originKey: 'selection:disposable',
      width: 120, height: 60, snapshot: snapshots.pageTwo },
  ])
  const disposable = disposableImport.sources[0]
  const beforeDelete = await sourcesOf(firstInfo.token)
  const staleDelete = await call(api, { body: {
    action: 'remove-source', token: firstInfo.token, sourceId: disposable.id, baseRevision: 'stale-revision',
  } })
  assert.equal(staleDelete.status, 200, staleDelete.payload?.error)
  assert.equal(staleDelete.payload.conflict, true, '删除素材必须校验工作台时间轴版本')
  const deleted = await call(api, { body: {
    action: 'remove-source', token: firstInfo.token, sourceId: disposable.id, baseRevision: beforeDelete.revision,
  } })
  assert.equal(deleted.status, 200, deleted.payload?.error)
  assert.equal(deleted.payload.ok, true)
  assert.ok(!deleted.payload.sources.some((item) => item.id === disposable.id), '删除后素材列表不再显示该素材')
  assert.ok(!deleted.payload.timeline.shots.some((item) => item.id === disposable.id), '删除后时间轴来源清单不再登记该素材')

  const chartFile = join(firstInfo.dir, 'assets', chart.file)
  const chartBytes = readFileSync(chartFile)
  const modifiedProject = JSON.parse(readFileSync(join(root, 'first.drawai'), 'utf8'))
  modifiedProject.pages[0].doc.nodes.find((item) => item.id === 'chart').label = '图表 v2'
  writeFileSync(join(root, 'first.drawai'), JSON.stringify(modifiedProject, null, 2) + '\n', 'utf8')
  assert.ok(readFileSync(chartFile).equals(chartBytes), '改画布原件不能改已导入快照')

  const chartV2Import = await importItems([
    { type: 'static', label: '图表 v2', nodeIds: ['chart'], originKey: 'selection:chart', width: 240, height: 120, snapshot: snapshots.chartV2 },
  ])
  const chartV2 = chartV2Import.sources[0]
  assert.notEqual(chartV2.id, chart.id, '再次导入要生成新版本')
  assert.equal(chartV2.originKey, chart.originKey)
  assert.notEqual(chartV2.versionHash, chart.versionHash)
  assert.equal(readFileSync(chartFile).equals(chartBytes), true, '旧版本继续保留原字节')
  assert.equal(readFileSync(join(firstInfo.dir, 'assets', chartV2.file)).equals(chartBytes), false)

  const pageTwoImport = await importItems([
    { type: 'static', label: '第二页图表', nodeIds: ['page-two-chart'], originKey: 'selection:page-two-chart',
      width: 200, height: 100, snapshot: snapshots.pageTwo },
  ], 1)
  const pageTwoChart = pageTwoImport.sources[0]
  assert.equal(pageTwoImport.projectId, documentId)
  const afterPageTwoSources = await sourcesOf(secondPage.token)
  assert.ok(afterPageTwoSources.sources.some((item) => item.id === pageTwoChart.id), '第二页导入的素材在共用工程可见')

  let disk = await sourcesOf(firstInfo.token)
  const beforeTracks = structuredClone(disk.timeline.tracks)
  const unsavedDraft = structuredClone(disk.timeline)
  unsavedDraft.tracks[0].clips.push({
    id: 'unsaved-local', shotId: video.id, startFrame: 0, durationFrames: 20, inOffset: 0, opacity: 0.3,
  })
  await importItems([
    { type: 'static', label: '第二页图表', nodeIds: ['page-two-chart'], originKey: 'selection:page-two-chart',
      width: 200, height: 100, snapshot: snapshots.pageTwo },
  ], 1)
  disk = await sourcesOf(firstInfo.token)
  assert.deepEqual(disk.timeline.tracks, beforeTracks, '素材导入不能趁机改写工作台未保存的轨道草稿')
  assert.equal(unsavedDraft.tracks[0].clips[0].opacity, 0.3, '本地草稿仍在调用方手里')

  const draft = structuredClone(disk.timeline)
  draft.tracks[0].clips = [{
    id: 'main-video', shotId: video.id, startFrame: 0, durationFrames: 40, inOffset: 8, opacity: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'cover' },
    keyframes: [
      { frame: 0, property: 'opacity', value: 0.2, easing: 'easeIn' },
      { frame: 40, property: 'opacity', value: 1, easing: 'linear' },
      { frame: 0, property: 'transform.x', value: -20, easing: 'linear' },
      { frame: 40, property: 'transform.x', value: 20, easing: 'easeOut' },
    ],
  }]
  const overlayTrack = draft.tracks.find((track) => track.role === 'overlay')
  overlayTrack.clips = [
    { id: 'overlay-chart', shotId: chart.id, startFrame: 6, durationFrames: 30, inOffset: 0, opacity: 0.9,
      transform: { x: -40, y: 20, scale: 0.8, rotation: -2, fit: 'contain' } },
    { id: 'overlay-image', shotId: image.id, startFrame: 12, durationFrames: 20, inOffset: 3, opacity: 1,
      transform: { x: 180, y: 30, scale: 0.5, rotation: 3, fit: 'contain' } },
    { id: 'overlay-video-again', shotId: video.id, startFrame: 45, durationFrames: 20, inOffset: 20, opacity: 0.7,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'contain' } },
  ]
  const draftCue = draft.audio.find((cue) => cue.id === importedCue.id)
  Object.assign(draftCue, { gainDb: -7.5, fadeIn: 5, fadeOut: 6, trimStart: 0.25, loop: true, duck: true })
  draft.testVariant = 'A'
  const saved = await saveTimeline(firstInfo.token, draft, disk.revision)
  assert.equal(saved.status, 200, saved.payload?.error)
  assert.equal(saved.payload.ok, true)
  assert.equal(saved.payload.timeline.tracks[0].clips[0].inOffset, 8)
  assert.equal(saved.payload.timeline.tracks[0].clips[0].transform.fit, 'cover')
  assert.equal(saved.payload.timeline.tracks.find((track) => track.role === 'overlay').clips.length, 3)
  assert.equal(saved.payload.timeline.tracks.find((track) => track.role === 'overlay')
    .clips.find((clip) => clip.id === 'overlay-video-again').inOffset, 20, '同一素材多段独立保存裁入点')
  assert.deepEqual(saved.payload.timeline.tracks[0].clips[0].keyframes,
    draft.tracks[0].clips[0].keyframes, '保存要原样保留通用关键帧')
  assert.deepEqual((({ gainDb, fadeIn, fadeOut, trimStart, loop, duck }) =>
    ({ gainDb, fadeIn, fadeOut, trimStart, loop, duck }))(
    saved.payload.timeline.audio.find((cue) => cue.id === importedCue.id)),
  { gainDb: -7.5, fadeIn: 5, fadeOut: 6, trimStart: 0.25, loop: true, duck: true },
  '保存要保留音轨增益、淡入淡出、裁入、循环和避让')
  const blockedDelete = await call(api, { body: {
    action: 'remove-source', token: firstInfo.token, sourceId: video.id, baseRevision: saved.payload.revision,
  } })
  assert.equal(blockedDelete.status, 400, '仍被时间轴片段使用的素材不能删除')
  assert.match(blockedDelete.payload?.error || '', /时间轴/)

  const conflictDraft = structuredClone(saved.payload.timeline)
  conflictDraft.tracks[0].clips[0].opacity = 0.25
  const conflict = await saveTimeline(firstInfo.token, conflictDraft, disk.revision)
  assert.equal(conflict.payload.ok, false)
  assert.equal(conflict.payload.conflict, true)
  assert.ok(conflict.payload.revision)

  const currentDisk = await sourcesOf(firstInfo.token)
  const referenced = structuredClone(currentDisk.timeline)
  referenced.tracks[0].clips[0].referenceSourceId = shot.id
  referenced.tracks[0].clips[0].reference = { sourceId: shot.id, cardId: shot.cardId, styleKey: shot.styleKey, label: shot.label }
  const referenceSaved = await saveTimeline(firstInfo.token, referenced, currentDisk.revision)
  assert.equal(referenceSaved.payload.ok, true, referenceSaved.payload?.error)
  assert.equal(referenceSaved.payload.timeline.tracks[0].clips[0].referenceSourceId, shot.id)
  assert.equal(referenceSaved.payload.timeline.tracks[0].clips[0].reference.cardId, card.id)
  const blockedReferenceDelete = await call(api, { body: {
    action: 'remove-source', token: firstInfo.token, sourceId: shot.id, baseRevision: referenceSaved.payload.revision,
  } })
  assert.equal(blockedReferenceDelete.status, 400, '仍作为镜头动效参考的镜头卡不能删除')
  assert.match(blockedReferenceDelete.payload?.error || '', /动效参考/)

  const staleStyle = await call(api, { body: {
    action: 'style', token: firstInfo.token, sourceId: style.id, baseRevision: 'stale-revision',
  } })
  assert.equal(staleStyle.status, 200, staleStyle.payload?.error)
  assert.equal(staleStyle.payload.ok, false)
  assert.equal(staleStyle.payload.conflict, true)
  assert.equal((await sourcesOf(firstInfo.token)).timeline.style, undefined, '风格冲突不能覆盖当前工程')

  const styled = await call(api, { body: { action: 'style', token: firstInfo.token, sourceId: style.id,
    baseRevision: referenceSaved.payload.revision } })
  assert.equal(styled.status, 200, styled.payload?.error)
  assert.equal(styled.payload.timeline.style.slug, mgStyle.slug)
  assert.ok(existsSync(join(firstInfo.dir, 'STYLE.md')))
  assert.ok(existsSync(join(firstInfo.dir, 'theme.ts')))

  const reopenedPageTwo = await openSession(secondPage)
  assert.equal(reopenedPageTwo.timeline.style.slug, mgStyle.slug)
  assert.equal(reopenedPageTwo.timeline.tracks[0].clips[0].referenceSourceId, shot.id)
  const specialSources = reopenedPageTwo.sources.filter((item) => ['shotcard', 'mgstyle'].includes(item.recipeId))
  assert.equal(specialSources.length, 2)
  assert.ok(specialSources.every((item) => item.previewUrl))
  const shotSource = specialSources.find((item) => item.recipeId === 'shotcard')
  const styleSource = specialSources.find((item) => item.recipeId === 'mgstyle')
  assert.equal(shotSource.cardId, card.id)
  assert.equal(shotSource.styleKey, styleKey)
  assert.equal(styleSource.styleSlug, mgStyle.slug)

  const previewUrl = new URL('http://x' + specialSources.find((item) => item.recipeId === 'mgstyle').previewUrl)
  const preview = await call(media, { method: 'GET', url: previewUrl.pathname })
  assert.equal(preview.status, 200)
  assert.match(preview.text, /<svg/)
  assert.equal(preview.headers['Cache-Control'], 'private, max-age=31536000, immutable',
    '不可变媒体要允许浏览器长期缓存')
  const manifest = await call(media, { method: 'GET',
    url: '/drawai/workbench/media/' + firstInfo.token + '/manifest.json' })
  assert.equal(manifest.status, 200)
  assert.equal(manifest.headers['Cache-Control'], 'private, no-store',
    '可变的素材清单不能长期缓存')

  installFakeRuntime()
  const readyOpen = await openSession(firstInfo)
  assert.equal(readyOpen.nativeOnly, false, '安装运行时以后可继续使用兼容路径')
  assert.equal(readyOpen.editorError, '')
  assert.equal(readyOpen.bundleError, '')
  assert.match(readyOpen.editorUrl, /\/editor\/[a-f0-9]+\/bundle\.js$/)
  assert.ok(readyOpen.bundleUrl.includes(firstInfo.token))
  assert.match(readyOpen.bundleUrl, /\/preview\/[a-f0-9]+\/bundle\.js$/)
  assert.deepEqual(readyOpen.timeline.tracks[0].clips[0].keyframes,
    draft.tracks[0].clips[0].keyframes, '重开工作台要保留关键帧')
  assert.deepEqual((({ gainDb, fadeIn, fadeOut, trimStart, loop, duck }) =>
    ({ gainDb, fadeIn, fadeOut, trimStart, loop, duck }))(
    readyOpen.timeline.audio.find((cue) => cue.id === importedCue.id)),
  { gainDb: -7.5, fadeIn: 5, fadeOut: 6, trimStart: 0.25, loop: true, duck: true },
  '重开工作台要保留音轨参数')
  assert.ok(existsSync(join(firstInfo.dir, 'keyframes.js')), '工作台工程目录要生成 keyframes.js')
  assert.ok(existsSync(join(firstInfo.dir, 'timeline-time.js')), '工作台工程目录要生成 timeline-time.js')
  const previewSans = readyOpen.fontFaces.find((face) => face.family === 'Noto Sans SC')
  assert.ok(previewSans, '预览 boot 要带与导出共用的字体清单')
  assert.ok(existsSync(join(firstInfo.dir, 'assets', 'fonts', previewSans.file)),
    '预览打包前要把字体素材复制进工程')
  const bundleUrl = new URL('http://x' + readyOpen.bundleUrl)
  const bundled = await call(bundle, { method: 'GET', url: bundleUrl.pathname + bundleUrl.search })
  assert.equal(bundled.status, 200, bundled.text)
  assert.match(bundled.text, /__DRAWAI_TEST_BUNDLE__/)
  assert.equal(bundled.headers['Cache-Control'], 'private, max-age=31536000, immutable',
    '带版本号的预览包要长期缓存')
  const dataEdit = structuredClone(readyOpen.timeline)
  dataEdit.audio.find((cue) => cue.id === importedCue.id).gainDb = -9
  const dataSaved = await call(api, { body: { action: 'save', token: firstInfo.token,
    timeline: dataEdit, baseRevision: readyOpen.revision } })
  assert.equal(dataSaved.status, 200, dataSaved.payload?.error)
  assert.equal(dataSaved.payload.bundleStale, false, '仅修改音量并保存不应使预览包过期')

  const timelineFile = join(firstInfo.dir, 'timeline.json')
  const withNewScene = JSON.parse(readFileSync(timelineFile, 'utf8'))
  const previousTimeline = JSON.stringify(withNewScene)
  const sceneFile = join(firstInfo.dir, 'scene-preview-probe.tsx')
  writeFileSync(sceneFile, 'export default function PreviewProbe() { return null }')
  withNewScene.shots.push({ id: 'preview-probe', file: 'scene-preview-probe.tsx', recipeId: 'scene', kind: 'scene',
    name: '预览测试场景', startFrame: 0, durationFrames: 15 })
  writeFileSync(timelineFile, JSON.stringify(withNewScene))
  const staleStatus = await call(api, { body: { action: 'preview-status', token: firstInfo.token } })
  assert.equal(staleStatus.status, 200, staleStatus.payload?.error)
  assert.equal(staleStatus.payload.bundleStale, true, '场景相关文件变化后要能检测到预览过期')
  const staleSources = await call(api, { body: { action: 'sources', token: firstInfo.token } })
  assert.equal(staleSources.payload.bundleStale, true, '素材刷新回执也要提示预览过期')
  const nextBundle = await call(api, { body: { action: 'bundle', token: firstInfo.token } })
  assert.equal(nextBundle.status, 200, nextBundle.payload?.error)
  assert.notEqual(nextBundle.payload.bundleUrl, readyOpen.bundleUrl)
  assert.equal((await call(bundle, { method: 'GET', url: bundleUrl.pathname })).status, 200,
    '发布新版后，上一版的 URL 仍可加载')
  const oldPlayerStatus = await call(api, { body: { action: 'preview-status', token: firstInfo.token, bundleKey: readyOpen.bundleKey } })
  assert.equal(oldPlayerStatus.payload.bundleStale, true)
  const freshStatus = await call(api, { body: { action: 'preview-status', token: firstInfo.token, bundleKey: nextBundle.payload.bundleKey } })
  assert.equal(freshStatus.payload.bundleStale, false)
  const samePreview = await call(api, { body: { action: 'bundle', token: firstInfo.token } })
  assert.equal(samePreview.payload.reused, true)
  assert.equal(samePreview.payload.bundleUrl, nextBundle.payload.bundleUrl)

  assert.ok(nextBundle.payload.scenePack.modules['scene-preview-probe.tsx'].body)
  const activePack = nextBundle.payload.scenePack.revision
  writeFileSync(sceneFile, 'export default function PreviewProbe() { return <span>Changed</span> }')
  const reloaded = await call(api, { body: { action: 'preview-status', token: firstInfo.token,
    bundleKey: nextBundle.payload.bundleKey, sceneRevision: activePack } })
  assert.notEqual(reloaded.payload.scenePack.revision, activePack)
  assert.equal(reloaded.payload.bundleStale, false, '代码改动热更新，不重建静态工作台')
  // Use the project without TSX for the forced legacy bundle lifecycle below.
  // Static isolated previews intentionally reuse one version even on refresh.
  writeFileSync(timelineFile, previousTimeline)
  const olderClient = 'a'.repeat(32)
  await call(api, { body: { action: 'preview-status', token: firstInfo.token,
    clientId: olderClient, bundleVersion: readyOpen.bundleVersion } })
  for (let version = 0; version < 3; version++) {
    const forced = await call(api, { body: { action: 'bundle', token: firstInfo.token, force: true } })
    assert.equal(forced.status, 200, forced.payload?.error)
  }
  assert.equal((await call(bundle, { method: 'GET', url: bundleUrl.pathname })).status, 200, '另一窗口使用的旧版应被保留')
  const latestPreview = await call(api, { body: { action: 'bundle', token: firstInfo.token } })
  await call(api, { body: { action: 'preview-status', token: firstInfo.token,
    clientId: olderClient, bundleVersion: latestPreview.payload.bundleVersion } })
  await call(api, { body: { action: 'bundle', token: firstInfo.token } })
  assert.equal((await call(bundle, { method: 'GET', url: bundleUrl.pathname })).status, 404, '两个近期版本之外的闲置包应被清理')

  const otherReady = await call(api, { body: { action: 'bundle', token: otherInfo.token } })
  assert.equal(otherReady.status, 200, otherReady.payload?.error)
  assert.ok(existsSync(join(otherInfo.dir, 'assets', 'fonts', previewSans.file)),
    '重新打包预览也要走同一套字体准备')

  const requestedScales = []
  workbenchHooks.renderProject = (dir, options) => {
    requestedScales.push(options.render?.scale)
    const variant = JSON.parse(readFileSync(join(dir, 'timeline.json'), 'utf8')).testVariant
    copyFileSync(variant === 'B' ? fixtureB : fixtureA, options.output)
    return { promise: Promise.resolve({ frames: 30 }), cancel() {}, output: options.output }
  }

  const canvasBeforeExport = readFileSync(join(root, 'first.drawai'))
  const nodesBeforeExport = parseCanvas(canvasBeforeExport.toString('utf8')).doc.nodes.map((node) => node.id)
  const revisionA = (await sourcesOf(firstInfo.token)).revision
  const renderA = await call(api, { body: { action: 'render', token: firstInfo.token, baseRevision: revisionA } })
  assert.equal(renderA.status, 200, renderA.payload?.error)
  const jobA = await waitJob(firstInfo.token, renderA.payload.job.id)
  assert.equal(jobA.status, 'done')
  assert.equal(jobA.outputOwned, true)
  assert.ok(jobA.outputUrl, '工作台要返回可打开的成片 URL')
  const outputA = await call(output, { method: 'GET', url: new URL('http://x' + jobA.outputUrl).pathname })
  assert.equal(outputA.status, 200)
  assert.ok(outputA.buffer.equals(readFileSync(fixtureA)), '打开成片必须读该任务自己的文件')
  assert.equal(outputA.headers['Cache-Control'], 'private, max-age=31536000, immutable',
    '已完成的成片内容不可变，要允许长期缓存')

  const latest = await sourcesOf(firstInfo.token)
  const replacement = structuredClone(latest.timeline)
  replacement.tracks.find((track) => track.role === 'overlay').clips
    .find((clip) => clip.id === 'overlay-chart').shotId = chartV2.id
  replacement.testVariant = 'B'
  const replaced = await saveTimeline(firstInfo.token, replacement, latest.revision)
  assert.equal(replaced.payload.ok, true, replaced.payload?.error)
  assert.equal(replaced.payload.timeline.tracks.find((track) => track.role === 'overlay')
    .clips.find((clip) => clip.id === 'overlay-chart').shotId, chartV2.id)
  assert.ok(replaced.payload.timeline.shots.some((item) => item.id === chart.id), '替换片段后旧版本仍在工程素材里')

  const renderB = await call(api, { body: { action: 'render', token: firstInfo.token, baseRevision: replaced.payload.revision, backend: 'drawai', scale: 2 } })
  assert.equal(renderB.status, 200, renderB.payload?.error)
  assert.deepEqual(requestedScales, [undefined, 2], '工作台的采样倍率应只用于当前任务')
  const jobB = await waitJob(firstInfo.token, renderB.payload.job.id)
  assert.equal(jobB.status, 'done')
  assert.notEqual(jobA.output, jobB.output, '每次导出必须保留独立成片')
  assert.ok(existsSync(jobA.output) && existsSync(jobB.output))
  const outputB = await call(output, { method: 'GET', url: new URL('http://x' + jobB.outputUrl).pathname })
  assert.equal(outputB.status, 200)
  assert.ok(outputB.buffer.equals(readFileSync(fixtureB)), '第二次导出不能覆盖第一版')

  const jobs = await call(api, { body: { action: 'jobs', token: firstInfo.token } })
  assert.equal(jobs.status, 200)
  assert.ok(jobs.payload.jobs.some((job) => job.id === jobA.id))
  assert.ok(jobs.payload.jobs.some((job) => job.id === jobB.id))

  const staleDraft = await call(api, { body: {
    action: 'render', token: firstInfo.token, baseRevision: revisionA, format: 'jianying-project',
  } })
  assert.equal(staleDraft.payload.conflict, true, '草稿导出应拒绝旧时间线版本')
  const draftRequest = await call(api, { body: {
    action: 'render', token: firstInfo.token, baseRevision: replaced.payload.revision, format: 'jianying-project',
  } })
  assert.equal(draftRequest.status, 200, draftRequest.payload?.error)
  const draftJob = await waitJob(firstInfo.token, draftRequest.payload.job.id, 10_000)
  assert.equal(draftJob.status, 'done', draftJob.error)
  assert.equal(draftJob.kind, 'jianying')
  assert.equal(draftJob.timelineRevision, replaced.payload.revision)
  assert.ok(draftJob.export.tracks.filter((track) => track.kind === 'video').length >= 2)
  assert.ok(existsSync(join(draftJob.output, 'draft_content.json')))
  assert.ok(!draftJob.outputUrl, '草稿目录不能由成片 URL 当成视频打开')

  const exportTool = tools.find((tool) => tool.name === 'motion_export')
  const exportResponse = await exportTool.execute({
    action: 'run', format: 'jianying-project', path: 'first.drawai', name: 'AI 二剪',
  }, { agent: { id: 's' } })
  const toolDraft = await waitJob(firstInfo.token, JSON.parse(exportResponse.details).jobId, 10_000)
  assert.equal(toolDraft.status, 'done', toolDraft.error)
  assert.notEqual(toolDraft.output, draftJob.output, '工具和工作台的草稿须独立保留')

  const canvasAfterExport = readFileSync(join(root, 'first.drawai'))
  assert.ok(canvasAfterExport.equals(canvasBeforeExport), '预览/导出不能改写画布')
  assert.deepEqual(parseCanvas(canvasAfterExport.toString('utf8')).doc.nodes.map((node) => node.id), nodesBeforeExport)

  const apply = await call(api, { body: { action: 'apply', token: firstInfo.token, jobId: jobA.id } })
  assert.equal(apply.status, 400)
  assert.match(apply.payload.error, /未知工作台操作/)

  const beforeLock = await sourcesOf(firstInfo.token)
  const lockDraft = structuredClone(beforeLock.timeline)
  lockDraft.tracks[0].locked = true
  const lockSaved = await saveTimeline(firstInfo.token, lockDraft, beforeLock.revision)
  assert.equal(lockSaved.payload.ok, true, lockSaved.payload?.error)
  assert.equal(lockSaved.payload.timeline.tracks[0].locked, true, '轨道锁定必须写进工程')
  const lockReloaded = await sourcesOf(firstInfo.token)
  assert.equal(lockReloaded.timeline.tracks[0].locked, true, '重新读取工程仍保留轨道锁定')
  const lockReopened = await openSession(firstInfo)
  assert.equal(lockReopened.timeline.tracks[0].locked, true, '重开工作台仍保留轨道锁定')

  const unlockDraft = structuredClone(lockReloaded.timeline)
  unlockDraft.tracks[0].locked = false
  const unlockSaved = await saveTimeline(firstInfo.token, unlockDraft, lockReloaded.revision)
  assert.equal(unlockSaved.payload.ok, true, unlockSaved.payload?.error)
  assert.equal(unlockSaved.payload.timeline.tracks[0].locked, false, '解锁也要能持久化')
  assert.equal((await sourcesOf(firstInfo.token)).timeline.tracks[0].locked, false)

  const bytes = readFileSync(videoFixture)
  const upload = (raw, headers = {}, name = '操作演示.mp4') => call(api, {
    url: api.path + '/import-video?name=' + encodeURIComponent(name), raw,
    headers: { 'x-drawai-workbench-token': otherInfo.token, 'content-length': String(raw.length), ...headers },
  })
  const uploadReply = await upload(bytes)
  assert.equal(uploadReply.status, 200, uploadReply.payload?.error)
  const localVideo = uploadReply.payload.source
  assert.deepEqual([localVideo.recipeId, localVideo.width, localVideo.height, localVideo.fps, localVideo.seconds], ['video', 320, 180, 30, 2])
  assert.ok(readFileSync(join(otherInfo.dir, 'assets', localVideo.file)).equals(bytes))
  assert.ok(existsSync(join(otherInfo.dir, 'assets', localVideo.previewFile)))
  const largeBytes = readFileSync(largeVideoFixture)
  const largeUpload = await upload(largeBytes, {}, '高分辨率演示.mp4')
  assert.equal(largeUpload.status, 200, largeUpload.payload?.error)
  const largeVideo = largeUpload.payload.source
  assert.match(largeVideo.previewVideo, /^__preview\/videos\//, '高分辨率视频导入时要生成预览代理')
  const largeVideoPreview = await call(previewMedia, { method: 'GET',
    url: previewMedia.path + '/' + otherInfo.token + '/' + encodeURIComponent(largeVideo.previewVideo) })
  assert.equal(largeVideoPreview.status, 200, '预览代理路由要能返回视频')
  assert.ok(largeVideoPreview.buffer.length < largeBytes.length, '预览代理必须明显小于原视频')
  const previewSlice = await sourcesOf(otherInfo.token)
  const previewDraft = structuredClone(previewSlice.timeline)
  assert.match(previewDraft.shots.find((source) => source.id === largeVideo.id)?.previewVideo || '',
    /^__preview\/videos\//, '工作台回执要带视频代理路径')
  const previewSaved = await saveTimeline(otherInfo.token, previewDraft, previewSlice.revision)
  assert.equal(previewSaved.payload.ok, true, previewSaved.payload?.error)
  assert.match(previewSaved.payload.timeline.shots.find((source) => source.id === largeVideo.id)?.previewVideo || '',
    /^__preview\/videos\//, '保存响应仍要给预览页返回代理路径')
  const persistedPreview = JSON.parse(readFileSync(join(otherInfo.dir, 'timeline.json'), 'utf8'))
  assert.equal(persistedPreview.shots.find((source) => source.id === largeVideo.id)?.previewVideo, undefined,
    '派生代理路径不能写进 timeline.json')
  const duplicate = await upload(bytes)
  assert.equal(duplicate.payload.duplicate, true)
  assert.equal(duplicate.payload.source.id, localVideo.id)
  const aiImport = tools.find((item) => item.name === 'motion_project')
  const fromTool = await aiImport.execute({ action: 'import_video', path: 'other.drawai',
    file: basename(videoFixture), name: '操作演示.mp4', reveal: false }, { agent: { id: 's' } })
  assert.equal(JSON.parse(fromTool.details).sourceId, localVideo.id)
  assert.equal((await upload(bytes, { origin: 'https://foreign.example' })).status, 403)
  assert.equal((await upload(Buffer.from('invalid video'))).status, 400)
  assert.deepEqual(readdirSync(join(otherInfo.dir, '.out', 'imports')), [])
  assert.ok((await sourcesOf(otherInfo.token)).timeline.shots.some((source) => source.id === localVideo.id))
  assert.equal(parseCanvas(readFileSync(join(root, 'other.drawai'), 'utf8')).doc.nodes.length, 0)

  const fromAudio = JSON.parse((await motionProjectTool.execute({
    action: 'import', path: 'first.drawai', page: 0, nodeIds: ['audio-node'], reveal: false,
  }, { agent: { id: 's' } })).details)
  assert.equal(fromAudio.sources.length, 0)
  assert.equal(fromAudio.cues[0].role, 'bgm')
  assert.equal(fromAudio.cues[0].gainDb, -20)
  assert.equal(fromAudio.revision, (await sourcesOf(firstInfo.token)).revision, '工具回传可继续编辑的当前时间轴版本')
  console.log('Motion workbench host checks passed: document project identity, cross-page isolation, canvas imports, multi-track drafts, card references/style, independent films, and canvas immutability')
} finally {
  try { rmSync(root, { recursive: true, force: true }) } catch { /* 文件占用不影响断言 */ }
}

async function makeVideo(file, color, seconds, size = '320x180') {
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=' + color + ':s=' + size + ':r=30:d=' + seconds,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', file], { cwd: root, log: file + '.log' })
}
