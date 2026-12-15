import { imageSize } from './bitmap-info.js'

// Lottie data travels in JSON, never as an external module or network URL.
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
    fail('仅支持自包含图层，不支持分段、文字、字体或插槽')
  const assets = data.assets || []
  if (!Array.isArray(assets)) fail('素材列表无效')
  const comps = new Map(), images = new Set()
  let pixels = 0
  for (const asset of assets) {
    if (!plain(asset) || typeof asset.id !== 'string' || !asset.id || asset.id.length > 180 ||
        comps.has(asset.id) || images.has(asset.id)) fail('素材 ID 缺失或重复')
    if (asset.p != null) {
      pixels += bitmap(asset, images)
      if (pixels > 8 * 1024 * 1024) fail('内嵌图片合计超过 8M 像素')
      continue
    }
    if (asset.u || asset.t != null || !Array.isArray(asset.layers)) fail('不支持外部文件、音频或数据引用')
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
      if (!plain(layer) || ![0, 1, 2, 3, 4].includes(layer.ty) || !plain(layer.ks) || !Number.isFinite(layer.ip) ||
        !Number.isFinite(layer.op) || layer.ddd || (layer.ty === 4 && !Array.isArray(layer.shapes)))
        fail('仅支持二维形状、纯色、图片、空对象与预合成图层')
      if (layer.ty === 2 && !images.has(layer.refId)) fail('找不到内嵌图片')
      if ((layer.sr != null && (!Number.isFinite(layer.sr) || !layer.sr)) ||
          (layer.st != null && !Number.isFinite(layer.st))) fail('图层时间映射无效')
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

function bitmap(asset, images) {
  if (asset.e !== 1 || asset.u || asset.t != null || asset.layers || typeof asset.p !== 'string' ||
      asset.p.length > MAX_LOTTIE_BYTES) fail('仅支持内嵌 PNG 和 JPEG 图片')
  const match = /^data:(image\/(?:png|jpeg));base64,([0-9a-zA-Z+/]+={0,2})$/.exec(asset.p)
  if (!match) fail('拒绝外部图片或未知格式')
  let data
  try { data = Uint8Array.from(atob(match[2]), (ch) => ch.charCodeAt(0)) } catch { fail('图片编码无效') }
  const [w, h] = imageSize(data, match[1], fail)
  if (w !== asset.w || h !== asset.h || !positive(w, 4096) || !positive(h, 4096) || images.size >= 16)
    fail('内嵌图片需要正确的宽高，最多 16 张且单边不超过 4096')
  images.add(asset.id)
  return w * h
}

const labels = ['预合成', '纯色', '图片', '空对象', '矢量']
function walkLayers(animation, callback) {
  const visit = (layers, prefix, parent) => layers.forEach((layer, index) =>
    callback(layer, prefix + 'layer-' + index, parent))
  visit(animation.layers, '', '')
  for (const [i, asset] of (animation.assets || []).entries())
    if (asset.layers) visit(asset.layers, 'asset-' + i + '-', asset.id)
}

function paints(items, fn) {
  for (const item of items || []) {
    if (item.ty === 'gr') paints(item.it, fn)
    if (['fl', 'st'].includes(item.ty) && item.c) fn(item)
  }
}
export function lottieSummary(data) {
  const layers = []
  let masks = 0
  walkLayers(data, (layer, id, parent) => {
    const fields = ['hidden']
    if (layer.ks.o && !layer.ks.o.x) fields.push('opacity')
    if (layer.ks.p?.k && !layer.ks.p.s) fields.push('x', 'y')
    let color = layer.ty === 1 && /^#[0-9a-f]{6}$/i.test(layer.sc) ? layer.sc : null
    if (layer.ty === 4) paints(layer.shapes, (item) => {
      if (color != null) return
      const first = item.c.a ? item.c.k?.[0]?.s : item.c.k
      if (Array.isArray(first) && first.length >= 3 && first.slice(0, 3).every(Number.isFinite))
        color = '#' + first.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0')).join('')
    })
    if (color) fields.push('color')
    masks += layer.masksProperties?.length || 0
    layers.push({ id, label: String(layer.nm || id).slice(0, 80), kind: labels[layer.ty], fields,
      parent, hidden: !!layer.hd, ...(color && { color }), ...(layer.refId && { refId: layer.refId }) })
  })
  return { layers, masks, images: (data.assets || []).filter((a) => a.p).length,
    precomps: (data.assets || []).filter((a) => a.layers).length }
}

export function lottieOverrides(animation, changes) {
  if (!plain(changes)) fail('图层设置必须为对象')
  const layers = new Map(lottieSummary(animation).layers.map((row) => [row.id, row]))
  for (const [id, patch] of Object.entries(changes)) {
    if (!layers.has(id) || !plain(patch)) fail('找不到可编辑图层 ' + id)
    for (const [key, value] of Object.entries(patch)) {
      if (!layers.get(id).fields.includes(key)) fail('此图层不支持 ' + id + '.' + key)
      const ok = key === 'hidden' ? typeof value === 'boolean' :
        key === 'color' ? typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value) :
        key === 'opacity' ? Number.isFinite(value) && value >= 0 && value <= 100 :
        Number.isFinite(value) && Math.abs(value) <= 16384
      if (!ok) fail('图层数值无效 ' + id + '.' + key)
    }
  }
  return changes
}

// Modify a private copy before lottie-web completes paths. Preserve temporal
// easing, parent transforms and the author's original vector data.
function mapProperty(prop, change) {
  if (prop.a) {
    for (const key of prop.k) for (const name of ['s', 'e'])
      if (key[name] != null) key[name] = change(key[name])
  } else prop.k = change(prop.k)
}
export function lottieInstance(graphic) {
  const data = structuredClone(validateLottie(graphic.animation))
  const edits = graphic.layerEdits
  if (!edits) return data
  lottieOverrides(data, edits)
  walkLayers(data, (layer, id) => {
    const patch = edits[id]
    if (!patch) return
    if (patch.hidden != null) layer.hd = patch.hidden
    if (patch.opacity != null) mapProperty(layer.ks.o, (value) => Array.isArray(value)
      ? value.map((n) => n * patch.opacity / 100) : value * patch.opacity / 100)
    if (patch.x || patch.y) mapProperty(layer.ks.p, (point) => [point[0] + (patch.x || 0),
      point[1] + (patch.y || 0), ...point.slice(2)])
    if (patch.color) {
      if (layer.ty === 1) layer.sc = patch.color
      else {
        const rgb = patch.color.slice(1).match(/../g).map((n) => parseInt(n, 16) / 255)
        paints(layer.shapes, (item) => mapProperty(item.c, (value) => [...rgb, ...value.slice(3)]))
      }
    }
  })
  return data
}

export function lottieFrame(graphic, frame, fps) {
  const { animation, loop, reverse, rate } = graphic
  const length = Math.max(1, Math.floor(animation.op - animation.ip))
  const position = Math.max(0, frame) * animation.fr * rate / fps
  const sample = Math.min(length - 1, loop ? position % length : position)
  return reverse ? length - 1 - sample : sample
}
