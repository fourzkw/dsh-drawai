// 真实画布 → 剪辑工程 E2E。依赖本机 Remotion 运行时、FFmpeg 和 Chrome；
// 缺少任一项时跳过，不进入默认 npm test。
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync,
} from 'node:fs'
import { once } from 'node:events'
import { basename, join, relative, resolve, isAbsolute } from 'node:path'
import { buildCanvas, parseCanvas } from '../src/canvas-format.js'
import { clipDirFor, emptyManifest, mediaRootFor, writeManifest } from '../src/media.js'
import { mgStyleCatalog, shotCardCatalog } from '../src/motion-library.js'
import { mgStyleData } from '../src/mgstyle-core.js'
import { shotCardData } from '../src/shotcard-core.js'
import { decodePng } from '../src/raster.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { videoRuntimeState } from '../src/motion/video-runtime.js'
import { canvasProjectDir } from '../lib/motion/canvas-project.js'
import { apply } from '../lib/index.js'

const runtime = videoRuntimeState()
const chrome = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
].find((file) => file && existsSync(file))
if (!runtime.ready || !chrome) {
  console.log('SKIP canvas motion E2E: ' + JSON.stringify({
    runtimeReady: runtime.ready,
    runtime: runtime.directory || '',
    chrome: chrome || '',
  }))
  process.exit(0)
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const root = resolve('artifacts', 'canvas-motion-e2e-' + stamp)
const workspace = join(root, 'workspace')
mkdirSync(workspace, { recursive: true })

const previewStageQuery = `
  const previewFrame = document.querySelector('.wb-stage-frame.active');
  const previewDoc = previewFrame?.contentDocument;
  const surface = previewDoc?.querySelector('[data-drawai-frame],canvas,video');
  const frameRect = previewFrame?.getBoundingClientRect();
  const rect = surface?.getBoundingClientRect();
  const stage = rect && frameRect ? {
    x: frameRect.x + rect.x, y: frameRect.y + rect.y, width: rect.width, height: rect.height,
  } : null;
`

const initialCanvas = join(workspace, 'first.drawai')
const movedCanvas = join(workspace, 'nested', 'renamed.drawai')
const otherCanvas = join(workspace, 'other.drawai')
mkdirSync(join(workspace, 'nested'), { recursive: true })

const card = shotCardCatalog.cards.find((item) => Array.isArray(item.styles) && item.styles.length)
const styleKey = card.styles[0].key
const mgStyle = mgStyleCatalog.styles.find((item) => item.slug === '01-flat-vector') || mgStyleCatalog.styles[0]

const videoFixture = join(root, 'segments.mp4')
const imageFixture = join(root, 'overlay.png')
const alternateImageFixture = join(root, 'alternate.png')
const toneFixture = join(root, 'tone.wav')
await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'color=c=0xff0000:s=640x360:r=30:d=1',
  '-f', 'lavfi', '-i', 'color=c=0x00ff00:s=640x360:r=30:d=1',
  '-f', 'lavfi', '-i', 'color=c=0x0000ff:s=640x360:r=30:d=1',
  '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]', '-map', '[v]',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', videoFixture], { cwd: root })
writeFileSync(imageFixture, new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">'
  + '<rect x="80" y="90" width="60" height="60" fill="#ff00ff"/></svg>').render().asPng())
writeFileSync(alternateImageFixture, new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9">'
  + '<rect width="16" height="9" fill="#00ffff"/></svg>').render().asPng())
await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1',
  '-c:a', 'pcm_s16le', toneFixture], { cwd: root })

const chartNode = { id: 'chart', label: '图表 v1', x: 0, y: 0, w: 640, h: 360, style: '', data: {} }
const videoNode = {
  id: 'video', label: '分段视频', x: 0, y: 380, w: 640, h: 360, style: '',
  data: { drawaiMedia: '1', mediaKind: 'raster', mediaClip: 'clip-video',
    mediaFps: '30', mediaW: '640', mediaH: '360', mediaPosterFrame: '0' },
}
const imageNode = {
  id: 'image', label: '透明图片', x: 660, y: 0, w: 640, h: 360, style: '',
  data: { mediaClip: 'clip-image' },
}
const shotNode = {
  id: 'shot-card', label: '镜头卡', x: 660, y: 380, w: 240, h: 140, style: '',
  data: shotCardData(shotCardCatalog, card.id, styleKey),
}
const styleNode = {
  id: 'style-card', label: '风格卡', x: 920, y: 380, w: 240, h: 140, style: '',
  data: mgStyleData(mgStyleCatalog, mgStyle.slug),
}
const firstDoc = buildCanvas({ meta: {}, nodes: [chartNode, videoNode, imageNode, shotNode, styleNode],
  edges: [], layers: [{ id: '1' }] }, { format: 'drawai', name: '主画布' }).text
const firstProject = JSON.parse(firstDoc)
const pageTwoProject = JSON.parse(buildCanvas({ meta: {}, nodes: [],
  edges: [], layers: [{ id: '1' }] }, { format: 'drawai', name: '第二页' }).text)
firstProject.pages.push({ id: 'page-two', name: '第二页', doc: pageTwoProject.pages[0].doc })
writeFileSync(initialCanvas, JSON.stringify(firstProject, null, 2) + '\n', 'utf8')
writeFileSync(otherCanvas, buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] },
  { format: 'drawai', name: '另一份画布' }).text, 'utf8')

const videoClipDir = clipDirFor(initialCanvas, 'clip-video')
mkdirSync(videoClipDir, { recursive: true })
copyFileSync(videoFixture, join(videoClipDir, 'source.mp4'))
writeManifest(videoClipDir, { ...emptyManifest({ kind: 'raster', width: 640, height: 360, fps: 30, source: 'source.mp4' }),
  duration: 3 })
const imageClipDir = clipDirFor(initialCanvas, 'clip-image')
mkdirSync(imageClipDir, { recursive: true })
copyFileSync(imageFixture, join(imageClipDir, 'source.png'))
writeManifest(imageClipDir, { ...emptyManifest({ kind: 'raster', width: 640, height: 360, fps: 30, source: 'source.png' }) })

const routes = []
const tools = []
const session = { header: { cwd: root }, requestHeader: () => ({ config: {} }) }
apply({
  tools: { register(tool) { tools.push(tool); return () => {} } },
  webServer: { register(route) { routes.push(route); return () => {} } },
  fs: {
    resolve: async (p, options) => typeof p === 'object' ? p : { path: resolve(options?.cwd || root, p) },
    processPath: (target) => typeof target === 'string' ? target : target.path,
    contains: (a, b) => {
      const rel = relative(a.path, b.path)
      return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + '\\') && !rel.startsWith('../')
    },
    stat: async (target) => existsSync(target.path) ? { size: readFileSync(target.path).length } : undefined,
    readText: async (target) => readFileSync(target.path, 'utf8'),
    writeText: async (target, text) => writeFileSync(target.path, text),
  },
  sessions: { get: (id) => id === 's' ? session : undefined },
  sandboxPolicy: { resolve: () => ({ mode: 'workspace-write', workspaceRoot: root }) },
  effect(fn) { return fn() },
  get() { return undefined },
})

