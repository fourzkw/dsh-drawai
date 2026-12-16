// Real geometry, perspective and lighting, sampled only at project frames.
// One scratch WebGL context per document. Each clip keeps its own scene and
// 2D snapshot so different times can coexist in one texture group.
import {
  AmbientLight, DirectionalLight, Group, IcosahedronGeometry, Mesh, MeshPhysicalMaterial,
  PerspectiveCamera, Scene, SphereGeometry, TorusGeometry, TorusKnotGeometry, WebGLRenderer,
  CanvasTexture, EquirectangularReflectionMapping, SRGBColorSpace, ACESFilmicToneMapping,
} from 'three'
import { lensPass } from './three-focus.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { buildImportedModel, surfaceBias } from './glb-model.js'
import { clipKeyframeValue, LIGHT_FIELDS } from '../keyframes.js'
import { pictureDensity } from '../source-adapters.js'

const tau = Math.PI * 2
let device, idle, idleSignal, clients = 0

function cancelIdleRelease() {
  clearTimeout(idle)
  idleSignal?.removeEventListener('abort', releaseDevice)
  idleSignal = null
}

// Scene objects are disposed at every cut. Reuse just the shared renderer
// and lighting between 3D shots during playback. A pause, cache clear, or
// player disposal cancels the longer grace period immediately.
function releaseWhenIdle(signal) {
  cancelIdleRelease()
  if (signal && !signal.aborted) {
    idleSignal = signal
    signal.addEventListener('abort', releaseDevice, { once: true })
  }
  idle = setTimeout(releaseDevice, idleSignal ? 90000 : 600)
}

function studioLights() {
  // Procedural reflection studio. Keep it local and reproducible on every
  // worker. Linear filtering softens the highlight across the bevels.
  const card = document.createElement('canvas')
  card.width = 512
  card.height = 256
  const ctx = card.getContext('2d')
  const sky = ctx.createLinearGradient(0, 0, 0, 256)
  for (const [at, color] of [[0, '#16162c'], [.27, '#19182c'], [.47, '#484873'], [.58, '#19182b'], [.78, '#879cbd'], [1, '#fcfdff']])
    sky.addColorStop(at, color)
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 512, 256)
  for (const [x, y, w, h, color] of [[40, 112, 55, 82, '#feffff'], [347, 18, 11, 168, '#bedfff'],
    [225, 148, 121, 9, '#ffffff'], [145, 28, 16, 92, '#98adff'], [417, 50, 76, 44, '#ffffff']]) {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  const texture = new CanvasTexture(card)
  texture.mapping = EquirectangularReflectionMapping
  texture.colorSpace = SRGBColorSpace
  return texture
}

function releaseDevice() {
  cancelIdleRelease()
  if (!device) return
  const { environment, renderer } = device
  device.focus?.dispose()
  device = null
  environment.dispose()
  renderer.dispose()
  renderer.forceContextLoss()
}

function rendererFor(width, height) {
  if (device?.renderer.getContext().isContextLost()) releaseDevice()
  if (!device) {
    const renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: false })
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.12
    device = { renderer, environment: studioLights() }
  }
  const { renderer } = device
  if (renderer.domElement.width !== width || renderer.domElement.height !== height)
    renderer.setSize(width, height, false)
  return device
}

