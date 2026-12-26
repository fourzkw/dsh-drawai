/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
import { ensureVideoRuntime, videoRuntimeRequire } from './motion/video-runtime.js'
import { existsSync, rmSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, isAbsolute, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { prepareMotionProject } from './motion-project.js'
import { runFfmpeg } from './motion/ffmpeg.js'
import { BUNDLE_KEY_FILE, bundleCacheIsReusable, resetBundleDirectory } from './motion/bundle-cache.js'
import { headlessBrowserOptions } from './motion/headless-browser.js'
import { canReplayStill, serveStillSnapshot } from './motion/export/still-bundle.js'
import { resolveCodecOptions, remotionColorSpace } from './motion/render-settings.js'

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
  let browser, snapshot
  const outDir = request.bundleDir || join(dirname(request.output), 'bundle')
  const cacheFile = join(outDir, BUNDLE_KEY_FILE)
  try {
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
    // 渲染规格随请求进来（由 render.js 的 resolveRenderSettings 解析过）：
    // 编码参数、色彩标签、超采样倍数、并发都在这里唯一地落到 renderMedia 上。
    const settings = request.render || {}
    qa.render = settings
    if (!layer) writeFileSync(join(qaDirectory, 'report.json'), JSON.stringify(qa, null, 2))
    const scale = Number(settings.scale) > 1 ? Math.round(Number(settings.scale)) : 1
    const finalOutput = request.output
    // 超采样：Remotion 的 scale 是「渲成更大」，不会替你缩回来。
    // 所以大图先落到临时文件，再用一次 lanczos + bt709 的母版编码缩回目标尺寸。
    const rawOutput = scale > 1 ? join(dirname(finalOutput), '.supersample.mp4') : finalOutput
    const startedAt = Date.now()
    let seenFrames = 0
    const totalFrames = request.frameRange
      ? request.frameRange[1] - request.frameRange[0] + 1
      : composition.durationInFrames
    const encoding = cache ? { codec: 'h264', colorSpace: settings.colorSpace, pixelFormat: 'yuv420p', crf: 22, x264Preset: 'veryfast' } : layer
      ? request.transparent
        ? { codec: 'prores', proResProfile: '4444', imageFormat: 'png', pixelFormat: 'yuva444p10le', muted: !request.layerAudio }
        : { codec: 'h264', pixelFormat: 'yuv420p', crf: 16, muted: !request.layerAudio }
      : (() => {
          // x264Preset 只对 h264 合法：h265 / av1 传了 Remotion 会直接抛 TypeError。
          // crf 按编码器取默认；colorSpace 的 bt2020-10/12 映射成 Remotion 认的 bt2020-ncl。
          const { codec, crf, preset } = resolveCodecOptions(settings)
          return { codec,
            crf,
            ...(preset ? { x264Preset: preset } : {}),
            ...(settings.pixelFormat ? { pixelFormat: settings.pixelFormat } : {}),
            ...(settings.colorSpace ? { colorSpace: remotionColorSpace(settings.colorSpace) } : {}),
            ...(settings.audioBitrate ? { audioBitrate: settings.audioBitrate } : {}) }
        })()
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
    if (scale > 1) {
      send({ type: 'progress', phase: 'encoding', progress: .96 })
      // 超采样先由 Remotion 渲成 scale 倍大的中间片，再用一次 lanczos 缩回目标尺寸。
      // 重编码沿用用户选的编码器/像素格式（以前写死 libx264/yuv420p，选 h265/10bit 会被悄悄改掉）。
      // 注意：这个 ffmpeg 构建里 -color_primaries / -color_trc 当**输出选项**不生效
      // （连续实测：只剩 colorspace 标签，primaries/trc 仍是 unknown），必须走 setparams 滤镜改帧元数据。
      const { codec: finalCodec, crf: finalCrf, preset: finalPreset } = resolveCodecOptions(settings)
      const encoderName = finalCodec === 'h265' ? 'libx265' : finalCodec === 'av1' ? 'libaom-av1' : 'libx264'
      const pixFmt = settings.pixelFormat || 'yuv420p'
      const depth10 = /10le$/.test(pixFmt)
      const colorFilter = settings.colorSpace === 'bt709'
        ? ',setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709'
        : depth10 ? ',setparams=color_primaries=bt2020:color_trc=bt2020-10:colorspace=bt2020nc' : ''
      const encodeArgs = ['-i', rawOutput,
        '-vf', 'scale=' + composition.width + ':' + composition.height + ':flags=lanczos+accurate_rnd+full_chroma_int' + colorFilter,
        '-c:v', encoderName, '-crf', String(finalCrf), '-pix_fmt', pixFmt,
        ...(finalPreset ? ['-preset', String(finalPreset)] : []),
        ...(finalCodec === 'h264' ? ['-profile:v', depth10 ? 'high10' : 'high'] : []),
        ...(settings.colorSpace === 'bt709' ? ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'] : []),
        '-c:a', 'copy', '-movflags', '+faststart', finalOutput]
      await runFfmpeg(encodeArgs,
        { cwd: dirname(finalOutput), log: join(dirname(finalOutput), 'encode.log'), timeoutMs: 900000 })
      rmSync(rawOutput, { force: true })
      qa.supersample = { from: composition.width * scale + 'x' + composition.height * scale, to: composition.width + 'x' + composition.height }
      qa.colorTags = settings.colorSpace === 'bt709' ? 'bt709（三标签齐全）' : '未标注'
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
    send({ type: 'done', qa, browser: browserInfo })
  } catch (error) { send({ type: 'error', error: error.message || String(error) }); process.exitCode = 1 }
  finally {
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
