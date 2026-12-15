import {
  Box3, BufferAttribute, BufferGeometry, Color, DoubleSide, FrontSide,
  Bone, Group, Matrix4, Mesh, Skeleton, SkinnedMesh, Quaternion, MeshStandardMaterial, Vector3, Texture, SRGBColorSpace,
  ClampToEdgeWrapping, MirroredRepeatWrapping, RepeatWrapping, NearestFilter, LinearFilter,
  NearestMipmapNearestFilter, LinearMipmapNearestFilter, NearestMipmapLinearFilter, LinearMipmapLinearFilter,
} from 'three'
import { decodeGlb } from '../glb.js'
import { glbAnimationTime, sampleGlbTrack } from '../glb-animation.js'
import { clipKeyframeValue, elementTransform } from '../keyframes.js'

const unitRange = (x) => Math.min(1, Math.max(0, x))
const wrap = { 33071: ClampToEdgeWrapping, 33648: MirroredRepeatWrapping, 10497: RepeatWrapping }
const filter = {
  9728: NearestFilter, 9729: LinearFilter, 9984: NearestMipmapNearestFilter, 9985: LinearMipmapNearestFilter,
  9986: NearestMipmapLinearFilter, 9987: LinearMipmapLinearFilter,
}
export function surfaceBias(material, rough, metal, roughnessBias, metalnessBias) {
  material.roughness = unitRange(rough + roughnessBias)
  material.metalness = unitRange(metal + metalnessBias)
}

