import { shaderPipeline } from './shader-worker.js'

// This function is serialized into a dedicated worker, never called in the
// editor. It must not close over imports. The sandbox owns the worker URL.
// The trusted runtime, bootstrap and scene only meet inside the worker.
export function codeWorker(initShader) {
  'use strict'
  const kit = globalThis.__drawaiRuntime || {}
  const send = self.postMessage.bind(self)
  if (kit.gsap) {
    const warn = console.warn.bind(console)
    console.warn = (...args) => {
      if (/invalid property|missing plugin/i.test(args.join(' ')))
        throw new Error('GSAP 属性或插件不可用 · ' + args.slice(0, 2).join(' '))
      warn(...args)
    }
  }
  const forbidden = () => { throw new Error('仅允许按工程时间绘制，不能访问外部资源或创建后台任务') }
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts',
    'Worker', 'SharedWorker', 'BroadcastChannel', 'indexedDB', 'caches', 'postMessage', 'close']) {
    try { Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false }) } catch {}
  }
  // No clock is driven by callbacks. GSAP and Pixi may attempt to wake
  // their own tickers during construction, but no callback is scheduled.
  for (const name of ['setTimeout', 'setInterval', 'requestAnimationFrame']) {
    Object.defineProperty(self, name, { value: kit.gsap || kit.PIXI ? () => 0 : forbidden })
  }
  let surface, ctx, renderer, shader, assets, render, runtime, seed, sourceLine, files, depthPass
  let time = 0
  const RealDate = Date
  self.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [Math.round(time * 1000)])) }
    static now() { return Math.round(time * 1000) }
  }
  try { Object.defineProperty(performance, 'now', { value: () => time * 1000 }) } catch {}

  async function init(data) {
    runtime = data.runtime
    assets = data.assets
    seed = data.seed
    sourceLine = data.sourceLine
    files = data.files || []
    if (runtime === 'tsx') return
    surface = new OffscreenCanvas(data.pixelWidth, data.pixelHeight)
    if (kit.PIXI) {
      const { PIXI } = kit
      PIXI.DOMAdapter.set(PIXI.WebWorkerAdapter)
      for (const ticker of [PIXI.Ticker.shared, PIXI.Ticker.system]) { ticker.autoStart = false; ticker.stop() }
    }
    if (runtime === 'shader') shader = initShader(surface, data)
    else if (runtime === 'pixi') {
      renderer = new kit.PIXI.WebGLRenderer()
      await renderer.init({ canvas: surface, width: data.width, height: data.height, resolution: data.scale,
        antialias: true, backgroundAlpha: 0, clearBeforeRender: true, manageImports: false,
        preserveDrawingBuffer: true, autoDensity: false, hello: false })
    } else if (runtime === 'three') {
      renderer = new kit.THREE.WebGLRenderer({ canvas: surface, alpha: true, antialias: true, preserveDrawingBuffer: true })
      renderer.setSize(data.pixelWidth, data.pixelHeight, false)
      if (data.needsDepth) depthPass = kit.lensPass(renderer)
    } else {
      ctx = surface.getContext('2d', { alpha: true })
      if (!ctx) throw new Error('无法创建 Canvas 2D 环境')
    }
    kit.gsap?.ticker.sleep()
  }

  async function paint(api) {
    time = api.time
    let state = seed
    api.random = Math.random = () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      return state / 4294967296
    }
    if (runtime === 'tsx') return kit.layout(render, api)
    Object.assign(api, kit, { ctx, seed, assets, renderer })
    api.inputs ||= {}
    // Module exports are frame-local, just like user variables. No
    // filesystem, package resolver, network or dynamic compilation.
    const cache = new Map()
    api.require = (name) => {
      if (name === 'three' && kit.THREE) return kit.THREE
      if (name === 'd3' && kit.d3) return kit.d3
      if (name === 'simplex-noise' && kit.simplex) return kit.simplex
      if (name === 'pixi.js' && kit.PIXI) return kit.PIXI
      if (name === 'gsap' && kit.gsap) {
        const { gsap, MotionPathPlugin, CustomEase, RoughEase, ExpoScaleEase, SlowMo } = kit
        return { gsap, MotionPathPlugin, CustomEase, RoughEase, ExpoScaleEase, SlowMo }
      }
      if (typeof name !== 'string' || !name.startsWith('./') || !Object.hasOwn(modules, name.slice(2)))
        throw Error('未声明的模块 ' + name + '，请检查 modules 或 libraries')
      if (cache.has(name)) return cache.get(name).exports
      const entry = { exports: {} }
      cache.set(name, entry)
      modules[name.slice(2)](entry, entry.exports, api.require, api)
      return entry.exports
    }
    if (ctx) {
      if (ctx.reset) ctx.reset()
      else surface.width = surface.width
      ctx.setTransform(surface.width / api.width, 0, 0, surface.height / api.height, 0, 0)
    }
    if (kit.gsap) {
      kit.gsap.globalTimeline.clear()
      kit.gsap.ticker.sleep()
      api.seek = (timeline) => timeline.pause().totalTime(api.time, false)
    }
    if (runtime === 'pixi') api.stage = new kit.PIXI.Container()
    if (runtime === 'three') {
      api.scene = new kit.THREE.Scene()
      api.camera = new kit.THREE.PerspectiveCamera(45, api.width / api.height, .01, 1000)
      api.camera.position.z = 5
    }
    if (shader) await shader(api)
    else {
      const value = render(api)
      if (value && typeof value.then === 'function') throw new Error('场景需同步绘制，不能返回 Promise')
    }
    if (kit.gsap) { kit.gsap.globalTimeline.clear(); kit.gsap.ticker.sleep() }
    if (runtime === 'pixi') {
      renderer.render({ container: api.stage, clear: true })
      api.stage.destroy({ children: true, texture: false, textureSource: false })
    }
    let depth
    if (runtime === 'three') {
      if (depthPass) {
        depthPass.draw(api.scene, api.camera, surface.width, surface.height, 0, 0, true)
        depth = surface.transferToImageBitmap()
      }
      renderer.render(api.scene, api.camera)
      const textures = new Set()
      api.scene.traverse((o) => {
        o.geometry?.dispose()
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m) {
          for (const v of Object.values(m)) if (v?.isTexture) textures.add(v)
          m.dispose()
        }
      })
      for (const texture of textures) texture.dispose()
    }
    if (renderer && (renderer.gl || renderer.getContext?.())?.isContextLost())
      throw new Error('代码场景 WebGL 上下文丢失')
    return { bitmap: surface.transferToImageBitmap(), depth }
  }

  self.onmessage = async ({ data }) => {
    const snapshots = Object.values(data.api?.inputs || {})
    try {
      if (data.type === 'init') {
        await init(data)
        send({ type: 'ready' })
      } else {
        const result = await paint(data.api)
        if (runtime === 'tsx') send({ type: 'frame', layout: result })
        else send({ type: 'frame', ...result }, result.depth ? [result.bitmap, result.depth] : [result.bitmap])
      }
    } catch (error) {
      // When require() or a plugin throws inside trusted helpers, report
      // the first calling line in the author's file.
      const stack = String(error?.stack || '').matchAll(/drawai-scene\.js:(\d+):(\d+)/g)
      const line = Number([...stack].find((m) => Number(m[1]) > sourceLine)?.[1])
      const file = files?.find((entry) => line > entry.offset && line <= entry.end)
      const position = file ? '模块 ' + file.name + ' · 第 ' + (line - file.offset) + ' 行 · ' :
        line > sourceLine ? '第 ' + (line - sourceLine) + ' 行 · ' : ''
      send({ type: 'error', message: position + String(error?.message || error).slice(0, 480) })
    } finally {
      for (const image of snapshots) image.close()
    }
  }
  let modules
  return (fn, local) => { render = fn; modules = local || {} }
}

