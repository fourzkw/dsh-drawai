/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
import { ensureVideoRuntime, videoRuntimeRequire } from './motion/video-runtime.js'
import { existsSync, mkdtempSync, renameSync, rmSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, isAbsolute, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { prepareMotionProject } from './motion-project.js'
import { runFfmpeg } from './motion/ffmpeg.js'
import { BUNDLE_KEY_FILE, bundleCacheIsReusable, resetBundleDirectory } from './motion/bundle-cache.js'
import { headlessBrowserOptions } from './motion/headless-browser.js'
import { canReplayStill, serveStillSnapshot } from './motion/export/still-bundle.js'
import { resolveCodecOptions } from './motion/render-settings.js'
import { assertExportEncoder } from './motion/export/encoder-check.js'
import { outputFrameCount, videoOutput } from './motion/export/video-output.js'

let cancelled = false, running = false
const runtimeAbort = new AbortController()
let cancel = () => {}
// A terminal receipt also means Chromium has released this render's
// temporary files. This matters on Windows when the next job cleans up.
let completion
const send = (message) => {
  if (message.type === 'done' || message.type === 'error') completion = message
  else if (process.connected) process.send(message)
}
process.on('message', async (request) => {
  if (request.type === 'cancel') { cancelled = true; runtimeAbort.abort(new Error('已取消动效生成')); cancel(); return }
  if (running) return
  running = true
  let browser, snapshot, staging
  const outDir = request.bundleDir || join(dirname(request.output), 'bundle')
  const cacheFile = join(outDir, BUNDLE_KEY_FILE)
  try {
    const settings = request.render || {}
    const plan = request.composition
    // Remotion 自带的 FFmpeg 与宿主的编码能力可能不同。非默认交付走同一个终编码器。
    const finish = request.operation === 'full' && (settings.scale > 1 ||
      settings.width !== plan.width || settings.height !== plan.height || settings.fps !== plan.fps ||
      settings.codec === 'h265' || settings.codec === 'av1' || settings.pixelFormat.endsWith('10le'))
    if (finish) {
      staging = mkdtempSync(join(dirname(request.output), '.drawai-encode-'))
      await assertExportEncoder(settings, { cwd: staging, signal: runtimeAbort.signal })
    }
    const runtimeDirectory = await ensureVideoRuntime({signal:runtimeAbort.signal, onProgress:message => send({type:'progress', ...message, progress:0})})
    if (cancelled) throw new Error('已取消动效生成')
    const require = videoRuntimeRequire(runtimeDirectory)
    const { bundle } = require('@remotion/bundler')
    const { openBrowser, selectComposition, renderMedia, renderStill, makeCancelSignal } = require('@remotion/renderer')
    const cancellation = makeCancelSignal()
    const cancelSignal = cancellation.cancelSignal
    cancel = cancellation.cancel
    // 同一个工程连续预览/渲染时复用上次的 bundle：预览从 30 秒降到 3 秒，
    // 改一个场景文件只会让 key 变化一次。request.bundleKey 由调用方按源码计算。
    // Most scenes receive the timeline through inputProps. Only include
    // timeline.json in the compiled cache key if webpack actually read it.
    const timelinePath = request.projectDirectory && resolve(request.projectDirectory, 'timeline.json')
    const timelineKey = timelinePath && request.bundleKey && existsSync(timelinePath)
      ? request.bundleKey + ':' + createHash('sha256').update(readFileSync(timelinePath)).digest('hex') : null
    const matches = (key) => bundleCacheIsReusable({ bundleDir: outDir, key, reuse: request.reuseBundle })
    const reuse = matches(request.bundleKey) || !!timelineKey && matches(timelineKey)
    let serveUrl
    if (reuse) {
      serveUrl = outDir
      send({ type: 'progress', phase: 'bundling', progress: .1, message: '复用上次的打包结果' })
    } else {
      const project = prepareMotionProject(request.bundleComposition || request.composition, request.projectDirectory || join(dirname(request.output), 'project'), {preserveSources:request.preserveSources===true, runtimeDirectory})
      // 重建前先把上一批产物清掉：分块文件名是构建期 id，旧批次留在目录里既占地方，
      // 也容易被当成这一批的一部分（issue #46 类问题的取证环境要干净）。
      if (resetBundleDirectory(outDir)) send({ type: 'progress', phase: 'bundling', progress: 0, message: '已清理上一批打包产物，正在重新打包' })
      let compiledKey = request.bundleKey
      const webpackOverride = (config) => {
        const base = project.webpackOverride(config)
        if (!timelineKey) return base
        return { ...base, plugins: [...base.plugins, { apply(compiler) {
          compiler.hooks.done.tap('DrawAiTimelineDependency', ({ compilation }) => {
            if ([...compilation.fileDependencies].some((file) => relative(timelinePath, file) === '')) compiledKey = timelineKey
          })
        } }] }
      }
      // Reuse verified export bundles only. Generated project entrypoints can
      // otherwise accumulate many GiB in the shared webpack filesystem cache.
      serveUrl = await bundle({ ...project, webpackOverride, outDir, enableCaching: false, ignoreRegisterRootWarning: true,
        publicDir: request.publicDir, onProgress: (progress) => send({ type: 'progress', phase: 'bundling', progress: progress / 100 * .1 }) })
      const index = join(outDir, 'index.html')
      writeFileSync(index, readFileSync(index, 'utf8').replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="default-src \'self\' blob: data:; script-src \'self\' \'unsafe-inline\' \'unsafe-eval\'; style-src \'self\' \'unsafe-inline\'; connect-src \'self\'; img-src \'self\' blob: data:; media-src \'self\' blob:; frame-src \'none\'; object-src \'none\'">'))
      if (compiledKey) writeFileSync(cacheFile, compiledKey)
    }
    if (cancelled) throw new Error('已取消动效生成')
    // Use a configured browser, or a local browser before downloading Chromium.
    // 参数名必须是 puppeteerInstance：@remotion/renderer 4.x 只认这个名字，
    // 写成 browserInstance 会被静默忽略，然后它自己去下载 chrome-headless-shell（内网/无外网必炸）。
    // 同时把 browserExecutable 一并传下去：万一实例没用上，也还有本机浏览器可退回，不去联网。
    // 启动参数统一走 headlessBrowserOptions：用本机浏览器时必须是 --headless=new，
    // 老的 --headless=old 会在部分 Windows 机器上留下 Alt+Tab 里删不掉的「Remotion Bundle」窗口。
    const candidates = [
      request.browserExecutable, process.env.DRAWAI_CHROME_PATH,
      // Windows
      'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      // macOS（插件装在 Mac 上时，浏览器不在 PATH 里，也不在 Windows 的默认位置）
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      // Linux
      '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
    ]
    const browserExecutable = candidates.find((path) => path && existsSync(path))
    if (!browserExecutable) {
      // 没有本机浏览器时 Remotion 会去下载 chrome-headless-shell：内网/无外网会卡很久。
      // 先把这件事说出来，别让它看起来像"卡死"（issue #22）。
      send({ type: 'progress', phase: 'browser', progress: 0, message: '没找到本机 Chrome / Edge，正在下载内置浏览器；首次会慢一些' })
    }
    browser = await openBrowser('chrome', headlessBrowserOptions(browserExecutable, { logLevel: 'error' })).catch((error) => {
      const detail = error?.message || String(error)
      throw new Error(browserExecutable
        ? `打开本机浏览器失败（${browserExecutable}）：${detail}`
        : `未找到本机 Chrome / Edge，下载 chrome-headless-shell 也失败：${detail}。请安装 Chrome，或用 DRAWAI_CHROME_PATH 指定浏览器路径。`)
    })
    if (cancelled) throw new Error('已取消动效生成')
    // 报告人机器上到底是哪个浏览器在截图，光看日志看不出来：把路径与版本一起报出来（issue #46）。
    // HeadlessBrowser 没有 version()，版本要从 CDP 的 Browser.getVersion 取；拿不到再退回
    // 安装目录里的版本号目录（Chrome / Edge 都是 <Application>/<x.y.z.w>/ 这种排布）。
    const browserVersion = await (async () => {
      try {
        const product = (await browser.connection?.send?.('Browser.getVersion'))?.value?.product
        if (typeof product === 'string' && product) return product
      } catch {}
      if (!browserExecutable) return ''
      try {
        return readdirSync(dirname(browserExecutable)).find((name) => /^\d+\.\d+\.\d+\.\d+$/.test(name)) || ''
      } catch { return '' }
    })()
    const browserInfo = { executable: browserExecutable || null, version: browserVersion || null, downloaded: !browserExecutable }
    send({ type: 'progress', phase: 'browser', progress: .1, message: '浏览器 ' + (browserVersion || '版本未知')
      + (browserExecutable ? ' · ' + browserExecutable : ' · 内置 chrome-headless-shell（没找到本机 Chrome / Edge）') })
    const inputProps = { plan: request.composition, assets: request.assets }
    const replayable = canReplayStill(request)
    async function withBundle(render) {
      let truncated = false
      const onBrowserLog = ({ text }) => {
        if (text?.includes('net::ERR_CONTENT_LENGTH_MISMATCH')) truncated = true
      }
      try {
        return await render({ serveUrl: snapshot?.url || serveUrl, onBrowserLog })
      } catch (error) {
        if (cancelled || !truncated || !replayable || snapshot) throw error
        send({ type: 'progress', phase: 'reviewing', progress: .1, message: '本地资源传输中断，正在使用完整文件重试截帧' })
        try {
          snapshot = await serveStillSnapshot(outDir)
          if (cancelled) throw new Error('已取消动效生成')
          return await render({ serveUrl: snapshot.url })
        } catch (retryError) {
          if (cancelled) throw retryError
          throw new Error('本地截帧资源传输不完整（ERR_CONTENT_LENGTH_MISMATCH），重试失败：' + retryError.message + '。首次错误：' + error.message)
        }
      }
    }
    const composition = await withBundle((options) => selectComposition({
      ...options, id: 'DrawAiMotion', inputProps, puppeteerInstance: browser, browserExecutable,
    }))
    if(request.operation==='compile'){send({type:'done',compiled:true,browser:browserInfo});return}
    send({ type: 'progress', phase: 'reviewing', progress: .1 })
    const qaDirectory = request.qaDirectory || join(dirname(request.output), 'qa'); mkdirSync(qaDirectory, { recursive: true })
    const audioCues = Array.isArray(request.composition?.audio) ? request.composition.audio : []
    const qa = { status: 'render-checks-passed', visualReview: 'manual-required', audio: audioCues.length ? 'mixed:' + audioCues.length : 'silent', frames: [], warnings: [] }
    // 帧检报告里留一份「这次是哪个浏览器渲的」，回帖取证时不用再问一遍。
    qa.browser = browserInfo
    if(request.operation==='still'){
      const frames=[]
      for(const frame of request.frames){
        if(!Number.isInteger(frame)||frame<0||frame>=composition.durationInFrames)throw new Error('截图帧超出成片')
        const filename='agent-frame-'+frame+'.png'
        await withBundle((options) => renderStill({
          ...options, composition, inputProps, output: join(qaDirectory, filename), frame,
          puppeteerInstance: browser, browserExecutable, cancelSignal, logLevel: 'error',
        }))
        frames.push({frame,filename,sha256:createHash('sha256').update(readFileSync(join(qaDirectory,filename))).digest('hex')})
      }
      send({type:'done',frames,browser:browserInfo});return
    }
    const cache = request.operation === 'cache'
    const layer = cache || request.operation === 'layer'
    for (const shot of layer ? [] : request.composition.shots) {
      const hashes = []
      for (const fraction of (shot.motionCards?.length ? [0, .25, .5, .75, .98] : [.25, .7])) {
        const frame = shot.startFrame + Math.min(shot.durationFrames - 1, Math.floor(shot.durationFrames * fraction))
        const filename = shot.id + '-' + frame + '.png'
        await renderStill({ serveUrl, composition, inputProps, output: join(qaDirectory, filename), frame, puppeteerInstance: browser, browserExecutable, cancelSignal, logLevel: 'error', timeoutInMilliseconds: 30000 })
        const bytes = readFileSync(join(qaDirectory, filename))
        const hash = createHash('sha256').update(bytes).digest('hex'); hashes.push(hash)
        qa.frames.push({ shotId: shot.id, frame, filename, fraction, sha256: hash })
      }
      if (hashes[0] === hashes[1]) qa.warnings.push(shot.id + ': 两张采样帧相同，请检查主运动或停留段')
    }
    qa.render = settings
    if (!layer) writeFileSync(join(qaDirectory, 'report.json'), JSON.stringify(qa, null, 2))
    const scale = settings.rasterScale || settings.scale || 1
    const rawOutput = finish ? join(staging, 'source.mov') : request.output
    const startedAt = Date.now()
    let seenFrames = 0
    const totalFrames = request.frameRange
      ? request.frameRange[1] - request.frameRange[0] + 1
      : composition.durationInFrames
    const { codec, crf, preset } = resolveCodecOptions(settings)
    const encoding = cache ? { codec: 'h264', colorSpace: settings.colorSpace, pixelFormat: 'yuv420p', crf: 22, x264Preset: 'veryfast' } : layer
      ? request.transparent
        ? { codec: 'prores', proResProfile: '4444', imageFormat: 'png', pixelFormat: 'yuva444p10le', muted: !request.layerAudio }
        : { codec: 'h264', pixelFormat: 'yuv420p', crf: 16, muted: !request.layerAudio }
      : finish
        ? { codec: 'h264', crf: 1, x264Preset: 'veryfast', pixelFormat: 'yuv420p',
          colorSpace: 'bt709', audioCodec: 'pcm-16' }
        : { codec, crf, ...(preset && { x264Preset: preset }), pixelFormat: settings.pixelFormat,
          colorSpace: settings.colorSpace, audioBitrate: settings.audioBitrate }
    await renderMedia({ serveUrl, composition, inputProps, outputLocation: rawOutput,
      ...encoding,
      // Chromium sends full-range JPEG (BT.601). Declaring the input as BT.709
      // without conversion darkens greens. Limit this override to that filter.
      ...(encoding.colorSpace === 'bt709' && !encoding.imageFormat ? {
        imageFormat: 'jpeg',
        ffmpegOverride: ({ args }) => args.map((arg) => arg === 'zscale=matrix=709:matrixin=709:range=limited'
          ? 'zscale=matrix=709:matrixin=470bg:rangein=full:range=limited' : arg),
      } : {}),
      scale,
      concurrency: settings.concurrency || 2,
      ...(request.frameRange?{frameRange:request.frameRange}:{}),
      puppeteerInstance: browser, browserExecutable, cancelSignal, logLevel: 'error',
      onProgress: ({ progress, renderedFrames }) => {
        const done = Number(renderedFrames) || 0
        if (done > seenFrames) seenFrames = done
        const elapsed = (Date.now() - startedAt) / 1000
        const perFrame = seenFrames > 0 ? elapsed / seenFrames : null
        // 单帧耗时是「样本数该开多大」的唯一依据：没有它，超采样只能靠猜。
        send({ type: 'progress', phase: 'rendering', progress: .1 + progress * .85,
          frames: { done: seenFrames, total: totalFrames,
            perFrameSeconds: perFrame ? Math.round(perFrame * 1000) / 1000 : null,
            etaSeconds: perFrame ? Math.round(perFrame * Math.max(totalFrames - seenFrames, 0)) : null } })
      } })
    if (layer) { send({ type: 'done', frames: totalFrames, browser: browserInfo }); return }
    if (finish) {
      send({ type: 'progress', phase: 'encoding', progress: .96 })
      const video = videoOutput(composition, settings, totalFrames)
      const movie = join(staging, 'film.mp4')
      await runFfmpeg(['-i', rawOutput, '-map', '0:v:0', '-map', '0:a?',
        // Keep uncompressed audio until the final encode and drop trailing padding on the project clock.
        '-af', 'aresample=' + settings.sampleRate + ',atrim=end_sample=' + Math.round(totalFrames * settings.sampleRate / composition.fps),
        '-c:a', 'aac', '-b:a', settings.audioBitrate,
        '-vf', video.filter, ...video.args, '-movflags', '+faststart', movie],
        { cwd: staging, log: 'encode.log', signal: runtimeAbort.signal, timeoutMs: settings.timeoutMs })
      runtimeAbort.signal.throwIfAborted()
      renameSync(movie, request.output)
      if (settings.scale > 1) qa.supersample = { from: composition.width * scale + 'x' + composition.height * scale,
        to: settings.width + 'x' + settings.height }
      qa.colorTags = 'bt709（三标签齐全）'
    } else if (settings.colorSpace === 'bt709') {
      // Remotion 只写 colorspace，primaries/trc 留 unknown；要齐全只能再重编一次，
      // 而重编会让画质掉一代——所以 1× 下宁可把这件事说清楚，不偷偷多编一遍。
      qa.colorTags = '仅 colorspace=bt709（primaries/trc 为 unknown；母版级标签请设 render.scale=2）'
      qa.warnings.push('色彩标签只写了 colorspace：要 primaries/trc 齐全（严格 QC）请用 render.scale=2，那一趟重编码会一并补齐')
    }
    const posterShot = request.composition.shots.find((shot) => shot.referenceIds.length) || request.composition.shots[0]
    await renderStill({ serveUrl, composition, inputProps, output: request.poster,
      frame: posterShot.startFrame + Math.floor(posterShot.durationFrames / 2), puppeteerInstance: browser, browserExecutable, cancelSignal, logLevel: 'error' })
    writeFileSync(join(qaDirectory, 'report.json'), JSON.stringify(qa, null, 2))
    send({ type: 'done', qa, frames: outputFrameCount(composition, settings, totalFrames), browser: browserInfo })
  } catch (error) { send({ type: 'error', error: error.message || String(error) }); process.exitCode = 1 }
  finally {
    if (staging) {
      try { rmSync(staging, { recursive: true, force: true, maxRetries: 3 }) }
      catch (error) { console.warn('清理临时编码文件失败', error.message) }
    }
    snapshot?.close()
    await browser?.close({ silent: true }).catch(() => {})
    const cleanup = relative(resolve(dirname(request.output)), resolve(outDir))
    if (request.keepBundle !== true && cleanup === 'bundle' && !isAbsolute(cleanup)) {
      try { rmSync(outDir, { recursive: true, force: true, maxRetries: 3 }) }
      catch (error) { console.warn('清理临时渲染文件失败', error.message) }
    }
    if (completion && process.connected) process.send(completion)
    if (process.connected) process.disconnect()
  }
})
