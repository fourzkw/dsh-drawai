// Host only. Measure how much a registered layer changes the final picture
// by removing just that layer in a disposable, in-memory composition. Never
// mutate the project or treat a measured footprint as a semantic judgement.
import { decodePng } from '../raster.js'
import { animationElements } from './graphics.js'
import { clipInterval } from './creative-policy.js'

export const layerCheck = (r) => r.check === 'visibility' || r.check === 'overlap' || r.check === 'contrast'
export const requiredFrameCheck = (r) => r.level === 'required' && (r.check === 'color' || layerCheck(r))
const cap = 16 * 1024 * 1024
const maxEncoded = 64 * 1024 * 1024

function target(timeline, id, elementId, frame) {
  const clip = timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === id)
  if (!clip) throw Error('找不到复核片段 ' + id)
  const range = clipInterval(clip)
  if (frame < range.startFrame || frame >= range.endFrame) throw Error('复核帧不在片段 ' + id + ' 内')
  if (elementId) {
    const source = timeline.shots.find((s) => s.id === clip.shotId)
    if (!animationElements(source).some((v) => v.id === elementId)) throw Error('找不到可单独隐藏的元素 ' + elementId)
  }
  return { id, elementId }
}
function hide(timeline, subjects) {
  const copy = structuredClone(timeline)
  for (const { id, elementId } of subjects) {
    const clip = copy.tracks.flatMap((t) => t.clips).find((v) => v.id === id)
    const remove = (keys) => (keys || []).filter((v) => v.property !== 'opacity')
    if (elementId) {
      clip.elementKeyframes ??= {}
      const keys = Object.hasOwn(clip.elementKeyframes, elementId) ? clip.elementKeyframes[elementId] : []
      Object.defineProperty(clip.elementKeyframes, elementId, { enumerable: true, writable: true, configurable: true,
        value: [...remove(keys), { property: 'opacity', frame: 0, value: 0, easing: 'linear' }] })
    } else {
      clip.keyframes = remove(clip.keyframes)
      clip.opacity = 0
    }
  }
  return copy
}

function changed(a, b, i, threshold) {
  return Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i+1] - b[i+1]), Math.abs(a[i+2] - b[i+2])) > threshold
}

// The same mask is used for both visibility and contrast. Evaluate the
// composited sRGB samples, including translucent text and edge pixels.
const linear = Float64Array.from({ length:256 }, (_,v) => {
  const s = v / 255
  return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4
})
const luminance = (p,i) => .2126*linear[p[i]] + .7152*linear[p[i+1]] + .0722*linear[p[i+2]]

export function layerFootprint(rule, original, absent, both) {
  const { width, height, data: a } = original
  if ([absent, both].some((v) => v && (v.width !== width || v.height !== height))) throw Error('对照画面尺寸变化')
  const b = absent.data
  const c = both?.data
  const [x, y, w, h] = rule.area
  const left = Math.floor(x * width), right = Math.min(width, Math.ceil((x + w) * width))
  const top = Math.floor(y * height), bottom = Math.min(height, Math.ceil((y + h) * height))
  const contrast = rule.check === 'contrast'
  let qualifying = 0, pixels = 0, overlap = 0, x0 = width, y0 = height, x1 = -1, y1 = -1
  for (let row = top; row < bottom; row++) for (let col = left; col < right; col++) {
    const i = (row * width + col) * 4
    if (!changed(a, b, i, rule.threshold)) continue
    pixels++
    if (contrast) {
      const front = luminance(a,i), back = luminance(b,i)
      if ((Math.max(front,back) + .05) / (Math.min(front,back) + .05) >= rule.ratio) qualifying++
    }
    x0 = Math.min(x0, col); x1 = Math.max(x1, col)
    y0 = Math.min(y0, row); y1 = Math.max(y1, row)
    if (c && changed(b, c, i, rule.threshold)) overlap++
  }
  const coverage = contrast ? (pixels ? qualifying / pixels : 0) :
    c ? (pixels ? overlap / pixels : 0) : pixels / ((right - left) * (bottom - top))
  const missing = (!!c || contrast) && !pixels
  const pass = !missing && coverage >= rule.min && coverage <= rule.max
  const reason = missing ? '前景在取样范围内不可见，无法核对重叠或对比' : pass ? undefined :
    contrast ? '亮度对比达到 ' + rule.ratio + ' 倍的像素占 ' + (coverage * 100).toFixed(2) + '%，请核对前景、背景与遮挡' :
    (c ? '重叠比例 ' : '可见占比 ') + (coverage * 100).toFixed(2) + '%，请核对遮挡、对比度和位置'
  return { pass, coverage, pixels, threshold: rule.threshold, ...(c && { overlap }),
    ...(contrast && { ratio:rule.ratio, qualifying }),
    bounds: pixels ? [x0, y0, x1 + 1, y1 + 1] : null, reason,
    scope: '工程无损帧移除指定图层后的 RGB 差异。蒙版、混合和阴影会影响结果，文字可读性另验。' }
}

