// An original mechanical flower. The three nested corollas, the hinged
// leaves and the small centrepiece use ordinary glTF animation channels.
import { BufferGeometry, CatmullRomCurve3, Color, Euler, Float32BufferAttribute, Quaternion,
  SphereGeometry, TorusGeometry, TubeGeometry, Vector3 } from 'three'
import { packGlb } from './motion-glb-fixture.mjs'

const pi = Math.PI
const quaternion = (x = 0, y = 0, z = 0) => new Quaternion().setFromEuler(new Euler(x, y, z, 'ZXY')).toArray()
const point = (t, u) => {
  const lobe = Math.pow(Math.max(.00006, Math.sin(pi * Math.pow(t, .96))), .66)
  const x = u * .46 * lobe * (.8 + .23 * t)
  const y = 1.72 * t
  const z = .14 * t * t + lobe * (.14 * u * u - .105 + .014 * Math.cos(4 * pi * u)) + x * (.19 - .38 * t)
  return new Vector3(x, y, z)
}
function petal() {
  const shape = new BufferGeometry(), p = [], c = [], indices = []
  const steps = 36, cols = 22
  for (let t = 0; t <= steps; t++) for (let u = 0; u <= cols; u++) {
    const s = t / steps, x = 2 * u / cols - 1
    p.push(...point(s, x).toArray())
    const brightness = (.11 + .89 * Math.pow(s, .64)) * (.82 + .18 * x * x)
    c.push(brightness, brightness, Math.min(1, brightness + .065))
    if (t * u) {
      const a = t * (cols + 1) + u, b = a - cols - 1
      indices.push(b - 1, b, a, a, a - 1, b - 1)
    }
  }
  shape.setAttribute('position', new Float32BufferAttribute(p, 3))
  shape.setAttribute('color', new Float32BufferAttribute(c, 3))
  shape.setIndex(indices)
  shape.computeVertexNormals()
  return shape
}
function filigree() {
  const points = []
  for (let n = 0; n <= 42; n++) points.push(point(n / 42, -.995))
  for (let n = 41; n > 0; n--) points.push(point(n / 42, .995))
  return new TubeGeometry(new CatmullRomCurve3(points, true), 92, .012, 6, true)
}

