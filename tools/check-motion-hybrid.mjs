// Browser integration for the actual generated preview. No editing server,
// network media or user projects. Run with npm run test:motion-hybrid.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { decodePng } from '../src/raster.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { videoRuntimeRequire } from '../src/motion/video-runtime.js'
import { normalizeTimeline, workbenchPlanOf } from '../src/motion/timeline-ops.js'
import { ensureWorkbenchBundle } from '../src/motion/workbench.js'
import { renderProject } from '../src/motion/render.js'

const width = 320, height = 180, fps = 24
const clip = (shotId, startFrame, durationFrames, options) => ({ id: 'shot-' + shotId, shotId, startFrame, durationFrames, ...options })
const timeline = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames: 48,
  shots: ['red', 'blue', 'tsx', 'green'].map((id) => ({
    id, file: id === 'tsx' ? 'scene.tsx' : id === 'green' ? 'green.png' : id + '.mp4',
    sourceDurationFrames: 48, recipeId: id === 'tsx' ? 'scene' : id === 'green' ? 'image' : 'video',
  })),
  tracks: [
    { id: 'main', role: 'main', clips: [clip('red', 0, 24), clip('blue', 24, 24)] },
    { id: 'text', role: 'overlay', clips: [clip('tsx', 2, 44, { inOffset: 3 })] },
    { id: 'top', role: 'overlay', clips: [clip('green', 0, 48, { transform: { scale: 0.25, x: -40, y: -36 } })] },
  ],
  transitions: [{ id: 'fade', type: 'crossfade', fromClipId: 'shot-red', toClipId: 'shot-blue', durationFrames: 8 }],
  subtitles: [{ id: 'line', text: 'HELLO', startFrame: 4, endFrame: 34, style: { bottom: 8, fontSize: 14 },
    words: [{ text: 'HELLO', offsetFrames: 3, durationFrames: 6 }] }],
})
const plan = workbenchPlanOf(timeline)
const executable = [process.env.DRAWAI_CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((x) => x && existsSync(x))
if (!executable) throw new Error('需要本机 Chrome 或 Edge，可通过 DRAWAI_CHROME_PATH 指定')
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'hybrid-test-'))
const assets = join(dir, 'assets')
const files = new Map()
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  if (path === '/favicon.ico') { res.writeHead(204); res.end(); return }
  const item = files.get(path)
  if (!item) { res.writeHead(404); res.end(); return }
  const { data, type } = item
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
  const start = range ? +range[1] : 0, end = range?.[2] ? Math.min(+range[2], data.length - 1) : data.length - 1
  if (start > end) { res.writeHead(416); res.end(); return }
  res.writeHead(range ? 206 : 200, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
    ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + data.length } : {}) })
  res.end(data.subarray(start, end + 1))
})