const routeOf = (kind, path) => routes.find((route) => route.kind === kind && route.path === path)
const api = routeOf('prefix', '/drawai/workbench/api')
const media = routeOf('prefix', '/drawai/workbench/media')
const output = routeOf('prefix', '/drawai/workbench/output')
const save = routes[routes.length - 1]
assert.ok(api && media && output, '工作台 API、素材与成片路由必须存在')
assert.equal(save.path, '/drawai/api/save')

async function call(route, { method = 'POST', body, url = route.path, headers = {} } = {}) {
  const listeners = {}
  const req = { method, url, headers: { host: '127.0.0.1:3000', ...headers },
    on(event, fn) { listeners[event] = fn; return this } }
  const chunks = []
  let status, responseHeaders = {}
  const res = {
    writeHead(code, nextHeaders = {}) { status = code; responseHeaders = nextHeaders },
    on() { return this }, once() { return this }, emit() { return false }, removeListener() { return this },
    destroy() {},
    write(chunk) { if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); return true },
    end(value) { if (value !== undefined) chunks.push(Buffer.isBuffer(value) ? value : Buffer.from(String(value))) },
  }
  if (method === 'POST') queueMicrotask(() => { listeners.data?.(Buffer.from(JSON.stringify(body || {}))); listeners.end?.() })
  await route.handler(req, res)
  const buffer = Buffer.concat(chunks)
  const text = buffer.toString('utf8')
  let payload = null
  try { payload = JSON.parse(text) } catch { /* binary/plain */ }
  return { status, headers: responseHeaders, payload, buffer, text }
}

async function sessionFor(path, page = 0) {
  const result = await call(save, { headers: { 'x-drawai-save': '1' },
    body: { action: 'workbench-session', sessionId: 's', path, page } })
  assert.equal(result.status, 200, result.payload?.error)
  return { token: new URL('http://x' + result.payload.url).searchParams.get('token'),
    dir: result.payload.dir, projectId: result.payload.projectId, path, page }
}

async function openWorkbench(workbench) {
  const result = await call(api, { body: { action: 'open', token: workbench.token } })
  assert.equal(result.status, 200, result.payload?.error)
  return result.payload
}

async function importItems(items, page = 0, path = 'workspace/nested/renamed.drawai') {
  const result = await call(save, { headers: { 'x-drawai-save': '1' },
    body: { action: 'workbench-import', sessionId: 's', path, page, items } })
  assert.equal(result.status, 200, result.payload?.error)
  return result.payload
}

async function sourcesOf(workbench) {
  const result = await call(api, { body: { action: 'sources', token: workbench.token } })
  assert.equal(result.status, 200, result.payload?.error)
  return result.payload
}

async function saveTimeline(workbench, timeline, baseRevision) {
  const result = await call(api, { body: { action: 'save', token: workbench.token, timeline, baseRevision } })
  assert.equal(result.status, 200, result.payload?.error)
  assert.equal(result.payload.ok, true, result.payload?.error)
  return result.payload
}

async function startRender(workbench, baseRevision) {
  const result = await call(api, { body: { action: 'render', token: workbench.token, baseRevision } })
  assert.equal(result.status, 200, result.payload?.error)
  return result.payload.job
}

async function waitJob(workbench, jobId, timeoutMs = 360000) {
  const deadline = Date.now() + timeoutMs
  let milestone = 0
  while (Date.now() < deadline) {
    const result = await call(api, { body: { action: 'job', token: workbench.token, jobId } })
    assert.equal(result.status, 200, result.payload?.error)
    const job = result.payload.job
    if (job.status === 'done') return job
    if (process.env.DRAWAI_LONG_FORM_E2E === '1' && Math.floor(job.progress * 10) > milestone) {
      milestone = Math.floor(job.progress * 10)
      console.log(Math.floor(job.progress * 100) + '% ' + job.message)
    }
    if (job.status === 'failed' || job.status === 'canceled') throw new Error(job.error || job.status)
    await new Promise((done) => setTimeout(done, 500))
  }
  throw new Error('等待渲染超时：' + jobId)
}

function matchRoute(pathname) {
  return routes.find((route) => route.kind === 'exact'
    ? route.path === pathname
    : pathname === route.path || pathname.startsWith(route.path + '/'))
}

