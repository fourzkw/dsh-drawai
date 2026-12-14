import {
  Box3, BufferAttribute, BufferGeometry, Color, DoubleSide, FrontSide,
  Group, Mesh, MeshStandardMaterial, Vector3,
} from 'three'
import { decodeGlb } from '../glb.js'
import { elementTransform } from '../keyframes.js'

const unitRange = (x) => Math.min(1, Math.max(0, x))
export function surfaceBias(material, rough, metal, roughnessBias, metalnessBias) {
  material.roughness = unitRange(rough + roughnessBias)
  material.metalness = unitRange(metal + metalnessBias)
}

// Each imported mesh may occur in many transformed nodes. Share its buffers
// and original materials within this instance. The scene owner supplies the
// optional workbench material, which is never disposed here.
export function buildImportedModel(glb, override) {
  const { roots } = decodeGlb(glb)
  const geometries = new Map(), materials = new Map()
  const object = new Group(), content = new Group(), parts = [], targets = []
  let animated = false
  function shape(part) {
    if (geometries.has(part)) return geometries.get(part)
    const geometry = new BufferGeometry()
    const attr = (field) => new BufferAttribute(field.values, field.lanes)
    geometry.setAttribute('position', attr(part.position))
    if (part.index) geometry.setIndex(attr(part.index))
    if (part.color) geometry.setAttribute('color', attr(part.color))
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
    variants.set(vertexColors, material)
    return material
  }
  function build(node, parent) {
    const group = new Group()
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
    const delta = new Group()
    group.add(delta)
    const target = { id: node.id, delta, parent, opacity: 1, moved: false }
    targets.push(target)
    for (const part of node.parts) {
      const material = original(part)
      const mesh = new Mesh(shape(part), material)
      parts.push({ mesh, material, target, base: material })
      delta.add(mesh)
    }
    for (const child of node.children) delta.add(build(child, target))
    return group
  }
  function dispose() {
    for (const part of parts) part.fade?.dispose()
    for (const geometry of geometries.values()) geometry.dispose()
    for (const variants of materials.values()) for (const item of variants.values()) item.dispose()
    object.removeFromParent()
  }
  try {
    for (const root of roots) content.add(build(root))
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
    animate(clip, frame, pixel) {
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
