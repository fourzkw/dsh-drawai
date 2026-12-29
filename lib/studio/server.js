// Each window owns one short-lived local server and a separate project grant.
// Exchange a one-time URL fragment before serving the editor or its APIs.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { studioHealth } from './health.js'
import { openStudy, bundledStudies, presentStudy } from './study.js'
import { createLocalEditor } from './local.js'
import { dataHome } from '../drawai-paths.js'
import { inspectLibraries } from '../library-location.js'
import { videoRuntimeState } from '../motion/video-runtime.js'
import { ffmpegCacheDirectory } from '../ffmpeg-manager.js'

const token = () => randomBytes(32).toString('base64url')
const languages = ['auto', 'zh', 'en']
function studioLanguage() {
  try {
    const value = readFileSync(join(dataHome(), 'studio-language'), 'utf8').trim()
    if (languages.includes(value)) return value
  } catch { /* No saved choice yet. */ }
  return 'auto'
}
function equal(actual, expected) {
  if (typeof actual !== 'string' || !expected || actual.length !== expected.length) return false
  const bytes = Buffer.from(actual)
  return bytes.length === expected.length && timingSafeEqual(bytes, Buffer.from(expected))
}
function send(res, code, data, mime) {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(mime ? data : JSON.stringify(data))
  res.writeHead(code, { 'Content-Type': mime || 'application/json;charset=utf-8', 'Content-Length': bytes.length })
  res.end(bytes)
}

const page = '<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1"><title>DrawAI</title>' +
  '<link rel="icon" href="/studio/icon.svg"><link rel="stylesheet" href="/studio/app.css">' +
  '<main id="studio"><div class="ds-loading">DrawAI…</div></main><script defer src="/studio/app.js"></script></html>'

export async function startStudio({ port = 0, projectId, idleTimeout = 0, ...options } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('无效端口')
  const studies = bundledStudies(options.studyRoot)
  const sample = studies.find((v) => v.key === 'radio')
  const local = createLocalEditor(options)
  const files = new Map([
    ['/studio/app.js', ['app.js', 'text/javascript;charset=utf-8']],
    ['/studio/app.css', ['app.css', 'text/css;charset=utf-8']],
    ['/studio/icon.svg', ['icon.svg', 'image/svg+xml']],
    ['/studio/editor.js', ['../client.js', 'text/javascript;charset=utf-8']],
  ])
  const cookieName = 'drawai_' + randomBytes(12).toString('hex')
  const session = token()
  let launch = token(), opened = false, lastSeen = Date.now(), origin, stop, closing, idle
  const started = Date.now()
  const closed = new Promise((resolve) => { stop = resolve })
  function info() {
    let catalog
    try { catalog = inspectLibraries({ directory: options.projectLibrary }) } catch (error) { catalog = { reason: error.message } }
    return { sessionId: local.sessionId, readOnly: local.readOnly, workspace: local.cwd, home: dataHome(), language: studioLanguage(),
      library: catalog.directory, libraryError: catalog.reason, ffmpeg: ffmpegCacheDirectory(),
      sampleId: sample?.id, studies: studies.map(presentStudy), compatibleRuntime: videoRuntimeState().ready, projectId }
  }
  async function handle(req, res) {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const deny = () => send(res, 403, { ok: false, error: '请从 DrawAI 启动器打开本地工作台' })
    if ('http://' + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin) ||
      ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return deny()
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) return deny()
    const url = new URL(req.url, origin)
    if (url.origin !== origin) return deny()
    const path = url.pathname
    const get = req.method === 'GET'
    const post = req.method === 'POST'
    const cookie = (req.headers.cookie || '').split(/;\s*/).find((v) => v.startsWith(cookieName + '='))
    const authorized = opened && equal(cookie?.slice(cookieName.length + 1), session)
    if (get && path === '/') {
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data: blob:; frame-src 'self' blob:; worker-src 'self' blob:")
      return send(res, 200, page, 'text/html;charset=utf-8')
    }
    if (get && files.has(path) && path !== '/studio/editor.js') {
      const [file, type] = files.get(path)
      return send(res, 200, readFileSync(new URL(file, import.meta.url)), type)
    }
    if (post && path === '/studio/session') {
      if (!authorized) {
        if (opened || Date.now() - started > 120000 || !equal(req.headers['x-drawai-launch'], launch)) return deny()
        launch = null
        opened = true
        res.setHeader('Set-Cookie', cookieName + '=' + session + '; Path=/; HttpOnly; SameSite=Strict')
      }
      lastSeen = Date.now()
      return send(res, 200, info())
    }
    if (!authorized) return deny()
    lastSeen = Date.now()
    if (post && path === '/studio/language') {
      const language = req.headers['x-drawai-language']
      if (local.readOnly || !languages.includes(language)) return deny()
      const home = dataHome()
      mkdirSync(home, { recursive: true })
      const file = join(home, 'studio-language')
      const temp = file + '.' + token()
      try {
        writeFileSync(temp, language, { flag: 'wx' })
        renameSync(temp, file)
      } finally { rmSync(temp, { force: true }) }
      return send(res, 200, { ok: true })
    }
    if (get && path === '/studio/editor.js') return send(res, 200, readFileSync(new URL('../client.js', import.meta.url)), 'text/javascript;charset=utf-8')
    if (get && path.endsWith('.png')) {
      const poster = studies.find((v) => path === '/studio/' + v.key + '.png')
      if (poster) return send(res, 200, readFileSync(poster.poster), 'image/png')
    }
    if (post && path === '/studio/example') {
      const chosen = studies.find((v) => v.id === req.headers['x-drawai-study'])
      if (!chosen || local.readOnly) return deny()
      const result = await openStudy({ key: chosen.key, root: options.studyRoot, projectLibrary: options.projectLibrary })
      return send(res, 200, result)
    }
    if (post && path === '/studio/health' && req.headers['x-drawai-diagnostics'] === '1') {
      return send(res, 200, await studioHealth({ projectLibrary: options.projectLibrary, allowProbe: !local.readOnly }))
    }
    if (post && path === '/studio/heartbeat') return send(res, 200, { ok: true })
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return deny()
    const route = local.routeFor(path)
    if (!route) return send(res, 404, { ok: false, error: '没有这个入口' })
    await route.handler(req, res)
  }

  const server = createServer((req, res) => handle(req, res).catch((error) => {
    if (!res.headersSent) send(res, 400, { ok: false, error: error.message })
    else res.destroy()
  }))
  server.on('close', () => {
    clearInterval(idle)
    local.close()
    stop()
  })
  function close() {
    if (!closing) {
      closing = true
      server.close()
      server.closeIdleConnections()
    }
    return closed
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  }).catch((error) => { local.close(); throw error })
  origin = 'http://127.0.0.1:' + server.address().port
  if (idleTimeout) {
    idle = setInterval(() => {
      if (Date.now() - lastSeen > (opened ? idleTimeout : 120000)) void close()
    }, 5000)
    idle.unref()
  }
  return { origin, url: origin + '/#' + launch, get opened() { return opened }, close, closed }
}