const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname
    const route = matchRoute(pathname)
    if (!route) { res.writeHead(404); res.end('not found'); return }
    await route.handler(req, res)
  } catch (error) {
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
    res.end(String(error?.stack || error))
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port

const snapshots = {
  chartV1: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">'
    + '<rect x="20" y="70" width="380" height="110" fill="#f3c531"/>'
    + '<text x="28" y="218" font-family="sans-serif" font-size="28" fill="#102040">chart-v1</text></svg>',
  chartV2: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">'
    + '<rect x="20" y="70" width="380" height="110" fill="#e62929"/>'
    + '<text x="28" y="218" font-family="sans-serif" font-size="28" fill="#102040">chart-v2</text></svg>',
  shot: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140" viewBox="0 0 240 140">'
    + '<rect x="2" y="2" width="236" height="136" rx="12" fill="none" stroke="#c99535"/>'
    + '<text x="24" y="76" font-family="sans-serif" font-size="20" fill="#5a421c">shot reference</text></svg>',
  style: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140" viewBox="0 0 240 140">'
    + '<rect width="240" height="140" fill="none"/><circle cx="70" cy="70" r="42" fill="#2b6fff"/>'
    + '<circle cx="170" cy="70" r="42" fill="#e4bc48"/></svg>',
}

try {
  if (process.env.DRAWAI_LONG_FORM_E2E === '1') await checkLongForm()
  else await checkCanvasMotion()
} finally {
  await new Promise((done) => server.close(done))
}

async function checkCanvasMotion() {
  let keyframePreviewFile = ''
  const beforeMove = await sessionFor('workspace/first.drawai', 0)
  const beforeMovePageTwo = await sessionFor('workspace/first.drawai', 1)
  assert.equal(beforeMove.dir, beforeMovePageTwo.dir, '同一画布不同页复用工程')
  const documentId = firstProject.id
  assert.equal(beforeMove.projectId, documentId)
  assert.equal(beforeMove.dir, canvasProjectDir(root, documentId), '工程目录来自画布持久 ID')

  renameSync(initialCanvas, movedCanvas)
  renameSync(mediaRootFor(initialCanvas), mediaRootFor(movedCanvas))
  const workbench = await sessionFor('workspace/nested/renamed.drawai', 1)
  assert.equal(workbench.dir, beforeMove.dir, '改名并移到同工作区子目录后仍打开原工程')
  const other = await sessionFor('workspace/other.drawai', 0)
  assert.notEqual(other.dir, workbench.dir, '两份画布工程隔离')

  const firstOpened = await openWorkbench(workbench)
  assert.equal(firstOpened.project.page, 2)
  assert.equal(firstOpened.project.nodeId, undefined)
  assert.equal(firstOpened.timeline.tracks[0].clips.length, 0)
  assert.equal(firstOpened.project.projectId, documentId)
  copyFileSync(toneFixture, join(workbench.dir, 'assets', 'tone.wav'))
  mkdirSync(join(workbench.dir, 'components'), { recursive: true })
  const sceneColorPath = join(workbench.dir, 'components', 'scene-color.js')
  writeFileSync(sceneColorPath, "export const accent = '#ff00ff'\n")
  writeFileSync(join(workbench.dir, 'scene-anim.tsx'), [
    "import React from 'react'",
    "import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion'",
    "import { accent } from './components/scene-color.js'",
    '',
    'export default function Scene() {',
    '  const frame = useCurrentFrame()',
    '  const { durationInFrames } = useVideoConfig()',
    '  const left = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [40, 560], {',
    "    extrapolateLeft: 'clamp', extrapolateRight: 'clamp',",
    '  })',
    '  return (',
    '    <AbsoluteFill>',
    "      <div style={{ position: 'absolute', left, top: 40, width: 80, height: 80, background: accent }} />",
    '    </AbsoluteFill>',
    '  )',
    '}',
    '',
  ].join('\n'), 'utf8')

  const imported = await importItems([
    { type: 'static', label: '图表 v1', nodeIds: ['chart'], originKey: 'selection:chart',
      width: 640, height: 360, snapshot: snapshots.chartV1 },
    { type: 'image', label: '透明图片', nodeIds: ['image'], mediaClip: 'clip-image',
      dataUri: 'data:image/png;base64,' + readFileSync(alternateImageFixture).toString('base64'),
      originKey: 'media:clip-image' },
    { type: 'video', label: '分段视频', nodeIds: ['video'], mediaClip: 'clip-video', originKey: 'media:clip-video' },
    { type: 'shotcard', label: '镜头卡', nodeIds: ['shot-card'], snapshot: snapshots.shot },
    { type: 'mgstyle', label: '风格卡', nodeIds: ['style-card'], snapshot: snapshots.style },
  ])
  assert.equal(imported.sources.length, 5)
  const chartV1 = imported.sources.find((source) => source.label === '图表 v1')
  const image = imported.sources.find((source) => source.kind === 'image')
  const video = imported.sources.find((source) => source.recipeId === 'video')
  const shot = imported.sources.find((source) => source.kind === 'shotcard')
  const style = imported.sources.find((source) => source.kind === 'mgstyle')
  assert.ok(chartV1 && image && video && shot && style)
  assert.equal(image.width, 640, '单图同时带 data URI 时仍优先读取原文件尺寸')
  assert.ok(readFileSync(join(workbench.dir, 'assets', image.file)).equals(readFileSync(imageFixture)),
    '单图导入必须复制原文件字节')
  assert.ok(video.seconds >= 2.9, '视频导入读取真实时长')
  assert.ok(video.previewFile, '视频导入生成缩略图')
  assert.equal(shot.cardId, card.id)
  assert.equal(style.styleSlug, mgStyle.slug)

  const chartV1File = join(workbench.dir, 'assets', chartV1.file)
  const chartV1Bytes = readFileSync(chartV1File)
  const changedProject = JSON.parse(readFileSync(movedCanvas, 'utf8'))
  const changedNode = changedProject.pages[0].doc.nodes.find((node) => node.id === 'chart')
  changedNode.label = '图表 v2'
  changedNode.style = 'rounded=1;fillColor=#ffe0e0;'
  writeFileSync(movedCanvas, JSON.stringify(changedProject, null, 2) + '\n', 'utf8')
  assert.ok(readFileSync(chartV1File).equals(chartV1Bytes), '改画布原件不能改变已导入素材')

  const nextImport = await importItems([
    { type: 'static', label: '图表 v2', nodeIds: ['chart'], originKey: 'selection:chart',
      width: 640, height: 360, snapshot: snapshots.chartV2 },
  ])
  const chartV2 = nextImport.sources[0]
  assert.notEqual(chartV2.id, chartV1.id, '再次导入生成独立版本')
  assert.equal(chartV2.originKey, chartV1.originKey)
  assert.ok(readFileSync(chartV1File).equals(chartV1Bytes), '旧快照继续可用')

  let current = await sourcesOf(workbench)
  const draft = structuredClone(current.timeline)
  draft.width = 640
  draft.height = 360
  draft.fps = 30
  draft.durationInFrames = 30
  draft.tracks[0].clips = [{
    id: 'main-video', shotId: video.id, startFrame: 0, durationFrames: 30, inOffset: 30, opacity: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'cover' },
  }]
  const overlay = draft.tracks.find((track) => track.role === 'overlay')
  overlay.clips = [
    { id: 'overlay-chart-v1', shotId: chartV1.id, startFrame: 0, durationFrames: 12, inOffset: 0, opacity: 1,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'contain' } },
    { id: 'overlay-image', shotId: image.id, startFrame: 8, durationFrames: 14, inOffset: 0, opacity: 1,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'contain' },
      keyframes: [
        { frame: 0, property: 'transform.x', value: 0, easing: 'linear' },
        { frame: 14, property: 'transform.x', value: 140, easing: 'linear' },
      ] },
    { id: 'overlay-scene-anim', shotId: 'scene-anim', startFrame: 22, durationFrames: 8, inOffset: 0, opacity: 1,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'contain' } },
  ]
  draft.shots.push({ id: 'scene-anim', recipeId: 'scene', name: '程序化动画', file: 'scene-anim.tsx',
    sourceDurationFrames: 8, startFrame: 22, durationFrames: 8 })
  draft.audio = [{
    id: 'tone-audio', file: 'tone.wav', role: 'bgm', from: 0, durationInFrames: 30,
    gainDb: -10, fadeIn: 0, fadeOut: 0, trimStart: 0, loop: false, duck: true,
  }]
  const saved = await saveTimeline(workbench, draft, current.revision)
  assert.equal(saved.timeline.tracks[0].clips[0].inOffset, 30)
  assert.equal(saved.timeline.tracks.find((track) => track.role === 'overlay').clips.length, 3)
  assert.equal(saved.timeline.tracks.find((track) => track.role === 'overlay').clips
    .find((clip) => clip.id === 'overlay-image').keyframes.length, 2, '保存要保留关键帧动画')
  assert.equal(saved.timeline.audio.length, 1)
  assert.ok(saved.timeline.shots.some((source) => source.file === 'scene-anim.tsx'))

  const ready = await openWorkbench(workbench)
  assert.equal(ready.bundleError, '', ready.bundleError)
  assert.ok(ready.fontFaces.length > 0, '工作台预览启动参数要带字体清单')
  assert.match(ready.bundleUrl, /^\/drawai\/workbench\/bundle\//)
  const bundleResponse = await fetch(origin + ready.bundleUrl)
  assert.equal(bundleResponse.status, 200)
  assert.ok((await bundleResponse.arrayBuffer()).byteLength > 100000, '工作台预览 bundle 应为真实构建产物')

  const previewV1 = await chromePreview(origin, workbench.token, join(root, 'preview-v1.png'), 6, {
    afterReady: async ({ send, evaluate, waitFor }) => {
      const initialUi = await evaluate(send, `(async () => {
        for (let index = 0; index < 5; index += 1) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
          await new Promise((resolve) => setTimeout(resolve, 80));
        }
        return {
          manualRefresh: [...document.querySelectorAll('button')].some((button) => button.textContent.includes('刷新预览')),
          frame: document.querySelector('.wb-mini')?.innerText || '',
        };
      })()`)
      assert.equal(initialUi.manualRefresh, false, '工作台不应显示手动刷新预览按钮')
      const beforeUpdate = await waitFor(async () => {
        const value = await evaluate(send, `({
          frame: document.querySelector('.wb-mini')?.innerText || '',
        })`)
        return /帧 5/.test(value.frame) ? value : null
      }, 5000, '无法把播放头移动到第 5 帧')
      assert.match(beforeUpdate.frame, /帧 5/)
      const selectQuality = (value) => evaluate(send, `(() => {
        const select = document.querySelector('select[aria-label="动效预览画质"]');
        if (!select) throw new Error('没有动效画质设置');
        select.value = ${JSON.stringify(value)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return select.value;
      })()`)
      const jump = (key) => evaluate(send, `(async () => {
        for (let i = 0; i < 19; i++) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }));
          await new Promise((resolve) => setTimeout(resolve, 24));
        }
        return true;
      })()`)
      const drawingSize = () => evaluate(send, `(() => {
        const doc = document.querySelector('.wb-stage-frame.active')?.contentDocument;
        const canvas = doc?.querySelector('canvas');
        return doc?.body.innerText.includes('预览未完成') ? doc.body.innerText :
          canvas && [canvas.width, canvas.height].join('x');
      })()`)
      // 第 24 帧，场景方块在 (189,40) 到 (269,120)。实测合成后的屏幕，包含隔离场景。
      const squareColor = async () => {
        const rect = await evaluate(send, `(() => { ${previewStageQuery} return stage; })()`)
        const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true,
          clip: { x: rect.x + rect.width * 228 / 640, y: rect.y + rect.height * 80 / 360, width: 4, height: 4, scale: 1 } })
        return [...decodePng(Buffer.from(shot.data, 'base64')).data.subarray(0, 3)]
      }
      await jump('ArrowRight')
      await waitFor(async () => (await drawingSize()) === '640x360', 5000, '标准预览画布尺寸出错')
      assert.equal(await selectQuality('low'), 'low')
      await waitFor(async () => (await drawingSize()) === '320x180', 5000, '低画质应实减绘制缓冲尺寸')
      assert.equal(await selectQuality('full'), 'full')
      await waitFor(async () => (await drawingSize()) === '640x360', 5000, '返回标准画质失败')
      await jump('ArrowLeft')
      await waitFor(() => evaluate(send, `document.querySelector('.wb-mini')?.innerText === '帧 5'`), 5000, '不能恢复播放头')
      await evaluate(send, `(() => {
        const probe = window.__DRAWAI_PREVIEW_PROBE__ = {
          root: document.querySelector('.wb-root'),
          frame: document.querySelector('.wb-stage-frame.active'),
          buildRequests: 0,
        };
        const fetch = window.fetch.bind(window);
        window.fetch = (url, options) => {
          if (typeof options?.body === 'string' && JSON.parse(options.body).action === 'bundle') probe.buildRequests++;
          return fetch(url, options);
        };
        return true;
      })()`)

      const probe = await importItems([{
        type: 'static', label: '素材同步探针', nodeIds: ['auto-refresh-probe'],
        originKey: 'selection:auto-refresh-probe', width: 640, height: 360, snapshot: snapshots.chartV1,
      }])
      assert.ok(probe.sources.some((source) => source.label === '素材同步探针'))
      const dataStatus = await call(api, { body: { action: 'preview-status', token: workbench.token } })
      assert.equal(dataStatus.payload.bundleStale, false, '普通素材登记只同步数据')
      await evaluate(send, `window.dispatchEvent(new Event('focus'))`)
      await waitFor(() => evaluate(send, `document.querySelector('.wb-library')?.textContent.includes('素材同步探针')`),
        15000, '等待新素材就地同步超时')

      const deleteStart = await evaluate(send, `(() => {
        const remove = document.querySelector('button[aria-label="删除素材 素材同步探针"]');
        if (!remove || remove.disabled) return false;
        remove.click();
        return true;
      })()`)
      assert.equal(deleteStart, true, '未引用的素材卡必须提供可用的删除入口')
      await evaluate(send, `(async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        const confirm = document.querySelector('button[aria-label="确认删除素材 素材同步探针"]');
        if (!confirm || confirm.disabled) throw new Error('素材删除确认按钮不可用');
        confirm.click();
        return true;
      })()`)
      await waitFor(() => evaluate(send, `!document.querySelector('.wb-library')?.textContent.includes('素材同步探针')`),
        15000, '等待删除的素材就地移除超时')
      const dataOnly = await evaluate(send, `(() => {
        const probe = window.__DRAWAI_PREVIEW_PROBE__;
        return {
          rootKept: probe.root === document.querySelector('.wb-root'),
          playerKept: probe.frame === document.querySelector('.wb-stage-frame.active'),
          buildRequests: probe.buildRequests,
          frame: document.querySelector('.wb-mini')?.innerText,
        };
      })()`)
      assert.deepEqual(dataOnly, { rootKept: true, playerKept: true, buildRequests: 0, frame: '帧 5' })

      await evaluate(send, `(() => {
        const clip = [...document.querySelectorAll('.wb-clip')].find((item) => item.textContent.includes('程序化动画'));
        if (!clip) throw new Error('未找到程序化场景片段');
        clip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }));
        window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 }));
        return true;
      })()`)
      await waitFor(() => evaluate(send, `!!document.querySelector('#wb-inspector input[type="range"]')`), 5000, '未打开片段属性')
      await evaluate(send, `(() => {
        const opacity = document.querySelector('#wb-inspector input[type="range"]');
        opacity.focus();
        opacity.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(opacity, '80');
        opacity.dispatchEvent(new Event('input', { bubbles: true }));
        window.__DRAWAI_PREVIEW_PROBE__.focus = opacity;
        return true;
      })()`)
      await waitFor(() => evaluate(send, `!!document.querySelector('button[title="保存时间轴修改"]')`), 5000, '未生成时间轴草稿')

      await jump('ArrowRight')
      await waitFor(() => evaluate(send, `document.querySelector('.wb-mini')?.innerText === '帧 24'`), 5000, '不能移动到场景')
      await waitFor(async () => {
        const [r, g, b] = await squareColor()
        return r > 120 && b > 120 && g < 100
      }, 10000, '正常场景应显示紫色方块')
      writeFileSync(sceneColorPath, 'export const accent = ;\n')
      await evaluate(send, `window.dispatchEvent(new Event('focus'))`)
      const failedUpdate = await waitFor(() => evaluate(send, `(() => {
        const error = document.querySelector('.wb-preview-status.error')?.textContent;
        if (!error) return null;
        const probe = window.__DRAWAI_PREVIEW_PROBE__;
        return { error, playerKept: probe.frame === document.querySelector('.wb-stage-frame.active') };
      })()`), 15000, '语法错误应提示正在沿用上次画面')
      assert.match(failedUpdate.error, /暂用上次画面.*scene-color\.js/)
      assert.equal(failedUpdate.playerKept, true, '语法错误时不应重建播放器')
      assertMagenta(await squareColor(), '写错依赖后仍应显示原来的紫色方块')

      writeFileSync(sceneColorPath, "export const accent = '#0000ff' // 修改实际编译依赖\n")
      const stale = await call(api, { body: { action: 'preview-status', token: workbench.token,
        bundleKey: ready.bundleKey, sceneRevision: ready.scenePack.revision } })
      assert.equal(stale.payload.bundleStale, false, '只更新场景代码，无需重建播放器')
      assert.ok(stale.payload.scenePack?.modules['scene-anim.tsx'].body, '应返回已修正的场景代码')
      await evaluate(send, `window.dispatchEvent(new Event('focus'))`)
      const switched = await waitFor(async () => {
        const value = await evaluate(send, `(() => {
          const probe = window.__DRAWAI_PREVIEW_PROBE__;
          if (!probe) return { reloaded: true };
          return {
            rootKept: probe.root === document.querySelector('.wb-root'),
            playerKept: probe.frame === document.querySelector('.wb-stage-frame.active'),
            focusKept: document.activeElement === probe.focus,
            opacity: document.querySelector('#wb-inspector input[type="range"]')?.value,
            frame: document.querySelector('.wb-mini')?.innerText,
            canUndo: document.querySelector('button[aria-label="撤销"]')?.disabled === false,
            error: document.querySelector('.wb-preview-status.error')?.textContent,
          };
        })()`)
        if (value.reloaded) throw new Error('工作台文档被重载了')
        return !value.error ? value : null
      }, 15000, '等待场景代码恢复超时')
      assert.deepEqual(switched, { rootKept: true, playerKept: true, focusKept: true, opacity: '80', frame: '帧 24', canUndo: true })
      await waitFor(async () => {
        const [r, g, b] = await squareColor()
        return b > 120 && b > r * 1.5 && b > g * 1.5
      }, 10000, '代码恢复后应自动显示蓝色方块')
      await evaluate(send, `document.querySelector('button[aria-label="撤销"]').click()`)
      await jump('ArrowLeft')

      await evaluate(send, `(async () => {
        for (let index = 0; index < 11; index += 1) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
          await new Promise((resolve) => setTimeout(resolve, 80));
        }
        return true;
      })()`)
      await waitFor(async () => {
        const value = await evaluate(send, `({ frame: document.querySelector('.wb-mini')?.innerText || '' })`)
        return /帧 16/.test(value.frame) ? value : null
      }, 5000, '无法把播放头移动到关键帧测试帧')
      await new Promise((done) => setTimeout(done, 1200))
      const keyframeStage = await evaluate(send, `(() => {
        ${previewStageQuery}
        return stage;
      })()`)
      assert.ok(keyframeStage, '关键帧预览帧必须有可截取舞台')
      const keyframeShot = await send('Page.captureScreenshot', {
        format: 'png', fromSurface: true, captureBeyondViewport: true,
        clip: { ...keyframeStage, scale: 1 },
      })
      const keyframeRaw = join(root, 'preview-keyframe-16-stage.png')
      writeFileSync(keyframeRaw, Buffer.from(keyframeShot.data, 'base64'))
      keyframePreviewFile = join(root, 'preview-keyframe-16.png')
      await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-i', keyframeRaw,
        '-vf', 'scale=640:360:flags=neighbor', '-frames:v', '1', keyframePreviewFile], { cwd: root })

      await evaluate(send, `(async () => {
        for (let index = 0; index < 11; index += 1) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
          await new Promise((resolve) => setTimeout(resolve, 80));
        }
        return true;
      })()`)
      await waitFor(async () => {
        const value = await evaluate(send, `({ frame: document.querySelector('.wb-mini')?.innerText || '' })`)
        return /帧 5/.test(value.frame) ? value : null
      }, 5000, '无法把播放头恢复到首个预览帧')

      await evaluate(send, `(() => {
        const clip = document.querySelector('.wb-lane.main .wb-clip');
        clip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }));
        window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 }));
        return true;
      })()`)
      const setPreset = async (label, value) => waitFor(() => evaluate(send, `(() => {
        const field = [...document.querySelectorAll('label.wb-field')]
          .find((item) => item.firstElementChild?.textContent === ${JSON.stringify(label)});
        const select = field?.querySelector('select');
        if (!select || select.disabled) return false;
        select.value = ${JSON.stringify(value)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`), 5000, '找不到风格选择器 ' + label)
      await setPreset('片段风格', '02-line-art')
      await evaluate(send, `(() => {
        [...document.querySelectorAll('button')].find((button) => button.textContent === '为片段创建场景').click();
        return true;
      })()`)
      await setPreset('场景风格', '23-ink-wash')
      await evaluate(send, `(() => { document.querySelector('.wb-save').click(); return true; })()`)
      await waitFor(async () => {
        const { timeline } = await sourcesOf(workbench)
        const clip = timeline.tracks[0].clips[0]
        return clip.styleSlug === '02-line-art' && timeline.scenes.some((scene) => scene.id === clip.sceneId && scene.styleSlug === '23-ink-wash')
      }, 10000, '工作台没有保存场景和片段的风格')
      await evaluate(send, `(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: false, bubbles: true }));
        return true;
      })()`)
      await waitFor(async () => (await drawingSize()) === '640x360', 10000, '局部风格保存后预览未就绪')
    },
  })
  assert.ok(previewV1.state.sources >= 6, '素材区应显示画布导入的素材与两个图表版本')
  assert.match(previewV1.state.meta, /640×360/)
  assert.match(previewV1.state.text, /剪辑素材/)
  assert.match(previewV1.state.text, /导出成片/)
  assert.ok(previewV1.state.stage.width > 100 && previewV1.state.stage.height > 50)
  const previewBackground = pixelOfImage(previewV1.file, 500, 300)
  const previewChart = pixelOfImage(previewV1.file, 250, 100)
  assertGreen(previewBackground, '预览主轨应从视频裁入点 30 帧处显示绿色段')
  assertYellow(previewChart, '预览应显示导入时的黄色图表 v1，而不是画布后续修改')
  assert.ok(keyframePreviewFile, '真实预览必须截取关键帧测试帧')

  const beforeExport = readFileSync(movedCanvas)
  const beforeNodes = parseCanvas(beforeExport.toString('utf8')).doc.nodes.map((node) => node.id).sort()
  current = await sourcesOf(workbench)
  const renderOne = await startRender(workbench, current.revision)
  const filmOne = await waitJob(workbench, renderOne.id)
  assert.equal(filmOne.outputOwned, true)
  assert.ok(existsSync(filmOne.output))
  const filmOneBytes = await fetch(origin + filmOne.outputUrl).then(async (response) => {
    assert.equal(response.status, 200)
    return Buffer.from(await response.arrayBuffer())
  })
  assert.ok(filmOneBytes.equals(readFileSync(filmOne.output)), '工作台“打开成片”URL 必须返回本次 MP4')
  assertFilmProbe(filmOne.output, { width: 640, height: 360, fps: '30/1', frames: 30, duration: 1 })
  assertFilmAudio(filmOne.output, 1)
  const filmOneFrames = extractFrames(filmOne.output, [0, 10, 16, 22, 27], join(root, 'film-v1'))
  assertGreen(pixelOfImage(filmOneFrames[0], 500, 300), '导出帧 0 的主轨应为裁入点后的绿色段')
  assertYellow(pixelOfImage(filmOneFrames[0], 250, 100), '导出帧 0 应显示图表 v1')
  assertMagenta(pixelOfImage(filmOneFrames[10], 110, 120), '叠加轨图像应盖住其下的图表图层')
  assertYellow(pixelOfImage(filmOneFrames[10], 250, 100), '叠加图像之外的图表应保持可见')
  assertGreen(pixelOfImage(filmOneFrames[16], 250, 100), '图表结束后的背景应恢复主轨画面')
  const previewKeyframePixel = pixelOfImage(keyframePreviewFile, 190, 120)
  const filmKeyframePixel = pixelOfImage(filmOneFrames[16], 190, 120)
  assertMagenta(previewKeyframePixel, '预览关键帧应把图片方块平移到第 190 列')
  assertMagenta(filmKeyframePixel, '导出关键帧应把图片方块平移到第 190 列')
  // H.264 的 4:2:0 色度采样会让纯色边缘的 G 通道略高于 PNG 预览，允许一个编码容差。
  assert.ok(Math.abs(previewKeyframePixel[0] - filmKeyframePixel[0]) <= 48,
    '预览与导出的关键帧红色通道应一致：' + previewKeyframePixel.join(',') + ' / ' + filmKeyframePixel.join(','))
  assert.ok(Math.abs(previewKeyframePixel[1] - filmKeyframePixel[1]) <= 48,
    '预览与导出的关键帧绿色通道应一致：' + previewKeyframePixel.join(',') + ' / ' + filmKeyframePixel.join(','))
  assert.ok(Math.abs(previewKeyframePixel[2] - filmKeyframePixel[2]) <= 48,
    '预览与导出的关键帧蓝色通道应一致：' + previewKeyframePixel.join(',') + ' / ' + filmKeyframePixel.join(','))
  assertGreen(pixelOfImage(keyframePreviewFile, 110, 120), '预览关键帧后的原位置应透出主轨')
  assertGreen(pixelOfImage(filmOneFrames[16], 110, 120), '导出关键帧后的原位置应透出主轨')
  assertBlue(pixelOfImage(filmOneFrames[22], 60, 60), '程序化动画应从左侧开始渲染')
  assertBlue(pixelOfImage(filmOneFrames[27], 430, 60), '程序化动画应按时钟向右移动')
  assertGreen(pixelOfImage(filmOneFrames[27], 110, 120), '图片叠加结束后应恢复主轨画面')

  current = await sourcesOf(workbench)
  const replaced = structuredClone(current.timeline)
  replaced.tracks.find((track) => track.role === 'overlay').clips
    .find((clip) => clip.id === 'overlay-chart-v1').shotId = chartV2.id
  replaced.tracks[0].clips[0].referenceSourceId = shot.id
  replaced.tracks[0].clips[0].reference = {
    sourceId: shot.id, cardId: shot.cardId, styleKey: shot.styleKey, label: shot.label,
  }
  const replacementSaved = await saveTimeline(workbench, replaced, current.revision)
  const styled = await call(api, { body: { action: 'style', token: workbench.token, sourceId: style.id } })
  assert.equal(styled.status, 200, styled.payload?.error)
  assert.equal(styled.payload.timeline.style.slug, mgStyle.slug)
  assert.ok(existsSync(join(workbench.dir, 'STYLE.md')))
  assert.ok(existsSync(join(workbench.dir, 'theme.ts')))

  const previewV2 = await chromePreview(origin, workbench.token, join(root, 'preview-v2.png'), 6)
  assertRed(pixelOfImage(previewV2.file, 250, 100), '替换片段后预览应切到图表 v2')
  assert.ok(previewV2.state.text.includes('已保存'))

  current = await sourcesOf(workbench)
  const renderTwo = await startRender(workbench, current.revision)
  const filmTwo = await waitJob(workbench, renderTwo.id)
  assert.notEqual(filmOne.output, filmTwo.output, '两版成片必须独立')
  assert.ok(existsSync(filmOne.output) && existsSync(filmTwo.output))
  const filmTwoFrame = extractFrames(filmTwo.output, [5], join(root, 'film-v2'))[5]
  assertRed(pixelOfImage(filmTwoFrame, 250, 100), '替换后导出的帧应显示图表 v2')
  assertYellow(pixelOfImage(filmOneFrames[0], 250, 100), '第一版成片仍保持图表 v1')
  assertFilmAudio(filmTwo.output, 1)

  const reopened = await openWorkbench({ ...workbench, token: (await sessionFor('workspace/nested/renamed.drawai', 0)).token })
  assert.equal(reopened.timeline.style.slug, mgStyle.slug)
  assert.equal(reopened.timeline.tracks[0].clips[0].styleSlug, '02-line-art')
  assert.ok(reopened.timeline.scenes.some((scene) => scene.styleSlug === '23-ink-wash'))
  assert.equal(reopened.timeline.tracks[0].clips[0].referenceSourceId, shot.id)
  assert.equal(reopened.timeline.audio.length, 1, '重新打开后音轨仍在')
  assert.ok(reopened.timeline.shots.some((source) => source.file === 'scene-anim.tsx'),
    '重新打开后程序化动画素材仍在')
  const special = reopened.sources.filter((source) => ['shotcard', 'mgstyle'].includes(source.recipeId))
  assert.equal(special.length, 2)
  assert.ok(special.every((source) => source.previewUrl))
  const previewPath = new URL('http://x' + special.find((source) => source.recipeId === 'mgstyle').previewUrl).pathname
  const previewResponse = await fetch(origin + previewPath)
  assert.equal(previewResponse.status, 200)
  assert.match(await previewResponse.text(), /<svg/)

  const jobs = await call(api, { body: { action: 'jobs', token: workbench.token } })
  assert.ok(jobs.payload.jobs.some((job) => job.id === filmOne.id))
  assert.ok(jobs.payload.jobs.some((job) => job.id === filmTwo.id))
  const afterExport = readFileSync(movedCanvas)
  assert.ok(afterExport.equals(beforeExport), '导出不能改写画布')
  assert.deepEqual(parseCanvas(afterExport.toString('utf8')).doc.nodes.map((node) => node.id).sort(), beforeNodes)
  assert.equal(readFileSync(chartV1File).equals(chartV1Bytes), true, '导出与替换都不能改写旧快照')

  console.log(JSON.stringify({
    ok: true,
    artifacts: root,
    projectDir: workbench.dir,
    projectId: documentId,
    previews: [previewV1.file, previewV2.file],
    films: [filmOne.output, filmTwo.output],
    bundleBytes: (await fetch(origin + ready.bundleUrl).then((response) => response.arrayBuffer())).byteLength,
  }, null, 2))
}

