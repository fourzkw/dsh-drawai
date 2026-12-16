// Serialized into the opaque worker. Every frame starts with clean targets.
// Intermediate textures exist only in this context, and each pass sees
// images, frame inputs and *earlier* passes, never its own attachment.
export function shaderPipeline(surface, data) {
  const gl = surface.getContext('webgl2', { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true })
  if (!gl) throw Error('GLSL 需要 WebGL 2')
  const channels = new Map()
  function texture(name, image) {
    const slot = channels.size
    if (slot >= gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)) throw Error('Shader 纹理通道不足 ' + name)
    const handle = gl.createTexture()
    if (!handle) throw Error('无法创建 Shader 纹理 ' + name)
    channels.set(name, slot)
    gl.activeTexture(gl.TEXTURE0 + slot)
    gl.bindTexture(gl.TEXTURE_2D, handle)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    return handle
  }
  for (const [name, image] of Object.entries(data.assets)) texture('image_' + name, image)
  for (const name of data.inputNames) texture('input_' + name)

  function build({ name, source, scale = 1 }, final) {
    const width = Math.max(1, Math.round(surface.width * scale))
    const height = Math.max(1, Math.round(surface.height * scale))
    const label = 'GLSL ' + (final ? '主输出' : '通道 ' + name) + ' · '
    const program = gl.createProgram()
    function compile(kind, code) {
      const part = gl.createShader(kind)
      gl.shaderSource(part, code)
      gl.compileShader(part)
      if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw Error(label + gl.getShaderInfoLog(part))
      gl.attachShader(program, part)
      gl.deleteShader(part)
    }
    compile(gl.VERTEX_SHADER, '#version 300 es\nout vec2 uv;\nvoid main(){uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(uv*2.-1.,0.,1.);}')
    const uniforms = data.controls.map((c) => 'uniform ' + (c.type === 'color' ? 'vec3' : 'float') + ' p_' + c.name + ';')
    for (const key of channels.keys()) uniforms.push('uniform sampler2D ' + key + ';')
    compile(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;\nin vec2 uv;\nout vec4 outColor;\n' +
      'uniform vec2 resolution;\nuniform float time,frame,progress,seed;\n' + uniforms.join('\n') + '\n#line 1\n' + source)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(label + gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const loc = (key) => gl.getUniformLocation(program, key)
    gl.uniform2f(loc('resolution'), width, height)
    gl.uniform1f(loc('seed'), data.seed)
    for (const [key, slot] of channels) gl.uniform1i(loc(key), slot)
    let target = null
    if (!final) {
      const color = texture('pass_' + name)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height)
      target = gl.createFramebuffer()
      if (!target) throw Error(label + '无法创建中间缓冲')
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error(label + '中间缓冲不可用')
    }
    const clock = ['frame', 'progress', 'time'].map((key) => [key, loc(key)])
    const props = data.controls.map(({ name }) => [name, loc('p_' + name)])
    return (api) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      gl.useProgram(program)
      for (const [key, id] of clock) gl.uniform1f(id, api[key])
      for (const [name, id] of props) {
        const value = api.props[name]
        if (typeof value === 'string') gl.uniform3f(id, ...value.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255))
        else gl.uniform1f(id, +value)
      }
      gl.viewport(0, 0, width, height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (gl.getError() !== gl.NO_ERROR) throw Error(label + '着色器输出失败')
    }
  }
  const passes = data.passes.map((pass) => build(pass, false))
  passes.push(build({ source: data.shader }, true))
  return async (api) => {
    if (gl.isContextLost()) throw Error('代码场景 WebGL 上下文丢失')
    for (const name of data.inputNames) {
      // UNPACK_FLIP_Y_WEBGL is ignored for ImageBitmap. Normalize only new
      // dynamic inputs, retaining the legacy image_* convention.
      const image = await createImageBitmap(api.inputs[name], { imageOrientation: 'flipY', premultiplyAlpha: 'none' })
      try {
        gl.activeTexture(gl.TEXTURE0 + channels.get('input_' + name))
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      } finally { image.close() }
    }
    for (const paint of passes) paint(api)
  }
}
