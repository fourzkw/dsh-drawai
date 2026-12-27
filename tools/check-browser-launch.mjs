// Run with --edge on Windows to exercise the built plugin with the local video runtime.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { browserLaunchEnv, headlessBrowserOptions, needsBrowserIsolation } from '../lib/motion/headless-browser.js'

const marker = 'DetectorsAppHealth'
const keep = { Path: 'C:/bin', TEMP: 'C:/工程/tmp', TMP: 'C:/工程/tmp', ELECTRON_RUN_AS_NODE: '1', __COMPAT_LAYER_OTHER: 'keep' }
const base = Object.freeze({ ...keep, __COMPAT_LAYER: marker, __Compat_Layer: 'other' })
assert.deepEqual(browserLaunchEnv(base, 'win32'), keep)
assert.deepEqual(browserLaunchEnv(base, 'linux'), base)
assert.deepEqual(browserLaunchEnv(keep, 'win32'), keep)
assert.equal(headlessBrowserOptions('msedge.exe').chromeMode, 'chrome-for-testing')
assert.equal(headlessBrowserOptions().chromeMode, undefined)
process.env.__COMPAT_LAYER = marker
assert.equal(needsBrowserIsolation(), process.platform === 'win32')
assert.equal(browserLaunchEnv().__COMPAT_LAYER, process.platform === 'win32' ? undefined : marker)
assert.equal(process.env.__COMPAT_LAYER, marker)
console.log('PASS Windows browser environment, mixed-case keys, host isolation and headless mode')

if (process.argv.includes('--edge')) {
  assert.equal(process.platform, 'win32', '--edge requires Windows')
  const edge = [
    process.env.DRAWAI_CHROME_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].find((path) => path && /msedge\.exe$/i.test(path) && existsSync(path))
  assert.ok(edge, 'Set DRAWAI_CHROME_PATH to the installed msedge.exe')
  process.env.DRAWAI_CHROME_PATH = edge
  const { capturePage } = await import('../lib/motion/capture.js')
  const { captureMotionPage } = await import('../lib/motion-capture.js')
  const { collectPageAssets, gatherAssets } = await import('../lib/motion/collect.js')
  const { normalizeTimeline } = await import('../lib/motion/timeline-ops.js')
  const { writeTimeline } = await import('../lib/motion/project.js')
  const { renderProject } = await import('../lib/motion/render.js')
  const html = '<!doctype html><title>Edge test</title><body style="background:#183456;color:white">' +
    '<h1>DrawAI browser launch test</h1><nav><a href="/docs">Docs</a></nav>'
  const server = createServer((req, res) => {
    assert.equal(process.env.__COMPAT_LAYER, marker, '采集期间不能清空宿主的兼容层')
    res.setHeader('Content-Type', 'text/html')
    res.end(html)
  })
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync(resolve('.tmp', 'edge-compat-'))
  const checkPng = (path) => assert.equal(readFileSync(path).subarray(1, 4).toString(), 'PNG')
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + server.address().port + '/'
    const size = { width: 640, height: 360, scale: 1 }
    const image = await capturePage(dir, { html, ...size, wait: 300 })
    checkPng(join(dir, 'assets', image.file))
    const directory = join(dir, 'page')
    await assert.rejects(captureMotionPage({ url }, { directory, signal: AbortSignal.abort(new Error('已取消采集')) }), /已取消采集/)
    const signal = new AbortController().signal
    const page = await captureMotionPage({ url, ...size }, { directory, signal })
    checkPng(join(directory, page.files[0].filename))
    const collected = await collectPageAssets(dir, url, { width: 640 })
    assert.ok(collected.screenshot, JSON.stringify(collected.skipped))
    checkPng(join(dir, 'assets', collected.screenshot.file))
    const gathered = await gatherAssets(dir, { url, pages: 2, dryRun: true })
    assert.deepEqual(gathered.pages, [url, url + 'docs'])
    assert.equal(process.env.__COMPAT_LAYER, marker)
    console.log('PASS Edge page capture, layout, collect viewport and gather scan')

    const timeline = normalizeTimeline({
      version: 2, width: 320, height: 180, fps: 24, durationInFrames: 12, audioMix: { normalize: false },
      shots: [{ id: 'page', recipeId: 'image', file: image.file, sourceDurationFrames: 12 }],
      tracks: [{ id: 'main', role: 'main', clips: [{ id: 'clip', shotId: 'page', startFrame: 0, durationFrames: 12 }] }],
    })
    writeTimeline(dir, timeline)
    for (const backend of ['drawai', 'remotion']) {
      const preview = await renderProject(dir, { backend, operation: 'still', frames: [3] }).promise
      assert.equal(preview.browser.executable, edge)
      checkPng(join(dir, '.out', 'qa', preview.frames[0].filename))
      console.log('PASS Edge preview', backend, preview.browser.version)
    }
    const film = await renderProject(dir, { backend: 'remotion', operation: 'full' }).promise
    assert.equal(film.browser.executable, edge)
    assert.equal(readFileSync(film.output).subarray(4, 8).toString(), 'ftyp')
    assert.equal(process.env.__COMPAT_LAYER, marker)
    console.log('PASS Edge Remotion MP4 and unchanged host environment')
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
  }
}