async function checkLongForm() {
  const path = 'workspace/long-form.drawai'
  const canvas = buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] },
    { format: 'drawai', name: '230 秒工程验收' }).text
  writeFileSync(join(root, path), canvas, 'utf8')
  const tool = async (name, args) => JSON.parse((await tools.find((entry) => entry.name === name)
    .execute({ path, ...args }, { agent: { id: 's' } })).details)
  const created = await tool('motion_project', { action: 'create',
    spec: { width: 1920, height: 1080, fps: 30, duration: 230 } })
  assert.equal(created.timeline.durationInFrames, 6900)
  const sceneCode = (color) => [
    "import React from 'react'",
    "import { AbsoluteFill } from 'remotion'",
    `export default function Scene() { return <AbsoluteFill style={{background:${JSON.stringify(color)}}} /> }`,
  ].join('\n')
  const register = async (id, color, sourceId) => {
    const file = 'scene-' + id + '.tsx'
    writeFileSync(join(created.dir, file), sceneCode(color), 'utf8')
    return tool('motion_project', { action: 'register_scene', file, name: id, ...(sourceId ? { sourceId } : {}), reveal: false })
  }
  const intro = await register('intro', '#E81919')
  const outro = await register('outro', '#FFC730')
  const baseVideo = await tool('motion_project', { action: 'import_video', file: basename(videoFixture), reveal: false })
  const workbench = await sessionFor(path)
  const before = await sourcesOf(workbench)
  const placed = await call(api, { body: { action: 'save', token: workbench.token, baseRevision: before.revision, operations: [
    { op: 'insert_clip', shotId: intro.sourceId, role: 'main', clipId: 'intro', startFrame: 0, durationFrames: 300 },
    { op: 'insert_clip', shotId: intro.sourceId, role: 'main', clipId: 'body', startFrame: 450, durationFrames: 2070 },
    { op: 'insert_clip', shotId: outro.sourceId, role: 'main', clipId: 'outro', startFrame: 3270, durationFrames: 3630 },
    { op: 'add_placeholder', placeholderId: 'capture', name: '操作演示', startFrame: 300, endFrame: 450 },
    { op: 'add_placeholder', placeholderId: 'showreel', name: '多风格留白', startFrame: 2520, endFrame: 3270 },
    { op: 'fill_placeholder', placeholderId: 'capture', shotId: baseVideo.sourceId, clipId: 'take' },
  ] } })
  assert.equal(placed.payload.ok, true, placed.payload.error)

  const alternateVideo = join(root, 'recording-replacement.mp4')
  await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-ss', '1', '-i', videoFixture, '-t', '1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', alternateVideo], { cwd: root })
  const uploadResponse = await fetch(origin + api.path + '/import-video?name=recording-replacement.mp4', {
    method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-drawai-workbench-token': workbench.token },
    body: readFileSync(alternateVideo),
  })
  const uploaded = await uploadResponse.json()
  assert.ok(uploadResponse.ok, uploaded.error)
  const updated = await register('intro', '#3659E3', intro.sourceId)
  assert.equal(updated.sourceId, intro.sourceId)
  const replaced = await tool('motion_edit', { action: 'apply', baseRevision: updated.revision, operations: [
    { op: 'replace_clip_asset', clipId: 'take', shotId: uploaded.source.id },
  ] })
  assert.equal(replaced.success, true)
  const reopened = await sessionFor(path)
  const saved = await sourcesOf(reopened)
  assert.equal(saved.timeline.durationInFrames, 6900)
  assert.equal(saved.timeline.audio.length, 0)
  assert.equal(saved.timeline.tracks[0].clips.find((clip) => clip.id === 'outro').startFrame, 3270)
  assert.deepEqual(saved.timeline.placeholders.find((row) => row.id === 'showreel'),
    { id: 'showreel', name: '多风格留白', startFrame: 2520, endFrame: 3270 })
  const preview = await chromePreview(origin, reopened.token, join(root, 'long-form-preview.png'), 4, {
    afterReady: async ({ send, evaluate, waitFor }) => {
      await evaluate(send, "[...document.querySelectorAll('button')].find(b => b.textContent === '适配').click()")
      const point = await waitFor(() => evaluate(send, `(() => {
        const band = [...document.querySelectorAll('.wb-placeholder-band')].find(b => b.textContent.includes('多风格留白'));
        const ruler = document.querySelector('.wb-ruler').getBoundingClientRect();
        // 时间轴适配后每像素跨数帧，点过末端 1 像素验证会落在最后一帧。
        const x = ruler.left + Math.ceil(6900 * parseFloat(band.style.left) / 2520) + 1;
        return x < innerWidth ? {x, y:ruler.y+ruler.height/2} : null;
      })()`), 5000, '长片适配后，片尾必须在可点击范围内')
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point })
      await waitFor(() => evaluate(send, `(() => {
        ${previewStageQuery}
        return document.querySelector('.wb-mini')?.innerText === '帧 6899' &&
          previewDoc?.querySelector('[data-drawai-frame]')?.dataset.drawaiFrame === '6899';
      })()`),
        5000, '工作台未能跳到 230 秒工程的片尾')
    },
  })
  assert.match(preview.state.meta, /1920×1080 · 30fps · 230\.00s/)
  assertYellow(pixelOfImage(preview.file, 320, 180), '工作台片尾画面')

  const exportDraft = { ...saved.timeline, render: { preset: 'veryfast' } }
  const ready = await saveTimeline(reopened, exportDraft, saved.revision)
  const job = await startRender(reopened, ready.revision)
  console.log('Rendering 230-second workbench fixture: ' + job.id)
  const film = await waitJob(reopened, job.id, 15 * 60 * 1000)
  assertFilmProbe(film.output, { width: 1920, height: 1080, fps: '30/1', frames: 6900, duration: 230 })
  const frames = extractFrames(film.output, [30, 315, 2520, 3269, 6899], join(root, 'long-form-frames'))
  assert.ok(pixelOfImage(frames[30], 960, 540)[2] > 180, '导出应使用更新后的蓝色场景')
  assertGreen(pixelOfImage(frames[315], 960, 540), '应合成替换后的本地视频')
  for (const frame of [2520, 3269]) assert.ok(pixelOfImage(frames[frame], 960, 540).every((value) => value < 12), '混剪留白帧 ' + frame)
  assertYellow(pixelOfImage(frames[6899], 960, 540), '整片最后一帧应渲染片尾')
  assert.equal(readFileSync(join(root, path), 'utf8'), canvas)
  console.log('Long-form workbench E2E passed: ' + film.output)
}

