// Vector-only Lottie data travels in JSON, never as a module or a URL.
// The light canvas build has no expression interpreter. Reject unsupported
// content before it can be saved, loaded in the editor or sent to a worker.
export const MAX_LOTTIE_BYTES = 512 * 1024
const positive = (n, max) => Number.isFinite(n) && n > 0 && n <= max
const fail = (detail) => { throw new Error('Lottie ' + detail) }
const plain = (v) => v && typeof v === 'object' && !Array.isArray(v)

export function validateLottie(data) {
  if (!plain(data) || !positive(data.w, 8192) || !positive(data.h, 8192) || !positive(data.fr, 240) ||
      !Number.isFinite(data.ip) || !Number.isFinite(data.op) || !positive(data.op - data.ip, 216000) ||
      !Array.isArray(data.layers) || !data.layers.length)
    fail('需要有效的尺寸、帧率、起止帧和图层')
  if (data.segments?.length || data.chars?.length || data.fonts?.list?.length || data.slots)
    fail('仅支持自包含矢量动画，不支持分段、文字、字体或插槽')
  const assets = data.assets || []
  if (!Array.isArray(assets)) fail('素材列表无效')
  const comps = new Map()
  for (const asset of assets) {
    if (!plain(asset) || asset.p || asset.u || !Array.isArray(asset.layers) || typeof asset.id !== 'string' || comps.has(asset.id))
      fail('仅支持内嵌矢量预合成，不支持外部文件、图片或音频')
    comps.set(asset.id, asset.layers)
  }

  let fields = 0
  function visit(value, depth) {
    if (++fields > 85000 || depth > 45) fail('数据过于复杂')
    if (typeof value === 'number' && !Number.isFinite(value)) fail('含无效数值')
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const child of value) visit(child, depth + 1)
      return
    }
    if (typeof value.x === 'string' || value.ty === 'rp') fail('不支持表达式或重复器')
    for (const key of Object.keys(value)) {
      if (key.startsWith('__') || key === 'constructor' || key === 'prototype') fail('包含非法属性')
      visit(value[key], depth + 1)
    }
  }
  visit(data, 0)
  if (new TextEncoder().encode(JSON.stringify(data)).length > MAX_LOTTIE_BYTES) fail('JSON 不能超过 512 KiB')

  const children = new Map()
  for (const layers of [data.layers, ...comps.values()]) {
    const parents = new Map()
    const refs = []
    for (const layer of layers) {
      if (!plain(layer) || ![0, 1, 3, 4].includes(layer.ty) || !plain(layer.ks) || !Number.isFinite(layer.ip) ||
        !Number.isFinite(layer.op) || layer.ddd || (layer.ty === 4 && !Array.isArray(layer.shapes)))
        fail('仅支持二维形状、纯色、空对象与预合成图层')
      if (layer.ty === 0) {
        if (!comps.has(layer.refId)) fail('找不到预合成')
        refs.push(comps.get(layer.refId))
      }
      if (layer.ind != null) {
        if (parents.has(layer.ind)) fail('图层编号重复')
        parents.set(layer.ind, layer.parent)
      }
    }
    for (const start of parents.keys()) {
      let id = start
      for (let depth = 0; id != null; depth++) {
        if (depth > 32 || !parents.has(id)) fail('图层父级缺失、循环或嵌套过深')
        id = parents.get(id)
      }
    }
    children.set(layers, refs)
  }
  // Budget expanded references, including shared nested compositions.
  const sizes = new Map()
  function cost(layers, stack) {
    if (stack.includes(layers) || stack.length > 8) fail('预合成循环或嵌套超过 8 层')
    if (!sizes.has(layers)) sizes.set(layers, JSON.stringify(layers).length)
    let bytes = sizes.get(layers)
    for (const next of children.get(layers)) {
      bytes += cost(next, [...stack, layers])
      if (bytes > MAX_LOTTIE_BYTES * 4) fail('展开后的预合成过大')
    }
    return bytes
  }
  cost(data.layers, [])
  return data
}

export function lottieFrame(graphic, frame, fps) {
  const { animation, loop, reverse, rate } = graphic
  const length = Math.max(1, Math.floor(animation.op - animation.ip))
  const position = Math.max(0, frame) * animation.fr * rate / fps
  const sample = Math.min(length - 1, loop ? position % length : position)
  return reverse ? length - 1 - sample : sample
}