// At most eight rules, grouped by hidden set. Large projects get smaller
// batches. No buffers survive the review call and no QA files are replaced.
export async function inspectLayers(dir, timeline, frames, observations, options = {}) {
  const rules = timeline.creative?.brief?.rules.filter((v) => layerCheck(v) && frames.includes(v.frame)
    && (!options.requiredOnly || v.level === 'required')) || []
  if (!rules.length) return
  if (rules.length > 8) throw Error('可见性、对比与重叠检查合计最多 8 项')
  const batches = new Map()
  function put(rule, result) {
    if (!observations.has(rule.frame)) observations.set(rule.frame, { measurements: new Map() })
    observations.get(rule.frame).measurements.set(rule.id, result)
  }
  for (const rule of rules) {
    try {
      const group = [target(timeline, rule.clipId, rule.elementId, rule.frame)]
      if (rule.check === 'overlap') group.push(target(timeline, rule.againstClipId, rule.againstElementId, rule.frame))
      const key = JSON.stringify(group)
      if (!batches.has(key)) batches.set(key, { group, checks: [] })
      batches.get(key).checks.push(rule)
    } catch (e) { put(rule, { pass: false, reason: e.message }) }
  }
  const { renderProject } = await import('./render.js')
  const size = timeline.width * timeline.height
  const step = Math.max(1, Math.floor(cap / size))
  const { signal } = options
  for (const { group, checks } of batches.values()) {
    const unique = [...new Set(checks.map((v) => v.frame))]
    for (let start = 0; start < unique.length; start += step) {
      const requested = unique.slice(start, start + step)
      const active = checks.filter((v) => requested.includes(v.frame))
      signal?.throwIfAborted()
      options.verify?.()
      let bytes = 0
      async function take(video, actual) {
        const pictures = new Map()
        function observe(n, png) {
          bytes += png.length
          if (bytes > maxEncoded) throw Error('单组对照帧超过 64 MiB，请减少复核范围')
          pictures.set(n, png)
        }
        if (actual && requested.every((n) => actual.has(n))) {
          for (const n of requested) observe(n, actual.get(n))
        } else {
          await renderProject(dir, { operation:'still', timeline:video, frames:requested, backend:'drawai',
            isolatedScenes:true, signal, render:options.render, onStill:observe }).promise
        }
        if (pictures.size !== requested.length) throw Error('复核帧不完整')
        return pictures
      }
      try {
        if (size > cap) throw Error('图层复核单帧超过 16 Mpx')
        const original = await take(timeline, options.actual)
        const absent = await take(hide(timeline, group.slice(0, 1)))
        const both = group.length === 2 && await take(hide(timeline, group))
        for (const n of requested) {
          signal?.throwIfAborted()
          const a = decodePng(original.get(n)), b = decodePng(absent.get(n))
          const c = both ? decodePng(both.get(n)) : null
          for (const r of active) if (r.frame === n) put(r, layerFootprint(r, a, b, c))
        }
      } catch (e) {
        signal?.throwIfAborted()
        for (const r of active) put(r, { pass:null, reason:'缺少可比的无损帧 · ' + String(e.message).slice(0, 200) })
      }
    }
  }
}