async function chromePreview(origin, token, screenshotFile, expectedSources, options = {}) {
  const profile = join(root, 'chrome-' + Date.now())
  mkdirSync(profile, { recursive: true })
  const child = spawn(chrome, [
    '--headless=new',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    '--window-size=1600,1200',
    '--force-device-scale-factor=1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--autoplay-policy=no-user-gesture-required',
    'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += String(chunk).slice(-8000) })
  let ws
  try {
    const activePort = join(profile, 'DevToolsActivePort')
    await waitFor(() => existsSync(activePort), 30000, 'Chrome DevTools 端口没有就绪\n' + stderr)
    const [port] = readFileSync(activePort, 'utf8').split(/\r?\n/)
    const targets = await waitFor(async () => {
      try {
        const response = await fetch('http://127.0.0.1:' + port + '/json/list')
        const list = await response.json()
        return list.some((item) => item.type === 'page') ? list : null
      } catch { return null }
    }, 30000, 'Chrome 页面目标没有就绪')
    const target = targets.find((item) => item.type === 'page')
    ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolvePromise, rejectPromise) => {
      ws.addEventListener('open', resolvePromise, { once: true })
      ws.addEventListener('error', rejectPromise, { once: true })
    })
    let sequence = 0
    const pending = new Map()
    const errors = []
    const send = (method, params = {}) => new Promise((resolvePromise, rejectPromise) => {
      const id = ++sequence
      pending.set(id, { resolve: resolvePromise, reject: rejectPromise })
      ws.send(JSON.stringify({ id, method, params }))
    })
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (message.id) {
        const slot = pending.get(message.id)
        if (!slot) return
        pending.delete(message.id)
        if (message.error) slot.reject(new Error(methodError(message.error)))
        else slot.resolve(message.result)
      } else if (message.method === 'Runtime.exceptionThrown') {
        errors.push(message.params?.exceptionDetails?.text || 'runtime exception')
      } else if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') {
        errors.push(message.params.entry.text)
      }
    })
    await send('Page.enable')
    await send('Runtime.enable')
    await send('Log.enable')
    await send('Page.navigate', { url: origin + '/drawai/workbench?token=' + encodeURIComponent(token) })
    const state = await waitFor(async () => {
      const result = await evaluate(send, `(() => {
        const root = document.querySelector('.wb-root');
        if (!root) return { ready: false, error: '', text: document.body.innerText.slice(0, 4000) };
        const sources = document.querySelectorAll('.wb-source').length;
        ${previewStageQuery}
        const error = [...document.querySelectorAll('.wb-banner.error,.wb-preview-status.error')].map((item) => item.innerText).join('\\n')
          || previewDoc?.querySelector('[data-drawai-layer-error]')?.innerText.slice(0, 500);
        return {
          ready: !error && sources >= ${expectedSources} && !!stage?.width,
          sources, error,
          text: document.body.innerText.slice(0, 12000),
          meta: document.querySelector('.wb-meta')?.innerText || '',
          stage,
        };
      })()`)
      if (result?.ready) return result
      if (result?.error || /工作台打开失败|预览场景没有打包成功/.test(result?.text || '')) {
        throw new Error('工作台预览失败：' + (result.error || result.text) + (errors.length ? '\n' + errors.join('\n') : ''))
      }
      return null
    }, 180000, '等待工作台 Player 超时\n' + stderr + (errors.length ? '\n' + errors.join('\n') : ''))
    if (options.afterReady) await options.afterReady({ send, evaluate, waitFor })
    await new Promise((done) => setTimeout(done, 2500))
    const finalState = await evaluate(send, `(() => {
      ${previewStageQuery}
      const library = document.querySelector('.wb-library')?.getBoundingClientRect();
      const preview = document.querySelector('.wb-preview-col')?.getBoundingClientRect();
      const grid = document.querySelector('.wb-library-grid');
      return {
        ready: true,
        sources: document.querySelectorAll('.wb-source').length,
        text: document.body.innerText.slice(0, 12000),
        meta: document.querySelector('.wb-meta')?.innerText || '',
        stage,
        library: library ? { left: library.left, right: library.right, width: library.width } : null,
        preview: preview ? { left: preview.left, width: preview.width } : null,
        gridColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(/\\s+/).filter(Boolean).length : 0,
      };
    })()`)
    assert.doesNotMatch(finalState.text, /刷新预览/, '工作台不能保留手动刷新预览入口')
    assert.ok(finalState.stage, '预览舞台必须有尺寸')
    assert.ok(Math.abs(finalState.stage.width / finalState.stage.height - 16 / 9) < 0.04, '预览舞台应保持 16:9')
    assert.ok(finalState.library && finalState.library.width >= 200, '剪辑素材区必须是可用的左侧面板')
    assert.ok(finalState.library.right <= finalState.preview.left + 1, '剪辑素材区必须位于预览左侧')
    assert.ok(finalState.gridColumns >= 2, '剪辑素材应使用多列缩略图网格')
    const shot = await send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: finalState.stage.x, y: finalState.stage.y, width: finalState.stage.width,
        height: finalState.stage.height, scale: 1 },
    })
    writeFileSync(screenshotFile, Buffer.from(shot.data, 'base64'))
    const workbench = await send('Page.captureScreenshot', {
      format: 'png', fromSurface: true, captureBeyondViewport: false,
    })
    writeFileSync(join(root, basename(screenshotFile, '.png') + '-workbench.png'), Buffer.from(workbench.data, 'base64'))
    const compositionFile = screenshotFile.replace(/\.png$/i, '-composition.png')
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-i', screenshotFile,
      '-vf', 'scale=640:360:flags=neighbor', '-frames:v', '1', compositionFile], { cwd: root })
    return { state: finalState, file: compositionFile, screenshotFile, errors }
  } finally {
    try { ws?.close() } catch { /* already closed */ }
    child.kill()
    await Promise.race([once(child, 'exit'), new Promise((done) => setTimeout(done, 5000))])
  }
}

