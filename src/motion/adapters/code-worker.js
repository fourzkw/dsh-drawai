// This function is serialized into a dedicated worker, never called in the
// editor. It must not close over imports. The sandbox owns the worker URL.
// The trusted runtime, bootstrap and scene only meet inside the worker.
export function codeWorker() {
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
  let surface, ctx, renderer, shader, assets, render, runtime, seed, sourceLine
  let time = 0
  const RealDate = Date
  self.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [Math.round(time * 1000)])) }
    static now() { return Math.round(time * 1000) }
  }
  try { Object.defineProperty(performance, 'now', { value: () => time * 1000 }) } catch {}

  function initShader(data) {
    const gl = surface.getContext('webgl2', { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true })
    if (!gl) throw new Error('GLSL 需要 WebGL 2')
    const program = gl.createProgram()
    const compile = (kind, code) => {
      const part = gl.createShader(kind)
      gl.shaderSource(part, code)
      gl.compileShader(part)
      if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw new Error('GLSL ' + gl.getShaderInfoLog(part))
      gl.attachShader(program, part)
      gl.deleteShader(part)
    }
    compile(gl.VERTEX_SHADER, '#version 300 es\nout vec2 uv;\nvoid main(){uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(uv*2.-1.,0.,1.);}')
    const uniforms = data.controls.map((c) => 'uniform ' + (c.type === 'color' ? 'vec3' : 'float') + ' p_' + c.name + ';')
    for (const key of Object.keys(assets)) uniforms.push('uniform sampler2D image_' + key + ';')
    compile(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;\nin vec2 uv;\nout vec4 outColor;\n' +
      'uniform vec2 resolution;\nuniform float time,frame,progress,seed;\n' + uniforms.join('\n') + '\n#line 1\n' + data.shader)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('GLSL ' + gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const loc = (key) => gl.getUniformLocation(program, key)
    gl.uniform2f(loc('resolution'), surface.width, surface.height)
    gl.uniform1f(loc('seed'), seed)
    Object.entries(assets).forEach(([name, image], i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      gl.uniform1i(loc('image_' + name), i)
    })
    return (api) => {
      if (gl.isContextLost()) throw new Error('代码场景 WebGL 上下文丢失')
      for (const name of ['frame', 'progress', 'time']) gl.uniform1f(loc(name), api[name])
      for (const [name, value] of Object.entries(api.props)) {
        const id = loc('p_' + name)
        if (typeof value === 'string') gl.uniform3f(id, ...value.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255))
        else gl.uniform1f(id, +value)
      }
      gl.viewport(0, 0, surface.width, surface.height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (gl.getError() !== gl.NO_ERROR) throw new Error('着色器输出失败')
    }
  }

  async function init(data) {
    runtime = data.runtime
    assets = data.assets
    seed = data.seed
    sourceLine = data.sourceLine
    if (runtime === 'tsx') return
    surface = new OffscreenCanvas(data.pixelWidth, data.pixelHeight)
    if (runtime === 'shader') shader = initShader(data)
    else if (runtime === 'pixi') {
      const { PIXI } = kit
      PIXI.DOMAdapter.set(PIXI.WebWorkerAdapter)
      for (const ticker of [PIXI.Ticker.shared, PIXI.Ticker.system]) { ticker.autoStart = false; ticker.stop() }
      renderer = new PIXI.WebGLRenderer()
      await renderer.init({ canvas: surface, width: data.width, height: data.height, resolution: data.scale,
        antialias: true, backgroundAlpha: 0, clearBeforeRender: true, manageImports: false,
        preserveDrawingBuffer: true, autoDensity: false, hello: false })
    } else if (runtime === 'three') {
      renderer = new kit.THREE.WebGLRenderer({ canvas: surface, alpha: true, antialias: true, preserveDrawingBuffer: true })
      renderer.setSize(data.pixelWidth, data.pixelHeight, false)
    } else {
      ctx = surface.getContext('2d', { alpha: true })
      if (!ctx) throw new Error('无法创建 Canvas 2D 环境')
    }
    kit.gsap?.ticker.sleep()
  }

  function paint(api) {
    time = api.time
    let state = seed
    api.random = Math.random = () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      return state / 4294967296
    }
    if (runtime === 'tsx') return kit.layout(render, api)
    Object.assign(api, kit, { ctx, seed, assets, renderer })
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
    if (kit.PIXI) api.stage = new kit.PIXI.Container()
    if (kit.THREE) {
      api.scene = new kit.THREE.Scene()
      api.camera = new kit.THREE.PerspectiveCamera(45, api.width / api.height, .01, 1000)
      api.camera.position.z = 5
    }
    if (shader) shader(api)
    else {
      const value = render(api)
      if (value && typeof value.then === 'function') throw new Error('场景需同步绘制，不能返回 Promise')
    }
    if (kit.gsap) { kit.gsap.globalTimeline.clear(); kit.gsap.ticker.sleep() }
    if (kit.PIXI) {
      renderer.render({ container: api.stage, clear: true })
      api.stage.destroy({ children: true, texture: false, textureSource: false })
    }
    if (kit.THREE) {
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
    return surface.transferToImageBitmap()
  }

  self.onmessage = async ({ data }) => {
    try {
      if (data.type === 'init') {
        await init(data)
        send({ type: 'ready' })
      } else {
        const bitmap = paint(data.api)
        if (runtime === 'tsx') send({ type: 'frame', layout: bitmap })
        else send({ type: 'frame', bitmap }, [bitmap])
      }
    } catch (error) {
      const match = String(error?.stack || '').match(/drawai-scene\.js:(\d+):(\d+)/)
      const position = match && Number(match[1]) > sourceLine ? '第 ' + (Number(match[1]) - sourceLine) + ' 行 · ' : ''
      send({ type: 'error', message: position + String(error?.message || error).slice(0, 480) })
    }
  }
  return (fn) => { render = fn }
}

// Only the isolated worker receives this text. It never occurs in a script
// element, HTML document, main-thread Function constructor or Node VM.
export function workerSource(program, library) {
  const preamble = library + '\n;(' + codeWorker.toString() + ')()(function drawScene(api){\n"use strict";\n' +
    'const {width,height,frame,localFrame,time,progress,fps,durationFrames,seed,random,props,assets,' +
    'ctx,gsap,seek,PIXI,stage,THREE,scene,camera,renderer}=api;\n'
  const code = preamble + (program.runtime === 'shader' ? '' : program.source) + '\n});\n//# sourceURL=drawai-scene.js\n'
  return { code, sourceLine: preamble.split('\n').length - 1 }
}