let browser
async function setup() {
  mkdirSync(assets)
  for (const color of ['red', 'blue']) {
    // Exercise both untagged BT.601 and explicit BT.709. Video overlays in
    // Chromium can change colour on an effect or GPU/DOM switch.
    const tag = color === 'blue'
      ? ['-vf', 'scale=in_color_matrix=bt601:out_color_matrix=bt709,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709']
      : []
    await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=' + color + ':size=320x180:r=24:d=2',
      ...tag,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', 'assets/' + color + '.mp4'], { cwd: dir })
  }
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=lime:size=320x180', '-frames:v', '1', 'assets/green.png'], { cwd: dir })
  writeFileSync(join(dir, 'scene.tsx'), [
    "import React from 'react'",
    "import {useCurrentFrame} from 'remotion'",
    "export default function Scene() {",
    "  const frame = useCurrentFrame()",
    "  return <div data-local-frame={frame} style={{position:'absolute',left:30,top:20,width:150,height:80,background:frame%2?'yellow':'cyan'}}/>",
    "}",
  ].join('\n'))
  const bundle = await ensureWorkbenchBundle({ dir, timeline })
  files.set('/', { data: readFileSync(join(bundle.dir, 'player.html')), type: 'text/html' })
  for (const file of readdirSync(bundle.dir).filter((n) => n.endsWith('.js'))) {
    files.set('/' + file, { data: readFileSync(join(bundle.dir, file)), type: 'text/javascript' })
  }
  for (const file of readdirSync(assets)) {
    files.set('/media/' + file, { data: readFileSync(join(assets, file)), type: file.endsWith('.png') ? 'image/png' : 'video/mp4' })
  }
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  browser = await videoRuntimeRequire()('@remotion/renderer').openBrowser('chrome', headlessBrowserOptions(executable, { logLevel: 'error' }))
  const page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0,
    onBrowserLog: null, onLog: () => {} })
  await page.setViewport({ width, height, deviceScaleFactor: 1 })
  await page.goto({ url: 'http://127.0.0.1:' + server.address().port + '/', timeout: 15000 })
  await page.evaluate(({ plan, width, height, fps }) => {
    const state = window.test = { errors: [], backends: [], frame: 0, ready: false }
    window.addEventListener('error', (e) => state.errors.push(e.message))
    window.addEventListener('unhandledrejection', (e) => state.errors.push(String(e.reason)))
    window.remotion_staticBase = '/media'
    state.inputs = { backend: 'media', inputProps: { plan }, total: plan.durationFrames, width, height, fps, loop: false }
    window.__DRAWAI_WORKBENCH_PREVIEW__ = {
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
  return page
}

async function at(page, frame) {
  const status = await page.evaluate(async (target) => {
    const state = window.test
    const wait = () => new Promise((ok) => requestAnimationFrame(ok))
    const started = performance.now()
    while (!state.ready && !state.errors.length && performance.now() - started < 10000) await wait()
    state.runtime?.seekTo(target)
    while (!state.errors.length && performance.now() - started < 10000) {
      const local = document.querySelector('[data-local-frame]')?.dataset.localFrame
      if (document.querySelector('[data-drawai-frame]')?.dataset.drawaiFrame === String(target) &&
          (target < 2 || target >= 46 || Number(local) === target + 1)) break
      await wait()
    }
    await wait()
    await wait()
    return { backend: state.backends.at(-1), errors: state.errors, frame: state.runtime?.getCurrentFrame(),
      presented: document.querySelector('[data-drawai-frame]')?.dataset.drawaiFrame,
      surfaces: [...document.querySelectorAll('[data-drawai-surface]')].map((el) => el.dataset.drawaiSurface),
      caption: document.body.textContent.includes('HELLO'), highlight: document.querySelector('span')?.style.color,
      local: document.querySelector('[data-local-frame]')?.dataset.localFrame }
  }, frame)
  assert.deepEqual(status.errors, [])
  assert.equal(status.frame, frame)
  assert.equal(status.presented, String(frame), JSON.stringify(status))
  assert.equal(status.local, frame >= 2 && frame < 46 ? String(frame + 1) : undefined, JSON.stringify(status))
  assert.equal(status.caption, frame >= 4 && frame < 34)
  if (frame === 8) assert.ok(status.highlight, '逐字高亮未显示')
  const png = await page._client().send('Page.captureScreenshot', { format: 'png' })
  const bytes = Buffer.from(png.value.data, 'base64')
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) writeFileSync(join(dir, frame + '.png'), bytes)
  checkPicture(decodePng(bytes), frame, status)
  return status
}

function checkPicture(image, frame, status) {
  const check = (x, y, expected) => {
    const index = (y * image.width + x) * 4
    const actual = [...image.data.subarray(index, index + 3)]
    assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) < 15),
      JSON.stringify({ frame, x, y, actual, expected, status }))
  }
  check(120, 50, [0, 255, 0])
  if (frame >= 2 && frame < 46) check(55, 50, frame % 2 ? [0, 255, 255] : [255, 255, 0])
  const progress = Math.min(1, Math.max(0, (frame - 20) / 7))
  check(260, 45, [255 * (1 - progress), 0, 255 * progress])
}