async function evaluate(send, expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || '页面脚本执行失败')
  return result.result?.value
}

async function waitFor(read, timeoutMs, message) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await new Promise((done) => setTimeout(done, 400))
  }
  throw new Error(message)
}

function methodError(error) {
  return error?.message || JSON.stringify(error)
}

function extractFrames(file, frames, directory) {
  mkdirSync(directory, { recursive: true })
  const result = {}
  for (const frame of frames) {
    const target = join(directory, 'frame-' + String(frame).padStart(3, '0') + '.png')
    const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', file,
      '-vf', 'select=eq(n\\,' + frame + ')', '-frames:v', '1', '-fps_mode', 'vfr', target],
    { windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    assert.equal(run.status, 0, run.stderr)
    assert.ok(existsSync(target), '抽帧失败：' + frame)
    result[frame] = target
  }
  return result
}

function pixelOfImage(file, x, y) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file,
    '-vf', 'crop=1:1:' + x + ':' + y, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
  { windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024 })
  assert.equal(run.status, 0, String(run.stderr))
  assert.equal(run.stdout.length, 3, '取色失败：' + file)
  return [...run.stdout]
}

function assertFilmProbe(file, expected) {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate,nb_frames,duration', '-of', 'json', file],
  { windowsHide: true, encoding: 'utf8' })
  assert.equal(probe.status, 0, probe.stderr)
  const stream = JSON.parse(probe.stdout).streams[0]
  assert.equal(stream.width, expected.width)
  assert.equal(stream.height, expected.height)
  assert.equal(stream.r_frame_rate, expected.fps)
  assert.equal(Number(stream.nb_frames), expected.frames)
  assert.ok(Math.abs(Number(stream.duration) - expected.duration) < 0.05)
}

