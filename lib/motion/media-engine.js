import { mediaFile, sourceAdapter } from './source-adapters.js'
import { createAudioMixer } from './audio-engine.js'
import { buildRenderGraph, evaluateFrame } from './render-graph.js'

// Only use the independent player when every active feature is supported.
// The default preview remains the same composition used by the renderer.
export function supportsMediaPlan(plan) {
  return !plan.previewSegments?.length && !!plan.shots.length && !plan.transitions?.length && !plan.subtitles?.length && (!plan.audio?.length || typeof AudioContext === 'function') &&
    plan.shots.every((clip) => sourceAdapter(clip).realtime && !clip.appearance && !clip.elementKeyframes &&
      !['scene', 'clip'].includes(clip.styleScope) && !/\.(gif|svg|avif|webp)$/i.test(clip.file))
}

// The scene coordinate system is in project pixels. Texture coordinates
// scale independently for contain/cover, so rotations use the project centre.
export function createCompositor(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true })
  if (!gl) throw new Error('当前浏览器没有 WebGL 2')
  const program = gl.createProgram()
  function attach(type, src) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  attach(gl.VERTEX_SHADER, `#version 300 es
    uniform vec2 size;
    uniform vec2 offset;
    uniform vec2 fit;
    uniform float zoom;
    uniform float angle;
    out vec2 uv;
    void main() {
      vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) - 0.5;
      float s = sin(angle), c = cos(angle);
      vec2 p = mat2(c,s,-s,c) * (corner * size * zoom) + offset;
      gl_Position = vec4(p / size * vec2(2.,-2.), 0., 1.);
      uv = corner * fit + 0.5;
    }`)
  attach(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    uniform sampler2D image;
    uniform float opacity;
    in vec2 uv;
    out vec4 color;
    void main() {
      if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
      color = texture(image, uv) * opacity;
    }`)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const uniform = Object.fromEntries(['size', 'offset', 'fit', 'zoom', 'angle', 'opacity']
    .map((key) => [key, gl.getUniformLocation(program, key)]))
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return {
    paint({ width, height }, layers) {
      if (gl.isContextLost()) throw new Error('GPU 上下文丢失')
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform2f(uniform.size, width, height)
      for (const { media, state } of layers) {
        const { x, y, scale, rotation, fit } = state.transform
        const sx = width / (media.videoWidth || media.naturalWidth)
        const sy = height / (media.videoHeight || media.naturalHeight)
        const ratio = fit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy)
        gl.uniform2f(uniform.fit, fit === 'fill' ? 1 : sx / ratio, fit === 'fill' ? 1 : sy / ratio)
        gl.uniform2f(uniform.offset, x, y)
        gl.uniform1f(uniform.zoom, scale)
        gl.uniform1f(uniform.angle, rotation * Math.PI / 180)
        gl.uniform1f(uniform.opacity, state.opacity)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, media)
        if (gl.getError() !== gl.NO_ERROR) throw new Error('无法上传画面纹理')
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
    },
    dispose() { gl.deleteTexture(texture); gl.deleteProgram(program) },
  }
}

export function createMediaPlayer({ canvas, host, urlOf, fallback }) {
  const compositor = createCompositor(canvas)
  const pool = new Map()
  const mixer = createAudioMixer(urlOf, fail)
  let playing = false, frame = 0, origin = 0, requested = null, last = -1, disposed = false
  let plan, graph, loop, ready = false, waiting = 0
  const lost = (event) => { event.preventDefault(); fail(new Error('GPU 连接中断')) }
  canvas.addEventListener('webglcontextlost', lost)
  function fail(error) {
    if (!disposed) fallback(error)
  }
  function schedule() {
    if (requested === null && !disposed) requested = requestAnimationFrame(tick)
  }
  function release(item) {
    item.el.onerror = null
    if (item.video) { item.el.pause(); item.el.removeAttribute('src'); item.el.load() }
    pool.delete(item.id)
  }
  function acquire(clip) {
    const video = clip.recipeId === 'video'
    const url = urlOf(mediaFile(clip))
    const item = pool.get(clip.id)
    if (item?.url === url) return item
    if (item) release(item)
    const el = video ? document.createElement('video') : new Image()
    if (video) { el.playsInline = true; el.preload = 'auto' }
    el.onerror = () => fail(new Error('浏览器无法解码当前素材'))
    el.src = url
    const resource = { el, video, url, id: clip.id }
    pool.set(clip.id, resource)
    return resource
  }
  function pause() {
    if (playing) host.playing(false)
    playing = false
    mixer.pause()
    for (const { video, el } of pool.values()) if (video) el.pause()
  }
  function seekTo(position) {
    frame = Math.min(plan.durationFrames - 1, Math.max(0, Math.round(position)))
    last = -1
    waiting = 0
    origin = performance.now() - frame * 1000 / plan.fps
    host.frame(frame)
    // Scrubbing is already coalesced by the workbench. Issue the actual
    // video seeks now instead of waiting for another animation frame.
    if (playing) schedule()
    else {
      if (requested !== null) cancelAnimationFrame(requested)
      tick(performance.now())
    }
  }
  function tick(now) {
    requested = null
    if (disposed) return
    try {
      if (playing) {
        let at = Math.max(0, Math.floor((now - origin) * plan.fps / 1000))
        if (at >= plan.durationFrames) {
          if (loop) { at %= plan.durationFrames; origin = now - at * 1000 / plan.fps; last = -1 }
          else { pause(); at = plan.durationFrames - 1; last = -1 }
        }
        if (at !== frame) { frame = at; host.frame(frame) }
      }
      if (frame !== last) {
        if (playing) mixer.sync(frame, last === -1 && !waiting)
        const layers = evaluateFrame(graph, frame).layers
        const keep = new Set(layers.map((row) => row.clip.id))
        for (const item of pool.values()) if (!keep.has(item.id)) release(item)
        const draw = []
        let missing = false
        for (const { clip, state, prewarmFrame } of layers) {
          const { video, el } = acquire(clip)
          if (video && el.readyState >= 1) {
            if (el.playbackRate !== (clip.speed || 1)) el.playbackRate = clip.speed || 1
            // Stay just inside the requested frame. A time rounded down to
            // the previous microsecond can otherwise show the preceding frame.
            const time = Math.min(el.duration, state.sourceFrame / plan.fps + 0.0005)
            const live = playing && prewarmFrame === null
            if (!live && !el.paused) el.pause()
            const threshold = live && (last >= 0 || waiting) ? 0.09 : 0.45 / plan.fps
            if (Math.abs(time - el.currentTime) > threshold && (!live || !el.seeking)) el.currentTime = time
            if (live && el.paused && !el.seeking) el.play().catch((error) => {
              if (error.name !== 'AbortError' && playing) fail(error)
            })
          }
          if (prewarmFrame !== null) continue
          if (video ? el.readyState < 2 || el.seeking : !el.complete || !el.naturalWidth) missing = true
          else draw.push({ media: el, state })
        }
        if (missing) {
          if (!waiting) waiting = now
          if (now - waiting > 5000) throw new Error('等待解码超时')
          schedule()
        } else {
          waiting = 0
          compositor.paint(plan, draw)
          last = frame
          if (!ready) { ready = true; host.ready() }
        }
      }
      if (playing) schedule()
    } catch (error) { fail(error) }
  }
  return {
    render(inputs, initial) {
      plan = inputs.inputProps.plan
      mixer.update(plan)
      if (playing) mixer.start()
      graph = buildRenderGraph(plan, true)
      loop = inputs.loop
      const factor = plan.previewQuality === 'low' ? 0.5 : 1
      const w = Math.round(plan.width * factor), h = Math.round(plan.height * factor)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      if (!ready) frame = initial
      last = -1
      schedule()
    },
    isPlaying: () => playing, getCurrentFrame: () => frame, seekTo,
    alignFrame(at) { if (at !== frame) seekTo(at) },
    play() {
      if (playing) return
      if (frame >= plan.durationFrames - 1) seekTo(0)
      mixer.start()
      playing = true
      last = -1
      origin = performance.now() - frame * 1000 / plan.fps
      host.playing(true)
      schedule()
    },
    pause,
    dispose() {
      disposed = true
      pause()
      cancelAnimationFrame(requested)
      for (const item of pool.values()) release(item)
      canvas.removeEventListener('webglcontextlost', lost)
      mixer.dispose()
      compositor.dispose()
      canvas.remove()
    },
  }
}
