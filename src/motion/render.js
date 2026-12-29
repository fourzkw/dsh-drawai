// 渲染入口：把"工程目录 + 一个操作"翻译成一次 worker 调用。
//
// 三条规则（对应之前 58 分钟里最贵的三个坑）：
//   1. 永远异步：调用方拿到 jobId 就返回，不要把对话卡在 await 上；
//   2. 永远复用 bundle：预览和全片共用 .out/bundle/.drawai-bundle-key；
//   3. 永远先出图：预览走 renderStill，几秒钟，不跑全片。

import { filmReview, verifiedFilm } from './creative-film.js'
import { renderDirect, supportsDirectExport } from './ffmpeg-export.js'
import { drawaiExportIssue, renderDrawai } from './export/drawai.js'
import { videoRuntimeDirectory } from './video-runtime.js'
import { browserLaunchEnv } from './headless-browser.js'
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { allPlanClips, pictureNeedsFonts } from './sequences.js'
import { compileScenePack, hasProjectScenes } from './scene-compiler.js'
import { pictureSlice, withScenePack } from './scene-pack.js'
import { compileTimeline } from './timeline-ops.js'
import { outputFrame, outputRange } from './core/transport-clock.js'
import { buildComposition, readTimeline } from './project.js'
import { assetsHash } from './assets.js'
import { normalizeMix } from './audiomix.js'
import { availableBundledFontFaces, writeBundledFonts } from './fonts.js'
import { syncRevision, filmHash } from './sync.js'
import { resolveRenderSettings, timeoutFor, describeRenderSettings } from './render-settings.js'
import { styleFontFamilies, timelineStyleFontFamilies } from './style-resolver.js'
import { motionRuntimeFiles, prepareMotionRuntimeSources } from '../motion-project.js'

const WORKER = fileURLToPath(new URL('../motion-render-worker.js', import.meta.url))
// entry.jsx 是打包入口：它改了（比如加了 <Audio>）也必须重建 bundle，
// 否则会拿旧缓存渲染出一条没有声音的片子。

export function outputPath(dir, name = 'film.mp4') {
  return join(dir, '.out', name)
}

