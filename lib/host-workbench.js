/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
import { stat } from 'node:fs/promises'
import { createReadStream, createWriteStream, existsSync, rmSync, realpathSync, mkdirSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { randomUUID, createHash } from 'node:crypto'
import {
  isAbsolute, resolve as resolvePath, join as joinPath, dirname as dirnamePath,
  basename as basenamePath, extname as extnamePath, relative as relativePath,
} from 'node:path'
import { ensureFfmpeg } from './ffmpeg-manager.js'
import { videoRuntimeState } from './motion/video-runtime.js'
import { mgStyleCatalog } from './motion-library.js'
import { resolveMgStyle } from './mgstyle-core.js'
import { prepareStyleGuide } from './motion/project-context.js'
import { assistWithPlacement } from './motion/assist-placement.js'
import { candidateRevision, decideCandidate, listCandidates, reviewCandidate } from './motion/candidates.js'
import { assignmentRoute, listAssignments, manageAssignments } from './motion/agent-assignments.js'
import { assertCreativeDelivery, creativeOverview, creativeSummary, guardCreativeCommit, reviseCreative } from './motion/creative-guard.js'
import { assertTimelineStyleQuality } from './motion/style-engine.js'
import { readTimeline, withTimelineStyle, writeTimelineStyleFiles } from './motion/project.js'
import { cachePreviewRange } from './motion/preview-cache.js'
import { renderProject, resolveExportBackend } from './motion/render.js'
import { addFeedback, getProof } from './motion/creative-evidence.js'
import { samplePixels } from './motion/pilot-review.js'
import { compileScenePack, hasProjectScenes } from './motion/scene-compiler.js'
import { filmEvidenceImage } from './motion/creative-film.js'
import { jobFilmPath, ownedMovieFile } from './motion/jobs.js'
import { MAX_VIDEO_BYTES, VIDEO_EXT } from './motion/assets.js'
import { normalizeTimeline, serializeTimeline, timelineRevision, removeSource } from './motion/timeline.js'
import { applyTimelineCommands } from './motion/commands.js'
import { BUNDLE_KEY_FILE } from './motion/bundle-cache.js'
import {
  ensureWorkbenchBundle, ensureWorkbenchEditor, pruneWorkbenchPreviews, workbenchBundleDir,
  workbenchBundleKey, workbenchPreviewStatus,
} from './motion/workbench.js'
import { withCanvasProjectLock } from './motion/canvas-project.js'
import { listConnections } from './studio/connections.js'
import { importLocalVideo } from './motion/canvas-import.js'
import {
  attachVideoPreviews, detachVideoPreviews, PREVIEW_VIDEO_PREFIX, prepareWorkbenchPreviewMedia,
  previewImageVariant, previewVideoDirectory,
} from './motion/preview-media.js'
import { cleanPreviewStorage, inspectPreviewStorage } from './motion/preview-storage.js'
import { commitTimeline } from './motion/timeline-commit.js'
import { runFrameQa } from './motion/qa.js'
import { auditTimelineQuality } from './motion/quality.js'
import { readTheme } from './motion/theme.js'
import { availableBundledFontFaces, builtinFontForPreview, fontFaces as builtinMotionFontFaces, writeBundledFonts } from './motion/fonts.js'
import { timelineStyleFontFamilies } from './motion/style-resolver.js'
import { messageOf, readBody, sendJson } from './host-http.js'

const WORKBENCH_PAGE = '/drawai/workbench'
const WORKBENCH_API = '/drawai/workbench/api'
const WORKBENCH_MEDIA = '/drawai/workbench/media'
const WORKBENCH_PREVIEW_MEDIA = '/drawai/workbench/preview-media'
const WORKBENCH_BUNDLE = '/drawai/workbench/bundle'
const WORKBENCH_OUTPUT = '/drawai/workbench/output'
const WORKBENCH_MAX_BODY = 8 * 1024 * 1024
const WORKBENCH_SESSION_TTL = 6 * 3600 * 1000

const WORKBENCH_MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.wasm': 'application/wasm',
}
const workbenchMimeOf = (file) => WORKBENCH_MIME[file.slice(file.lastIndexOf('.')).toLowerCase()] || 'application/octet-stream'
const WORKBENCH_IMMUTABLE_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg',
  '.mp4', '.webm', '.mov', '.mkv',
  '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac',
  '.woff', '.woff2', '.ttf', '.otf',
])
const workbenchImmutableMedia = (file) => {
  const name = String(file || '').toLowerCase()
  return WORKBENCH_IMMUTABLE_EXT.has(name.slice(name.lastIndexOf('.')))
}

function workbenchSameOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin.length === 0) return true
  try { return new URL(origin).host === req.headers.host } catch { return false }
}

/** 在 rootDir 内安全地取文件；支持 Range（音频/视频拖动、字体分块）。 */
export async function serveWorkbenchFile(req, res, rootDir, relative, contentType, cacheControl = 'private, no-store') {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' }); res.end('GET only'); return }
  try {
    const root = realpathSync(rootDir)
    const target = resolvePath(root, relative)
    const rel = relativePath(root, target)
    if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/'))) throw new Error('path outside root')
    const real = realpathSync(target)
    const within = relativePath(root, real)
    if (isAbsolute(within) || within === '..' || within.startsWith('..' + (process.platform === 'win32' ? '\\' : '/'))) throw new Error('path outside root')
    const info = await stat(real)
    if (!info.isFile() || info.size < 0) throw new Error('not a file')
    const total = info.size
    let start = 0, end = total - 1
    const range = req.headers.range
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (!match || (!match[1] && !match[2])) { res.writeHead(416, { 'Content-Range': 'bytes */' + total }); res.end(); return }
      if (!match[1]) { start = Math.max(0, total - Number(match[2])) }
      else { start = Number(match[1]); if (match[2]) end = Math.min(Number(match[2]), end) }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= total || end < start) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + total }); res.end(); return
      }
    }
    const headers = { 'Content-Type': contentType || workbenchMimeOf(real), 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl, 'X-Content-Type-Options': 'nosniff' }
    if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + total
    res.writeHead(range ? 206 : 200, headers)
    if (req.method === 'HEAD') { res.end(); return }
    const stream = createReadStream(real, { start, end })
    await new Promise((resolve) => {
      stream.on('error', () => { res.destroy(); resolve() })
      stream.on('end', resolve)
      res.on('close', () => { stream.destroy(); resolve() })
      stream.pipe(res)
    })
  } catch (error) {
    if (process.env.DRAWAI_WORKBENCH_DEBUG) console.error('[workbench] serve failed', rootDir, relative, error)
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found')
  }
}

