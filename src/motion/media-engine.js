import { mediaFile, sourceAdapter } from './source-adapters.js'
import { createAudioMixer } from './audio-engine.js'
import { buildRenderGraph, evaluateFrame } from './render-graph.js'
import { createTransportClock } from './core/transport-clock.js'
import { createPlaybackScheduler } from './core/playback-scheduler.js'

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
  const clock = createTransportClock({ audioTime: mixer.audioTime })
  const scheduler = createPlaybackScheduler(tick)
  let last = -1, generation = -1, disposed = false
  let plan, graph, ready = false, waiting = 0
  const lost = (event) => { event.preventDefault(); fail(new Error('GPU 连接中断')) }
  canvas.addEventListener('webglcontextlost', lost)
  function fail(error) {
    if (!disposed) fallback(error)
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
  function stopSources() {
    mixer.pause()
    for (const { video, el } of pool.values()) if (video) el.pause()
  }
  function pause() {
    if (!clock.snapshot().playing) return
    clock.pause()
    stopSources()
    host.playing(false)
    scheduler.schedule()
  }
  function seekTo(position) {
    const { frame, playing } = clock.seek(position)
    host.frame(frame)
    // Scrubbing is already coalesced by the workbench. Issue the actual
    // video seeks now instead of waiting for another animation frame.
    if (playing) scheduler.schedule()
    else scheduler.flush()
  }
  function tick(now) {
    if (disposed) return
    try {
      const before = clock.snapshot()
      const { frame, playing, generation: stamp } = clock.sample()
      if (before.playing && !playing) {
        stopSources()
        host.playing(false)
      }
      if (frame !== before.frame) host.frame(frame)
      if (stamp !== generation) {
        generation = stamp
        last = -1
        waiting = 0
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
              if (error.name !== 'AbortError' && clock.snapshot().playing) fail(error)
            })
          }
          if (prewarmFrame !== null) continue
          if (video ? el.readyState < 2 || el.seeking : !el.complete || !el.naturalWidth) missing = true
          else draw.push({ media: el, state })
        }
        if (missing) {
          if (!waiting) waiting = now
          if (now - waiting > 5000) throw new Error('等待解码超时')
          scheduler.schedule()
        } else {
          waiting = 0
          compositor.paint(plan, draw)
          last = frame
          if (!ready) { ready = true; host.ready() }
        }
      }
      if (playing) scheduler.schedule()
    } catch (error) { fail(error) }
  }
  return {
    render(inputs, initial) {
      plan = inputs.inputProps.plan
      mixer.update(plan)
      const current = clock.snapshot()
      if (current.playing) mixer.start()
      graph = buildRenderGraph(plan, true)
      clock.configure(plan, inputs.loop, ready ? current.frame : initial)
      const factor = plan.previewQuality === 'low' ? 0.5 : 1
      const w = Math.round(plan.width * factor), h = Math.round(plan.height * factor)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      scheduler.schedule()
    },
    isPlaying: () => clock.snapshot().playing, getCurrentFrame: () => clock.snapshot().frame, seekTo,
    alignFrame(at) { if (at !== clock.snapshot().frame) seekTo(at) },
    play() {
      if (clock.snapshot().playing || disposed) return
      mixer.start()
      const { frame } = clock.play()
      host.frame(frame)
      host.playing(true)
      scheduler.schedule()
    },
    pause,
    dispose() {
      disposed = true
      pause()
      scheduler.dispose()
      for (const item of pool.values()) release(item)
      canvas.removeEventListener('webglcontextlost', lost)
      mixer.dispose()
      compositor.dispose()
      canvas.remove()
    },
  }
}
