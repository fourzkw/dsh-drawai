// The scene coordinate system is in project pixels. Texture coordinates
// scale independently for contain/cover, so rotations use the project centre.
export function createCompositor(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true })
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
  const textures = new Map()
  function upload(element) {
    const existing = textures.get(element)
    const texture = existing || gl.createTexture()
    if (!texture) throw new Error('GPU 纹理创建失败')
    gl.bindTexture(gl.TEXTURE_2D, texture)
    if (existing && (element.tagName === 'IMG' || typeof ImageBitmap === 'function' && element instanceof ImageBitmap)) return
    if (!existing) {
      textures.set(element, texture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, element)
    if (gl.getError() !== gl.NO_ERROR) throw new Error('无法上传画面纹理')
  }
  function release(keep) {
    for (const [element, texture] of textures) {
      if (keep?.has(element)) continue
      textures.delete(element)
      gl.deleteTexture(texture)
    }
  }
  return {
    paint({ width, height }, layers) {
      if (gl.isContextLost()) throw new Error('GPU 上下文丢失')
      release(new Set(layers.map((layer) => layer.element)))
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform2f(uniform.size, width, height)
      for (const { element: media, row: { state, effect } } of layers) {
        const { x, y, scale, rotation, fit } = state.transform
        const sx = width / (media.videoWidth || media.naturalWidth || media.width)
        const sy = height / (media.videoHeight || media.naturalHeight || media.height)
        const ratio = fit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy)
        gl.uniform2f(uniform.fit, fit === 'fill' ? 1 : sx / ratio, fit === 'fill' ? 1 : sy / ratio)
        gl.uniform2f(uniform.offset, x, y)
        gl.uniform1f(uniform.zoom, scale)
        gl.uniform1f(uniform.angle, rotation * Math.PI / 180)
        // Crossfades sum two premultiplied, weighted sources. Source-over
        // would attenuate the outgoing frame a second time.
        gl.blendFunc(gl.ONE, effect?.mixBlendMode === 'plus-lighter' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA)
        gl.uniform1f(uniform.opacity, state.opacity * (effect?.opacity ?? 1))
        upload(media)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
    },
    idle() { release() },
    dispose() {
      release()
      gl.deleteProgram(program)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