function workbenchShellPage() {
  return [
    '<!doctype html>', '<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>DrawAI</title>',
    '<style>:root{color-scheme:dark;--wb-shell-bg:#141519;--wb-shell-text:#e8e9ee;--wb-shell-muted:#a4a7b2;--wb-shell-line:#2a2c33;--wb-shell-panel:#191a20;--wb-shell-stage:#101116;--wb-shell-error:#ffb4bd;--wb-shell-accent:#6f5bd6;--wb-shell-accent-line:#7d6ae0;--wb-shell-button:#23252c;--wb-shell-button-line:#353842}',
    ':root[data-drawai-theme=light]{color-scheme:light;--wb-shell-bg:#f7f8fa;--wb-shell-text:#282c35;--wb-shell-muted:#737a86;--wb-shell-line:#e1e3e8;--wb-shell-panel:#ffffff;--wb-shell-stage:#f2f4f7;--wb-shell-error:#b42318;--wb-shell-accent:#2f6fed;--wb-shell-accent-line:#2f6fed;--wb-shell-button:#ffffff;--wb-shell-button-line:#d7dbe2}',
    'html,body{height:100%;margin:0;background:var(--wb-shell-bg);color:var(--wb-shell-text);font-family:Inter,"Noto Sans SC","Microsoft YaHei",system-ui,sans-serif}',
    '#boot{height:100%;display:flex;align-items:center;justify-content:center;padding:32px}#root{display:none;height:100%}#card{max-width:680px;width:100%;border:1px solid var(--wb-shell-line);border-radius:14px;background:var(--wb-shell-panel);padding:26px 28px;box-shadow:0 20px 60px #0004}',
    'h1{font-size:17px;margin:0 0 10px}p{margin:8px 0;font-size:13px;line-height:1.8;color:var(--wb-shell-muted)}pre{white-space:pre-wrap;word-break:break-word;background:var(--wb-shell-stage);border:1px solid var(--wb-shell-line);border-radius:8px;padding:10px;font-size:12px;color:var(--wb-shell-error);min-height:20px;margin:14px 0 0}',
    'button{appearance:none;border:1px solid var(--wb-shell-accent-line);background:var(--wb-shell-accent);color:#fff;border-radius:8px;padding:8px 14px;font:inherit;font-size:12px;cursor:pointer;margin-top:14px}button.ghost{background:var(--wb-shell-button);border-color:var(--wb-shell-button-line);color:var(--wb-shell-text);margin-left:8px}',
    '.spin{display:inline-block;width:14px;height:14px;border:2px solid color-mix(in srgb,var(--wb-shell-muted) 45%,transparent);border-top-color:var(--wb-shell-accent-line);border-radius:50%;animation:s 1s linear infinite;vertical-align:-2px;margin-right:8px}@keyframes s{to{transform:rotate(360deg)}}</style>',
    '</head><body><div id="boot"><div id="card"><h1>DrawAI</h1><p id="status"><span class="spin"></span><span id="loading"></span></p><p id="hint"></p><pre id="detail" hidden></pre><button id="retry" hidden></button><button id="back" class="ghost"></button></div></div><div id="root"></div>',
    '<script>(function(){',
    'var token=new URLSearchParams(location.search).get("token")||"";',
    'var clientId=Array.from(crypto.getRandomValues(new Uint8Array(16)),function(n){return n.toString(16).padStart(2,"0")}).join("");',
    'var params=new URLSearchParams(location.search),theme=params.get("theme")==="light"?"light":"dark";',
    'function applyTheme(next){next=next==="light"?"light":"dark";document.documentElement.setAttribute("data-drawai-theme",next);document.documentElement.style.colorScheme=next;window.__DRAWAI_WORKBENCH_THEME__=next;}',
    'function applyHostTheme(value){if(!value||typeof value!=="object")return;applyTheme(value.tone);var root=document.documentElement;["bg","panel","border","text","muted","accent"].forEach(function(key){var css="--wb-shell-"+key;if(typeof value[key]==="string"&&value[key])root.style.setProperty(css,value[key]);else root.style.removeProperty(css);});}',
    'applyTheme(theme);',
    'var statusEl=document.getElementById("status"),detail=document.getElementById("detail"),retry=document.getElementById("retry"),back=document.getElementById("back");',
    // The canvas sends its resolved language before the editor bundle is available.
    'var english=false,loading=document.getElementById("loading");',
    'function updateShell(){',
    '  document.documentElement.lang=english?"en":"zh-CN";',
    '  document.title=document.querySelector("#card h1").textContent=english?"DrawAI Video Editor":"DrawAI 剪辑工作台";',
    '  loading.textContent=detail.hidden?(english?"Preparing the project and preview…":"正在准备工程与预览…"):(english?"Could not open the editor":"工作台打开失败");',
    '  document.getElementById("hint").textContent=english?"Building the preview for the first time usually takes 20–60 seconds.":"首次打开会为这个工程打包预览场景，通常需要 20–60 秒。";',
    '  retry.textContent=english?"Retry":"重试";back.textContent=english?"Back to canvas":"返回画布";',
    '}',
    'updateShell();',
    'addEventListener("message",function(e){if(e.origin===location.origin&&e.source===parent&&e.data?.type==="drawai:language"&&!window.__DRAWAI_WORKBENCH_RUNTIME_READY__){english=e.data.locale==="en";updateShell()}});',
    'function fail(error){var b=document.getElementById("boot"),r=document.getElementById("root");if(b)b.style.display="flex";if(r)r.style.display="none";statusEl.querySelector(".spin").style.display="none";detail.hidden=false;detail.textContent=String(error&&error.message||error);retry.hidden=false;updateShell();}',
    'retry.onclick=function(){location.reload()};',
    'back.onclick=function(){try{parent.postMessage({type:"drawai-workbench-back"},location.origin)}catch(e){}};',
    'addEventListener("message",function(e){if(e.origin!==location.origin)return;var data=e.data||{};if(data.type==="drawai-workbench-theme"){applyHostTheme(data.theme);return}if(data.type==="drawai-workbench-request-close"&&!window.__DRAWAI_WORKBENCH_RUNTIME_READY__){try{parent.postMessage({type:"drawai-workbench-close"},location.origin)}catch(error){}}});',
    'async function boot(){try{',
    'var response=await fetch("/drawai/workbench/api",{method:"POST",headers:{"content-type":"application/json","x-drawai-save":"1"},body:JSON.stringify({token:token,clientId:clientId,action:"open"})});',
    'var data=await response.json();if(!response.ok||data.ok===false)throw new Error(data.error||("HTTP "+response.status));',
    'if(!data.editorUrl)throw new Error(data.editorError||data.bundleError||(english?"Could not build the editor":"工作台打包失败"));',
    'window.remotion_staticBase=String(data.mediaBase||"").replace(/\\/$/,"");',
    'window.__DRAWAI_WORKBENCH__=Object.assign({},data,{token:token,clientId:clientId,theme:theme});var boot=document.getElementById("boot"),root=document.getElementById("root");if(boot)boot.style.display="none";if(root)root.style.display="block";',
    'await new Promise(function(resolve,reject){var script=document.createElement("script");script.src=data.editorUrl;script.onload=resolve;script.onerror=function(){reject(new Error((english?"Could not load the editor bundle: ":"工作台 bundle 加载失败：")+data.editorUrl))};document.body.appendChild(script);});',
    '}catch(error){fail(error)}}',
    'boot();})();</script></body></html>',
  ].join('\n')
}

