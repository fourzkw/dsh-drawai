// Original product mockup for the GLB importer. Every dial, grille slat,
// switch and handle mount is geometry. Repeated parts share GLB meshes.
import { Color, CylinderGeometry, Euler, PlaneGeometry, Quaternion, TorusGeometry } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { packGlb } from './motion-glb-fixture.mjs'

const pi = Math.PI

export function radioModel({ imprint } = {}) {
  const doc = { asset: { version: '2.0', generator: 'DrawAI Studio' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Air 01', children: [] }],
    accessors: [], bufferViews: [], buffers: [], meshes: [], materials: [] }
  const cache = new Map(), shapes = new Map(), pieces = []
  let offset = 0
  function accessor(array, type, count, bounds) {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
    const bufferView = doc.bufferViews.length
    doc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target: type === 'SCALAR' ? 34963 : 34962 })
    const padding = (4 - bytes.length % 4) % 4
    pieces.push(bytes, Buffer.alloc(padding))
    offset += bytes.length + padding
    const componentType = array instanceof Uint16Array ? 5123 : array instanceof Uint32Array ? 5125 : 5126
    return doc.accessors.push({ bufferView, componentType, type, count, ...bounds }) - 1
  }
  function geometry(key, make) {
    if (shapes.has(key)) return shapes.get(key)
    const raw = make()
    if (key !== 'label') raw.deleteAttribute('uv')
    const geo = mergeVertices(raw)
    geo.computeBoundingBox()
    const { position, normal } = geo.attributes
    const POSITION = accessor(position.array, 'VEC3', position.count,
      { min: geo.boundingBox.min.toArray(), max: geo.boundingBox.max.toArray() })
    const NORMAL = accessor(normal.array, 'VEC3', normal.count)
    const indices = accessor(geo.index.array, 'SCALAR', geo.index.count)
    const shape = { attributes: { POSITION, NORMAL }, indices }
    if (geo.attributes.uv) {
      const uv = geo.attributes.uv
      for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
      shape.attributes.TEXCOORD_0 = accessor(uv.array, 'VEC2', uv.count)
    }
    shapes.set(key, shape)
    raw.dispose()
    geo.dispose()
    return shape
  }
  const box = (w, h, d, r = .02, segments = 1) =>
    geometry('b' + [w, h, d, r, segments].join(), () => new RoundedBoxGeometry(w, h, d, segments, r))
  const drum = (radius, depth, n = 60) => geometry('d' + [radius, depth, n].join(),
    () => new CylinderGeometry(radius, radius, depth, n).rotateX(pi / 2))
  const ring = (radius, tube, n = 60) => geometry('r' + [radius, tube, n].join(),
    () => new TorusGeometry(radius, tube, 10, n))
  function mat(name, color, roughnessFactor = .4, metallicFactor = .03, glow) {
    return doc.materials.push({ name, pbrMetallicRoughness: {
      baseColorFactor: [...new Color(color).toArray(), 1], roughnessFactor, metallicFactor,
    }, ...(glow && { emissiveFactor: new Color(glow).toArray() }) }) - 1
  }
  function add(name, shape, material, x, y, z, angles = [0, 0, 0], scale = [1, 1, 1]) {
    const key = shape.indices + '-' + material
    if (!cache.has(key)) {
      const mesh = doc.meshes.push({ name, primitives: [{ ...shape, material }] }) - 1
      cache.set(key, mesh)
    }
    const rotation = new Quaternion().setFromEuler(new Euler(...angles)).toArray()
    const node = doc.nodes.push({ name, mesh: cache.get(key), translation: [x, y, z], rotation, scale }) - 1
    doc.nodes[0].children.push(node)
  }
  // Re-parent adjacent parts around the real mechanical pivot. All source
  // positions above the pivot are expressed in the body's coordinates.
  function pivot(name, start, translation) {
    const children = doc.nodes[0].children.splice(start)
    for (const id of children) {
      const part = doc.nodes[id]
      part.translation = part.translation.map((v, i) => v - translation[i])
    }
    const id = doc.nodes.push({ name, translation, children }) - 1
    doc.nodes[0].children.push(id)
  }
  const enamel = mat('Persimmon', '#e04912', .28, .12)
  const red = mat('Red oxide', '#822318', .44)
  const warm = mat('Ivory', '#fae5be', .42)
  const dial = mat('Orange', '#ff5912', .31, .12)
  const coffee = mat('Bakélite', '#30231d', .36, .1)
  const carbon = mat('Carbon', '#101a1f', .7)
  const plate = mat('Brushed aluminium', '#d5c4a9', .33, .84)
  const steel = mat('Silver', '#f7faf8', .2, .94)
  const dark = mat('Green felt', '#133a37', .67)
  const forest = mat('Forest green', '#0c4946', .36, .15)
  const led = mat('Signal', '#ffa04b', .28, .1, '#ff5d10')
  const scaleMark = mat('Warm white', '#fbedba', .35, .14, '#542f06')

  // Front and rear shells, a thin gasket and the raised face.
  add('Shell', box(4, 2.28, 1.22, .27, 4), enamel, 0, 0, -.07)
  add('Back', box(3.79, 2.07, .24, .19, 2), red, 0, 0, -.57)
  add('Rear panel', box(3.68, 1.96, .11, .11, 2), enamel, 0, 0, -.65)
  add('Seal', box(3.92, 2.2, .28, .17, 3), coffee, 0, 0, .398)
  add('Bezel', box(3.9, 2.19, .26, .18, 3), plate, 0, 0, .446)
  add('Face', box(3.8, 2.09, .23, .15, 3), warm, 0, 0, .491)
  for (const sign of [-1, 1]) {
    add('Rubber foot', box(.58, .13, .74, .05), coffee, sign * 1.32, -1.153, -.05)
    add('Handle socket', box(.37, .16, .35, .05), plate, sign * 1.54, 1.13, -.13)
    add('Post', box(.16, .61, .22, .075, 2), forest, sign * 1.54, 1.44, -.13)
    add('Rivet', drum(.043, .028, 20), steel, sign * 1.54, 1.252, -.014)
    add('Side pin', drum(.135, .05, 30), coffee, sign * 1.985, .595, -.05, [0, pi / 2, 0])
    add('Anchor', drum(.083, .072, 30), plate, sign * 1.985, .595, -.05, [0, pi / 2, 0])
  }
  add('Handle', box(3.24, .2, .246, .095, 3), forest, 0, 1.681, -.13)
  add('Grip', box(2.22, .243, .29, .115, 3), forest, 0, 1.678, -.13)
  for (let i = -6; i <= 6; i++) add('Grip ridge', box(.036, .193, .252, .018), dark, .134 * i, 1.643, -.14)

  // Concentric speaker and floating horizontal grille.
  const speaker = -.824
  add('Driver', drum(.901, .055, 80), plate, speaker, 0, .621)
  add('Baffle', drum(.848, .065, 80), carbon, speaker, 0, .635)
  add('Cone', drum(.725, .04, 72), dark, speaker, 0, .66)
  add('Suspension', ring(.703, .047, 80), carbon, speaker, 0, .68)
  add('Dust cap', drum(.27, .04, 48), coffee, speaker, 0, .691)
  add('Band', ring(.859, .039, 80), plate, speaker, 0, .689)
  const slat = box(1, .056, .075, .026, 1)
  for (let i = -8; i <= 8; i++) {
    const y = i * .098
    add('Grille', slat, forest, speaker, y, .734, [0, 0, 0], [2 * Math.sqrt(.844 ** 2 - y ** 2), 1, 1])
  }
  add('Badge', box(.39, .15, .046, .023), plate, speaker, 0, .783)
  for (let i = 0; i < 3; i++) add('Wave', box(.034, .083, .018, .008), forest, speaker + .061 * (i - 1), 0, .812,
    [0, 0, -.39], [1, i === 1 ? 1.25 : .73, 1])

  // Recessed tuner window, luminescent needle, two independent controls.
  const u = .961
  add('Dial rim', box(1.49, .491, .1, .055, 2), plate, u, .569, .625)
  add('Glass', box(1.408, .411, .087, .045, 2), carbon, u, .569, .672)
  add('Scale', box(1.21, .011, .01, .004), scaleMark, u, .506, .724)
  for (let i = 0; i <= 32; i++) {
    const high = i % 4 === 0
    add('Mark', box(.011, .096, .01, .004), scaleMark, u - .591 + i * .03695, high ? .594 : .572, .724,
      [0, 0, 0], [1, high ? 1 : .54, 1])
  }
  const pointer = doc.nodes[0].children.length
  add('Needle', box(.027, .29, .025, .01), led, u + .137, .58, .737)
  add('Cap', box(.065, .042, .022, .01), led, u + .137, .697, .75)
  pivot('调谐指针', pointer, [u + .137, .58, .737])
  const knob = 1.235
  add('Large knob base', drum(.391, .078), coffee, knob, -.295, .641)
  const dialStart = doc.nodes[0].children.length
  add('Large knob plate', drum(.368, .146), plate, knob, -.295, .736)
  add('Large knob shoulder', ring(.322, .043), steel, knob, -.295, .814)
  add('Large knob', drum(.31, .093), dial, knob, -.295, .824)
  add('Large knob edge', ring(.286, .023), dial, knob, -.295, .868)
  for (let i = 0; i < 32; i++) {
    const angle = i * pi / 16
    add('Knurl', box(.026, .026, .125, .01), plate,
      knob + Math.sin(angle) * .367, -.295 + Math.cos(angle) * .367, .744, [0, 0, -angle])
  }
  add('Volume needle', box(.034, .194, .02, .01), warm, knob + .077, -.149, .884, [0, 0, -.486])
  pivot('调频旋钮', dialStart, [knob, -.295, .744])
  for (let i = -6; i <= 6; i++) {
    const a = i * .349
    add('Volume mark', box(.023, .05, .012, .003), red, knob + Math.sin(a) * .45,
      -.295 + Math.cos(a) * .45, .616, [0, 0, -a])
  }
  for (const y of [-.558, -.025]) {
    add('Selector ring', drum(.192, .055, 40), coffee, .452, y, .64)
    add('Selector button', drum(.166, .167, 40), forest, .452, y, .727)
    add('Selector edge', ring(.146, .02, 36), forest, .452, y, .804)
    add('Selector index', box(.019, .092, .018, .009), warm, .452, y + .061, .827)
  }
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 7; i++) add('Rear vent', box(.94, .041, .018, .009), red, sign * .824, i * .116, -.71)
    add('Rear screw', drum(.06, .013, 20), plate, sign * 1.55, -.724, -.705)
  }
  add('Battery panel', box(2.38, .55, .04, .02), red, 0, -.515, -.715)
  add('Battery door', box(2.32, .49, .044, .02), enamel, 0, -.515, -.725)

  if (imprint) {
    const label = mat('Imprint', '#ffffff', .42, .08)
    doc.materials[label].pbrMetallicRoughness.baseColorTexture = { index: 0 }
    add('AIR 01 · 印刷铭牌', geometry('label', () => new PlaneGeometry(.67, .15)), label, 1.235, -.862, .612)
    doc.images = [{ mimeType: 'image/png', bufferView: doc.bufferViews.length }]
    doc.textures = [{ source: 0 }]
    doc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: imprint.length })
    pieces.push(imprint)
    offset += imprint.length
  }

  doc.buffers.push({ byteLength: offset })
  return packGlb(doc, Buffer.concat(pieces))
}
