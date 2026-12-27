// Probe only facilities already available on this machine. No downloads,
// project creation, connection grants or changes to an installed library.
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openStage } from '../motion/export/chromium.js'
import { browserExecutable } from '../motion/capture.js'
import { assetsState } from '../motion/asset-pack.js'
import { videoRuntimeState } from '../motion/video-runtime.js'
import { ensureFfmpeg, ffmpegState } from '../ffmpeg-manager.js'
import { buildInfo, dataHome } from '../drawai-paths.js'
import { inspectLibraries } from '../library-location.js'
import { radioStudy } from './study.js'

function inspect(fn) {
  try { return fn() }
  catch (error) { return { ready: false, reason: error.message } }
}
// A path alone cannot distinguish a Chromium binary from a launcher that
// immediately exits. Exercise the same pipe, frame clock and PNG path used
// by exports. This document is built in memory and reads no user project.
async function inspectBrowser(allowProbe) {
  const state = inspect(() => ({ ready: true, path: browserExecutable() }))
  if (!allowProbe || !state.ready) return { ...state, verified: false }
  let cwd, stage
  const started = Date.now()
  try {
    cwd = await mkdtemp(join(tmpdir(), 'drawai-probe-'))
    const source = '<html><body><script>window.drawFrame = (i) => {' +
      'document.body.style.background = i ? "#da6725" : "#0c5677"; return i }</script></body></html>'
    stage = await openStage('data:text/html,' + encodeURIComponent(source), { width: 160, height: 90, durationFrames: 2 },
      { cwd, signal: AbortSignal.timeout(30000) })
    const first = await stage.capture(0)
    const last = await stage.capture(1)
    if (first.bytes.equals(last.bytes)) throw new Error('两张检测帧内容相同')
    return { ...state, path: stage.browser.executable, verified: true, version: stage.browser.version,
      frameCount: 2, elapsedMs: Date.now() - started, failed: stage.browser.failed }
  } catch (error) {
    if (!cwd) return { ...state, ready: false, verified: false, code: error.code || 'TEMP',
      reason: '无法创建合成检测临时目录 ' + tmpdir() + '（' + (error.code || error.message) +
        '）。请检查 TEMP 和 TMP 的写入权限及磁盘空间。使用便携包时请完整解压到用户程序目录。' }
    const detail = error.name === 'TimeoutError' ? '等待无头浏览器超时' : error.message
    const hint = detail.includes('DRAWAI_CHROME_PATH') ? '' : '请确认 Chrome 或 Edge 能在本机运行，或设置 DRAWAI_CHROME_PATH 指向可用的浏览器。'
    return { ...state, ready: false, verified: false, code: error.code, failed: error.attempts,
      reason: '合成帧检查未通过。' + detail.replace(/。*$/, '') + '。' + hint }
  } finally {
    await stage?.close().catch(() => {})
    if (cwd) await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
  }
}

export async function studioHealth({ projectLibrary, allowProbe = true } = {}) {
  const probe = inspectBrowser(allowProbe)
  const library = inspect(() => {
    const info = inspectLibraries({ directory: projectLibrary })
    return { ready: !info.reason, directory: info.directory, pinned: info.pinned, reason: info.reason }
  })
  const assets = inspect(assetsState)
  const compatibility = inspect(videoRuntimeState)
  let ffmpeg
  try {
    if (allowProbe) await ensureFfmpeg({ allowDownload: false, allowDevelopment: false })
    const { source, version, path, status, error } = ffmpegState()
    ffmpeg = { ready: status === 'ready', status, source, version, path, reason: error }
  } catch (error) {
    ffmpeg = { ready: false, reason: error.message }
  }
  const browser = await probe
  return {
    build: buildInfo, platform: process.platform, arch: process.arch, node: process.version, home: dataHome(), library, browser,
    assets, ffmpeg, compatibility, sample: !!radioStudy(),
    capabilities: {
      editor: browser.ready, nativeExport: browser.verified && ffmpeg.ready, stock: assets.ready,
      reactScenes: !!compatibility.ready,
    },
  }
}