try {
  const page = await setup()
  const mixed = await at(page, 8)
  assert.deepEqual(mixed.surfaces, ['webgl2', 'remotion', 'webgl2'])
  for (const frame of [26, 19, 24, 42, 22, 0, 47, 8]) await at(page, frame)
  console.log('PASS mixed video, isolated TSX source time, caption words, alpha, crossfade and reverse seeks')
  const playback = await page.evaluate(async () => {
    const s = window.test
    s.runtime.seekTo(18)
    s.runtime.play()
    const start = performance.now()
    while (s.frame < 30 && performance.now() - start < 4000) await new Promise(requestAnimationFrame)
    s.runtime.pause()
    return { errors: s.errors, frame: s.runtime.getCurrentFrame(), playing: s.runtime.isPlaying(), backends: s.backends }
  })
  assert.deepEqual(playback.errors, [])
  assert.equal(playback.playing, false)
  assert.ok(playback.frame >= 30 && !playback.backends.some((s) => s.startsWith('Remotion')), JSON.stringify(playback))
  console.log('PASS continuous play across the cut and pause')
  const edit = await page.evaluate(async () => {
    const s = window.test
    const input = structuredClone(s.inputs)
    const plan = input.inputProps.plan
    const green = plan.shots.find((row) => row.sourceId === 'green')
    green.appearance = { mask: 'circle', effect: 'grayscale', crop: [0, 0, 0, 10] }
    s.runtime.render(input, s.runtime.getCurrentFrame())
    s.runtime.seekTo(8)
    const start = performance.now()
    while (document.querySelector('[data-drawai-frame]')?.dataset.drawaiFrame !== '8' && performance.now() - start < 4000)
      await new Promise(requestAnimationFrame)
    return { surfaces: [...document.querySelectorAll('[data-drawai-surface]')].map((el) => el.dataset.drawaiSurface),
      errors: s.errors, filters: [...document.querySelectorAll('[style]')].map((el) => el.style.filter).filter(Boolean) }
  })
  assert.deepEqual(edit.errors, [])
  assert.deepEqual(edit.surfaces, ['webgl2', 'remotion', 'dom'])
  assert.ok(edit.filters.includes('grayscale(1)'))
  const masked = decodePng(Buffer.from((await page._client().send('Page.captureScreenshot', { format: 'png' })).value.data, 'base64'))
  const center = (50 * width + 120) * 4, corner = (35 * width + 84) * 4
  assert.ok(masked.data.subarray(center, center + 3).every((v) => Math.abs(v - 182) < 10))
  assert.deepEqual([...masked.data.subarray(corner, corner + 3)], [255, 255, 0])
  await page.evaluate(() => { const s = window.test; s.runtime.render(s.inputs, 8) })
  await at(page, 8)
  console.log('PASS live mask, crop, filter and removal only change the affected layer')
  await page.evaluate(() => {
    const canvas = document.querySelector('[data-drawai-surface=webgl2]')
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
  })
  const fallback = await at(page, 8)
  assert.match(fallback.backend, /^DOM/)
  assert.deepEqual(fallback.surfaces, ['dom', 'remotion', 'dom'])
  await at(page, 24)
  console.log('PASS lost GPU context keeps media, local scene time, subtitle and layer order')
  const switched = await page.evaluate(async () => {
    const s = window.test
    s.runtime.render({ ...s.inputs, backend: 'remotion' }, 24)
    const start = performance.now()
    while (s.runtime.getCurrentFrame() !== 24 && performance.now() - start < 4000) await new Promise(requestAnimationFrame)
    const status = { frame: s.runtime.getCurrentFrame(), label: s.backends.at(-1), old: !!document.querySelector('[data-drawai-frame]') }
    s.runtime.render(s.inputs, 24)
    return status
  })
  assert.deepEqual(switched, { frame: 24, label: 'Remotion', old: false })
  await at(page, 24)
  const cleaned = await page.evaluate(() => {
    const s = window.test
    s.runtime.dispose()
    s.runtime.dispose()
    return { count: document.querySelectorAll('[data-drawai-frame], video, canvas').length, errors: s.errors }
  })
  assert.deepEqual(cleaned, { count: 0, errors: [] })
  console.log('PASS backend switch preserves frame and unmount releases the old stage')
  await browser.close({ silent: true })
  browser = null
  const frames = [8, 21, 24, 26, 42]
  const job = renderProject(dir, { timeline, operation: 'still', frames })
  const result = await job.promise
  assert.deepEqual(result.frames.map((sample) => sample.frame), frames)
  for (const sample of result.frames) {
    const data = readFileSync(join(dir, '.out', 'qa', sample.filename))
    checkPicture(decodePng(data), sample.frame, 'renderStill')
  }
  console.log('PASS production frame capture agrees with both preview paths at five key frames')
} finally {
  await browser?.close({ silent: true })
  if (server.listening) { server.closeAllConnections(); server.close() }
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