// bundle 的缓存键 = 场景源码 + 素材指纹 + 打包入口。
//
// **不包含片段时序**：startFrame / durationFrames / 片段顺序都只是运行时 props。
// 拖动播放头或重排片段不该让 webpack 重打包；场景文件或素材变了才重建。
// 同一场景被分割/重复时按场景文件去重，避免同一份源码反复进哈希。
export function bundleKey(composition, projectDir) {
  const hash = createHash('sha256')
  hash.update(JSON.stringify({
    width: composition.width, height: composition.height, fps: composition.fps,
    assets: projectDir ? assetsHash(projectDir) : '',
  }))
  const sources = new Map(), instances = new Map()
  for (const shot of allPlanClips(composition)) {
    const key = shot.sceneFile || shot.file || shot.sourceId || shot.id
    if (!sources.has(key)) sources.set(key, shot.sceneSource || '')
    else if (shot.sceneSource && sources.get(key) !== shot.sceneSource) hash.update(shot.sceneSource)
    instances.set(shot.sourceId || shot.id, key)
  }
  for (const [key, source] of [...sources].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
    hash.update(String(key)).update(String(source))
  }
  for (const [id, key] of [...instances].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) hash.update(id).update(key)
  if (projectDir && existsSync(projectDir)) {
    const walk = (rel = '') => {
      for (const entry of readdirSync(join(projectDir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.isDirectory() && ['.out', 'assets', 'node_modules', '.git'].includes(entry.name)) continue
        const next = rel ? join(rel, entry.name) : entry.name
        if (entry.isDirectory()) walk(next)
        else if (entry.isSymbolicLink()) throw new Error('视频工程源码目录不支持符号链接：' + next)
        else if (entry.isFile() && /\.(?:[cm]?[jt]sx?|css|json|svg|wasm)$/i.test(entry.name)) {
          // The worker tracks explicit timeline imports. It generates index.jsx
          // from the source registrations already fingerprinted above.
          if (next === 'timeline.json' || next === 'index.jsx') continue
          const content = readFileSync(join(projectDir, next))
          hash.update(JSON.stringify([next.replace(/\\/g, '/'), content.length])).update(content)
        }
      }
    }
    walk()
  }
  for (const [, file] of motionRuntimeFiles) hash.update(readFileSync(file))
  hash.update(videoRuntimeDirectory())
  return hash.digest('hex')
}

function prepare(dir, options, timeline) {
  writeBundledFonts(dir, options.composition ? styleFontFamilies(options.composition.shots.map((shot) => shot.resolvedStyle)) : timelineStyleFontFamilies(timeline))
  const composition = options.composition || buildComposition(dir, timeline)
  if (!options.composition) composition.bundledFonts = true
  const outDirectory = join(dir, '.out')
  mkdirSync(outDirectory, { recursive: true })
  const publicDir = join(dir, 'assets')
  return { composition, outDirectory, publicDir: existsSync(publicDir) ? publicDir : undefined }
}

function requestedPictures(plan, options) {
  if (!options.isolatedScenes) return plan
  if ((options.operation || 'still') === 'still' && options.frames?.length) {
    return pictureSlice(plan, options.frames.map((frame) => {
      const f = outputFrame(Math.round(Number(frame)), plan.durationFrames)
      return [f, f + 1]
    }))
  }
  const range = outputRange(options.frameRange, plan.durationFrames)
  return range ? pictureSlice(plan, [[range[0], range[1] + 1]]) : plan
}

// 内部代理、透明图层和抽帧保留工程尺寸与时钟，不继承交付编码参数。
function operationSettings(timeline, options) {
  timeline = timeline || options.composition
  if (options.operation === 'full') return resolveRenderSettings(timeline, options.render)
  const internal = render => {
    const { samples, shutter, sampleCaptions, concurrency, timeoutMs } = render || {}
    return { samples, shutter, sampleCaptions, concurrency, timeoutMs }
  }
  return resolveRenderSettings({ ...timeline, render: internal(timeline?.render) }, internal(options.render))
}

export function resolveExportBackend(timeline, options = {}) {
  const { operation = 'still' } = options
  const isolated = options.isolatedScenes === true && hasProjectScenes(timeline)
  const backend = isolated ? 'drawai' : options.backend
  if (!['auto', 'drawai', 'ffmpeg'].includes(backend)) return { backend: 'remotion' }
  const plan = requestedPictures(options.composition || compileTimeline(timeline), options)
  const settings = operationSettings(timeline, options)
  const direct = () => operation === 'full' && !options.frameRange && supportsDirectExport(plan, settings)
  if (backend === 'drawai' || backend === 'auto') {
    const issue = drawaiExportIssue(plan, settings, operation, isolated)
    if (issue && settings.samples > 1 && !isolated) throw new Error('时间采样需要可独立合成的工程 · ' + issue)
    if (issue && isolated) throw new Error('隔离场景不能切换到宿主执行 · ' + issue)
    if (!issue) return { backend: 'drawai', needsFonts: pictureNeedsFonts(plan) }
    if (backend === 'auto' && direct()) return { backend: 'ffmpeg' }
    return { backend: 'remotion', warning: issue + '，已切换到 Remotion' }
  }
  if (direct()) return { backend }
  return { backend: 'remotion', warning: '直剪仅支持连续主轨视频，已切换到 Remotion' }
}

export function selectExportBackend(timeline, options) {
  return resolveExportBackend(timeline, options).backend
}

// 起一个 render worker。返回 { promise, cancel }：
// promise 在 done/error/exit 时结算，不阻塞调用方。
export function renderProject(dir, options = {}) {
  if (!options.frameStore || options.operation !== 'full' || !options.isolatedScenes)
    return renderWithEvidence(dir, options)
  const frameSession = options.frameStore.begin()
  // The store publishes new frames only after the outer job has passed
  // input verification, creative checks and atomic output replacement.
  try {
    const handle = renderWithEvidence(dir, { ...options, frameSession, verifyInputs() {
      options.verifyInputs?.()
      frameSession.verify?.()
      frameSession.verifyScenes?.()
    } })
    return { ...handle, promise: handle.promise.then(
      result => { frameSession.finish(true); return result },
      error => { frameSession.finish(false); throw error },
    ) }
  } catch (error) {
    frameSession.finish(false)
    throw error
  }
}

function renderWithEvidence(dir, options) {
  const timeline = options.timeline || readTimeline(dir)
  const review = filmReview(timeline, options)
  if (review) {
    const output = options.output || outputPath(dir)
    return verifiedFilm(dir, timeline, output, options, (config) => startProjectRender(dir, timeline, config), review)
  }
  return startProjectRender(dir, timeline, options)
}

function startProjectRender(dir, timeline, options) {
  const operation = options.operation || 'still'
  const layer = operation === 'layer' || operation === 'cache'
  // 抽帧保留工程画幅和 DrawAI 时间采样，实时播放与代理可独立使用较低预算。
  const settings = operationSettings(timeline, options)
  const decision = resolveExportBackend(timeline, options)
  const samples = decision.backend === 'drawai' ? settings.samples : 1
  const render = operation === 'still' ? { ...settings, scale: 1, samples, estimatedCost: samples }
    : layer ? { ...settings, scale: 1 } : settings
  const output = options.output || outputPath(dir, operation === 'still' ? 'still.mp4' : 'film.mp4')
  if (decision.backend !== 'remotion') {
    if (decision.needsFonts) writeBundledFonts(dir)
    let composition = options.composition
      ? decision.needsFonts ? { ...options.composition, fontFaces: availableBundledFontFaces(dir) } : options.composition
      : buildComposition(dir, timeline, { deferInputs: options.isolatedScenes === true })
    if (options.isolatedScenes && decision.backend === 'drawai') {
      composition = requestedPictures(composition, options)
      const clips = [...allPlanClips(composition)].filter((clip) => clip.recipeId === 'scene')
      if (clips.length) {
        const pack = compileScenePack(dir, clips)
        const verifyInputs = options.verifyInputs
        const verifyScenes = () => {
          if (compileScenePack(dir, clips).revision !== pack.revision) throw new Error('渲染期间场景代码或组件已变化，忽略旧结果')
        }
        if (options.frameSession) options.frameSession.verifyScenes = verifyScenes
        else options = { ...options, verifyInputs() { verifyInputs?.(); verifyScenes() } }
        composition = withScenePack(composition, pack)
      }
      composition = { ...composition, render }
    }
    const syncReceipt = timeline.sync && operation === 'full' && !options.frameRange
      ? { revision: syncRevision(dir, timeline), fps: timeline.fps, outputFps: render.fps } : null
    const handle = decision.backend === 'drawai'
      ? renderDrawai(dir, composition, render, output, { ...options, operation, mix: { ...timeline.audioMix, ...options.mix } })
      : renderDirect(dir, composition, render, output, options)
    return { ...handle, promise: handle.promise.then((result) => {
      if (syncReceipt) writeFileSync(output + '.sync.json', JSON.stringify({ ...syncReceipt, filmHash: filmHash(output) }))
      return { ...result, renderSummary: describeRenderSettings(render) }
    }) }
  }
  prepareMotionRuntimeSources(dir)
  const { composition, outDirectory, publicDir } = prepare(dir, options, timeline)
  const syncReceipt = timeline.sync && operation === 'full' && !options.frameRange ? { revision: syncRevision(dir, timeline), fps: timeline.fps, outputFps: render.fps } : null
  // 场景拿到的 plan.render 必须是**夹取后的**值：只透传时间轴原值的话，
  // 没写 render 的工程在场景里看到的是 {}，默认采样数就丢了。
  composition.render = render
  const bundleDir = layer && options.sessionBundle ? options.sessionBundle : join(outDirectory, 'bundle')
  const request = {
    composition,
    ...(options.bundleComposition ? { bundleComposition: options.bundleComposition } : {}),
    projectDirectory: dir,
    output,
    publicDir,
    bundleDir,
    bundleKey: bundleKey(options.bundleComposition || composition, dir),
    reuseBundle: options.reuseBundle !== false,
    keepBundle: true,
    preserveSources: true,
    operation,
    layerAudio: layer && options.layerAudio === true,
    transparent: layer && options.transparent === true,
    assets: options.assets || {},
    render,
    frames: operation === 'still' ? (options.frames || []).map((frame) =>
      outputFrame(Math.round(Number(frame)), composition.durationFrames)) : undefined,
    frameRange: outputRange(options.frameRange, composition.durationFrames),
    qaDirectory: join(outDirectory, 'qa'),
    poster: join(outDirectory, 'poster.png'),
  }
  if (operation === 'still' && !request.frames.length) throw new Error('预览需要至少一帧，例如 frames:[0,60,120]')

  // 临时目录放进工程里，别用系统的 %TEMP%（issue #26）。
  //
  // Windows 上 `.dsh` 可能带 Low 完整性标签：DSH 的沙箱会给自己当工作区用过的目录打
  // Low 标签，标签可继承，于是 `.dsh` 里的 ffmpeg.exe 以 Low IL 运行，而 Low IL 受
  // no-write-up 约束，写不了 Medium 的 `C:\Users\…\AppData\Local\Temp`。renderMedia 的
  // 中间文件 `pre-encode.mp4` 恰好写在 `os.tmpdir()`（@remotion/renderer 里硬编码，
  // 没有参数可改），正片渲到几十帧就 `Error opening output … Permission denied`。
  //
  // 指到工程目录下就没这个问题：那是工作区，Low IL 也写得进去（motion_preview 一直好使，
  // 因为 renderStill 只往 `.out/qa/` 写）。fork 时通过 env 传，子进程里的 os.tmpdir()
  // 会先读 TMP/TEMP。
  const tempDirectory = join(outDirectory, 'tmp')
  mkdirSync(tempDirectory, { recursive: true })
  const child = fork(WORKER, [], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    execArgv: [],
    env: { ...browserLaunchEnv(), TEMP: tempDirectory, TMP: tempDirectory },
  })
  let settled = false
  let cancelTimer
  // cancel 只依赖 child，先定义好：调用方取消时要靠它通知 worker。
  const cancel = () => {
    if (child.connected) child.send({ type: 'cancel' })
    cancelTimer = setTimeout(() => child.kill(), 5000)
  }
  const signal = options.signal
  const rendered = new Promise((resolve, reject) => {
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(cancelTimer)
      signal?.removeEventListener('abort', onAbort)
      fn(value)
    }
    // 取消不该等 worker 优雅收尾：先让 promise 结算，把控制权还给工具调用；
    // 同时给它发 cancel，5 秒后仍然活着就 kill（和 motion_render 的 cancel 一致）。
    const onAbort = () => {
      if (child.connected) child.send({ type: 'cancel' })
      const killer = setTimeout(() => { try { child.kill() } catch { /* 已经退出了 */ } }, 5000)
      killer.unref?.()
      finish(reject, signal.reason instanceof Error ? signal.reason : new Error('已取消渲染'))
    }
    const timeout = setTimeout(() => { child.kill(); finish(reject, new Error('渲染超过 ' + Math.round(timeoutFor(render, composition.durationFrames) / 60000) + ' 分钟，请拆小场景或在 timeline.json 的 render.timeoutMs 里放大预算')) }, options.timeoutMs || (timeoutFor(render, composition.durationFrames) + 11 * 60000))
    let stderr = ''
    child.stderr.on('data', (bytes) => { stderr = (stderr + bytes).slice(-4000) })
    child.on('message', (message) => {
      if (message.type === 'progress') options.onProgress?.(message)
      if (message.type === 'done') { clearTimeout(timeout); finish(resolve, { ...message, output, bundleDir }) }
      if (message.type === 'error') { clearTimeout(timeout); finish(reject, new Error(message.error)) }
    })
    child.on('error', (error) => { clearTimeout(timeout); finish(reject, error) })
    child.on('exit', (code) => {
      clearTimeout(timeout)
      if (!settled) finish(reject, new Error('渲染进程退出（' + code + '）：' + stderr))
    })
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    child.send(request)
  })
  // 渲完之后再过一遍响度归一 + 限幅。
  // 只对整片做：切片渲染（frameRange）归一化会把片段当整条量，结果是错的。
  // 归一化的目标可以在 timeline.json 的 audioMix 里改，也可以在调用时用 options.mix 覆盖。
  const promise = rendered.then(async (result) => {
    if (operation !== 'full' || options.frameRange) return result
    if (!(composition.audio || []).length) return result
    const config = { ...timeline.audioMix, ...options.mix }
    if (config.normalize === false) return result
    options.onProgress?.({ type: 'progress', phase: 'mixing', progress: 0.97 })
    try {
      const mix = await normalizeMix(output, { ...config, cwd: outDirectory, log: join(outDirectory, 'mix.log'), timeoutMs: 180000 })
      return { ...result, mix }
    } catch (error) {
      // 混音后级失败不该让一条已经渲好的片子作废：带着错误回去，由调用方提示。
      return { ...result, mixError: error.message }
    }
  })
  const completed = promise.then((result) => {
    if (operation === 'full' && !options.frameRange && syncReceipt) writeFileSync(output + '.sync.json', JSON.stringify({ ...syncReceipt, filmHash: filmHash(output) }))
    return { ...result, render, renderSummary: describeRenderSettings(render) }
  })
  return { promise: completed, cancel, output, bundleDir, render, backend: 'remotion', warning: decision.warning }
}

export function outputInfo(file) {
  if (!existsSync(file)) return null
  const stat = statSync(file)
  return { path: file, bytes: stat.size, at: stat.mtime.toISOString() }
}
