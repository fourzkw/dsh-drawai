// An embedded subset of glTF 2.0. Read the two binary chunks directly:
// no loader URL, external buffers, extensions, scripts or image requests.
// https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
import { imageSize } from './bitmap-info.js'
import { decodeGlbAnimations } from './glb-animation.js'
export const MAX_GLB_BYTES = 1024 * 1024
const fail = (message) => { throw new Error('GLB 模型' + message) }
const uint = (n) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_GLB_BYTES
const plain = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const finite = (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e6
const weight = (n) => finite(n) && Math.abs(n) <= 32
const unit = (n) => finite(n) && n >= 0 && n <= 1
const vector = (value, size, allowed = finite) => Array.isArray(value) && value.length === size && value.every(allowed)
const array = (rows, max) => {
  if (!Array.isArray(rows) || rows.length > max) fail('数组无效或数量超限')
  return rows
}
const lookup = (rows, index) => {
  if (!uint(index) || !plain(rows[index])) fail('引用的对象不存在')
  return rows[index]
}

function splitChunks(bytes) {
  if (bytes.length > MAX_GLB_BYTES || bytes.length < 32) fail('文件无效或超过 1 MiB')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (offset) => view.getUint32(offset, true)
  if (word(0) !== 0x46546c67 || word(4) !== 2 || word(8) !== bytes.length) fail('需要有效的二进制 glTF 2.0 文件')
  const length = word(12)
  const bin = 20 + length
  if (!length || length % 4 || bin + 8 > bytes.length || word(16) !== 0x4e4f534a) fail('缺少 JSON 块')
  if (word(bin + 4) !== 0x004e4942 || word(bin) % 4 || bin + 8 + word(bin) !== bytes.length) fail('需要单个内嵌 BIN 块')
  let doc
  try { doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, bin))) }
  catch { fail('无法解析 JSON 块') }
  if (doc?.asset?.version !== '2.0') fail('只支持 glTF 2.0')
  for (const field of ['extensionsUsed', 'extensionsRequired']) {
    if (doc[field] != null && (!Array.isArray(doc[field]) || doc[field].length))
      fail('暂不支持压缩或其他扩展，请导出标准节点、蒙皮与内嵌材质')
  }
  const buffer = lookup(array(doc.buffers, 1), 0)
  if (Object.hasOwn(buffer, 'uri') || !uint(buffer.byteLength) ||
      word(bin) < buffer.byteLength || word(bin) - buffer.byteLength > 3) fail('二进制数据长度异常或含外部缓冲')
  return { doc, data: new DataView(bytes.buffer, bytes.byteOffset + bin + 8, buffer.byteLength) }
}

function texturesOf(doc, data) {
  const views = array(doc.bufferViews, 1024)
  let pixels = 0, sampled = 0
  const images = array(doc.images ?? [], 16).map((entry) => {
    if (!plain(entry) || Object.hasOwn(entry, 'uri') || entry.extensions) fail('贴图必须内嵌在 GLB 中')
    const view = lookup(views, entry.bufferView)
    const { byteOffset: start = 0, byteLength } = view
    if (view.buffer !== 0 || view.byteStride != null || view.extensions || !uint(start) || !uint(byteLength) ||
        start + byteLength > data.byteLength) fail('贴图超出数据范围')
    const bytes = new Uint8Array(data.buffer, data.byteOffset + start, byteLength)
    const mime = entry.mimeType
    const [width, height] = imageSize(bytes, mime, fail)
    pixels += width * height
    if (!width || !height || width > 2048 || height > 2048 || pixels > 4194304)
      fail('贴图每边最多 2048 像素，所有贴图合计最多 4194304 像素')
    return { bytes, mime, width, height }
  })
  const samplers = array(doc.samplers ?? [], 16).map((entry) => {
    if (!plain(entry) || entry.extensions) fail('纹理采样器无效')
    const { wrapS = 10497, wrapT = 10497, magFilter = 9729, minFilter = 9987 } = entry
    if (![wrapS, wrapT].every((value) => [33071, 33648, 10497].includes(value)) ||
        ![9728, 9729].includes(magFilter) || ![9728, 9729, 9984, 9985, 9986, 9987].includes(minFilter))
      fail('纹理采样参数无效')
    return { wrapS, wrapT, magFilter, minFilter }
  })
  const textures = array(doc.textures ?? [], 16).map((entry) => {
    if (!plain(entry) || entry.extensions) fail('纹理无效或包含扩展')
    const image = lookup(images, entry.source)
    sampled += image.width * image.height
    if (sampled > 4194304) fail('纹理采样总量超限')
    const sampler = entry.sampler == null ? { wrapS: 10497, wrapT: 10497, magFilter: 9729, minFilter: 9987 }
      : lookup(samplers, entry.sampler)
    return { image, sampler }
  })
  return { textures, pixels, imageCount: images.length }
}