// Only the isolated worker receives this text. It never occurs in a script
// element, HTML document, main-thread Function constructor or Node VM.
export function workerSource(program, library) {
  const pipeline = program.runtime === 'shader' ? shaderPipeline.toString() : ''
  const preamble = library + '\n;(' + codeWorker.toString() + ')(' + pipeline + ')(function drawScene(api){\n"use strict";\n' +
    'const {width,height,frame,localFrame,time,progress,fps,durationFrames,seed,random,props,assets,inputs,require,' +
    'ctx,gsap,seek,PIXI,stage,THREE,scene,camera,renderer}=api;{\n'
  // A nested block allows older programs to keep local declarations
  // named "inputs" or "require" when new bindings are added.
  let code = preamble + (program.runtime === 'shader' ? '' : program.source) + '\n}},{\n'
  const files = []
  for (const [name, body] of Object.entries(program.modules || {})) {
    code += JSON.stringify(name) + ':function(module,exports,require,api){\n"use strict";\n'
    const offset = code.split('\n').length - 1
    files.push({ name, offset, end: offset + body.split('\n').length })
    code += body + '\n},\n'
  }
  code += '});\n//# sourceURL=drawai-scene.js\n'
  return { code, files, sourceLine: preamble.split('\n').length - 1 }
}
