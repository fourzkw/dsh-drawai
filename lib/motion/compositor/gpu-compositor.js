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
    out vec2 box;
    out vec2 stage;
    void main() {
      vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) - 0.5;
      float s = sin(angle), c = cos(angle);
      vec2 p = mat2(c,s,-s,c) * (corner * size * zoom) + offset;
      gl_Position = vec4(p / size * vec2(2.,-2.), 0., 1.);
      uv = corner * fit + 0.5;
      box = corner + 0.5;
      stage = p / size + 0.5;
    }`)
  attach(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    uniform sampler2D image;
    uniform float opacity;
    uniform vec2 size;
    uniform vec4 cropBox;
    uniform vec4 wipeBox;
    uniform int maskKind;
    uniform int colorMode;
    uniform vec3 grade;
    uniform vec2 hue;
    in vec2 uv;
    in vec2 box;
    in vec2 stage;
    out vec4 color;

    bool outside(vec2 p, vec4 bounds) {
      return any(lessThan(p, bounds.xy)) || any(greaterThanEqual(p, bounds.zw));
    }

    // Mask geometry is in the layer's own box, independent of source
    // aspect ratio, crop, project rotation or the preview quality scale.
    float coverage() {
      if (maskKind == 0) return 1.;
      vec2 p = abs(box - .5);
      if (maskKind == 1) p *= size / min(size.x, size.y);
      if (maskKind == 3) p = max(p - .42, 0.) / .16;
      float d = length(p) - .5;
      return clamp(.5 - d / max(fwidth(d), .00001), 0., 1.);
    }

    vec3 saturateColor(vec3 rgb, float amount) {
      float y = dot(rgb, vec3(.213, .715, .072));
      return clamp(mix(vec3(y), rgb, amount), 0., 1.);
    }

    vec3 adjust(vec3 rgb) {
      if (colorMode == 1) rgb = vec3(dot(rgb, vec3(.2126,.7152,.0722)));
      if (colorMode == 2) rgb = clamp(vec3(
        dot(rgb, vec3(.393,.769,.189)), dot(rgb, vec3(.349,.686,.168)),
        dot(rgb, vec3(.272,.534,.131))), 0., 1.);
      if (colorMode == 3) rgb = clamp((rgb - .5) * 1.3 + .5, 0., 1.);
      if (colorMode == 4) rgb = saturateColor(rgb, 1.6);
      // CSS filter order is significant. Keep the exact same order used
      // for isolated DOM layers and the compatibility renderer.
      if (grade.x != 1.) rgb = clamp(rgb * grade.x, 0., 1.);
      if (grade.y != 1.) rgb = clamp((rgb - .5) * grade.y + .5, 0., 1.);
      if (grade.z != 1.) rgb = saturateColor(rgb, grade.z);
      if (hue.x != 1.) {
        float y = dot(rgb, vec3(.213,.715,.072));
        vec3 crossTerm = vec3(rgb.b - y, dot(rgb, vec3(.143,.140,-.283)), y - rgb.r);
        rgb = clamp(mix(vec3(y), rgb, hue.x) + hue.y * crossTerm, 0., 1.);
      }
      return rgb;
    }

    void main() {
      float alpha = coverage() * opacity;
      if (outside(uv, vec4(0.,0.,1.,1.)) || outside(box, cropBox) || outside(stage, wipeBox) || alpha <= 0.) discard;
      vec4 texel = texture(image, uv);
      if (texel.a > 0. && (colorMode != 0 || any(notEqual(grade, vec3(1.))) || hue.x != 1.))
        texel.rgb = adjust(texel.rgb / texel.a) * texel.a;
      color = texel * alpha;
    }`)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const uniform = Object.fromEntries(['size', 'offset', 'fit', 'zoom', 'angle', 'opacity',
    'cropBox', 'wipeBox', 'maskKind', 'colorMode', 'grade', 'hue']
    .map((key) => [key, gl.getUniformLocation(program, key)]))
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const textures = new Map()
  const masks = { circle: 1, ellipse: 2, rounded: 3 }
  const effects = { grayscale: 1, sepia: 2, contrast: 3, saturate: 4 }
  function setBounds(target, insets, factor) {
    if (!insets) { gl.uniform4f(target, 0, 0, 1, 1); return }
    const [top, right, bottom, left] = insets
    gl.uniform4f(target, left * factor, top * factor, 1 - right * factor, 1 - bottom * factor)
  }
  function setAppearance(appearance, wipe) {
    setBounds(uniform.cropBox, appearance?.crop, .01)
    // Wipes are in project space and may cross transformed layers.
    setBounds(uniform.wipeBox, wipe, 1)
    gl.uniform1i(uniform.maskKind, masks[appearance?.mask] || 0)
    gl.uniform1i(uniform.colorMode, effects[appearance?.effect] || 0)
    const { brightness = 100, contrast = 100, saturation = 100, hue = 0 } = appearance?.grade || {}
    gl.uniform3f(uniform.grade, brightness / 100, contrast / 100, saturation / 100)
    const radians = hue * Math.PI / 180
    gl.uniform2f(uniform.hue, Math.cos(radians), Math.sin(radians))
  }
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
      for (const { element: media, row: { state, effect, clip, wipe } } of layers) {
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
        setAppearance(clip.appearance, wipe)
        try {
          upload(media)
        } catch (cause) {
          const texture = textures.get(media)
          if (texture) { textures.delete(media); gl.deleteTexture(texture) }
          if (gl.isContextLost()) throw cause
          const error = new Error('无法上传图层纹理 ' + clip.id, { cause })
          error.texture = media
          throw error
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
    },
    isLost() { return gl.isContextLost() },
    idle() { release() },
    dispose() {
      release()
      gl.deleteProgram(program)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