const types = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const sizes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
function accessorReader(doc, data) {
  const views = array(doc.bufferViews, 1024)
  const accessors = array(doc.accessors, 1024)
  const loaded = new Map()
  let components = 0
  return (index, semantic) => {
    const row = lookup(accessors, index)
    const key = index + ':' + semantic
    if (loaded.has(key)) return loaded.get(key)
    const { count, type, componentType: kind } = row
    if (!uint(count) || !count || !Number.isInteger(kind) || typeof type !== 'string') fail('顶点访问器无效')
    const indices = semantic === 'indices', color = semantic === 'COLOR_0', uv = semantic === 'TEXCOORD_0'
    const time = semantic === 'TIME', rotation = semantic === 'QUATERNION', weights = semantic === 'WEIGHTS'
    const binds = semantic === 'INVERSE_BIND', joints = semantic === 'JOINTS_0', skinWeight = semantic === 'WEIGHTS_0'
    const animated = time || rotation || weights || semantic === 'VECTOR' || binds
    if (time ? type !== 'SCALAR' || kind !== 5126
      : binds ? type !== 'MAT4' || kind !== 5126
      : joints ? type !== 'VEC4' || ![5121, 5123].includes(kind)
      : skinWeight ? type !== 'VEC4' || ![5121, 5123, 5126].includes(kind)
      : weights ? type !== 'SCALAR' || ![5120, 5121, 5122, 5123, 5126].includes(kind)
      : rotation ? type !== 'VEC4' || ![5120, 5121, 5122, 5123, 5126].includes(kind)
      : indices ? type !== 'SCALAR' || ![5121, 5123, 5125].includes(kind)
      : color || uv ? !(uv ? type === 'VEC2' : ['VEC3', 'VEC4'].includes(type)) || ![5121, 5123, 5126].includes(kind)
        : type !== 'VEC3' || kind !== 5126) fail('顶点格式不支持 ' + semantic)
    if ((row.normalized ?? false) !== ((color || uv || rotation || weights || skinWeight) && kind !== 5126)) fail('访问器归一化标记无效')
    const lanes = types[type], size = sizes[kind]
    components += lanes * count
    if (components > 1500000) fail('解码的网格超出限制')
    const values = indices ? new Uint32Array(count) : joints ? new Uint16Array(count * lanes) : new Float32Array(count * lanes)
    function component(at, format) {
      return format === 5126 ? data.getFloat32(at, true) : format === 5125 ? data.getUint32(at, true) :
        format === 5123 ? data.getUint16(at, true) : format === 5122 ? data.getInt16(at, true) :
          format === 5120 ? data.getInt8(at) : data.getUint8(at)
    }
    function region(spec, format, width, length, packed) {
      const view = lookup(views, spec.bufferView)
      const unit = sizes[format]
      const { byteOffset: start = 0, byteLength, byteStride: stride = unit * width } = view
      const offset = spec.byteOffset ?? 0
      if (view.buffer !== 0 || view.extensions || !uint(start) || !uint(offset) || !uint(byteLength) ||
          start + byteLength > data.byteLength || (start + offset) % unit || !uint(stride) ||
          stride < unit * width || stride > 252 || (view.byteStride != null && (packed || stride % 4)) ||
          offset + (length - 1) * stride + unit * width > byteLength) fail('顶点或索引超出数据范围')
      return (i) => start + offset + i * stride
    }
    function copy(at, to) {
      for (let k = 0; k < lanes; k++) {
        let value = component(at + k * size, kind)
        if (row.normalized) value = Math.max(-1, value / (kind === 5123 ? 65535 : kind === 5122 ? 32767 : kind === 5121 ? 255 : 127))
        if (!finite(value) || ((color || skinWeight) && !unit(value))) fail('顶点数据无效')
        values[to * lanes + k] = value
      }
    }
    if (row.bufferView != null) {
      const offset = region(row, kind, lanes, count, indices || animated)
      for (let i = 0; i < count; i++) copy(offset(i), i)
    } else if (!row.sparse || row.byteOffset != null) fail('缺少网格数据')
    // Sparse targets may omit the base buffer. Unspecified vertices have
    // zero displacement. Never permit repeated or out-of-order overrides.
    if (row.sparse != null) {
      const { indices: ids, values: edits, count: n } = row.sparse
      const format = ids?.componentType
      if (!plain(ids) || !plain(edits) || !uint(n) || !n || n > count || ![5121, 5123, 5125].includes(format) ||
          ids.extensions || edits.extensions || row.sparse.extensions) fail('稀疏访问器无效')
      const idAt = region(ids, format, 1, n, true)
      const offset = region(edits, kind, lanes, n, true)
      let last = -1
      for (let i = 0; i < n; i++) {
        const id = component(idAt(i), format)
        if (id <= last || id >= count) fail('稀疏网格索引重复或越界')
        copy(offset(i), id)
        last = id
      }
    }
    const result = { count, lanes, values }
    loaded.set(key, result)
    return result
  }
}