export function bloomModel(change) {
  const doc = { asset: { version: '2.0', generator: 'DrawAI / Flora' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [], accessors: [], bufferViews: [], buffers: [], materials: [], meshes: [], animations: [] }
  const parts = [], shapes = new Map()
  let offset = 0
  function accessor(typed, type, count, bounds) {
    const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength)
    const bufferView = doc.bufferViews.length
    doc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length })
    const pad = (4 - bytes.length % 4) % 4
    parts.push(bytes, Buffer.alloc(pad))
    offset += bytes.length + pad
    const componentType = typed instanceof Float32Array ? 5126 : typed instanceof Uint16Array ? 5123 : 5122
    doc.accessors.push({ bufferView, type, count, componentType, ...(componentType === 5122 && { normalized: true }), ...bounds })
    return doc.accessors.length - 1
  }
  function material(name, color, metallicFactor, roughnessFactor, glow = '#000000') {
    const baseColorFactor = [...new Color(color).toArray(), 1]
    return doc.materials.push({ name, doubleSided: true, emissiveFactor: new Color(glow).toArray(),
      pbrMetallicRoughness: { baseColorFactor, metallicFactor, roughnessFactor } }) - 1
  }
  function mesh(shape, material) {
    if (!shapes.has(shape)) {
      const { position, normal, color } = shape.attributes
      shape.computeBoundingBox()
      const attributes = {
        POSITION: accessor(position.array, 'VEC3', position.count, {
          min: shape.boundingBox.min.toArray(), max: shape.boundingBox.max.toArray() }),
        NORMAL: accessor(normal.array, 'VEC3', normal.count),
      }
      if (color) attributes.COLOR_0 = accessor(color.array, 'VEC3', color.count)
      shapes.set(shape, { attributes, indices: accessor(new Uint16Array(shape.index.array), 'SCALAR', shape.index.count) })
    }
    return doc.meshes.push({ primitives: [{ ...shapes.get(shape), material }] }) - 1
  }
  function node(parent, name, mesh, translation, rotation, scale) {
    const id = doc.nodes.push({ name, mesh, translation, rotation, scale }) - 1
    if (parent !== null) (doc.nodes[parent].children ??= []).push(id)
    return id
  }
  const take = (name) => {
    const animation = { name, samplers: [], channels: [] }
    doc.animations.push(animation)
    return (node, path, input, values, interpolation = 'LINEAR', compact = false) => {
      const times = Float32Array.from(input)
      const output = compact ? Int16Array.from(values.flat(), (n) => Math.round(n * 32767)) : Float32Array.from(values.flat())
      const lanes = path === 'rotation' ? 4 : 3
      const sampler = animation.samplers.push({ interpolation,
        input: accessor(times, 'SCALAR', times.length, { min: [times[0]], max: [times.at(-1)] }),
        output: accessor(output, 'VEC' + lanes, output.length / lanes) }) - 1
      animation.channels.push({ sampler, target: { node, path } })
    }
  }
  const open = take('初绽'), pulse = take('轻颤')
  const brass = material('brushed gold', '#efbd6c', .74, .25, '#1e1002')
  const rose = material('garnet', '#dc343c', .54, .23)
  const colors = [material('midnight enamel', '#107a83', .51, .27),
    material('blue jade', '#41ccb1', .42, .3), material('mother of pearl', '#fff0cd', .32, .25)]
  const pivot = node(null, 'clockwork')
  const surface = petal(), wire = mesh(filigree(), brass)
  const pearl = mesh(new SphereGeometry(1, 16, 12), brass)
  const crown = mesh(new SphereGeometry(.221, 40, 24), rose)
  const edge = mesh(new TorusGeometry(.26, .033, 10, 48), brass)
  const tray = mesh(new TorusGeometry(.54, .08, 10, 64), brass)
  const bed = mesh(new SphereGeometry(1, 44, 24), material('oxidised bronze', '#805637', .66, .41, '#1a0b04'))
  node(pivot, 'movement', bed, [0, 0, -.134], undefined, [.59, .59, .32])
  node(pivot, 'base', tray, [0, 0, -.23])
  node(pivot, 'gasket', tray, [0, 0, -.004], undefined, [.91, .91, .56])
  node(pivot, 'bridge', tray, [0, 0, .104], undefined, [.69, .69, .55])
  const heart = node(pivot, 'heart', undefined, [0, 0, .26])
  node(heart, 'spindle', bed, [0, 0, -.19], undefined, [.305, .305, .27])
  node(heart, 'socket', edge, [0, 0, -.096], undefined, [1.15, 1.15, 1.2])
  node(heart, 'ruby', crown)
  node(heart, 'rim', edge)
  for (let i = 0; i < 16; i++) {
    const phase = i * pi / 8
    node(heart, 'pollen_' + i, pearl, [.34 * Math.sin(phase), .34 * Math.cos(phase), .06], undefined, [.032, .032, .085])
  }
  const idle = [0, 0, 0]
  open(heart, 'translation', [0, 2.8, 3.9, 6], [
    idle, [0, 0, .13], idle, idle, [0, 0, .23], [0, 0, .22],
    [0, 0, .05], [0, 0, .48], idle, idle, [0, 0, .4], idle,
  ], 'CUBICSPLINE')
  pulse(heart, 'scale', [0, .5, 1, 1.5, 2], [1, .94, 1.14, .94, 1].map((a) => [a, a, a]), 'STEP')
  for (let layer = 0; layer < 3; layer++) {
    const count = [11, 9, 7][layer]
    const radius = [.56, .433, .34][layer]
    const blade = mesh(surface, colors[layer])
    const size = [1, .81, .61][layer]
    const ring = node(pivot, 'ring_' + layer, undefined, [0, 0, -.15 + .14 * layer])
    const spin = (layer === 1 ? 1 : -1) * (.36 + .15 * layer)
    open(ring, 'rotation', [0, 1.5, 3.3, 5.1, 6], [1, .98, .39, .05, 0].map((p) => quaternion(0, 0, p * spin)), 'LINEAR', true)
    for (let i = 0; i < count; i++) {
      const phase = i * pi * 2 / count + layer * .37
      const name = 'leaf_' + layer + '_' + i
      const axis = node(ring, 'hinge_' + name, undefined, [-radius * Math.sin(phase), radius * Math.cos(phase), 0],
        quaternion(0, 0, phase))
      const rest = .045 + layer * .198, twist = .12 + layer * .04
      const leaf = node(axis, name, blade, undefined, quaternion(rest, twist), [size, size, size])
      node(leaf, 'trim_' + name, wire)
      node(leaf, 'dew_' + name, pearl, [0, 1.63, .121], undefined, [.04, .075, .04])
      const delay = .28 + .62 * layer + i / count * .53
      const n = (amount) => quaternion(rest + (1.487 - rest) * amount, twist + amount * .29)
      const eased = [1, .96, .77, .26, .036, -.013, .012, 0]
      open(leaf, 'rotation', [0, .34, .7, 1.34, 1.8, 2.1, 2.5, 3.05].map((s) => s + delay), eased.map(n))
      open(leaf, 'scale', [0, .36, .74, 1.15, 1.62, 2.15].map((s) => s + delay),
        [.56, .58, .7, .87, .97, 1].map((width) => [size * width, size, size]))
      const delta = Math.sin(phase) * .08
      pulse(leaf, 'rotation', [0, .37 + delta, .89 + delta, 1.4 + delta, 2], [0, .04, .32, .1, 0].map(n))
    }
  }
  doc.buffers.push({ byteLength: offset })
  const data = Buffer.concat(parts)
  change?.(doc, data)
  return packGlb(doc, data)
}
