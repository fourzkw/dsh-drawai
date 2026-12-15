// Serve a disposable test fixture to the actual bundled workbench player.
// The caller owns the fixture and should close the helper in a finally block.
import { createServer } from 'node:http'
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { videoRuntimeRequire } from '../src/motion/video-runtime.js'
import { ensureWorkbenchBundle, ensureWorkbenchEditor, workbenchBundleDir } from '../src/motion/workbench.js'
import { withScenePack } from '../src/motion/scene-pack.js'
import { workbenchPlanOf } from '../src/motion/timeline-ops.js'
import { previewVideoDirectory } from '../src/motion/preview-media.js'

const executable = [process.env.DRAWAI_CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((x) => x && existsSync(x))
if (!executable) throw new Error('需要本机 Chrome 或 Edge，可通过 DRAWAI_CHROME_PATH 指定')

function previewServer(files, onRequest) {
  return createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (onRequest && path === '/drawai/workbench/api' && req.method === 'POST') {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (chunk) => { body += chunk })
      req.on('end', async () => {
        try {
          const result = await onRequest(JSON.parse(body))
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: error.message }))
        }
      })
      return
    }
    if (path === '/favicon.ico') { res.writeHead(204); res.end(); return }
    const item = files.get(path)
    if (!item) { res.writeHead(404); res.end(); return }
    const { data, type, file } = item
    const size = file ? statSync(file).size : data.length
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
    const start = range ? +range[1] : 0, end = range?.[2] ? Math.min(+range[2], size - 1) : size - 1
    if (start > end) { res.writeHead(416); res.end(); return }
    res.writeHead(range ? 206 : 200, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
      ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size } : {}) })
    if (file) {
      const stream = createReadStream(file, { start, end })
      res.on('close', () => stream.destroy())
      stream.on('error', () => res.destroy())
      stream.pipe(res)
      return
    }
    res.end(data.subarray(start, end + 1))
  })
}