function materialOf(value, textures) {
  if (!plain(value)) fail('材质无效')
  const pbr = value.pbrMetallicRoughness ?? {}
  if (!plain(pbr) || value.extensions || pbr.extensions) fail('不支持材质扩展')
  const maps = {}
  for (const [key, info] of Object.entries({
    base: pbr.baseColorTexture, surface: pbr.metallicRoughnessTexture, glow: value.emissiveTexture,
    normal: value.normalTexture, occlusion: value.occlusionTexture,
  })) {
    if (info === undefined) continue
    if (!plain(info) || (info.texCoord ?? 0) !== 0 || info.extensions) fail('贴图需要 TEXCOORD_0，暂不支持纹理扩展')
    maps[key] = lookup(textures, info.index)
  }
  const normalScale = value.normalTexture?.scale ?? 1
  const strength = value.occlusionTexture?.strength ?? 1
  if (!finite(normalScale) || !unit(strength)) fail('法线或遮蔽贴图强度无效')
  const { baseColorFactor: color = [1, 1, 1, 1], metallicFactor: metal = 1, roughnessFactor: rough = 1 } = pbr
  const { emissiveFactor: glow = [0, 0, 0], doubleSided = false, alphaMode = 'OPAQUE', alphaCutoff = .5 } = value
  if (!vector(color, 4, unit) || !vector(glow, 3, unit) || !unit(metal) || !unit(rough) || !unit(alphaCutoff) ||
    typeof doubleSided !== 'boolean' || !['OPAQUE', 'BLEND', 'MASK'].includes(alphaMode)) fail('材质参数无效')
  return { color, metal, rough, glow, doubleSided, alphaMode, alphaCutoff,
    ...(Object.keys(maps).length && { maps, normalScale, strength }) }
}

