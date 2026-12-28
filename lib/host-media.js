/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync, rmSync, writeFileSync, appendFileSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join as joinPath, dirname as dirnamePath, basename as basenamePath } from 'node:path'
import { videoTraceOptions, exactVideoFrameKey } from './video-trace-reuse.js'
import { createPerformanceLog } from './performance-log.js'
import { ffmpegState } from './ffmpeg-manager.js'
import { withCanvasProjectLock } from './motion/canvas-project.js'
import { protectVersionClips } from './project-versions.js'
import {
  appendFrameSvgs, cleanupUnreferencedClips, clipDirFor, copyMediaBeside, ensureClipPack,
  findSourceFile, importSourceFile, mediaRootFor, packCanvasBundle, packSvgVideoZip, readFrameSvg,
  readManifest, unpackCanvasBundle, unpackSvgVideoZip, writeFrameSvg, writeManifest, writeStillPng,
} from './media.js'
import { sendJson, SAVE_PATH } from './host-http.js'

// Each host owns its own jobs. The caller has already checked the canvas path,
// session and project write grant before handing over an action.
export function createHostMedia({
  videoExports, videoTracePool, drawingTasks, motionTasks, audioService,
  resolveTarget, workspacePath, absoluteHint, checkCopySource, loadDoc, library,
}) {
  // 临时复刻包只由持有本次令牌的会话管理，取消不触及已有媒体。
  const videoTraceJobs = new Map()
  const videoUploadJobs = new Map()
  const videoReadTickets = new Map()

  const wakeVideoTrace = (job) => {
    const waiters = job.waiters || []
    job.waiters = []
    for (const wake of waiters) wake()
  }
  const waitVideoTraceTurn = (job, index) => new Promise((resolve, reject) => {
    const check = () => {
      if (job.cancelled || job.failure || videoTraceJobs.get(job.token) !== job) {
        reject(new Error(job.failure || '复刻任务已取消'))
        return true
      }
      try {
        if (readManifest(job.dir).frames.length === index) {
          resolve()
          return true
        }
      } catch (error) {
        reject(error)
        return true
      }
      return false
    }
    if (check()) return
    const wake = () => { if (check()) return; job.waiters.push(wake) }
    job.waiters.push(wake)
  })

  function dispose() {
    for (const job of videoTraceJobs.values()) {
      job.perf.finish('interrupted')
      job.cancelled = true
      wakeVideoTrace(job)
    }
    videoTraceJobs.clear(); videoUploadJobs.clear(); videoReadTickets.clear()
  }

  function handleUpload({ body, res, sessionId, drawioAbs, clip }) {
    if (body.action === 'media-upload-start') {
      const size = Number(body.size), w = Number(body.w), h = Number(body.h)
      if (!['mp4', 'webm', 'mov', 'mkv'].includes(body.extension) || !Number.isSafeInteger(size) || size <= 0 ||
          !Number.isInteger(w) || !Number.isInteger(h) || Math.min(w, h) <= 0 || Math.max(w, h) > 16384) throw new Error('无效视频文件：须为非空的 MP4/WebM/MOV/MKV')
      for (const [key, job] of videoUploadJobs) if (Date.now() - job.time > 3600000) videoUploadJobs.delete(key)
      if (videoUploadJobs.size >= 16) throw new Error('导入任务过多，请稍后重试')
      const token = randomUUID(), newClip = 'video-' + randomUUID()
      ensureClipPack(drawioAbs, newClip, { kind: 'raster', w, h })
      const dir = clipDirFor(drawioAbs, newClip), part = joinPath(dir, 'source.upload')
      writeFileSync(part, Buffer.alloc(0))
      videoUploadJobs.set(token, { sessionId, drawioAbs, clip: newClip, dir, part, source: 'source.' + body.extension, size, received: 0, time: Date.now(), finished: false })
      sendJson(res, 200, { ok: true, clip: newClip, token })
      return
    }
    if (body.action.indexOf('media-upload-') === 0) {
      const job = videoUploadJobs.get(body.token)
      if (!job || job.sessionId !== sessionId || job.drawioAbs !== drawioAbs || job.clip !== clip) throw new Error('视频导入任务已失效')
      job.time = Date.now()
      if (body.action === 'media-upload-discard') {
        rmSync(job.dir, { recursive: true, force: true }); videoUploadJobs.delete(body.token)
        sendJson(res, 200, { ok: true }); return
      }
      if (body.action === 'media-upload-chunk') {
        const bytes = Buffer.from(typeof body.base64 === 'string' ? body.base64 : '', 'base64')
        if (job.finished || body.offset !== job.received || bytes.length < 1 || bytes.length > 1024 * 1024 || job.received + bytes.length > job.size) throw new Error('视频分块位置或大小无效')
        appendFileSync(job.part, bytes); job.received += bytes.length
        sendJson(res, 200, { ok: true, received: job.received }); return
      }
      if (body.action === 'media-upload-finish') {
        if (job.received !== job.size) throw new Error('视频尚未上传完整')
        if (!job.finished) {
          renameSync(job.part, joinPath(job.dir, job.source))
          const manifest = readManifest(job.dir); manifest.source = job.source
          writeManifest(job.dir, manifest); job.finished = true
        }
        sendJson(res, 200, { ok: true, manifest: readManifest(job.dir) }); return
      }
      if (body.action === 'media-upload-release' && job.finished) {
        videoUploadJobs.delete(body.token); sendJson(res, 200, { ok: true }); return
      }
      throw new Error('未知视频导入操作')
    }
  }

  async function handleTrace({ body, res, sessionId, drawioAbs, clip }) {
    if (body.action === 'media-trace-start') {
      const fps = Number(body.fps), w = Number(body.w), h = Number(body.h), count = Number(body.count)
      const maxBytes = body.maxBytes === undefined ? 60000 : Number(body.maxBytes)
      if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(fps) || fps <= 0) throw new Error('无效帧数或帧率')
      if (!Number.isInteger(w) || !Number.isInteger(h) || Math.min(w, h) < 1 || Math.max(w, h) > 16384 || w * h > 16000000) throw new Error('单帧处理上限为 1600 万像素、长边 16384px')
      if (!Number.isInteger(maxBytes) || maxBytes < 2000 || maxBytes > 248000) throw new Error('无效细节预算')
      for (const [key, job] of videoTraceJobs) {
        // 过期仅释放令牌；网络中断时结果可能已被画布引用，不能擅自删文件。
        if (!job.inFlight && Date.now() - job.time > 3600000) { job.perf.finish('expired'); videoTraceJobs.delete(key) }
      }
      if (videoTraceJobs.size >= 16) throw new Error('复刻任务过多，请稍后重试')
      const token = randomUUID(), newClip = 'trace-' + randomUUID()
      let originalSource = null
      if (body.sourceClip !== undefined) {
        const sourceDir = clipDirFor(drawioAbs, body.sourceClip)
        originalSource = findSourceFile(sourceDir, readManifest(sourceDir))
        if (!originalSource) throw new Error('原视频文件缺失，无法保留音频')
        if (!Number.isFinite(Number(body.sourceOffset)) || Number(body.sourceOffset) < 0) throw new Error('无效音频起始时间')
      }
      const pack = ensureClipPack(drawioAbs, newClip, { kind: 'svg', fps, w, h })
      const tracePerf = createPerformanceLog(dirnamePath(drawioAbs), 'video-trace', { fps, width: w, height: h, count, maxBytes, poolSize: videoTracePool.size })
      const sourceDone = tracePerf.start('sourceSnapshot')
      if (originalSource) {
        try {
          importSourceFile(pack.dir, originalSource.abs)
          const manifest = readManifest(pack.dir)
          manifest.kind = 'svg'; manifest.sourceOffset = Number(body.sourceOffset)
          writeManifest(pack.dir, manifest)
          pack.manifest = readManifest(pack.dir)
        } catch (error) { tracePerf.finish('failed'); rmSync(pack.dir, { recursive: true, force: true }); throw error }
      }
      sourceDone()
      videoTraceJobs.set(token, {
        token, sessionId, drawioAbs, clip: newClip, dir: clipDirFor(drawioAbs, newClip),
        count, maxBytes, time: Date.now(), nextSubmit: 0, inFlight: 0, uploads: new Map(), waiters: [], cancelled: false,
        lastFrame: null, palette: null, paletteKey: null, paletteIndex: -1,
        perf: tracePerf,
      })
      sendJson(res, 200, { ok: true, token, clip: newClip, manifest: pack.manifest, poolSize: videoTracePool.size,
        performanceEnabled: videoTraceJobs.get(token).perf.enabled, performanceId: videoTraceJobs.get(token).perf.id })
      return
    }
    if (body.action.indexOf('media-trace-') === 0) {
      const job = videoTraceJobs.get(body.token)
      if (!job || job.sessionId !== sessionId || job.drawioAbs !== drawioAbs || job.clip !== clip) throw new Error('复刻任务已失效')
      job.time = Date.now()
      if (body.action === 'media-trace-heartbeat') {
        sendJson(res, 200, { ok: true }); return
      }
      if (body.action === 'media-trace-discard') {
        job.perf.merge('browser.', body.performance); job.perf.finish('cancelled')
        job.cancelled = true
        wakeVideoTrace(job)
        videoTracePool.cancelToken(body.token)
        rmSync(job.dir, { recursive: true, force: true })
        videoTraceJobs.delete(body.token)
        sendJson(res, 200, { ok: true })
        return
      }
      let manifest = readManifest(job.dir)
      if (body.action === 'media-trace-frame-chunk') {
        const uploadDone = job.perf.start('frameChunkDecodeAndWrite')
        const index = Number(body.index)
        if (!Number.isInteger(index) || index !== job.nextSubmit || index >= job.count) throw new Error('帧分块位置无效')
        const upload = job.uploads.get(index) || { received: 0 }
        if (body.offset !== upload.received) throw new Error('帧分块位置无效')
        const bytes = Buffer.from(typeof body.base64 === 'string' ? body.base64 : '', 'base64')
        if (!bytes.length || bytes.length > 1024 * 1024 || upload.received + bytes.length > 68 * 1024 * 1024) throw new Error('帧分块大小无效')
        const part = joinPath(job.dir, 'frame.' + index + '.upload')
        if (body.offset === 0) writeFileSync(part, bytes)
        else appendFileSync(part, bytes)
        job.uploads.set(index, { received: upload.received + bytes.length })
        uploadDone(); job.perf.peak('frameUploadBytes', upload.received + bytes.length)
        sendJson(res, 200, { ok: true, received: upload.received + bytes.length })
        return
      }
      if (body.action === 'media-trace-frame') {
        const index = Number(body.index)
        if (job.cancelled || job.failure || !Number.isInteger(index) || index !== job.nextSubmit || index >= job.count) throw new Error(job.failure || '帧序号不连续或任务已取消')
        job.nextSubmit += 1
        job.inFlight += 1
        const part = joinPath(job.dir, 'frame.' + index + '.upload')
        let resolveFrame, rejectFrame, resolveKey, rejectKey
        const previous = job.lastFrame
        const promise = new Promise((resolve, reject) => { resolveFrame = resolve; rejectFrame = reject })
        const keyReady = new Promise((resolve, reject) => { resolveKey = resolve; rejectKey = reject })
        // Reserve in submission order, before asynchronous upload-file reads.
        // Metadata can finish out of order without making frame 0 await frame 1.
        promise.catch(() => {}); keyReady.catch(() => {})
        job.lastFrame = { keyReady, promise }
        try {
          const readDone = job.perf.start('frameReadAndBase64Decode')
          const png = typeof body.pngBase64 === 'string' ? Buffer.from(body.pngBase64, 'base64') : await readFile(part)
          readDone(); job.perf.count('uploadedPngBytes', png.length)
          if (job.cancelled || videoTraceJobs.get(body.token) !== job) throw new Error('复刻任务已取消')
          if (png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
              png.readUInt32BE(16) !== manifest.width || png.readUInt32BE(20) !== manifest.height) throw new Error('PNG 帧尺寸与任务不一致')
          const traceOptions = videoTraceOptions(body, manifest, job.maxBytes)
          const optionsKey = JSON.stringify(traceOptions)
          const keyDone = job.perf.start('exactFrameHash')
          const key = exactVideoFrameKey(png, optionsKey)
          keyDone()
          resolveKey(key)
          const reuse = previous && await previous.keyReady === key
          let result
          if (reuse) {
            const reuseDone = job.perf.start('reuseWait')
            const cached = await previous.promise
            reuseDone()
            result = { svg: cached.svg, detailReduced: cached.detailReduced, work: cached.work, reused: true, paletteShared: false }
          } else {
            traceOptions.profile = job.perf.enabled
            // Age is measured from actual palette generation, never the previous
            // frame. Shared palettes cannot reset the clock or roll back a new one.
            const maxPaletteAge = Math.max(1, Math.min(120, Math.round(manifest.fps * 2)))
            if (job.palette && job.paletteKey === optionsKey && index - job.paletteIndex < maxPaletteAge) traceOptions.paletteOverride = job.palette
            result = await videoTracePool.run(png, traceOptions, { token: body.token })
            job.perf.add('workerQueueWait', result.queueWaitMs)
            job.perf.add('workerRoundTrip', result.workerRoundTripMs)
            job.perf.merge('worker.', result.performance)
          }
          const turnDone = job.perf.start('orderedCommitWait')
          await waitVideoTraceTurn(job, index)
          turnDone()
          if (job.cancelled || job.failure || videoTraceJobs.get(body.token) !== job) throw new Error(job.failure || '复刻任务已取消')
          const writeDone = job.perf.start('svgWrite')
          manifest = writeFrameSvg(job.dir, readManifest(job.dir), index, result.svg)
          writeDone()
          job.perf.count('frames'); job.perf.count('reusedFrames', result.reused ? 1 : 0)
          job.perf.count('paletteSharedFrames', result.paletteShared === true ? 1 : 0)
          job.perf.count('paletteRefreshFrames', !result.reused && !result.paletteShared ? 1 : 0)
          job.perf.count('paletteRejectedFrames', result.paletteReuseReason?.endsWith('-mismatch') ? 1 : 0)
          job.perf.count('svgBytes', Buffer.byteLength(result.svg)); job.perf.peak('inFlightFrames', job.inFlight)
          job.profileOptions = { level: traceOptions.level, preset: traceOptions.preset, colors: traceOptions.colors, removeBg: traceOptions.removeBg }
          if (!result.reused && !result.paletteShared) {
            job.palette = Array.isArray(result.palette) && result.palette.length >= 2 ? result.palette : null
            job.paletteKey = optionsKey; job.paletteIndex = index
          }
          job.uploads.delete(index)
          rmSync(part, { force: true })
          resolveFrame(result)
          wakeVideoTrace(job)
          sendJson(res, 200, {
            ok: true, svg: result.svg, count: manifest.frames.length, detailReduced: result.detailReduced, work: result.work,
            reused: result.reused === true, paletteShared: result.paletteShared === true,
            paletteReuseReason: result.reused ? 'exact-frame' : result.paletteReuseReason,
          })
        } catch (error) {
          job.failure = job.failure || String(error.message || error)
          rejectKey(error)
          rejectFrame?.(error)
          videoTracePool.cancelToken(body.token)
          wakeVideoTrace(job)
          job.perf.finish('failed', job.profileOptions); throw error
        } finally {
          job.inFlight = Math.max(0, job.inFlight - 1)
        }
        return
      }
      if (body.action === 'media-trace-finish' || body.action === 'media-trace-release') {
        if (manifest.frames.length !== job.count) throw new Error('复刻帧尚未全部完成')
        if (body.action === 'media-trace-finish') {
          job.perf.merge('browser.', body.performance); job.perf.finish('done', job.profileOptions)
        }
        if (body.action === 'media-trace-release') { job.perf.finish('done', job.profileOptions); videoTraceJobs.delete(body.token) }
        sendJson(res, 200, { ok: true, manifest })
        return
      }
      throw new Error('未知复刻操作')
    }
  }

  async function handle(request) {
    const { body, res, sessionId, drawioAbs, clip, managed, mediaRoot } = request
    if (body.action.startsWith('media-upload-')) return handleUpload(request)
    if (body.action.startsWith('media-trace-')) return handleTrace(request)
    if (body.action === 'media-ffmpeg-status') {
      sendJson(res, 200, { ok: true, ...ffmpegState() }); return
    }
    if (body.action.startsWith('media-video-export-')) {
      const scope = { sessionId, drawioAbs, clip }
      let result
      switch (body.action) {
        case 'media-video-export-start': result = await videoExports.start(scope, body.format); break
        case 'media-video-export-list': result = { jobs: videoExports.list(scope) }; break
        case 'media-video-export-finish': result = videoExports.finish(scope, body.token); break
        case 'media-video-export-status': result = videoExports.status(scope, body.token); break
        case 'media-video-export-read': result = videoExports.read(scope, body.token, body.offset); break
        case 'media-video-export-discard': result = await videoExports.discard(scope, body.token, body.performance); break
        default: throw new Error('未知视频导出操作')
      }
      sendJson(res, 200, { ...result, ok: true }); return
    }
    if (body.action === 'media-ensure') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const pack = ensureClipPack(drawioAbs, clip, {
        kind: body.kind === 'raster' ? 'raster' : 'svg',
        fps: Number(body.fps),
        w: Number(body.w),
        h: Number(body.h),
      })
      sendJson(res, 200, { ok: true, clip: pack.clip, manifest: pack.manifest, mediaRoot: mediaRootFor(drawioAbs) })
      return
    }
    if (body.action === 'media-manifest') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const dir = clipDirFor(drawioAbs, clip)
      if (existsSync(dir) === false) {
        sendJson(res, 200, { ok: true, missing: true, manifest: null })
        return
      }
      const manifest = readManifest(dir)
      const source = findSourceFile(dir, manifest)
      sendJson(res, 200, {
        ok: true,
        missing: false,
        manifest: manifest,
        hasSource: source !== null,
        source: source !== null ? source.rel : null,
      })
      return
    }
    if (body.action === 'media-frame') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const dir = clipDirFor(drawioAbs, clip)
      const manifest = readManifest(dir)
      const index = Math.floor(Number(body.index))
      const svg = readFrameSvg(dir, manifest, index)
      sendJson(res, 200, { ok: true, index: index, svg: svg })
      return
    }
    if (body.action === 'media-write-frame') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const dir = clipDirFor(drawioAbs, clip)
      ensureClipPack(drawioAbs, clip, {})
      let manifest = readManifest(dir)
      if (Array.isArray(body.svgs)) {
        manifest = appendFrameSvgs(dir, manifest, body.svgs)
      } else if (typeof body.svg === 'string') {
        manifest = writeFrameSvg(dir, manifest, Number(body.index), body.svg)
      } else {
        sendJson(res, 400, { ok: false, error: 'svg or svgs required' })
        return
      }
      sendJson(res, 200, { ok: true, manifest: manifest })
      return
    }
    if (body.action === 'media-write-still') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const dir = clipDirFor(drawioAbs, clip)
      ensureClipPack(drawioAbs, clip, {})
      const index = Math.floor(Number(body.index))
      const b64 = typeof body.pngBase64 === 'string' ? body.pngBase64 : ''
      if (b64.length === 0) {
        sendJson(res, 400, { ok: false, error: 'pngBase64 required' })
        return
      }
      const file = writeStillPng(dir, index, Buffer.from(b64, 'base64'))
      sendJson(res, 200, { ok: true, file: file, index: index })
      return
    }
    if (body.action === 'media-import-source') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const file = typeof body.file === 'string' ? body.file : ''
      if (file.length === 0) {
        sendJson(res, 400, { ok: false, error: 'file required' })
        return
      }
      const srcTarget = await resolveTarget(file, sessionId)
      const srcAbs = workspacePath({ sessionId }, absoluteHint(srcTarget, file))
      const dir = clipDirFor(drawioAbs, clip)
      ensureClipPack(drawioAbs, clip, { kind: 'raster' })
      const imported = importSourceFile(dir, srcAbs)
      sendJson(res, 200, { ok: true, source: imported.rel, manifest: imported.manifest })
      return
    }
    if (body.action === 'media-source-url' || body.action === 'media-source-bytes') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const dir = clipDirFor(drawioAbs, clip)
      const manifest = readManifest(dir)
      const source = findSourceFile(dir, manifest)
      if (source === null) {
        sendJson(res, 404, { ok: false, error: 'no source video in clip' })
        return
      }
      const ext = source.rel.toLowerCase().split('.').pop()
      const mime =
        ext === 'mp4' ? 'video/mp4' : ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : 'application/octet-stream'
      if (body.action === 'media-source-url') {
        workspacePath({ sessionId, drawioAbs }, source.abs)
        for (const [key, ticket] of videoReadTickets) if (Date.now() - ticket.time > 3600000) videoReadTickets.delete(key)
        const token = randomUUID() + randomUUID()
        videoReadTickets.set(token, { sessionId, drawioAbs, grant: managed, source: source.abs, mime, time: Date.now() })
        sendJson(res, 200, { ok: true, url: SAVE_PATH + '?video=' + token, mime })
      } else {
        // 兼容旧客户端；新客户端使用可分段读取的 URL，不再整片转 base64。
        const buf = await readFile(source.abs)
        sendJson(res, 200, { ok: true, rel: source.rel, mime, base64: buf.toString('base64') })
      }
      return
    }
    if (body.action === 'media-pack-bundle') {
      const zip = packCanvasBundle(drawioAbs)
      const outName =
        typeof body.out === 'string' && body.out.length > 0
          ? body.out
          : basenamePath(drawioAbs).replace(/\.(?:drawio|drawai)$/i, '') + '.drawai.zip'
      const safe = String(outName).replace(/^[\\/]+/, '')
      if (safe.indexOf('..') >= 0) {
        sendJson(res, 400, { ok: false, error: 'invalid out path' })
        return
      }
      const abs = joinPath(mediaRoot, safe)
      await mkdir(dirnamePath(abs), { recursive: true })
      await writeFile(abs, zip)
      sendJson(res, 200, { ok: true, path: safe.replace(/\\/g, '/'), bytes: zip.length })
      return
    }
    if (body.action === 'media-unpack-bundle') {
      const file = typeof body.file === 'string' ? body.file : ''
      if (file.length === 0) {
        sendJson(res, 400, { ok: false, error: 'file required' })
        return
      }
      const zipTarget = await resolveTarget(file, sessionId)
      const zipAbs = workspacePath({ sessionId }, absoluteHint(zipTarget, file))
      const buf = await readFile(zipAbs)
      const stem = typeof body.stem === 'string' && body.stem.length > 0 ? body.stem : undefined
      const destDir = managed ? mediaRoot : dirnamePath(drawioAbs)
      const result = unpackCanvasBundle(buf, destDir, stem)
      sendJson(res, 200, { ok: true, path: result.path })
      return
    }
    if (body.action === 'media-pack-svgvideo') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const zip = packSvgVideoZip(clipDirFor(drawioAbs, clip))
      const outName =
        typeof body.out === 'string' && body.out.length > 0
          ? body.out
          : basenamePath(drawioAbs).replace(/\.(?:drawio|drawai)$/i, '') + '-' + clip + '.svgvideo.zip'
      const safe = String(outName).replace(/^[\\/]+/, '')
      if (safe.indexOf('..') >= 0) {
        sendJson(res, 400, { ok: false, error: 'invalid out path' })
        return
      }
      const abs = joinPath(mediaRoot, safe)
      await mkdir(dirnamePath(abs), { recursive: true })
      await writeFile(abs, zip)
      sendJson(res, 200, { ok: true, path: safe.replace(/\\/g, '/'), bytes: zip.length })
      return
    }
    if (body.action === 'media-unpack-svgvideo') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const file = typeof body.file === 'string' ? body.file : ''
      if (file.length === 0) {
        sendJson(res, 400, { ok: false, error: 'file required' })
        return
      }
      const zipTarget = await resolveTarget(file, sessionId)
      const buf = await readFile(workspacePath({ sessionId }, absoluteHint(zipTarget, file)))
      ensureClipPack(drawioAbs, clip, { kind: 'svg' })
      const manifest = unpackSvgVideoZip(buf, clipDirFor(drawioAbs, clip))
      sendJson(res, 200, { ok: true, manifest: manifest })
      return
    }
    if (body.action === 'media-copy-beside') {
      const from = typeof body.fromPath === 'string' ? body.fromPath : ''
      if (from.length === 0) {
        sendJson(res, 400, { ok: false, error: 'fromPath required' })
        return
      }
      const fromTarget = await resolveTarget(from, sessionId)
      if (!await checkCopySource(sessionId, mediaRoot, fromTarget)) throw new Error('画布路径超出工作区')
      const result = copyMediaBeside(absoluteHint(fromTarget, from), drawioAbs)
      sendJson(res, 200, { ok: true, copied: result.copied, from: result.from, to: result.to })
      return
    }
    if (body.action === 'media-cleanup') {
      const clean = async () => {
        const current = await loadDoc(drawioAbs, sessionId, 0)
        const nodes = [...(body.doc?.nodes || [])]
        for (let page = 0; page < current.pageNames.length; page++) {
          const parsed = page === 0 ? current : await loadDoc(drawioAbs, sessionId, page)
          nodes.push(...parsed.doc.nodes)
        }
        const leases = new Set([...drawingTasks.leases(drawioAbs, { workspaceRoot: managed?.root || mediaRoot }),
          ...videoExports.leases(drawioAbs), ...motionTasks.leases({ sessionId, drawioAbs })])
        for (const job of videoTraceJobs.values()) if (job.drawioAbs === drawioAbs) leases.add(job.clip)
        for (const clip of audioService.leases({ drawioAbs })) leases.add(clip)
        if (managed) {
          await protectVersionClips(managed, leases)
          library.validate(managed, true)
        }
        return cleanupUnreferencedClips(drawioAbs, { nodes }, leases)
      }
      const removed = managed ? await withCanvasProjectLock({ key: managed.motion, lease: managed.root,
        verify: () => library.validate(managed, true) }, clean) : await clean()
      sendJson(res, 200, { ok: true, removed: removed })
      return
    }
    if (body.action === 'media-export-source') {
      if (clip === null) {
        sendJson(res, 400, { ok: false, error: 'clip is required' })
        return
      }
      const dir = clipDirFor(drawioAbs, clip)
      const manifest = readManifest(dir)
      const source = body.variant && body.variant !== 'full' ? (()=>{const name={picture:'picture.mp4',noBgm:'no-bgm.mp4'}[body.variant];if(!name||!existsSync(joinPath(dir,name)))throw new Error('此版本不存在');return {rel:name,abs:joinPath(dir,name)}})() : findSourceFile(dir, manifest)
      if (source === null) {
        sendJson(res, 404, { ok: false, error: 'no source video' })
        return
      }
      const outName =
        typeof body.out === 'string' && body.out.length > 0
          ? body.out
          : basenamePath(drawioAbs).replace(/\.(?:drawio|drawai)$/i, '') + '-' + clip + '-' + source.rel
      const safe = String(outName).replace(/^[\\/]+/, '')
      if (safe.indexOf('..') >= 0) {
        sendJson(res, 400, { ok: false, error: 'invalid out path' })
        return
      }
      const abs = joinPath(mediaRoot, safe)
      await mkdir(dirnamePath(abs), { recursive: true })
      await writeFile(abs, await readFile(source.abs))
      sendJson(res, 200, { ok: true, path: safe.replace(/\\/g, '/') })
      return
    }
    sendJson(res, 400, { ok: false, error: 'unknown media action: ' + body.action })
  }

  return { handle, dispose, videoReadTickets }
}
