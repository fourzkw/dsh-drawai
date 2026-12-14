// Compact test meshes and a writer for the self-contained demo models.
export function packGlb(doc, data) {
  const encoded = Buffer.from(JSON.stringify(doc))
  const json = Buffer.alloc(Math.ceil(encoded.length / 4) * 4, 0x20)
  encoded.copy(json)
  const bin = Buffer.alloc(Math.ceil(data.length / 4) * 4)
  data.copy(bin)
  const header = Buffer.alloc(20)
  header.writeUInt32LE(0x46546c67)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(28 + json.length + bin.length, 8)
  header.writeUInt32LE(json.length, 12)
  header.writeUInt32LE(0x4e4f534a, 16)
  const chunk = Buffer.alloc(8)
  chunk.writeUInt32LE(bin.length)
  chunk.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([header, json, chunk, bin])
}

// Interleaved attributes, two PBR colors, shared indexed geometry, TRS
// and matrix nodes. A third, scaled instance sits below the first two.
export function glbFixture(change) {
  const corners = [[-.45, -.45], [.45, -.45], [.45, .45], [-.45, .45]]
  const data = Buffer.alloc(124)
  for (const [i, [x, y]] of corners.entries()) {
    const offset = i * 28
    data.writeFloatLE(x, offset)
    data.writeFloatLE(y, offset + 4)
    data.writeFloatLE(1, offset + 20)
    data.writeUInt32LE(0xffffffff, offset + 24)
  }
  for (const [i, index] of [0, 1, 2, 2, 3, 0].entries()) data.writeUInt16LE(index, 112 + i * 2)
  const doc = {
    asset: { version: '2.0' },
    scene: 0, scenes: [{ nodes: [0] }],
    nodes: [
      { children: [1, 2, 3] },
      { mesh: 0, translation: [-.5, 0, 0] },
      { mesh: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, .5, 0, 0, 1] },
      { mesh: 0, scale: [.25, .25, .25], translation: [0, -.65, .1] },
    ],
    meshes: [0, 1].map((material) => ({ primitives: [
      { attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material },
    ] })),
    materials: [[.9, .01, .005, 1], [.003, .95, .015, 1]].map((baseColorFactor) => ({
      pbrMetallicRoughness: { baseColorFactor, metallicFactor: 0, roughnessFactor: .7 }, doubleSided: true,
    })),
    buffers: [{ byteLength: data.length }],
    bufferViews: [{ buffer: 0, byteLength: 112, byteStride: 28 }, { buffer: 0, byteOffset: 112, byteLength: 12 }],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count: 4, min: [-.45, -.45, 0], max: [.45, .45, 0] },
      { bufferView: 0, byteOffset: 12, componentType: 5126, type: 'VEC3', count: 4 },
      { bufferView: 0, byteOffset: 24, componentType: 5121, type: 'VEC4', count: 4, normalized: true },
      { bufferView: 1, componentType: 5123, type: 'SCALAR', count: 6 },
    ],
  }
  change?.(doc, data)
  return packGlb(doc, data)
}