// Each vertex references indices in the skin's joint palette, not node
// numbers. Validate all lanes, including zero-weight lanes read by shaders.
function skinAttributes(attrs, count, read) {
  if (attrs.JOINTS_0 == null || attrs.WEIGHTS_0 == null) fail('需要同时提供关节索引与蒙皮权重')
  const indices = read(attrs.JOINTS_0, 'JOINTS_0')
  const weights = read(attrs.WEIGHTS_0, 'WEIGHTS_0')
  if (indices.count !== count || weights.count !== count) fail('关节、权重与顶点数量不匹配')
  let maxIndex = 0
  for (let k = 0; k < 4 * count; k += 4) {
    let sum = 0
    for (let i = k; i < k + 4; i++) {
      const index = indices.values[i]
      maxIndex = Math.max(maxIndex, index)
      const w = weights.values[i]
      if (!w) continue
      for (let j = k; j < i; j++)
        if (indices.values[j] === index && weights.values[j] > 0) fail('同一顶点存在重复的有效关节')
      sum += w
    }
    if (Math.abs(sum - 1) > .008) fail('蒙皮权重之和必须接近 1')
  }
  return { indices, weights, maxIndex }
}

function readSkins(doc, read, nodes) {
  let count = 0
  return array(doc.skins ?? [], 32).map((skin) => {
    if (!plain(skin) || skin.extensions) fail('无效的蒙皮或包含未支持的扩展')
    const joints = array(skin.joints, 128)
    if (!joints.length || (count += joints.length) > 512 || new Set(joints).size !== joints.length)
      fail('骨架关节重复、缺失或数量超限')
    for (const joint of joints) lookup(nodes, joint)
    if (skin.skeleton != null) lookup(nodes, skin.skeleton)
    if (skin.inverseBindMatrices == null) return { joints, skeleton: skin.skeleton }
    const { values, count: n } = read(skin.inverseBindMatrices, 'INVERSE_BIND')
    if (n < joints.length) fail('反向绑定矩阵数量少于关节数')
    for (let i = 0; i < joints.length * 16; i += 16)
      if (values[i + 3] !== 0 || values[i + 7] !== 0 || values[i + 11] !== 0 || values[i + 15] !== 1)
        fail('反向绑定矩阵不是仿射矩阵')
    return { joints, skeleton: skin.skeleton, inverse: values }
  })
}

