// Probe only facilities already available on this machine. No downloads,
// project creation, connection grants or changes to an installed library.
import { browserExecutable } from '../motion/capture.js'
import { assetsState } from '../motion/asset-pack.js'
import { videoRuntimeState } from '../motion/video-runtime.js'
import { ensureFfmpeg, ffmpegState } from '../ffmpeg-manager.js'
import { dataHome } from '../drawai-paths.js'
import { inspectLibraries } from '../library-location.js'
import { radioStudy } from './study.js'

function inspect(fn) {
  try { return fn() }
  catch (error) { return { ready: false, reason: error.message } }
}
export async function studioHealth({ projectLibrary, allowProbe = true } = {}) {
  const browser = inspect(() => ({ ready: true, path: browserExecutable() }))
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
  return {
    platform: process.platform, arch: process.arch, node: process.version, home: dataHome(), library, browser,
    assets, ffmpeg, compatibility, sample: !!radioStudy(),
    capabilities: {
      editor: browser.ready, nativeExport: browser.ready && ffmpeg.ready, stock: assets.ready,
      reactScenes: !!compatibility.ready,
    },
  }
}