export async function openMotionPreview(dir, timeline, { editor, fontFaces = [], scenePack, nativeOnly = editor?.boot?.nativeOnly, beforeLoad } = {}) {
  const assets = join(dir, 'assets')
  const plan = withScenePack(workbenchPlanOf(timeline, fontFaces), scenePack)
  const { width, height, fps } = plan
  const files = new Map()
  const server = previewServer(files, editor?.request)
  let browser
  async function close() {
    const current = browser
    browser = null
    try { await current?.close({ silent: true }) }
    finally { if (server.listening) { server.closeAllConnections(); server.close() } }
  }
  try {
    const bundle = await ensureWorkbenchBundle({ dir, timeline, nativeOnly })
    files.set('/', { data: readFileSync(join(bundle.dir, 'player.html')), type: 'text/html' })
    files.set('/player.html', files.get('/'))
    for (const file of readdirSync(bundle.dir).filter((n) => n.endsWith('.js'))) {
      files.set('/' + file, { data: readFileSync(join(bundle.dir, file)), type: 'text/javascript' })
    }
    const types = { '.webm': 'video/webm', '.mp4': 'video/mp4', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg' }
    types['.svg'] = 'image/svg+xml'
    Object.assign(types, { '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif' })
    for (const file of readdirSync(assets)) {
      const type = types[extname(file)]
      if (type) {
        const path = join(assets, file)
        // Open only the ranges requested during playback. The long
        // source-switch test spans 100 independent videos.
        const body = type.startsWith('video/') ? { file: path } : { data: readFileSync(path) }
        files.set('/media/' + encodeURIComponent(file), { ...body, type })
      }
    }
    for (const face of fontFaces) {
      const entry = { data: readFileSync(join(assets, 'fonts', face.file)), type: 'font/ttf' }
      files.set('/media/fonts/' + encodeURIComponent(face.file), entry)
      files.set('/media/fonts%2F' + encodeURIComponent(face.file), entry)
    }
    if (existsSync(previewVideoDirectory(dir))) {
      for (const name of readdirSync(previewVideoDirectory(dir)).filter((file) => file.endsWith('.mp4'))) {
        const file = join(previewVideoDirectory(dir), name)
        // Large fixtures should exercise range requests without retaining
        // an hour of media in the Node test process.
        const content = statSync(file).size > 16 * 1024 * 1024 ? { file } : { data: readFileSync(file) }
        files.set('/media/__preview/videos/' + encodeURIComponent(name), { ...content, type: 'video/mp4' })
      }
    }
    if (editor) {
      const { version } = await ensureWorkbenchEditor({ dir })
      const folder = workbenchBundleDir(dir, 'editor', version)
      for (const file of readdirSync(folder).filter((name) => name.endsWith('.js')))
        files.set('/editor/' + file, { data: readFileSync(join(folder, file)), type: 'text/javascript' })
      const boot = { project: { name: 'DrawAI 测试工程' }, sources: timeline.shots, timeline, fontFaces, token: 'test', mediaBase: '/media/',
        previewMediaBase: '/media/', bundleKey: bundle.key, bundleVersion: bundle.version, bundleUrl: '/bundle.js', ...editor.boot }
      const html = '<!doctype html><meta charset="UTF-8"><div id="root"></div><script>window.errors=[];' +
        'window.onerror=(e)=>errors.push(String(e));window.onunhandledrejection=(e)=>errors.push(String(e.reason));' +
        'window.__DRAWAI_WORKBENCH__=' + JSON.stringify(boot).replaceAll('<', '\\u003c') + '</script><script src="/editor/bundle.js"></script>'
      files.set('/', { data: Buffer.from(html), type: 'text/html' })
    }
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
    // The test driver may come from devDependencies. The browser payload
    // and the project under test must work with no installed video runtime.
    const driver = nativeOnly ? await import('@remotion/renderer') : videoRuntimeRequire()('@remotion/renderer')
    browser = await driver.openBrowser('chrome', headlessBrowserOptions(executable, { logLevel: 'error' }))
    const page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0,
      onBrowserLog: null, onLog: () => {} })
    await page.setViewport({ width: editor ? 1360 : width, height: editor ? 846 : height, deviceScaleFactor: 1 })
    await page.goto({ url: 'http://127.0.0.1:' + server.address().port + '/', timeout: 15000 })
    if (editor) return { page, close }
    if (beforeLoad) await page.evaluate(beforeLoad)
    await page.evaluate(({ plan, width, height, fps }) => {
      const state = window.test = { errors: [], backends: [], frame: 0, ready: false }
      window.addEventListener('error', (e) => state.errors.push(e.message))
      window.addEventListener('unhandledrejection', (e) => state.errors.push(String(e.reason)))
      window.remotion_staticBase = '/media'
      state.inputs = { backend: 'media', inputProps: { plan }, total: plan.durationFrames, width, height, fps, loop: false }
      window.__DRAWAI_WORKBENCH_PREVIEW__ = {
        assetBase: '/media',
        connect(runtime) { state.runtime = runtime; runtime.render(state.inputs, 0) },
        backend(value) { state.backends.push(value) },
        frame(n) { state.frame = n },
        playing(flag) { state.playing = flag },
        error(e) { state.errors.push(String(e)) },
        ready() { state.ready = true },
      }
      const script = document.createElement('script')
      script.src = '/bundle.js'
      document.body.appendChild(script)
    }, { plan, width, height, fps })
    return { page, close }
  } catch (error) {
    await close()
    throw error
  }
}

export async function capturePreview(page, frame) {
  await page.evaluate(async (target) => {
    const s = window.test
    const wait = async (complete) => {
      const start = performance.now()
      while (!complete() && !s.errors.length && performance.now() - start < 10000) await new Promise(requestAnimationFrame)
      if (!complete() || s.errors.length) throw Error('未呈现目标帧 ' + JSON.stringify({ target, errors: s.errors, backends: s.backends }))
    }
    await wait(() => s.ready)
    s.runtime.seekTo(target)
    await wait(() => document.querySelector('[data-drawai-frame]')?.dataset.drawaiFrame === String(target))
    await new Promise(requestAnimationFrame)
  }, frame)
  const image = await page._client().send('Page.captureScreenshot', { format: 'png' })
  return Buffer.from(image.value.data, 'base64')
}
