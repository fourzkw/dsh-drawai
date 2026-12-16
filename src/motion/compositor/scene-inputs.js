import { createCompositor } from './gpu-compositor.js'
import { groupSurfaces } from './composition-planner.js'

// No canvas, DOM node, GL object, path or decoder crosses the boundary.
// Reuse the GPU paint implementation so masks, transforms, grading and
// dissolves are sampled exactly as in the normal compositor.
export function createSceneSampler() {
  let target, compositor, copy
  function render(plan, layers, w, h) {
    const unsupported = groupSurfaces(layers, Infinity).find((g) => g.kind !== 'gpu')
    if (unsupported) throw Error('片段 ' + unsupported.layers[0].row.clip.id +
      ' 需要 DOM 合成，无法采样。请使用可纹理化图层或先预渲染')
    if (!compositor || compositor.isLost()) {
      compositor?.dispose()
      target = new OffscreenCanvas(w, h)
      compositor = createCompositor(target)
    }
    if (target.width !== w) target.width = w
    if (target.height !== h) target.height = h
    compositor.paint(plan, layers)
    return target.transferToImageBitmap()
  }
  function sample(input, plan, lower, w, h) {
    const { type, clipId } = input
    if (type === 'composite') {
      if (lower.some((s) => s.fault)) throw Error('下层画面有错误，无法合成')
      return render(plan, lower, w, h)
    }
    const source = lower.find((s) => s.row.clip.id === clipId && s.row.id === 'clip:' + clipId)
    if (!source || source.fault) throw Error('当前帧只能读取同一序列中可见且已成功绘制的下层片段 ' + clipId)
    if (source.output === 'dom') throw Error('无法读取 DOM 片段 ' + clipId + '，请先预渲染')
    if (type === 'texture') {
      const el = source.element
      const sw = el.videoWidth || el.naturalWidth || el.width
      const sh = el.videoHeight || el.naturalHeight || el.height
      const ratio = Math.min(1, w / sw, h / sh)
      const tw = Math.max(1, Math.round(sw * ratio)), th = Math.max(1, Math.round(sh * ratio))
      if (!copy || copy.width !== tw || copy.height !== th) copy = new OffscreenCanvas(tw, th)
      const ctx = copy.getContext('2d')
      ctx.globalCompositeOperation = 'copy'
      ctx.drawImage(el, 0, 0, tw, th)
      return copy.transferToImageBitmap()
    }
    if (type === 'depth') {
      const element = source.depth?.()
      if (!element) throw Error('片段 ' + clipId + ' 没有深度缓冲，请指定原生三维或 Three.js 代码图层')
      const { row } = source
      const { crop, mask } = row.clip.appearance || {}
      return render(plan, [{ ...source, element, row: { ...row, clip: { ...row.clip, appearance: { crop, mask } } } }], w, h)
    }
    if (type !== 'layer') throw Error('画面输入类型无效')
    return render(plan, [source], w, h)
  }
  return {
    capture(inputs, plan, lower, width, height) {
      if (!lower) throw Error('画面输入需要完整时间线，请在 DrawAI 原生引擎中预览')
      const images = {}
      let current
      try {
        for (const [name, input] of Object.entries(inputs)) {
          current = name
          images[name] = sample(input, plan, lower, width, height)
        }
        return images
      } catch (error) {
        for (const image of Object.values(images)) image.close()
        throw Error('输入 ' + current + ' · ' + error.message)
      } finally { compositor?.idle() }
    },
    dispose() {
      compositor?.dispose()
      target = compositor = copy = null
    },
  }
}