// Each imported mesh may occur in many transformed nodes. Share its buffers
// and original materials within this instance. The scene owner supplies the
// optional workbench material, which is never disposed here.
export function buildImportedModel(glb, override) {
  const { roots, animations, summary } = decodeGlb(glb)
  const jointIds = new Set(summary.jointIds)
  const bones = new Map(), skeletons = new Map(), bindings = []
  const geometries = new Map(), materials = new Map()
  const colors = new Map(), channels = new Map(), images = new Map()
  function texture(spec, srgb = false) {
    const cache = srgb ? colors : channels
    if (cache.has(spec)) return cache.get(spec)
    const { sampler, image } = spec
    const map = new Texture()
    map.flipY = false
    if (srgb) map.colorSpace = SRGBColorSpace
    map.wrapS = wrap[sampler.wrapS]
    map.wrapT = wrap[sampler.wrapT]
    map.magFilter = filter[sampler.magFilter]
    map.minFilter = filter[sampler.minFilter]
    map.generateMipmaps = sampler.minFilter >= 9984
    cache.set(spec, map)
    if (!images.has(image)) images.set(image, { maps: [] })
    images.get(image).maps.push(map)
    return map
  }
  // Images referenced by several material channels decode once per model.
  // Color and data textures must still have different GPU formats.
  async function loadImages() {
    for (const [{ bytes, mime, width, height }, entry] of images) {
      try {
        const blob = new Blob([bytes], { type: mime })
        entry.bitmap = await createImageBitmap(blob, {
          imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
        })
      } catch { throw new Error('GLB 模型贴图解码失败，请重新嵌入静态 PNG 或 JPEG') }
      if (entry.bitmap.width !== width || entry.bitmap.height !== height) throw new Error('GLB 模型贴图尺寸不一致')
      for (const map of entry.maps) {
        map.image = entry.bitmap
        map.needsUpdate = true
      }
    }
  }
  const object = new Group(), content = new Group(), parts = [], targets = []
  const nodes = new Map(), sample = new Float64Array(8), other = new Float64Array(8), mixed = new Float64Array(8)
  const morphs = []
  let activeTake, activeSecond, pairs = []
  let animated = false
  function shape(part) {
    if (geometries.has(part)) return geometries.get(part)
    const geometry = new BufferGeometry()
    const attr = (field) => new BufferAttribute(field.values, field.lanes)
    geometry.setAttribute('position', attr(part.position))
    if (part.influences) {
      geometry.setAttribute('skinIndex', attr(part.influences.indices))
      geometry.setAttribute('skinWeight', attr(part.influences.weights))
    }
    if (part.targets.length) {
      geometry.morphTargetsRelative = true
      geometry.morphAttributes.position = part.targets.map((t) => attr(t.position))
      if (part.targets[0].normal) geometry.morphAttributes.normal = part.targets.map((t) => attr(t.normal))
    }
    if (part.index) geometry.setIndex(attr(part.index))
    if (part.color) geometry.setAttribute('color', attr(part.color))
    if (part.uv) geometry.setAttribute('uv', attr(part.uv))
    if (part.normal) geometry.setAttribute('normal', attr(part.normal))
    else geometry.computeVertexNormals()
    geometries.set(part, geometry)
    return geometry
  }
  function original(part) {
    const spec = part.material
    if (!materials.has(spec)) materials.set(spec, new Map())
    const variants = materials.get(spec)
    const vertexColors = !!part.color
    if (variants.has(vertexColors)) return variants.get(vertexColors)
    const { color, metal, rough, glow, doubleSided, alphaMode, alphaCutoff } = spec
    const material = new MeshStandardMaterial({
      color: new Color().fromArray(color), emissive: new Color().fromArray(glow),
      metalness: metal, roughness: rough, side: doubleSided ? DoubleSide : FrontSide,
      opacity: alphaMode === 'OPAQUE' ? 1 : color[3], transparent: alphaMode === 'BLEND',
      depthWrite: alphaMode !== 'BLEND', alphaTest: alphaMode === 'MASK' ? alphaCutoff : 0, vertexColors,
    })
    const maps = spec.maps
    if (maps?.base) material.map = texture(maps.base, true)
    if (maps?.surface) material.roughnessMap = material.metalnessMap = texture(maps.surface)
    if (maps?.glow) material.emissiveMap = texture(maps.glow, true)
    if (maps?.normal) {
      material.normalMap = texture(maps.normal)
      material.normalScale.setScalar(spec.normalScale)
    }
    if (maps?.occlusion) {
      material.aoMap = texture(maps.occlusion)
      material.aoMapIntensity = spec.strength
    }
    variants.set(vertexColors, material)
    return material
  }
  function build(node, parent) {
    const group = new Group()
    group.name = node.id
    const meshes = []
    if (animations.length) nodes.set(node.id, { node, group, meshes })
    if (node.weights.length) morphs.push({ node, meshes })
    if (node.matrix) {
      group.matrixAutoUpdate = false
      group.matrix.fromArray(node.matrix)
    } else {
      group.position.fromArray(node.translation)
      group.quaternion.fromArray(node.rotation).normalize()
      group.scale.fromArray(node.scale)
    }
    // Preserve the imported matrix. Animate a separate local group so
    // repeated seeks cannot accumulate offsets or rotate the authored axes.
    // Skin binds to the editable delta below each authored joint. Both
    // take playback and workbench offsets therefore move its children.
    const delta = jointIds.has(node.id) ? new Bone() : new Group()
    if (delta.isBone) bones.set(node.id, delta)
    group.add(delta)
    const target = { id: node.id, delta, parent, opacity: 1, moved: false }
    targets.push(target)
    for (const part of node.parts) {
      const material = original(part)
      const mesh = node.skin ? new SkinnedMesh(shape(part), material) : new Mesh(shape(part), material)
      if (node.skin) {
        // The rest-pose sphere is not a valid bound for animated limbs.
        mesh.normalizeSkinWeights()
        mesh.frustumCulled = false
        bindings.push({ mesh, skin: node.skin })
      }
      if (node.weights.length) {
        meshes.push(mesh)
        mesh.morphTargetInfluences = [...node.weights]
      }
      parts.push({ mesh, material, target, base: material })
      delta.add(mesh)
    }
    for (const child of node.children) delta.add(build(child, target))
    return group
  }
  function applyTrack(track, data) {
    const { group, meshes } = nodes.get(track.id)
    if (track.rotation) group.quaternion.fromArray(data).normalize()
    else if (track.path === 'translation') group.position.fromArray(data)
    else if (track.path === 'weights') {
      for (const mesh of meshes) for (let i = 0; i < track.width; i++) mesh.morphTargetInfluences[i] = data[i]
    } else group.scale.fromArray(data)
  }

  // Pair the union of the two tracks, including properties absent from
  // either take. Always blend against the authored rest pose, never against
  // the previous frame. Rotation follows the shortest quaternion arc.
  function playTake(clip, frame, seconds) {
    const { graphic } = clip
    const take = animations[graphic.glbTake ?? 0]
    const second = animations[graphic.blendTake ?? -1]
    if (activeTake !== take || activeSecond !== second) {
      for (const { track, rest } of pairs) applyTrack(track, rest)
      const rows = new Map()
      for (const [name, action] of [['a', take], ['b', second]]) for (const track of action?.tracks || []) {
        const key = track.id + '/' + track.path
        if (!rows.has(key)) rows.set(key, { track, rest: nodes.get(track.id).node[track.path] })
        rows.get(key)[name] = track
      }
      activeTake = take
      activeSecond = second
      pairs = [...rows.values()]
    }
    const progress = clipKeyframeValue(clip, 'model.progress', frame, null)
    const clock = (origin) => !origin ? 0 : progress == null ? glbAnimationTime(graphic, origin.duration, seconds) :
      origin.duration * progress / 100
    const t0 = clock(take), t1 = clock(second)
    const blend = clipKeyframeValue(clip, 'model.blend', frame, graphic.blend ?? 0) / 100
    for (const { a, b, track, rest } of pairs) {
      const left = a ? sampleGlbTrack(a, t0, sample) : rest
      if (!blend) { applyTrack(track, left); continue }
      const right = b ? sampleGlbTrack(b, t1, other) : rest
      if (track.rotation) Quaternion.slerpFlat(mixed, 0, left, 0, right, 0, blend)
      else for (let i = 0; i < track.width; i++) mixed[i] = left[i] + (right[i] - left[i]) * blend
      applyTrack(track, mixed)
    }
  }
  function bindSkins() {
    for (const { mesh, skin } of bindings) {
      if (!skeletons.has(skin)) {
        const joints = skin.joints.map((i) => bones.get('node-' + i))
        const inverses = joints.map((_, i) => skin.inverse ? new Matrix4().fromArray(skin.inverse, i * 16) : new Matrix4())
        skeletons.set(skin, new Skeleton(joints, inverses))
      }
      // glTF joint matrices map rest vertices into the joint hierarchy.
      // Identity plus attached mode cancels the skinned mesh node transform.
      mesh.bind(skeletons.get(skin), new Matrix4())
    }
    content.updateMatrixWorld(true)
  }
  function dispose() {
    for (const rig of skeletons.values()) rig.dispose()
    for (const part of parts) part.fade?.dispose()
    for (const geometry of geometries.values()) geometry.dispose()
    for (const variants of materials.values()) for (const item of variants.values()) item.dispose()
    for (const cache of [colors, channels]) for (const map of cache.values()) map.dispose()
    for (const entry of images.values()) entry.bitmap?.close()
    object.removeFromParent()
  }
  try {
    for (const root of roots) content.add(build(root))
    if (bindings.length) bindSkins()
    const bounds = new Box3().setFromObject(content, true)
    const length = bounds.getSize(new Vector3()).length()
    if (!(length > 0) || !Number.isFinite(length)) throw new Error('GLB 模型的空间范围为空')
    content.position.copy(bounds.getCenter(new Vector3())).negate()
    object.scale.setScalar(3.25 / length)
    object.add(content)
  } catch (error) {
    dispose()
    throw error
  }
  return {
    object,
    loadImages: images.size ? loadImages : null,
    surface(mode) {
      for (const part of parts) {
        part.fade?.dispose()
        part.fade = null
        part.base = part.mesh.material = mode === 'original' ? part.material : override
      }
    },
    // Read from the imported descriptors, never from the last sampled
    // frame. Variants share material objects even when nodes are animated.
    bias(roughnessBias, metalnessBias) {
      for (const [spec, variants] of materials) {
        for (const material of variants.values()) {
          surfaceBias(material, spec.rough, spec.metal, roughnessBias, metalnessBias)
        }
      }
    },
    animate(clip, frame, pixel, sourceSeconds = 0) {
      for (const { node, meshes } of morphs) for (const mesh of meshes)
        for (let i = 0; i < node.weights.length; i++) mesh.morphTargetInfluences[i] = node.weights[i]
      if (animations.length) playTake(clip, frame, sourceSeconds)
      for (const { node, meshes } of morphs) {
        const overrides = clip.graphic.morphWeights?.[node.id]
        if (overrides) for (const mesh of meshes) for (let i = 0; i < overrides.length; i++)
          if (overrides[i] != null) mesh.morphTargetInfluences[i] = overrides[i]
      }
      const keys = clip.elementKeyframes
      if (!animated && !keys) return
      animated = !!keys
      const unit = pixel / object.scale.x
      for (const item of targets) {
        let opacity = item.parent?.opacity ?? 1
        if (keys && Object.hasOwn(keys, item.id)) {
          const pose = elementTransform(clip, item.id, frame)
          item.delta.position.set(pose.x * unit, -pose.y * unit, 0)
          item.delta.rotation.z = -pose.rotation * Math.PI / 180
          item.delta.scale.setScalar(pose.scale)
          item.moved = true
          opacity *= pose.opacity
        } else if (item.moved) {
          item.delta.position.set(0, 0, 0)
          item.delta.rotation.z = 0
          item.delta.scale.setScalar(1)
          item.moved = false
        }
        item.opacity = opacity
        item.delta.visible = opacity > 0
      }
      for (const part of parts) {
        const opacity = part.target.opacity
        if (opacity > 0 && opacity < 1) {
          if (!part.fade) {
            part.fade = part.base.clone()
            part.fade.transparent = true
            part.fade.depthWrite = false
          }
          part.fade.color.copy(part.base.color)
          part.fade.roughness = part.base.roughness
          part.fade.metalness = part.base.metalness
          part.fade.opacity = opacity * part.base.opacity
          part.mesh.material = part.fade
        } else part.mesh.material = part.base
      }
    },
    dispose,
  }
}
