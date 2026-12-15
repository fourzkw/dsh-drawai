// Original lathed can and two in-memory texture sheets. No remote assets.
import { Resvg } from '@resvg/resvg-js'
import { Color, LatheGeometry, Vector2, TorusGeometry, CylinderGeometry } from 'three'
import { packGlb } from './motion-glb-fixture.mjs'

function ink(surface) {
  const [cream, yellow, orange, leaf, dark, print] = surface
    ? ['#00df02', '#00a300', '#007300', '#005b00', '#005403', '#002dec']
    : ['#fff9df', '#ffe134', '#ff5712', '#0e9b65', '#004944', '#ffd143']
  const rays = Array.from({ length: 10 }, (_, i) =>
    `<path transform="rotate(${i * 36})" d="M-3 -19L-30 -105Q0 -115 30 -105L3 -19Q0 -15 -3 -19" />`).join('')
  const slices = [[735, 506, .96], [250, 137, .62], [1287, 630, 1.54], [1540, 247, .8]]
    .map(([x, y, s]) => `<g transform="translate(${x} ${y}) scale(${s}) rotate(-15)" fill="${orange}">
      <circle r="145"/><circle r="124" fill="${cream}"/>${rays}
      <path d="M2 -129Q-15 -205 -133 -195Q-115 -117 2 -129" fill="${leaf}"/>
    </g>`).join('')
  const rings = Array.from({ length: 8 }, (_, i) => `<path stroke="${leaf}" fill="none" stroke-width="9"
    d="M0 ${685 + i * 23}C370 ${445 + i * 23} 404 ${828 + i * 23} 725 ${749 + i * 23}S1220 ${425 + i * 23} 1536 ${685 + i * 23}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1536" height="768" viewBox="0 0 1536 768">
   <rect width="1536" height="768" fill="${cream}"/>
   <path fill="${yellow}" d="M0 0H1536V487Q1469 346 1264 334T818 556T428 467T0 487Z"/>
   ${slices}${rings}
   <path fill="${leaf}" d="M795 540Q800 359 973 372Q938 500 795 540"/>
   <path fill="${dark}" d="M813 544Q935 474 1024 518Q923 598 813 544"/>
   <g fill="${dark}" transform="translate(556 142) skewY(-8)">
    <path d="M0 0H42L60 63L78 0H120L79 110V179H38V110Z"/>
    <path id="u" d="M123 0H163V125Q163 146 177 146T191 125V0H231V125Q231 182 177 182T123 125Z"/>
    <path d="M239 0H330V31L282 144H330V179H237V148L284 35H239Z"/>
    <path transform="translate(217)" d="M123 0H163V125Q163 146 177 146T191 125V0H231V125Q231 182 177 182T123 125Z"/>
   </g>
   <g font-family="Arial" font-weight="700" text-anchor="middle" fill="${dark}">
    <text x="768" y="63" font-size="18" letter-spacing="5">FRESH SERIES</text>
    <text x="782" y="336" font-size="29" letter-spacing="4" transform="rotate(-8 782 330)">SPARKLING</text>
    <text x="768" y="698" font-size="21" letter-spacing="3">330 ml</text>
   </g>
   <g fill="${print}"><circle cx="883" cy="582" r="21"/><circle cx="914" cy="626" r="12"/>
    <circle cx="601" cy="502" r="13"/><circle cx="563" cy="452" r="9"/></g>
  </svg>`
}

export function citrusModel({ change, label, coating } = {}) {
  const doc = { asset: { version: '2.0', generator: 'DrawAI' }, scenes: [{ nodes: [0] }], scene: 0,
    nodes: [{ name: 'YUZU', children: [] }], meshes: [], accessors: [], bufferViews: [], buffers: [],
    samplers: [{ wrapS: 10497, wrapT: 33071, minFilter: 9987, magFilter: 9729 }], textures: [], images: [], materials: [] }
  const chunks = []
  let offset = 0
  function view(bytes) {
    const padding = (4 - bytes.length % 4) % 4
    const id = doc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length }) - 1
    chunks.push(bytes, Buffer.alloc(padding))
    offset += bytes.length + padding
    return id
  }
  function map(source, surface) {
    const bytes = source || new Resvg(ink(surface)).render().asPng()
    const bufferView = view(bytes)
    const mimeType = bytes[0] === 255 ? 'image/jpeg' : 'image/png'
    const index = doc.images.push({ mimeType, bufferView }) - 1
    doc.textures.push({ source: index, sampler: 0 })
    return { index }
  }
  function material(name, color, roughnessFactor, metallicFactor, maps = {}) {
    const baseColorFactor = [...new Color(color).toArray(), 1]
    return doc.materials.push({ name, pbrMetallicRoughness: {
      baseColorFactor, roughnessFactor, metallicFactor, ...maps,
    }, doubleSided: true }) - 1
  }
  function accessor({ array, count, itemSize }, bounds) {
    const bufferView = view(Buffer.from(array.buffer, array.byteOffset, array.byteLength))
    const componentType = array instanceof Uint16Array ? 5123 : array instanceof Uint32Array ? 5125 :
      array instanceof Float32Array ? 5126 : 5121
    return doc.accessors.push({ bufferView, count, type: itemSize === 1 ? 'SCALAR' : 'VEC' + itemSize,
      componentType, ...bounds }) - 1
  }
  function part(name, geo, material, coords) {
    geo.computeBoundingBox()
    const { min, max } = geo.boundingBox
    const attributes = { POSITION: accessor(geo.attributes.position, { min: min.toArray(), max: max.toArray() }),
      NORMAL: accessor(geo.attributes.normal) }
    if (coords) attributes.TEXCOORD_0 = accessor(coords, { normalized: true })
    const indices = accessor(geo.index)
    const mesh = doc.meshes.push({ name, primitives: [{ attributes, indices, material }] }) - 1
    doc.nodes[0].children.push(doc.nodes.push({ name, mesh }) - 1)
    geo.dispose()
  }
  const sheet = material('涂层', '#ffffff', .81, .68, {
    baseColorTexture: map(label, false), metallicRoughnessTexture: map(coating, true),
  })
  const steel = material('铝', '#ece7d9', .245, .83)
  const groove = material('压边', '#75796e', .3, .76)
  const profile = [[.536, -1.24], [.556, -1.217], [.59, -1.18], [.64, -1.127], [.65, -1.09],
    [.65, 1.043], [.644, 1.076], [.626, 1.105], [.573, 1.174], [.563, 1.2], [.562, 1.224]]
  const body = new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), 112).rotateY(Math.PI)
  const coords = []
  for (let i = 0; i < body.attributes.uv.count; i++) {
    const y = body.attributes.position.getY(i)
    coords.push(Math.round(65535 * body.attributes.uv.getX(i)), Math.round(65535 * (1.225 - y) / 2.47))
  }
  part('印花罐身', body, sheet, { itemSize: 2, count: coords.length / 2, array: new Uint16Array(coords) })
  const rim = (r, depth, y) => new TorusGeometry(r, depth, 12, 96).rotateX(Math.PI / 2).translate(0, y, 0)
  const plate = (r, y) => new CylinderGeometry(r, r, .032, 96).translate(0, y, 0)
  part('顶部卷边', rim(.565, .029, 1.23), steel)
  part('底部卷边', rim(.529, .027, -1.228), steel)
  part('底板', plate(.533, -1.217), groove)
  part('顶盖', plate(.562, 1.194), steel)
  part('顶盖内圈', rim(.496, .015, 1.209), groove)
  part('凹槽', plate(.195, 1.196).scale(.94, 1, 1.1).translate(0, 0, -.2), groove)
  part('拉环', rim(.119, .054, 1.239).scale(.81, 1, 1.54).translate(0, 0, .133), steel)
  part('铆钉', plate(.076, 1.242), steel)
  doc.buffers.push({ byteLength: offset })
  const bytes = Buffer.concat(chunks)
  change?.(doc, bytes)
  return packGlb(doc, bytes)
}