function parse(bytes) {
  const { doc, data } = splitChunks(bytes)
  const read = accessorReader(doc, data)
  const { textures, pixels, imageCount } = texturesOf(doc, data)
  const materials = array(doc.materials ?? [], 128).map((item) => materialOf(item, textures))
  const fallback = materialOf({})
  const meshes = array(doc.meshes, 128)
  const nodes = array(doc.nodes, 512)
  const scene = lookup(array(doc.scenes, 32), doc.scene ?? 0)
  const skins = readSkins(doc, read, nodes)
  const activeSkins = new Set(), parents = new Map()
  const visited = new Set(), loaded = new Map(), elements = []
  const summary = { bytes: bytes.length, objects: 0, meshes: 0, primitives: 0, triangles: 0, materials: materials.length }
  if (imageCount) Object.assign(summary, { images: imageCount, textures: textures.length, texturePixels: pixels })
  let expanded = 0
  function geometry(id) {
    const mesh = lookup(meshes, id)
    if (loaded.has(id)) return loaded.get(id)
    if (!array(mesh.primitives, 256).length) fail('需要三角网格')
    let morphCount
    const parts = mesh.primitives.map((part) => {
      if (!plain(part) || !plain(part.attributes) || ![4, 5, 6].includes(part.mode ?? 4) || part.extensions)
        fail('只接受未压缩的三角网格、三角带或三角扇')
      const attrs = part.attributes
      const position = read(attrs.POSITION, 'POSITION')
      const normal = attrs.NORMAL == null ? null : read(attrs.NORMAL, 'NORMAL')
      if (Object.keys(attrs).some((name) => /^(JOINTS|WEIGHTS)_/.test(name) && !['JOINTS_0','WEIGHTS_0'].includes(name)))
        fail('只支持一组 JOINTS_0 / WEIGHTS_0，每顶点最多四个关节')
      const influences = attrs.JOINTS_0 != null || attrs.WEIGHTS_0 != null ? skinAttributes(attrs, position.count, read) : null
      const color = attrs.COLOR_0 == null ? null : read(attrs.COLOR_0, 'COLOR_0')
      let index = part.indices == null ? null : read(part.indices, 'indices')
      if ((normal && normal.count !== position.count) || (color && color.count !== position.count) ||
          index?.values.some((i) => i >= position.count)) fail('顶点数量或三角形索引无效')
      const count = index?.count ?? position.count
      if (count < 3 || count > 750000) fail('三角形数量无效')
      if (part.mode === 5 || part.mode === 6) {
        if (count > 250002 || (expanded += count - 2) > 250000) fail('展开后三角形过多')
        const entries = new Uint32Array(3 * (count - 2))
        const source = index?.values
        const at = (i) => source ? source[i] : i
        for (let i = 0; i < count - 2; i++) {
          const flip = part.mode === 5 && i % 2
          entries[3 * i] = at(part.mode === 6 ? 0 : flip ? i + 1 : i)
          entries[3 * i + 1] = at(flip ? i : i + 1)
          entries[3 * i + 2] = at(i + 2)
        }
        index = { lanes: 1, count: entries.length, values: entries }
      } else if (count % 3) fail('三角形索引无效')
      const targets = array(part.targets ?? [], 8).map((entry) => {
        if (!plain(entry) || entry.POSITION == null || Object.keys(entry).some((k) => !['POSITION', 'NORMAL'].includes(k)))
          fail('形变目标需包含 POSITION，可附带 NORMAL')
        const delta = read(entry.POSITION, 'POSITION')
        const direction = entry.NORMAL == null ? null : read(entry.NORMAL, 'NORMAL')
        if (delta.count !== position.count || direction && (!normal || direction.count !== normal.count))
          fail('形变顶点数量不符')
        return { position: delta, normal: direction }
      })
      if (targets.some((t) => t.normal) && !targets.every((t) => t.normal)) fail('形变法线需保持一致')
      morphCount ??= targets.length
      if (targets.length !== morphCount) fail('同一网格需要相同数量的形变目标')
      const material = part.material == null ? fallback : lookup(materials, part.material)
      const uv = material.maps ? read(attrs.TEXCOORD_0, 'TEXCOORD_0') : null
      if (uv && uv.count !== position.count) fail('贴图坐标数量与顶点不匹配')
      return { position, normal, color, index, material, uv, targets, influences }
    })
    if (mesh.weights != null && (!morphCount || !vector(mesh.weights, morphCount, weight))) fail('网格形变权重无效')
    loaded.set(id, parts)
    return parts
  }
  function visit(id, depth, parentScale, parent) {
    const node = lookup(nodes, id)
    if (depth > 32 || visited.has(id)) fail('节点重复引用、存在循环或嵌套过深')
    visited.add(id)
    parents.set(id, parent)
    const target = 'node-' + id
    const label = typeof node.name === 'string' ? node.name.trim().slice(0, 80) : ''
    elements.push(Object.freeze({ id: target, label: label || '节点 ' + id }))
    if (node.extensions) fail('不支持节点扩展')
    const skin = node.skin == null ? null : lookup(skins, node.skin)
    if (skin) {
      if (node.mesh == null) fail('蒙皮节点必须引用网格')
      activeSkins.add(skin)
    }
    const { matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] } = node
    if (matrix !== undefined) {
      if (node.translation || node.rotation || node.scale || !vector(matrix, 16) ||
        matrix[3] !== 0 || matrix[7] !== 0 || matrix[11] !== 0 || matrix[15] !== 1) fail('节点矩阵无效')
    } else if (!vector(translation, 3) || !vector(rotation, 4) || !vector(scale, 3) ||
      Math.abs(Math.hypot(...rotation) - 1) > .002) fail('节点变换无效')
    const extent = parentScale * Math.max(...(matrix ? matrix.slice(0, 12) : scale).map(Math.abs))
    if (extent > 1e12) fail('节点缩放超限')
    const parts = node.mesh == null ? [] : geometry(node.mesh)
    const count = parts[0]?.targets.length || 0
    if (node.weights != null && (!count || !vector(node.weights, count, weight))) fail('节点形变权重无效')
    const weights = node.weights ?? meshes[node.mesh]?.weights ?? Array(count).fill(0)
    if (count) {
      const titles = meshes[node.mesh].extras?.targetNames
      const morphs = summary.morphs ??= []
      morphs.push({ id: target, label: label || '节点 ' + id, weights: [...weights],
        names: weights.map((_, i) => typeof titles?.[i] === 'string' && titles[i].trim().slice(0, 60) || '形变 ' + (i + 1)) })
    }
    for (const part of parts) {
      if (skin && (!part.influences || part.influences.maxIndex >= skin.joints.length))
        fail('缺少蒙皮顶点属性或关节索引超出绑定范围')
      summary.primitives++
      summary.triangles += (part.index?.count ?? part.position.count) / 3
      if (summary.primitives > 256 || summary.triangles > 250000) fail('超过 256 个绘制单元或 25 万个三角形')
    }
    const children = array(node.children ?? [], 512).map((child) => visit(child, depth + 1, extent, id))
    return { id: target, matrix, translation, rotation, scale, weights, parts, children, skin }
  }
  const roots = array(scene.nodes, 512).map((id) => visit(id, 0, 1))
  if (!summary.triangles) fail('场景中没有可绘制的网格')
  if (activeSkins.size) {
    const joints = new Set()
    for (const skin of activeSkins) {
      let root
      for (const joint of skin.joints) {
        if (!visited.has(joint)) fail('关节不在当前场景中')
        let id = joint, hasRoot = skin.skeleton == null
        while (id != null) {
          if (id === skin.skeleton) hasRoot = true
          if (parents.get(id) == null) break
          id = parents.get(id)
        }
        if (!hasRoot || (root != null && id !== root)) fail('蒙皮关节必须位于同一骨架根节点下')
        root = id
        joints.add('node-' + joint)
      }
    }
    summary.skins = activeSkins.size
    summary.joints = joints.size
    summary.jointIds = [...joints]
  }
  summary.objects = visited.size
  summary.meshes = loaded.size
  const animations = decodeGlbAnimations(doc, read, visited, roots)
  if (animations.length) summary.animations = Object.freeze(animations.map(({ name, duration, tracks }, index) =>
    Object.freeze({ index, name, duration, channels: tracks.length })))
  return { roots, animations, summary, elements: Object.freeze(elements) }
}