function buildModel(model, front, trim) {
  const object = new Group()
  function add(shape, material, x = 0, y = 0, z = 0) {
    const mesh = new Mesh(shape, material)
    mesh.position.set(x, y, z)
    object.add(mesh)
    return mesh
  }
  if (model === 'cube') {
    const bevel = new RoundedBoxGeometry(.57, .57, .57, 3, .08)
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      if (!x && !y && !z) continue
      add(bevel, (Math.abs(x) + Math.abs(y) + Math.abs(z) === 1) ? trim : front, x * .635, y * .635, z * .635)
    }
  } else if (model === 'rings') {
    add(new IcosahedronGeometry(.47, 1), trim)
    for (let i = 0; i < 4; i++) add(new TorusGeometry(.68 + .24 * i, .074, 18, 92), i === 1 ? trim : front)
  } else if (model === 'crystal') {
    add(new IcosahedronGeometry(1.08, 0), front)
    add(new IcosahedronGeometry(1.28, 0), trim)
    const orb = new SphereGeometry(.075, 16, 12)
    const vertices = object.children[1].geometry.attributes.position
    const seen = new Set()
    for (let i = 0; i < vertices.count; i++) {
      const xyz = [vertices.getX(i), vertices.getY(i), vertices.getZ(i)]
      if (seen.has(xyz.join())) continue
      seen.add(xyz.join())
      add(orb, trim, ...xyz)
    }
  } else {
    add(new TorusKnotGeometry(.82, .27, 184, 26, 2, 3), front)
    add(new SphereGeometry(.155, 28, 20), trim)
  }
  return object
}

function freeModel(object) {
  if (!object) return
  for (const geometry of new Set(object.children.map((child) => child.geometry))) geometry.dispose()
  object.removeFromParent()
}

