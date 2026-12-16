// One transient depth buffer per shared renderer, independent of layer count.
// The depth pass is opt-in. Zero radius retains the original MSAA path.
import { WebGLRenderTarget, DepthTexture, ShaderMaterial, Mesh, PlaneGeometry, OrthographicCamera,
  Scene, Vector2, HalfFloatType, UnsignedByteType, NoBlending } from 'three'

export function lensPass(renderer) {
  const hdr = renderer.extensions.has('EXT_color_buffer_float')
  const target = new WebGLRenderTarget(1, 1, {
    type: hdr ? HalfFloatType : UnsignedByteType,
    depthTexture: new DepthTexture(1, 1),
  })
  const uniforms = {
    lensImage: { value: target.texture }, depthBuffer: { value: target.depthTexture },
    planes: { value: new Vector2() }, pixel: { value: new Vector2() },
    focus: { value: 0 }, radius: { value: 0 }, depthOnly: { value: false },
  }
  const material = new ShaderMaterial({
    depthTest: false, depthWrite: false, blending: NoBlending, uniforms,
    vertexShader: `varying vec2 p;
      void main(){ p=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader: `varying vec2 p;
      uniform sampler2D lensImage, depthBuffer;
      uniform vec2 planes, pixel;
      uniform float focus, radius;
      uniform bool depthOnly;
      float distanceAt(vec2 uv) {
        float d = texture2D(depthBuffer, uv).r;
        return planes.x * planes.y / mix(planes.y, planes.x, d);
      }
      float coc(float z) {
        return radius * clamp(abs(z - focus) * 5.95 / max(z, 0.1), 0.0, 1.0);
      }
      void main(){
        float center = distanceAt(p);
        if (depthOnly) {
          gl_FragColor = vec4(vec3(clamp((center-planes.x)/(planes.y-planes.x), 0., 1.)), 1.);
          return;
        }
        float spread = coc(center);
        vec4 acc = texture2D(lensImage,p);
        float weights = 1.0;
        if (spread > 0.05) {
          // Equal-area disk, fixed phase across seeks. Reject sharp foreground
          // samples when defocusing the background at a silhouette.
          vec2 dir = vec2(1.,0.);
          for(int i=0;i<20;i++){
            dir = mat2(-0.73736888,0.67549029,-0.67549029,-0.73736888) * dir;
            float r = spread * sqrt((float(i)+0.5)/20.0);
            vec2 uv = p + pixel * r * dir;
            float z = distanceAt(uv);
            float weight = z < center - .04 ? smoothstep(r-.55,r+.55,coc(z)) : 1.;
            acc += texture2D(lensImage,uv) * weight;
            weights += weight;
          }
        }
        vec4 litColor = acc / weights;
        gl_FragColor = vec4(litColor.rgb / max(litColor.a, .0001),litColor.a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
      }`,
  })
  const scene = new Scene(), camera = new OrthographicCamera(-1,1,1,-1,0,1)
  const quad = new Mesh(new PlaneGeometry(2, 2), material)
  quad.frustumCulled = false
  scene.add(quad)
  let failed
  return {
    draw(source, lens, w, h, distance, radius, depthOnly = false) {
      if (w * h > 9 * 1024 * 1024) throw Error('三维景深超过单层 9 Mpx 预算，请降低分辨率或将弥散半径设为 0')
      if (failed) throw failed
      target.setSize(w, h)
      uniforms.planes.value.set(lens.near, lens.far)
      uniforms.pixel.value.set(1 / w, 1 / h)
      uniforms.focus.value = distance
      uniforms.depthOnly.value = depthOnly
      uniforms.radius.value = radius * h / 1080
      const previous = renderer.getRenderTarget()
      try {
        renderer.setRenderTarget(target)
        renderer.render(source, lens)
      } finally {
        renderer.setRenderTarget(previous)
      }
      const saved = renderer.debug.onShaderError
      renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
        failed = Error('三维景深着色器编译失败 ' + (gl.getShaderInfoLog(fragment) || gl.getProgramInfoLog(program)))
      }
      try {
        renderer.render(scene, camera)
        if (failed) throw failed
      } finally {
        renderer.debug.onShaderError = saved
      }
    },
    dispose() {
      target.dispose()
      quad.geometry.dispose()
      material.dispose()
    },
  }
}