// Persist one base64 string in the source, never in a clip override or an
// AI inspection response. Keep only the small summary for a live source.
const checked = new WeakMap()

export function decodeGlb(glb) {
  if (!plain(glb) || Object.keys(glb).length !== 1 || typeof glb.data !== 'string' ||
    glb.data.length > 4 * Math.ceil(MAX_GLB_BYTES / 3)) fail('编码无效或超过 1 MiB')
  let binary
  try { binary = atob(glb.data) } catch { fail('编码无效') }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const model = parse(bytes)
  checked.set(glb, { data: glb.data, summary: Object.freeze(model.summary), elements: model.elements })
  return model
}

function metadata(glb) {
  const entry = checked.get(glb)
  if (entry && entry.data === glb.data && Object.keys(glb).length === 1) return entry
  return decodeGlb(glb)
}

export const glbSummary = (glb) => metadata(glb).summary
export const glbElements = (glb) => metadata(glb).elements

export function importGlb(bytes) {
  if (!(bytes instanceof Uint8Array)) fail('需要二进制文件')
  const { summary, elements } = parse(bytes)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  const glb = { data: btoa(binary) }
  checked.set(glb, { data: glb.data, summary: Object.freeze(summary), elements })
  return { preset: 'three', model: 'glb', glb, surface: 'original', tilt: 0,
    ...(summary.animations ? { glbTake: 0, turns: 0 } : { turns: .5 }) }
}