export function createPlayer(canvas) {
  cancelIdleRelease()
  clients++
  const snapshot = canvas.getContext('2d')
  const scene = new Scene()
  const camera = new PerspectiveCamera(35, 1, .1, 40)
  const front = new MeshPhysicalMaterial({ clearcoat: .52, clearcoatRoughness: .2 })
  const trim = new MeshPhysicalMaterial({ roughness: .24, metalness: .28 })
  const cage = new MeshPhysicalMaterial({ wireframe: true })
  const ambient = new AmbientLight(0xffffff, LIGHT_FIELDS.ambientPower.initial)
  scene.add(ambient)
  function light(color, power, x, y, z) {
    const lamp = new DirectionalLight(color, power)
    lamp.position.set(x, y, z)
    scene.add(lamp)
    return lamp
  }
  const key = light(0xffffff, LIGHT_FIELDS.keyPower.initial, -2.8, 4, 4)
  const fill = light(0x809fff, LIGHT_FIELDS.fillPower.initial, 2.6, -1, -3)
  const rim = light(0xfff8e9, LIGHT_FIELDS.rimPower.initial, 2, 2, -4)
  let object, model, surface, payload, imported, playback
  let preparing, prepared, failure
  function waitFor(task) {
    preparing = task.catch((error) => { failure = error }).finally(() => { preparing = null })
    return false
  }
  function release() {
    if (imported) imported.dispose()
    else freeModel(object)
    imported = object = model = payload = surface = undefined
  }
  function dispose() {
    // Three polls each pending material. Disposing it while the program
    // is linking would invalidate the poll on a rapid seek or pause.
    if (preparing) { preparing.then(dispose); return }
    release()
    front.dispose()
    trim.dispose()
    cage.dispose()
    scene.clear()
    if (!--clients) releaseWhenIdle(playback)
  }
  return {
    get pending() { return preparing },
    // The color snapshot is already owned by the layer. Consume this
    // transient grayscale depth view synchronously before reusing the device.
    depth() {
      const { width, height } = canvas
      const { renderer } = rendererFor(width, height)
      device.focus ||= lensPass(renderer)
      device.focus.draw(scene, camera, width, height, 0, 0, true)
      return renderer.domElement
    },
    paint(clip, frame, plan, localFrame = frame, playbackSignal, prewarm) {
      if (failure) throw failure
      if (preparing) return false
      playback = playbackSignal
      const { graphic } = clip
      const { width, height } = plan
      const ratio = pictureDensity(plan)
      const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio))
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      const { renderer, environment } = rendererFor(w, h)
      scene.environment = environment
      camera.aspect = w / h
      camera.position.z = 5.95 / Math.min(camera.aspect, 1)
      const at = (property, fallback) => clipKeyframeValue(clip, property, localFrame, fallback)
      const zoom = at('camera.zoom', graphic.zoom ?? 1)
      const cx = at('camera.centerX', graphic.centerX ?? 0) / 100
      const cy = at('camera.centerY', graphic.centerY ?? 0) / 100
      const margin = (1 - 1 / zoom) / 2
      // Off-axis projection keeps the vanishing point and fills only the
      // output surface. Even at 8x, this allocates no enlarged frame.
      camera.setViewOffset(w, h, w * (cx + margin), h * (cy + margin), w / zoom, h / zoom)
      const tilt = at('model.tilt', graphic.tilt) * Math.PI / 180
      const phase = frame / Math.max(1, clip.sourceDurationFrames) * tau * graphic.turns
      if (model !== graphic.model || payload !== graphic.glb?.data) {
        release()
        if (graphic.model === 'glb') imported = buildImportedModel(graphic.glb, front)
        payload = graphic.glb?.data
        model = graphic.model
        surface = undefined
        object = imported?.object || buildModel(model, front, trim)
        if (model === 'crystal') object.children[1].material = cage
        scene.add(object)
        if (imported?.loadImages) return waitFor(imported.loadImages())
      }
      if (surface !== graphic.surface) {
        surface = graphic.surface
        imported?.surface(surface)
        front.wireframe = surface === 'wire'
        front.flatShading = model === 'crystal'
        front.needsUpdate = true
      }
      front.color.set(graphic.accent)
      const readLight = (name) => at('light.' + name, graphic[name] ?? LIGHT_FIELDS[name].initial)
      const angle = readLight('keyAngle') * Math.PI / 180
      key.position.set(-2.8 * Math.cos(angle) + 4 * Math.sin(angle), 4, 4 * Math.cos(angle) + 2.8 * Math.sin(angle))
      key.intensity = readLight('keyPower')
      fill.intensity = readLight('fillPower')
      rim.intensity = readLight('rimPower')
      ambient.intensity = readLight('ambientPower')
      scene.environmentIntensity = readLight('reflection')
      const rough = at('material.roughnessBias', graphic.roughnessBias ?? 0)
      const metal = at('material.metalnessBias', graphic.metalnessBias ?? 0)
      if (imported && surface === 'original') imported.bias(rough, metal)
      else surfaceBias(front, surface === 'metal' ? .21 : .38, surface === 'metal' ? .88 : .26, rough, metal)
      key.color.set(graphic.color)
      trim.color.set(graphic.color)
      cage.color.set(graphic.color)
      if (imported) {
        object.rotation.set(tilt, phase + at('model.yaw', graphic.yaw) * Math.PI / 180,
          at('model.roll', graphic.roll) * Math.PI / 180)
        imported.animate(clip, localFrame, 2 * camera.position.z * Math.tan(camera.fov * Math.PI / 360) / height, frame / plan.fps)
      } else object.rotation.set(tilt + Math.sin(phase) * .11, phase + .42, -.16)
      if (model === 'rings') for (let i = 1; i <= 4; i++) {
        object.children[i].rotation.set(.29 * i + phase * (i % 2 ? 1 : -1), .53 * i, .23 * i)
      }
      if (model === 'knot') object.children[1].position.set(1.6 * Math.sin(phase), .37 * Math.cos(phase * 2), 1.6 * Math.cos(phase))
      renderer.setClearColor(graphic.background === 'transparent' ? 0 : graphic.background, graphic.background === 'transparent' ? 0 : 1)
      if (prewarm && prepared !== clip) {
        prepared = clip
        return waitFor(renderer.compileAsync(scene, camera))
      }
      const blur = at('camera.focusBlur', graphic.focusBlur ?? 0)
      if (blur > 0) {
        device.focus ||= lensPass(renderer)
        device.focus.draw(scene, camera, w, h, at('camera.focusDistance', graphic.focusDistance ?? 5.95), blur)
      } else renderer.render(scene, camera)
      snapshot.globalCompositeOperation = 'copy'
      snapshot.drawImage(renderer.domElement, 0, 0)
    },
    dispose,
  }
}