function assertFilmAudio(file, expectedDuration) {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_type,duration', '-of', 'json', file],
  { windowsHide: true, encoding: 'utf8' })
  assert.equal(probe.status, 0, probe.stderr)
  const stream = JSON.parse(probe.stdout).streams[0]
  assert.equal(stream.codec_type, 'audio')
  assert.ok(Math.abs(Number(stream.duration) - expectedDuration) < 0.08)
  const level = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-map', '0:a:0',
    '-af', 'volumedetect', '-f', 'null', '-'], { windowsHide: true, encoding: 'utf8' })
  assert.equal(level.status, 0, level.stderr)
  const max = /max_volume:\s*([\d.-]+) dB/.exec(level.stderr)
  assert.ok(max && Number(max[1]) > -50, '成片音轨不应静音：' + (max ? max[1] + ' dB' : '没有音量数据'))
}

function assertGreen(rgb, message) {
  assert.ok(rgb[1] > 100 && rgb[1] > rgb[0] * 1.5 && rgb[1] > rgb[2] * 1.5, message + ' rgb=' + rgb.join(','))
}

function assertYellow(rgb, message) {
  assert.ok(rgb[0] > 140 && rgb[1] > 90 && rgb[2] < 90, message + ' rgb=' + rgb.join(','))
}

function assertMagenta(rgb, message) {
  assert.ok(rgb[0] > 120 && rgb[2] > 120 && rgb[1] < 100, message + ' rgb=' + rgb.join(','))
}

function assertBlue(rgb, message) {
  assert.ok(rgb[2] > 120 && rgb[2] > rgb[0] * 1.5 && rgb[2] > rgb[1] * 1.5, message + ' rgb=' + rgb.join(','))
}

function assertRed(rgb, message) {
  assert.ok(rgb[0] > 140 && rgb[0] > rgb[1] * 1.5 && rgb[0] > rgb[2] * 1.5, message + ' rgb=' + rgb.join(','))
}