async function handleWorkbenchPage(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' }); res.end('GET only'); return }
  if (!workbenchSameOrigin(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('cross-origin request rejected'); return }
  const body = Buffer.from(workbenchShellPage(), 'utf8')
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  res.end(req.method === 'HEAD' ? undefined : body)
}

function workbenchBindingsOf(timeline) {
  const resolved = Array.isArray(timeline.sync?.resolved) ? timeline.sync.resolved : []
  return {
    cuts: resolved.filter((row) => row.type === 'cut').map((row) => ({ id: row.id, frame: row.frame, shotId: row.shotId, clipId: row.clipId || '' })),
    actions: resolved.filter((row) => row.type === 'action').map((row) => ({ id: row.id, frame: row.frame, shotId: row.shotId, name: row.name, clipId: row.clipId || '' })),
    sfxCueIds: [...new Set(resolved.flatMap((row) => (row.sfx || []).map((item) => item.cueId)))],
    musicCueId: timeline.sync?.musicCueId || '',
    toleranceFrames: timeline.sync?.toleranceFrames ?? 2,
  }
}

// Keep tokens, preview leases and route handlers scoped to one host instance.
export function registerWorkbench({
  registerRoute, workbenchDeps, library, loadDoc, canvasProjectFor, policyFor, agentAccess,
  runtime: { motionJobs, exactFrames, workspacePath, ensureMotionAssets, assertMotionEnvironment,
    exportSettings, prepareExportBackend, startJianyingJob },
}) {
  // ── 剪辑工作台：一次性 token → 工程范围 ─────────────────────────────────────
  // 页面只拿到随机 token，不直接带 sessionId/path；token 在宿主内存里映射到
  // 画布、当前页与工程目录，静态资源和 API 都只能访问这个工程范围。
  const workbenchSessions = new Map()
  const workbenchRuntimeState = () => (workbenchDeps().videoRuntimeState || videoRuntimeState)()
  const workbenchEnsureBundle = (options) => (workbenchDeps().ensureWorkbenchBundle || ensureWorkbenchBundle)(options)
  const workbenchRenderProject = (dir, options) => (workbenchDeps().renderProject || renderProject)(dir, options)
  const workbenchBundleUrl = (token, kind, version) => `${WORKBENCH_BUNDLE}/${token}/${kind}/${version}/bundle.js`
  const newWorkbenchToken = () => {
    const now = Date.now()
    for (const [key, value] of workbenchSessions) if (now - value.at > WORKBENCH_SESSION_TTL) workbenchSessions.delete(key)
    return (randomUUID() + randomUUID()).replace(/-/g, '')
  }
  const workbenchSession = (token) => {
    const session = typeof token === 'string' ? workbenchSessions.get(token) : null
    if (!session) throw new Error('工作台会话不存在或已过期，请从画布顶栏重新打开')
    if (Date.now() - session.at > WORKBENCH_SESSION_TTL) {
      workbenchSessions.delete(token)
      throw new Error('工作台会话已过期，请从画布顶栏重新打开')
    }
    if (session.grant) library.validate(session.grant, false, session.projectId)
    else library.assertIndependent(session.projectId)
    session.at = Date.now()
    return session
  }

  function pinWorkbenchPreview(session, clientId, ...versions) {
    const client = typeof clientId === 'string' && /^[a-f0-9]{32}$/.test(clientId) ? clientId : ''
    const used = versions.filter((version) => typeof version === 'string' && /^[a-f0-9]{24}$/.test(version))
    if (!used.length) return
    const now = Date.now()
    const clients = session.previewClients ??= new Map()
    for (const [id, entry] of clients) if (now - entry.at > WORKBENCH_SESSION_TTL) clients.delete(id)
    clients.set(client, { versions: used, at: now })
  }

  function protectedPreviewMedia(dir) {
    const names = new Set()
    const now = Date.now()
    for (const session of workbenchSessions.values()) {
      if (session.dir !== dir || now - session.at > WORKBENCH_SESSION_TTL) continue
      for (const file of session.previewFiles || []) names.add(file)
      for (const proxy of session.previewMedia?.videos || []) names.add(proxy.previewVideo)
    }
    return names
  }

  function collectWorkbenchPreviews(dir) {
    const live = new Set()
    const now = Date.now()
    for (const session of workbenchSessions.values()) {
      if (session.dir !== dir || now - session.at > WORKBENCH_SESSION_TTL) continue
      for (const entry of session.previewClients?.values() || []) {
        if (now - entry.at <= WORKBENCH_SESSION_TTL) for (const version of entry.versions) live.add(version)
      }
    }
    try { pruneWorkbenchPreviews(dir, live) } catch { /* 缓存清理失败可在下次打包重试。 */ }
  }

  async function openWorkbench(sessionId, rawPath, drawioAbs, loaded) {
    const project = await canvasProjectFor(sessionId, loaded)
    const dir = project.dir
    if (!existsSync(joinPath(dir, 'timeline.json'))) throw new Error('工程里没有 timeline.json，请重新 motion_project create')
    const token = newWorkbenchToken()
    const label = loaded.grant?.title || basenamePath(rawPath).replace(/\.drawai$/i, '') || '画布剪辑'
    workbenchSessions.set(token, { sessionId, path: rawPath, drawioAbs, pageId: loaded.pageId || 'page-0', page: loaded.pageIndex,
      projectId: project.projectId, dir, label, grant: loaded.grant, lockKey: project.lockKey, at: Date.now() })
    return { url: WORKBENCH_PAGE + '?token=' + token, projectId: project.projectId, dir, label }
  }

  function workbenchJobView(job, token) {
    if (job && ['queued', 'running'].includes(job.status)) {
      return { ...job, cancelHere: !!motionJobs.get(job.id) }
    }
    if (!job || job.status !== 'done' || !['film', 'pilot'].includes(job.kind) || job.outputOwned !== true || !job.output) return job
    const outputUrl = WORKBENCH_OUTPUT + '/' + token + '/' + encodeURIComponent(job.id)
    return { ...job, outputUrl, ...(job.evidence?.sheet && { evidenceUrl: outputUrl + '?proof=1' }) }
  }

  function workbenchJobsRevision(dir) {
    const rows = motionJobs.list(dir).slice(0, 20).map((job) => [
      job.id, job.status, job.phase || '', Number(job.progress) || 0, job.message || '',
      job.endedAt || '', job.error || '', job.output || '',
    ])
    return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16)
  }

  function workbenchSourcesView(timeline, mediaBase) {
    return (timeline.shots || []).map((shot) => {
      // 场景源码和没有成功生成缩略图的视频不能塞进 <img>；宁可显示类型占位，
      // 也不要让素材区出现一张破图，误以为素材导入失败。
      const previewFile = shot.previewFile ||
        (shot.recipeId === 'image' && shot.file ? shot.file : '')
      return {
        ...shot,
        file: shot.file || '',
        label: shot.name || shot.label || shot.cardLabel || shot.card || shot.id,
        sourceDurationFrames: Number(shot.sourceDurationFrames) || Number(shot.durationFrames) || 1,
        anchors: shot.anchors || {},
        previewUrl: previewFile ? mediaBase + encodeURIComponent(previewFile) : '',
      }
    })
  }

  function workbenchTimelineView(dir, timeline) {
    return attachVideoPreviews(dir, serializeTimeline(timeline))
  }

  async function workbenchOpenPayload(session, token, clientId) {
    const loaded = await loadDoc(session.path, session.sessionId, session.page)
    if (!loaded.projectId || loaded.projectId !== session.projectId) throw new Error('画布文档 ID 已变化，请从当前画布重新打开工作台')
    const project = await canvasProjectFor(session.sessionId, loaded)
    const dir = project.dir
    if (!existsSync(joinPath(dir, 'timeline.json'))) throw new Error('工程里没有 timeline.json')
    session.dir = dir; session.page = loaded.pageIndex; session.pageId = loaded.pageId || session.pageId
    const timeline = readTimeline(dir)
    const revision = timelineRevision(timeline)
    const mediaBase = WORKBENCH_MEDIA + '/' + token + '/'
    const previewMediaBase = WORKBENCH_PREVIEW_MEDIA + '/' + token + '/'
    const prepareMedia = (options) => prepareWorkbenchPreviewMedia(dir, timeline, options)
      .catch((error) => ({ warnings: ['预览代理准备失败：' + (error?.message || String(error))] }))
    const jobs = motionJobs.list(dir).slice(0, 20).map((job) => workbenchJobView({ ...job, _cancel: undefined }, token))
    let editorUrl = '', editorError = '', bundleUrl = '', bundleKey = '', bundleVersion = '', bundleError = ''
    const nativeOnly = !workbenchRuntimeState().ready || hasProjectScenes(timeline)
    try {
      const editor = await ensureWorkbenchEditor({ dir })
      editorUrl = workbenchBundleUrl(token, 'editor', editor.version)
    } catch (error) { editorError = '工作台打包失败：' + (error.message || String(error)) }
    if (editorUrl) {
      try {
        if (!nativeOnly) {
          await ensureMotionAssets('打包预览')
          writeBundledFonts(dir, timelineStyleFontFamilies(timeline))
        }
        const built = await workbenchEnsureBundle({ dir, timeline, nativeOnly })
        bundleKey = built.key
        bundleVersion = built.version
        session.bundleKey = built.key
        if (nativeOnly) session.nativePreviewKey = built.key
        bundleUrl = workbenchBundleUrl(token, 'preview', bundleVersion)
        pinWorkbenchPreview(session, clientId, bundleVersion)
        collectWorkbenchPreviews(dir)
      } catch (error) { bundleError = '预览打包失败：' + (error.message || String(error)) }
    }
    let openingMedia = { warnings: [] }
    let prepareProxies = !!bundleUrl && timeline.shots.length > 0
    if (prepareProxies && nativeOnly) {
      // A fresh installation can always display the original media. Never
      // fetch a binary just because the user opened the timeline.
      try { await ensureFfmpeg({ allowDownload: false }) } catch { prepareProxies = false }
    }
    if (prepareProxies) {
      let deadline
      try {
        openingMedia = await Promise.race([
          prepareMedia({ maxVideos: 1, includeImages: false }),
          new Promise((resolve) => { deadline = setTimeout(() => resolve({ warnings: [] }), 1200) }),
        ])
      } finally { clearTimeout(deadline) }
    }
    const editable = workbenchTimelineView(dir, timeline)
    const previewVideos = (view) => (view.shots || []).filter((shot) => shot.previewVideo)
      .map(({ id, file, sha256, previewVideo }) => ({ id, file, sha256, previewVideo }))
    const previewMedia = {
      pending: prepareProxies,
      warnings: openingMedia.warnings,
      videos: previewVideos(editable),
    }
    const proxyJob = {}
    session.previewMediaJob = proxyJob
    session.previewMedia = previewMedia
    if (prepareProxies) {
      // Job state is advisory; no draft or project revision is changed by proxy generation.
      setImmediate(() => {
        void prepareMedia({ concurrency: 1, onVideoReady(source, previewVideo) {
          if (session.previewMediaJob !== proxyJob) return
          const { id, file, sha256 } = source
          const { videos, ...current } = session.previewMedia
          session.previewMedia = { ...current, videos: [
            ...videos.filter((proxy) => proxy.id !== id), { id, file, sha256, previewVideo },
          ] }
        } }).then((result) => {
          if (session.previewMediaJob !== proxyJob) return
          session.previewMedia = {
            pending: false,
            warnings: result.warnings,
            videos: previewVideos(workbenchTimelineView(dir, timeline)),
          }
        }).catch(() => {
          if (session.previewMediaJob === proxyJob) session.previewMedia = {
            ...session.previewMedia, pending: false, warnings: [...previewMedia.warnings, '后台预览代理状态读取失败'],
          }
        })
      })
    }
    const sources = workbenchSourcesView(editable, mediaBase)
    const bindings = workbenchBindingsOf(timeline)
    return {
      ok: true, token,
      project: { dir, name: session.label, projectId: session.projectId, page: session.page + 1, canvas: session.path,
        draftScope: createHash('sha256').update(JSON.stringify([session.sessionId, session.projectId, dir])).digest('hex'),
        readOnly: policyFor(session.sessionId)?.mode === 'read-only' },
      timeline: editable, revision, bindings, sources,
      ...(nativeOnly && hasProjectScenes(timeline) && { scenePack: compileScenePack(dir, timeline.shots) }),
      mediaBase, previewMediaBase,
      previewMedia,
      ...(previewMedia.warnings?.length ? { previewWarnings: previewMedia.warnings } : {}),
      editorUrl, editorError, bundleUrl, bundleKey, bundleVersion, bundleError, nativeOnly,
      fontFaces: bundleUrl && (!nativeOnly || timeline.subtitles?.length) ? builtinMotionFontFaces() : availableBundledFontFaces(dir),
      ...(nativeOnly ? { graphicFonts: builtinMotionFontFaces().filter((face) => ['Noto Sans SC', 'Noto Serif SC'].includes(face.family)) } : {}),
      projectTheme: readTheme(dir), jobs,
      candidateRevision: candidateRevision(dir),
      jobsRevision: workbenchJobsRevision(dir),
      width: timeline.width, height: timeline.height, fps: timeline.fps, durationInFrames: timeline.durationInFrames,
    }
  }

  function workbenchPreviewStale(session, timeline, bundleKey = session.bundleKey) {
    if (!bundleKey) return true
    if (bundleKey === session.nativePreviewKey) return false
    try {
      return workbenchBundleKey(session.dir, timeline) !== bundleKey
    } catch {
      return true
    }
  }

  async function handleWorkbenchVideoUpload(req, res, url) {
    let session
    try { session = workbenchSession(req.headers['x-drawai-workbench-token']) }
    catch (error) { sendJson(res, 403, { ok: false, error: messageOf(error) }); return }
    if (policyFor(session.sessionId)?.mode === 'read-only') {
      sendJson(res, 403, { ok: false, error: '当前画布是只读的' }); return
    }
    const name = basenamePath(url.searchParams.get('name') || '')
    const ext = extnamePath(name).toLowerCase()
    if (!VIDEO_EXT.has(ext)) {
      sendJson(res, 400, { ok: false, error: '视频素材须为 MP4、WebM、MOV 或 MKV' }); return
    }
    const size = req.headers['content-length'] === undefined ? null : Number(req.headers['content-length'])
    if (size !== null && (!Number.isSafeInteger(size) || size <= 0 || size > MAX_VIDEO_BYTES)) {
      sendJson(res, 413, { ok: false, error: '视频必须非空且不超过 256 MB' }); return
    }
    let temporary
    try {
      const staging = workspacePath(session, joinPath(session.dir, '.out', 'imports'), false)
      mkdirSync(staging, { recursive: true })
      temporary = joinPath(staging, randomUUID() + ext)
      let received = 0
      async function* chunks() {
        for await (const chunk of req) {
          received += chunk.length
          if (received > MAX_VIDEO_BYTES) throw new Error('视频超过 256 MB')
          yield chunk
        }
        if (received === 0 || (size !== null && received !== size)) throw new Error('视频没有上传完整')
      }
      await pipeline(chunks(), createWriteStream(temporary, { flags: 'wx' }))
      const imported = await importLocalVideo({ projectDir: session.dir, file: temporary, name, lockKey: session.lockKey })
      sendJson(res, 200, { ok: true, source: imported.sources[0], duplicate: imported.duplicates.length > 0,
        revision: timelineRevision(imported.timeline) })
    } catch (error) {
      sendJson(res, 400, { ok: false, error: messageOf(error) })
    } finally {
      if (temporary) rmSync(temporary, { force: true })
    }
  }

  async function handleWorkbenchApi(req, res) {
    if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'POST only' }); return }
    if (!workbenchSameOrigin(req)) { sendJson(res, 403, { ok: false, error: 'cross-origin request rejected' }); return }
    const url = new URL(req.url || WORKBENCH_API, 'http://localhost')
    if (url.pathname === WORKBENCH_API + '/import-video') {
      await handleWorkbenchVideoUpload(req, res, url)
      return
    }
    let text
    try { text = await readBody(req, WORKBENCH_MAX_BODY) } catch (error) { sendJson(res, 413, { ok: false, error: messageOf(error) }); return }
    let body
    try { body = JSON.parse(text) } catch { sendJson(res, 400, { ok: false, error: 'request body is not JSON' }); return }
    if (!body || typeof body !== 'object' || Array.isArray(body)) { sendJson(res, 400, { ok: false, error: 'body must be an object' }); return }
    let session
    try { session = workbenchSession(body.token) } catch (error) { sendJson(res, 403, { ok: false, error: messageOf(error) }); return }
    const action = typeof body.action === 'string' ? body.action : ''
    const readOnly = () => policyFor(session.sessionId)?.mode === 'read-only'
    try {
      if (action === 'preview-storage' || action === 'clean-preview-storage') {
        const cleaning = action === 'clean-preview-storage'
        if (cleaning && readOnly()) throw new Error('当前画布是只读的，不能清理预览缓存')
        const timeline = readTimeline(session.dir)
        const options = { targetMiB: body.targetMiB, live: protectedPreviewMedia(session.dir), approval: body.approval }
        if (cleaning) {
          const removed = cleanPreviewStorage(session.dir, timeline, options)
          sendJson(res, 200, { ok: true, removed })
        } else {
          const storage = inspectPreviewStorage(session.dir, timeline, options)
          sendJson(res, 200, { ok: true, storage })
        }
        return
      }
      if (action === 'check') {
        const { dir } = session
        const draft = Object.hasOwn(body, 'timeline')
        const timeline = draft ? body.timeline : readTimeline(dir)
        const revision = draft ? null : timelineRevision(timeline)
        if (!draft && revision !== body.baseRevision) throw new Error('工程已变化，请更新后再检查')
        const { film, stale } = draft || readOnly() ? { stale: false } : motionJobs.filmFor(dir, revision)
        let frameReport
        if (Object.hasOwn(body, 'filmId')) {
          if (readOnly()) throw new Error('只读会话无法检查成片')
          if (!film || film.id !== body.filmId) throw new Error('请检查当前工程版本的成片')
          const file = ownedMovieFile(dir, film)
          const task = new AbortController()
          const abort = () => task.abort(new Error('已取消成片检查'))
          if (res.destroyed) abort()
          res.once?.('close', abort)
          try {
            await assertMotionEnvironment(undefined, { need: ['ffmpeg'] })
            frameReport = await runFrameQa({ dir, file, timeline, signal: task.signal, persist: false,
              options: { timelineRevision: revision }, verify() {
                session.lockKey?.verify?.()
                if (readOnly() || timelineRevision(readTimeline(dir)) !== revision) throw new Error('检查期间工程或权限已变化，请重新检查')
              } })
          } finally { res.off?.('close', abort) }
        }
        // The browser can send an unsaved cut for structural checks. Never
        // resolve files from that draft or write it to the project.
        const audit = auditTimelineQuality(timeline, { projectDir: draft ? undefined : dir, revision, frameReport })
        const issues = audit.issues.filter((v) => v.severity !== 'info').map(({ issueId, severity, evidence, message, range }) =>
          ({ issueId, severity, fromFilm: !!evidence?.frameCheckId, message, frame: range?.startFrame }))
        sendJson(res, 200, { ok: true, revision, issues,
          filmId: film?.id, stale,
          measured: frameReport && { frames: frameReport.frames, audio: frameReport.audio } })
        return
      }
      if (action === 'exposure-preview') {
        if (readOnly() || agentAccess) throw new Error('当前会话不允许精确抽帧')
        const timeline = readTimeline(session.dir)
        const revision = timelineRevision(timeline)
        if (revision !== body.baseRevision) throw new Error('工程已有改动，请更新后重试')
        const frame = body.frame
        if (!Number.isSafeInteger(frame) || frame < 0 || frame >= timeline.durationInFrames) throw new Error('无效的工程帧')
        const render = exportSettings(body, timeline.render)
        const decision = resolveExportBackend(timeline, { backend: 'drawai', operation: 'still', frames: [frame], render, isolatedScenes: true })
        if (decision.backend !== 'drawai') throw new Error('该帧超出独立合成的支持范围')
        const task = new AbortController()
        const abort = () => task.abort(new Error('已取消精确抽帧'))
        if (res.destroyed) abort()
        res.once?.('close', abort)
        try {
          if (decision.needsFonts) await ensureMotionAssets('工作台精确抽帧')
          task.signal.throwIfAborted()
          let image
          const result = await workbenchRenderProject(session.dir, {
            operation: 'still', timeline, isolatedScenes: true, backend: 'drawai',
            render, frames: [frame], signal: task.signal, onStill(_frame, bytes) {
              if (bytes.length > 32 * 1024 * 1024) throw new Error('抽帧结果超过 32 MiB')
              image = bytes.toString('base64')
            },
          }).promise
          task.signal.throwIfAborted()
          if (!image || timelineRevision(readTimeline(session.dir)) !== revision) throw new Error('抽帧期间版本变化或画面未完成')
          sendJson(res, 200, { ok: true, image, revision, frame, sha256: result.frames[0]?.sha256, exposure: result.exposure })
        } finally { res.off?.('close', abort) }
        return
      }
      if (action === 'cache-preview') {
        if (readOnly()) throw new Error('当前画布是只读的，不能预渲染')
        const nativeOnly = !!session.nativePreviewKey && session.nativePreviewKey === body.bundleKey
        if (!nativeOnly && hasProjectScenes(readTimeline(session.dir))) throw new Error('工程包含 TSX，正在更新隔离预览')
        if (nativeOnly) await assertMotionEnvironment(undefined, { need: ['ffmpeg'] })
        else if (!workbenchRuntimeState().ready) throw new Error('请先准备视频运行环境')
        const pending = new AbortController()
        const cancel = () => pending.abort(new Error('已取消分段缓存'))
        if (res.destroyed) cancel()
        res.once?.('close', cancel)
        let segment
        try {
          segment = await cachePreviewRange(session.dir, { ...body, nativeOnly, signal: pending.signal }, workbenchRenderProject,
            () => ensureMotionAssets('预渲染动态图形'))
        } finally { res.off?.('close', cancel) }
        if (pending.signal.aborted) return
        const files = session.previewFiles ??= new Set()
        files.add(segment.file)
        sendJson(res, 200, { ok: true, segment })
        return
      }
      if (action === 'open') { sendJson(res, 200, await workbenchOpenPayload(session, body.token, body.clientId)); return }
      if (action === 'reload') {
        const timeline = readTimeline(session.dir)
        const editable = workbenchTimelineView(session.dir, timeline)
        const mediaBase = WORKBENCH_MEDIA + '/' + body.token + '/'
        const sources = workbenchSourcesView(editable, mediaBase)
        sendJson(res, 200, { ok: true, timeline: editable, sources, revision: timelineRevision(timeline), bindings: workbenchBindingsOf(timeline),
          bundleStale: workbenchPreviewStale(session, timeline, body.bundleKey) })
        return
      }
      if (action === 'sources') {
        const timeline = readTimeline(session.dir)
        const editable = workbenchTimelineView(session.dir, timeline)
        const mediaBase = WORKBENCH_MEDIA + '/' + body.token + '/'
        sendJson(res, 200, { ok: true, sources: workbenchSourcesView(editable, mediaBase),
          // 返回完整磁盘时间轴供客户端判断：本次变更是否只有 shots。
          // 只给 shots 无法区分“画布导入素材”和“另一个窗口改了轨道”。
          timeline: editable, revision: timelineRevision(timeline), bundleStale: workbenchPreviewStale(session, timeline, body.bundleKey) })
        return
      }
      if (action === 'preview-media-status') {
        sendJson(res, 200, { ok: true, previewMedia: session.previewMedia || { pending: false, warnings: [], videos: [] } })
        return
      }
      if (action === 'preview-status') {
        const status = workbenchPreviewStatus(session, body.bundleKey, body.sceneRevision)
        pinWorkbenchPreview(session, body.clientId, body.bundleVersion)
        // 仅当需要新包时确认运行时可用；正常播放不重复遍历视频依赖包。
        const bundleStale = status.bundleStale && workbenchRuntimeState().ready
        sendJson(res, 200, { ok: true, ...status, bundleStale,
          candidateRevision: candidateRevision(session.dir), jobsRevision: workbenchJobsRevision(session.dir) })
        return
      }
      if (action === 'remove-source') {
        if (readOnly()) throw new Error('当前画布是只读的，不能删除剪辑素材')
        const sourceId = typeof body.sourceId === 'string' ? body.sourceId : ''
        if (!sourceId) throw new Error('缺少 sourceId')
        if (typeof body.baseRevision !== 'string' || !body.baseRevision) throw new Error('删除素材需要当前时间轴版本')
        let removed
        const committed = await commitTimeline(session.dir, {
          lockKey: session.lockKey || session.dir,
          baseRevision: body.baseRevision,
          mutate(current) {
            removed = removeSource(current, sourceId)
            return removed.timeline
          },
        })
        if (committed.conflict) {
          sendJson(res, 200, { ok: false, conflict: true, revision: committed.revision,
            error: '工程已被其他窗口或 AI 修改，请先更新素材区再删除' })
          return
        }
        const saved = committed.timeline
        const editable = workbenchTimelineView(session.dir, saved)
        const mediaBase = WORKBENCH_MEDIA + '/' + body.token + '/'
        sendJson(res, 200, {
          ok: true,
          removed: { id: removed.removed.id, name: removed.removed.name || removed.removed.label || removed.removed.id },
          timeline: editable,
          revision: committed.revision,
          bindings: workbenchBindingsOf(saved),
          sources: workbenchSourcesView(editable, mediaBase),
          bundleStale: workbenchPreviewStale(session, saved, body.bundleKey),
        })
        return
      }
      if (action === 'agent-assignments') {
        if (agentAccess) throw Error('请由用户在工作台管理任务')
        const candidates = () => listCandidates(session.dir)
        const routes = () => [
          { id: 'all', label: '所有有提案权限的 Agent' }, { id: 'dsh', label: '仅 DSH 会话' },
          ...(session.grant ? listConnections(session.projectId).filter((g) => g.edit || g.propose)
            .map((g) => ({ id: assignmentRoute(g.id), label: g.label || 'Agent', clipId: g.clipId, expires: g.expires })) : []),
        ]
        if (!body.verb) {
          sendJson(res, 200, { ok: true, tasks: listAssignments(session.dir, { candidates: candidates() }),
            routes: readOnly() ? [] : routes(), revision: timelineRevision(readTimeline(session.dir)) })
          return
        }
        const verify = () => {
          workbenchSession(body.token)
          if (readOnly()) throw new Error('只读会话不能管理镜头任务')
        }
        verify()
        const result = await manageAssignments(session.dir, { lockKey: session.lockKey, verify, candidates, routes,
          action: body.verb, items: body.items, requestId: body.requestId, id: body.id, tag: body.tag,
          brief: body.brief, route: body.route, baseRevision: body.baseRevision })
        sendJson(res, 200, { ok: true, ...result })
        return
      }
      if (action === 'candidates') {
        sendJson(res, 200, { ok: true, candidates: listCandidates(session.dir), candidateRevision: candidateRevision(session.dir) })
        return
      }
      if (action === 'review-candidate' || action === 'decide-candidate') {
        const options = { id: body.id, lockKey: session.lockKey || session.dir }
        if (action === 'review-candidate') {
          // A read-only session may compare an atomic snapshot, without
          // acquiring a writable capability or creating a lease on disk.
          if (readOnly()) options.lockKey = options.lockKey.key || session.dir
          const result = await reviewCandidate(session.dir, options)
          workbenchSession(body.token)
          sendJson(res, 200, { ok: true, ...result, current: workbenchTimelineView(session.dir, result.current),
            timeline: workbenchTimelineView(session.dir, result.timeline),
            bundleStale: workbenchPreviewStale(session, result.current, body.bundleKey) })
          return
        }
        const verify = () => {
          workbenchSession(body.token)
          if (readOnly()) throw new Error('只读会话不能处理候选')
        }
        verify()
        const result = await decideCandidate(session.dir, { ...options, verify,
          decision: body.decision, baseRevision: body.baseRevision, reviewKey: body.reviewKey })
        const saved = result.timeline
        sendJson(res, 200, { ok: true, ...result, ...(saved && {
          timeline: workbenchTimelineView(session.dir, saved), bindings: workbenchBindingsOf(saved) }) })
        return
      }
      if (action === 'title-layout') {
        const verify = () => {
          workbenchSession(body.token)
          if (agentAccess || readOnly()) throw Error('当前会话不允许在工作台试排标题')
          if (!body.baseRevision || timelineRevision(readTimeline(session.dir)) !== body.baseRevision)
            throw Error('工程版本已变化，请刷新后重新试排')
        }
        verify()
        if (body.checkOnly === true) {
          sendJson(res, 200, { ok: true, revision: body.baseRevision })
          return
        }
        const timeline = readTimeline(session.dir)
        const { startFrame, totalFrames, lines, autoPlace } = body
        if (!Number.isSafeInteger(startFrame) || startFrame < 0 || !Number.isSafeInteger(totalFrames) || totalFrames < 1)
          throw Error('请用整数帧指定标题起点和时长')
        if (!Array.isArray(lines) || !lines.length || lines.length > 9) throw Error('每次试排支持 1 至 9 行标题')
        const sections = lines.map((line, i) => {
          if (typeof line !== 'string' || /[\r\n]/.test(line) || line.length > 401)
            throw Error('第 ' + (i + 1) + ' 行格式有误或过长')
          const [title, ...rest] = line.split(/[|｜]/)
          const subtitle = rest.join('｜').trim()
          if (!title.trim() || title.trim().length > 200 || subtitle.length > 200)
            throw Error('第 ' + (i + 1) + ' 行需要标题，主副标题各限 200 字')
          return { title: title.trim(), subtitle }
        })
        const control = new AbortController()
        const abort = () => control.abort()
        res.once?.('close', abort)
        try {
          const options = { verify, signal: control.signal, isolatedScenes: true }
          const result = await assistWithPlacement(session.dir, timeline, { startFrame, totalFrames, sections, autoPlace }, options)
          verify()
          const { operations, ranges, notes, placementReview } = result
          const draft = applyTimelineCommands(timeline, operations).timeline
          const frames = ranges.map(({ samples }) => samples[1])
          const scale = Math.min(1, 768 / draft.width, 512 / draft.height)
          const tile = { width: Math.max(1, Math.round(draft.width * scale)), height: Math.max(1, Math.round(draft.height * scale)) }
          const images = await samplePixels(session.dir, draft, frames.map((frame) => ({ frame })), tile, options)
          verify()
          sendJson(res, 200, { ok: true, revision: body.baseRevision, operations, ranges, notes, frames,
            measured: placementReview?.frames?.length || 0, images: frames.map((n) => images.get(n).png.toString('base64')) })
        } finally { res.off?.('close', abort) }
        return
      }
      if (action === 'creative') {
        if (body.evidenceId) {
          if (agentAccess || readOnly()) throw new Error('需要可写的 DSH 工作台会话')
          const { dir } = session
          const result = await withCanvasProjectLock(session.lockKey || dir, () => {
            const timeline = readTimeline(dir)
            if (body.results) {
              const proof = addFeedback(dir, timeline, body, { desktop: true })
              return { proof, ...creativeOverview(dir, timeline, {}, proof.clipId) }
            }
            const { image, ...proof } = getProof(dir, timeline, body.evidenceId)
            return { proof, image: image.toString('base64') }
          })
          sendJson(res, 200, { ok: true, ...result })
          return
        }
        let timeline
        const saving = Object.hasOwn(body, 'patch')
        const setStyle = saving && Object.hasOwn(body, 'styleSlug')
        if (saving) {
          if (readOnly()) throw new Error('当前画布是只读的，不能修改创作设置')
          const style = setStyle && body.styleSlug !== '' ? resolveMgStyle(mgStyleCatalog, body.styleSlug) : null
          const committed = await commitTimeline(session.dir, {
            lockKey: session.lockKey || session.dir, baseRevision: body.baseRevision, requireBase: true, creativeChange: true,
            mutate: (current) => {
              let draft = current
              if (Object.hasOwn(body, 'timeline')) {
                draft = normalizeTimeline(body.timeline)
                detachVideoPreviews(draft)
                guardCreativeCommit(session.dir, current, draft, false)
              }
              if (setStyle) {
                prepareStyleGuide(session.dir, style?.slug)
                const { theme } = draft
                draft = withTimelineStyle(draft, style)
                if (theme) draft.theme = theme
              }
              return reviseCreative(session.dir, draft, body.patch, { desktop: true })
            },
            // The workbench reads the timeline palette directly. Existing
            // hand-edited theme modules may still be imported by older scenes.
            afterCommit() {
              if (setStyle) writeTimelineStyleFiles(session.dir, style, { updateTheme: false })
            },
          })
          if (committed.conflict) {
            sendJson(res, 200, { ok: false, conflict: true, revision: committed.revision, error: '工程已变化，创作设置没有覆盖其他窗口的修改' })
            return
          }
          timeline = committed.timeline
        } else timeline = readTimeline(session.dir)
        const view = body.summary ? creativeSummary(timeline, {}, body.clipId) : creativeOverview(session.dir, timeline, {}, body.clipId)
        sendJson(res, 200, { ok: true, revision: timelineRevision(timeline), ...view,
          ...(setStyle && { bundleStale: workbenchPreviewStale(session, timeline, body.bundleKey) }),
          ...(setStyle || (Object.hasOwn(body, 'timeline') && saving) ? {
            timeline: workbenchTimelineView(session.dir, timeline), bindings: workbenchBindingsOf(timeline),
          } : {}) })
        return
      }
      if (action === 'save') {
        if (readOnly()) throw new Error('当前画布是只读的，不能保存')
        if (Object.prototype.hasOwnProperty.call(body, 'operations')) {
          if (!Array.isArray(body.operations)) throw new Error('operations 必须是数组')
          if (!body.operations.length) throw new Error('operations 不能为空')
          if (body.operations.length > 200) throw new Error('一次最多执行 200 个时间线操作')
          if (typeof body.baseRevision !== 'string' || !body.baseRevision) throw new Error('变更集保存需要 baseRevision')
          const committed = await commitTimeline(session.dir, {
            lockKey: session.lockKey || session.dir,
            baseRevision: body.baseRevision,
            operations: body.operations,
          })
          if (committed.conflict) {
            sendJson(res, 200, { ok: false, conflict: true, revision: committed.revision,
              error: '工程已被其他窗口或 AI 修改，当前草稿保留' })
            return
          }
          sendJson(res, 200, {
            ok: true,
            applied: committed.applied.length,
            warnings: committed.warnings,
            revision: committed.revision,
            timeline: workbenchTimelineView(session.dir, committed.timeline),
            bindings: workbenchBindingsOf(committed.timeline),
            bundleStale: workbenchPreviewStale(session, committed.timeline, body.bundleKey),
          })
          return
        }
        if (!body.timeline || typeof body.timeline !== 'object') throw new Error('缺少 timeline')
        const committed = await commitTimeline(session.dir, {
          lockKey: session.lockKey || session.dir,
          baseRevision: body.baseRevision,
          // Managed projects have no blind override. Even the final review
          // requires a matching revision under the project write lock.
          requireBase: !!session.grant,
          force: !session.grant && body.force === true,
          timeline: body.timeline,
        })
        if (committed.conflict) { sendJson(res, 200, { ok: false, conflict: true, revision: committed.revision, error: '工程已被其他窗口或 AI 修改，当前草稿保留' }); return }
        const bundleStale = workbenchPreviewStale(session, committed.timeline, body.bundleKey)
        sendJson(res, 200, { ok: true, revision: committed.revision,
          timeline: workbenchTimelineView(session.dir, committed.timeline),
          bindings: workbenchBindingsOf(committed.timeline), bundleStale })
        return
      }
      if (action === 'style') {
        if (readOnly()) throw new Error('当前画布是只读的，不能修改整片风格')
        let style
        const committed = await commitTimeline(session.dir, {
          lockKey: session.lockKey || session.dir,
          baseRevision: typeof body.baseRevision === 'string' && body.baseRevision ? body.baseRevision : undefined,
          mutate(current) {
            const source = current.shots.find((item) => item.id === body.sourceId && item.recipeId === 'mgstyle')
            if (!source) throw new Error('找不到这张风格卡')
            style = source.style || resolveMgStyle(mgStyleCatalog, source.styleSlug)
            prepareStyleGuide(session.dir, style.slug)
            return withTimelineStyle(current, style)
          },
          afterCommit() {
            writeTimelineStyleFiles(session.dir, style)
          },
        })
        if (committed.conflict) {
          sendJson(res, 200, { ok: false, conflict: true, revision: committed.revision,
            error: '工程已被其他窗口或 AI 修改，请先更新素材区再设置风格' })
          return
        }
        const saved = committed.timeline
        const bundleStale = workbenchPreviewStale(session, saved, body.bundleKey)
        sendJson(res, 200, { ok: true, timeline: workbenchTimelineView(session.dir, saved), revision: committed.revision,
          bindings: workbenchBindingsOf(saved), bundleStale, style: saved.style || null })
        return
      }
      if (action === 'bundle') {
        if (readOnly()) throw new Error('当前画布是只读的，不能更新预览')
        const timeline = readTimeline(session.dir)
        const nativeOnly = hasProjectScenes(timeline) || !workbenchRuntimeState().ready
        if (!nativeOnly) {
          await ensureMotionAssets('打包预览')
          writeBundledFonts(session.dir, timelineStyleFontFamilies(timeline))
        }
        const built = await workbenchEnsureBundle({ dir: session.dir, timeline, nativeOnly, force: body.force === true })
        if (nativeOnly) session.nativePreviewKey = built.key
        session.bundleKey = built.key
        pinWorkbenchPreview(session, body.clientId, body.bundleVersion, built.version)
        collectWorkbenchPreviews(session.dir)
        sendJson(res, 200, { ok: true, bundleKey: built.key, bundleUrl: workbenchBundleUrl(body.token, 'preview', built.version),
          bundleVersion: built.version, fontFaces: builtinMotionFontFaces(), reused: built.reused,
          ...(nativeOnly && { scenePack: compileScenePack(session.dir, timeline.shots) }) })
        return
      }
      if (action === 'render') {
        if (readOnly()) throw new Error('当前画布是只读的，不能渲染')
        const timeline = readTimeline(session.dir)
        const revision = timelineRevision(timeline)
        if (typeof body.baseRevision !== 'string' || !body.baseRevision) throw new Error('导出请求缺少已保存的时间轴版本')
        if (body.baseRevision !== revision) {
          sendJson(res, 200, { ok: false, conflict: true, revision, error: '工程已保存为更新版本，请先重新载入或保存当前草稿' }); return
        }
        if (body.format === 'jianying-project') {
          const job = await startJianyingJob(session.dir, session.projectId, timeline, { source: 'workbench', render: workbenchRenderProject })
          sendJson(res, 200, { ok: true, job: { ...job, _cancel: undefined } }); return
        }
        const running = motionJobs.list(session.dir).find((job) => ['queued', 'running'].includes(job.status))
        if (running) throw new Error('这个工程已有渲染任务在跑：' + running.id)
        assertCreativeDelivery(session.dir, timeline)
        const render = exportSettings(body, timeline.render)
        const { backend, warning } = await prepareExportBackend(timeline, { operation: 'full', backend: body.backend, render })
        const styleGate = assertTimelineStyleQuality(session.dir, timeline)
        const job = await motionJobs.create({ kind: 'film', dir: session.dir, nodeId: session.projectId })
        const output = jobFilmPath(session.dir, job.id)
        let handle
        try {
          mkdirSync(dirnamePath(output), { recursive: true })
          motionJobs.update(job, { timelineRevision: revision, source: 'workbench', revision, output, outputOwned: true })
          handle = workbenchRenderProject(session.dir, { operation: 'full', isolatedScenes: true, timeline, output, backend, render,
            frameStore: body.reuseFrames === false ? undefined : exactFrames,
            onProgress: (message) => motionJobs.progress(job, message.phase, message.progress, message.message) })
        } catch (error) {
          motionJobs.update(job, { status: 'failed', phase: 'failed', endedAt: new Date().toISOString(), error: messageOf(error) })
          throw error
        }
        motionJobs.attach(job, handle)
        sendJson(res, 200, { ok: true, job: workbenchJobView({ ...job, _cancel: undefined }, body.token),
          warnings: warning ? [warning, ...(styleGate.warnings || [])] : styleGate.warnings })
        return
      }
      if (action === 'job') {
        const job = motionJobs.list(session.dir).find((item) => item.id === body.jobId)
        if (!job) throw new Error('找不到渲染任务：' + body.jobId)
        sendJson(res, 200, { ok: true, job: workbenchJobView({ ...job, _cancel: undefined }, body.token) }); return
      }
      if (action === 'jobs') {
        sendJson(res, 200, { ok: true, jobsRevision: workbenchJobsRevision(session.dir),
          jobs: motionJobs.list(session.dir).slice(0, 20).map((job) => workbenchJobView({ ...job, _cancel: undefined }, body.token)) }); return
      }
      if (action === 'cancel') {
        if (readOnly()) throw new Error('当前画布是只读的，不能取消渲染')
        const job = motionJobs.get(body.jobId)
        if (!job || job.dir !== session.dir) throw new Error('找不到渲染任务：' + body.jobId)
        if (!motionJobs.cancel(body.jobId)) throw new Error('任务已经结束')
        sendJson(res, 200, { ok: true, job: { ...job, _cancel: undefined } }); return
      }
      throw new Error('未知工作台操作：' + action)
    } catch (error) {
      sendJson(res, 400, { ok: false, error: messageOf(error) })
    }
  }

  registerRoute({ kind: 'exact', path: WORKBENCH_PAGE, handler: handleWorkbenchPage }, 'drawai: workbench page')
  registerRoute({ kind: 'prefix', path: WORKBENCH_API, handler: handleWorkbenchApi }, 'drawai: workbench api')
  registerRoute({ kind: 'prefix', path: WORKBENCH_MEDIA, handler: (req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname
    const rest = pathname.slice(WORKBENCH_MEDIA.length).replace(/^\/+/, '')
    const slash = rest.indexOf('/')
    const token = slash < 0 ? rest : rest.slice(0, slash)
    const relative = slash < 0 ? '' : decodeURIComponent(rest.slice(slash + 1))
    try {
      const session = workbenchSession(token)
      const font = relative.startsWith('fonts/') ? relative.slice('fonts/'.length) : ''
      const fontDirectory = font && builtinFontForPreview(font)
      const cacheControl = workbenchImmutableMedia(relative) ? 'private, max-age=31536000, immutable' : 'private, no-store'
      if (fontDirectory && !existsSync(joinPath(session.dir, 'assets', 'fonts', font))) return serveWorkbenchFile(req, res, fontDirectory, font, undefined, cacheControl)
      return serveWorkbenchFile(req, res, joinPath(session.dir, 'assets'), relative, undefined, cacheControl)
    } catch { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found') }
  }}, 'drawai: workbench media')
  registerRoute({ kind: 'prefix', path: WORKBENCH_PREVIEW_MEDIA, handler: (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' }); res.end('GET only'); return }
    const pathname = new URL(req.url || '/', 'http://localhost').pathname
    const rest = pathname.slice(WORKBENCH_PREVIEW_MEDIA.length).replace(/^\/+/, '')
    const slash = rest.indexOf('/')
    const token = slash < 0 ? rest : rest.slice(0, slash)
    try {
      const relative = slash < 0 ? '' : decodeURIComponent(rest.slice(slash + 1))
      const session = workbenchSession(token)
      const cacheControl = relative.startsWith(PREVIEW_VIDEO_PREFIX)
        ? 'private, max-age=31536000, immutable'
        : 'private, no-cache'
      if (relative.startsWith(PREVIEW_VIDEO_PREFIX)) {
        const name = relative.slice(PREVIEW_VIDEO_PREFIX.length)
        if (!name || name.includes('/') || name.includes('\\') || name !== basenamePath(name)) throw new Error('视频预览路径无效')
        if (/^(?:range-|v-).{1,100}\.mp4$/.test(name) && existsSync(joinPath(previewVideoDirectory(session.dir), name))) {
          const files = session.previewFiles ??= new Set()
          files.add(name)
        }
        return serveWorkbenchFile(req, res, previewVideoDirectory(session.dir), name, undefined, cacheControl)
      }
      const font = relative.startsWith('fonts/') ? relative.slice('fonts/'.length) : ''
      const fontDirectory = font && builtinFontForPreview(font)
      if (fontDirectory && !existsSync(joinPath(session.dir, 'assets', 'fonts', font)))
        return serveWorkbenchFile(req, res, fontDirectory, font, undefined, cacheControl)
      const image = previewImageVariant(session.dir, relative)
      if (image) {
        const files = session.previewFiles ??= new Set()
        files.add(basenamePath(image))
        return serveWorkbenchFile(req, res, dirnamePath(image), basenamePath(image), undefined, cacheControl)
      }
      return serveWorkbenchFile(req, res, joinPath(session.dir, 'assets'), relative, undefined, cacheControl)
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('not found')
    }
  }}, 'drawai: workbench preview media')
  registerRoute({ kind: 'prefix', path: WORKBENCH_OUTPUT, handler: (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' }); res.end('GET only'); return }
    const pathname = new URL(req.url || '/', 'http://localhost').pathname
    const rest = pathname.slice(WORKBENCH_OUTPUT.length).replace(/^\/+/, '')
    const slash = rest.indexOf('/')
    const token = slash < 0 ? rest : rest.slice(0, slash)
    const jobId = slash < 0 ? '' : decodeURIComponent(rest.slice(slash + 1))
    try {
      const session = workbenchSession(token)
      const job = motionJobs.list(session.dir).find((item) => item.id === jobId)
      const expected = ownedMovieFile(session.dir, job)
      if (new URL(req.url, 'http://localhost').searchParams.get('proof') === '1') {
        const image = filmEvidenceImage(session.dir, job)
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': image.length, 'cache-control': 'private, no-store' })
        res.end(req.method === 'HEAD' ? undefined : image)
        return
      }
      return serveWorkbenchFile(req, res, dirnamePath(expected), basenamePath(expected), undefined, 'private, max-age=31536000, immutable')
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found')
    }
  }}, 'drawai: workbench output')
  registerRoute({ kind: 'prefix', path: WORKBENCH_BUNDLE, handler: (req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname
    const rest = pathname.slice(WORKBENCH_BUNDLE.length).replace(/^\/+/, '')
    const [token, kind, version, ...file] = rest.split('/')
    try {
      const session = workbenchSession(token)
      const dir = workbenchBundleDir(session.dir, kind, version)
      if (!existsSync(joinPath(dir, BUNDLE_KEY_FILE))) throw new Error('预览版本尚未发布')
      const relative = decodeURIComponent(file.join('/'))
      const contentType = kind === 'preview' && relative === 'player.html' ? 'text/html; charset=utf-8' : undefined
      return serveWorkbenchFile(req, res, dir, relative, contentType, 'private, max-age=31536000, immutable')
    } catch { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found') }
  }}, 'drawai: workbench bundle')

  return openWorkbench
}
