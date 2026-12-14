import {
  Box3, BufferAttribute, BufferGeometry, Color, DoubleSide, FrontSide,
  Group, Mesh, MeshStandardMaterial, Vector3,
} from 'three'
import { decodeGlb } from '../glb.js'

// Each imported mesh may occur in many transformed nodes. Share its buffers
// and original materials within this instance. The scene owner supplies the
// optional workbench material, which is never disposed here.
export function buildImportedModel(glb, override) {
  const { roots } = decodeGlb(glb)
  const geometries = new Map(), materials = new Map()
  const object = new Group(), content = new Group(), parts = []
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
  function build(node) {
    const group = new Group()
    if (node.matrix) {
      group.matrixAutoUpdate = false
      group.matrix.fromArray(node.matrix)
    } else {
      group.position.fromArray(node.translation)
      group.quaternion.fromArray(node.rotation).normalize()
      group.scale.fromArray(node.scale)
    }
    for (const part of node.parts) {
      const material = original(part)
      const mesh = new Mesh(shape(part), material)
      parts.push({ mesh, material })
      group.add(mesh)
    }
    for (const child of node.children) group.add(build(child))
    return group
  }
  function dispose() {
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
      for (const { mesh, material } of parts) mesh.material = mode === 'original' ? material : override
    },
    dispose,
  }
}
