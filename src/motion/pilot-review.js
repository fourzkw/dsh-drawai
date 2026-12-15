// Drafts and scoped candidates are rendered in memory. Only the selected
// pixels, coordinates and numeric observations leave this module. Never
// overwrite an export, the QA directory, or the user's working timeline.
import { createHash } from 'node:crypto'
import { renderProject, resolveExportBackend } from './render.js'
import { previewSamples } from './review.js'

const hash = (data) => createHash('sha256').update(data).digest('hex')
const round = (n) => Math.round(n * 1000) / 1000
const bounds = (timeline) => ({ startFrame: 0, endFrame: timeline.durationInFrames })
const within = (frame, range) => frame >= range.startFrame && frame < range.endFrame

// Preserve the original absolute time of a moved key as well as its new
// time. A late adjustment in a long film would otherwise be easy to miss.
function editSamples(timeline, previous, operations, range, max) {
  if (!operations?.length) return []
  const index = (video) => new Map((video?.tracks || []).flatMap((t) => t.clips.map((c) => [c.id, c])))
  const before = index(previous), after = index(timeline)
  const clips = new Map(), keys = new Set()
  for (const op of operations) {
    if (op.op === 'update_code_scene' || op.op === 'edit_sequence')
      for (const item of after.values()) if (item.shotId === op.sourceId) clips.set(item.id, item)
    const clip = after.get(op.clipId) || before.get(op.clipId)
    if (!clip) continue
    clips.set(clip.id, clip)
    const list = op.points || op.keyframes
    for (const point of Array.isArray(list) ? list : []) {
      if (!Number.isInteger(point?.frame)) continue
      keys.add(clip.startFrame + point.frame)
      if (op.op === 'shift_keyframes' && Number.isInteger(op.deltaFrames)) {
        keys.add(clip.startFrame + point.frame + op.deltaFrames)
      }
    }
  }
  const chosen = []
  function spread(values, kind, limit = max) {
    const rows = [...new Set(values)].filter((v) => within(v, range) && !chosen.some((s) => s.frame === v)).sort((a, b) => a - b)
    const count = Math.min(rows.length, limit, max - chosen.length)
    for (let i = 0; i < count; i++) {
      const at = count === 1 ? Math.floor((rows.length - 1) / 2) : Math.round(i * (rows.length - 1) / (count - 1))
      chosen.push({ frame: rows[at], kind })
    }
  }
  const touched = [...clips.values()]
  const at = (t) => touched.map((clip) => clip.startFrame + Math.round((clip.durationFrames - 1) * t))
  // A moved/deleted subtitle must be checked at its old position as well.
  // Even very short captions late in a film get a frame inside the interval.
  const targets = new Set(operations.filter((op) => ['add_caption', 'update_caption', 'delete_caption'].includes(op.op))
    .map((op) => op.subtitleId || op.captionId).filter(Boolean))
  if (targets.size) {
    const positions = []
    for (const source of [previous, timeline]) for (const cue of source?.subtitles || []) {
      if (!targets.has(cue.id)) continue
      positions.push(Math.floor((cue.startFrame + cue.endFrame - 1) / 2))
    }
    spread(positions, 'caption', touched.length ? Math.ceil(max / 2) : max)
  }
  spread([...keys], 'keyframe', Math.floor(max / 2))
  spread(at(.5), 'edited', Math.max(1, max - chosen.length - 1))
  spread(at(.25), 'motion', 1)
  spread(at(.75), 'motion', 1)
  spread(touched.flatMap((c) => [c.startFrame - 1, c.startFrame + c.durationFrames]), 'adjacent')
  spread(at(0), 'entry')
  spread(at(1), 'exit')
  return chosen
}

export function pilotSamples(timeline, options = {}) {
  const { frames, compare, range = bounds(timeline) } = options
  const max = compare ? 4 : 9
  const first = range.startFrame, last = range.endFrame - 1
  if (![first, last].every(Number.isSafeInteger) || first < 0 || last < first || last >= timeline.durationInFrames)
    throw new Error('试制范围超出时间线')
  if (frames != null) {
    if (!Array.isArray(frames) || !frames.length || frames.length > max || new Set(frames).size !== frames.length)
      throw new Error('请给出 1 至 ' + max + ' 个不重复的绝对帧号')
    if (frames.some((n) => !Number.isSafeInteger(n) || !within(n, range)))
      throw new Error('帧号超出时间线或授权范围')
    return frames.map((frame) => ({ frame, kind: 'requested' }))
  }
  // A single long motion shot needs more than its poster frame. Include
  // entry, exit and intervening motion, then prefer cuts/poses if available.
  const chosen = editSamples(timeline, options.previous, options.operations, range, max)
  const take = (frame, kind) => {
    if (within(frame, range) && chosen.length < max && !chosen.some((v) => v.frame === frame)) chosen.push({ frame, kind })
  }
  const point = (t) => Math.round(first + (last - first) * t)
  for (const f of [0, .5, 1]) take(point(f), f === 0 ? 'first' : f === 1 ? 'last' : 'middle')
  if (!options.scoped && chosen.length < max) {
    const samples = previewSamples(timeline, 'timeline').filter((item) => within(item.frame, range))
    const priority = { transition: 0, keyframe: 1, caption: 2 }
    for (const item of samples.sort((a, b) => (priority[a.kind] ?? 3) - (priority[b.kind] ?? 3))) {
      if (chosen.length >= (compare ? 4 : 7)) break
      if (chosen.every((s) => Math.abs(item.frame - s.frame) >= Math.max(1, timeline.fps * .12)))
        take(item.frame, item.kind)
    }
  }
  if (!compare) {
    const count = chosen.length > 6 ? 9 : 6
    for (const f of [.25, .75, .125, .375, .625, .875]) {
      if (chosen.length >= count) break
      if (chosen.every((s) => Math.abs(point(f) - s.frame) >= Math.max(1, (last - first) * .04)))
        take(point(f), 'motion')
    }
  } else take(point(.25), 'motion')
  return chosen.sort((a, b) => a.frame - b.frame)
}

export function nativeOnly(timeline, operation) {
  if (resolveExportBackend(timeline, { operation, backend: 'drawai' }).backend !== 'drawai') {
    throw new Error('此工程需要兼容引擎，请在编辑器确认后预览或导出')
  }
}

export function reviewPixels(pixels, previous) {
  let sum = 0, squares = 0, delta = 0, changed = 0, min = 255, max = 0
  const count = pixels.length / 4
  for (let i = 0; i < pixels.length; i += 4) {
    const value = (54 * pixels[i] + 183 * pixels[i + 1] + 19 * pixels[i + 2]) / 256
    sum += value
    squares += value * value
    min = Math.min(min, value)
    max = Math.max(max, value)
    if (previous) {
      const d = Math.abs(pixels[i] - previous[i]) + Math.abs(pixels[i + 1] - previous[i + 1]) +
        Math.abs(pixels[i + 2] - previous[i + 2])
      delta += d
      if (d >= 24) changed++
    }
  }
  const mean = sum / count
  return { luma: round(mean), deviation: round(Math.sqrt(Math.max(0, squares / count - mean * mean))),
    contrastSpan: round(max - min), ...(previous && { meanRgbDelta: round(delta / (count * 3)),
      changedPercent: round(100 * changed / count) }) }
}

function layout(timeline, count, compare) {
  const ratio = timeline.width / timeline.height
  const width = Math.max(1, Math.min(compare ? 660 : 532, Math.round(442 * ratio)))
  const height = Math.max(1, Math.min(442, Math.round(width / ratio)))
  const columns = compare ? 2 : count <= 3 ? count : count === 4 ? 2 : 3
  const rows = compare ? count : Math.ceil(count / columns)
  return { width, height, columns, rows, w: 12 + columns * (width + 12), h: 12 + rows * (height + 38) }
}

export async function samplePixels(dir, timeline, samples, tile, options) {
  if (!options.isolatedScenes) nativeOnly(timeline, 'still')
  const { Resvg } = await import('@resvg/resvg-js')
  const map = new Map()
  const handle = renderProject(dir, { isolatedScenes: options.isolatedScenes === true, render: options.render, timeline, operation: 'still', backend: 'drawai',
    frames: samples.map((v) => v.frame), signal: options.signal, onStill: (frame, bytes) => {
      options.signal?.throwIfAborted()
      if (!bytes?.length || bytes.length > 32 * 1024 * 1024) throw new Error('试制帧过大或未完成')
      options.observe?.(frame, bytes)
      const { width, height } = tile
      // Only the renderer's PNG enters this SVG. No model-provided strings,
      // document text, file names or external references are interpolated.
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
        <image width="${width}" height="${height}" preserveAspectRatio="none"
          href="data:image/png;base64,${Buffer.from(bytes).toString('base64')}"/></svg>`
      const shot = new Resvg(svg, { font: { loadSystemFonts: false } }).render()
      map.set(frame, { frame, pixels: shot.pixels, png: shot.asPng(), sha256: hash(bytes) })
    } })
  const output = await handle.promise
  if (handle.backend !== 'drawai' || map.size !== samples.length) throw new Error('试制帧不完整')
  for (const result of output.frames) {
    const item = map.get(result.frame)
    if (!item || item.sha256 !== result.sha256) throw new Error('试制帧校验不一致')
    item.compositor = result.compositor
    item.exposure = output.exposure
  }
  return map
}

export function board(Resvg, tile, samples, fps, after, before) {
  const { width, height, columns, w, h } = tile
  const content = []
  function cell(index, row, image, variant) {
    const remainder = before ? 0 : samples.length % columns
    const margin = remainder && index >= samples.length - remainder ? (columns - remainder) * (width + 12) / 2 : 0
    const x = 12 + Math.round(margin) + (index % columns) * (width + 12)
    const y = 12 + Math.floor(index / columns) * (height + 38)
    const seconds = (row.frame / fps).toFixed(3)
    const label = (variant ? variant + '    ' : '') + '#' + String(row.frame).padStart(3, '0') + '     ' + seconds + 's'
    content.push(`<g transform="translate(${x} ${y})"><rect width="3" height="15" fill="${variant === 'A' ? '#faaf66' : '#50dfc4'}"/>
      <text x="10" y="12" font-size="14" font-weight="bold" fill="#e2e7ef">${label}</text>
      <rect y="24" width="${width}" height="${height}" fill="#252d3c"/>`)
    if (image) content.push(`<image y="24" width="${width}" height="${height}" href="data:image/png;base64,${image.png.toString('base64')}"/>`)
    else content.push(`<text x="${width / 2}" y="${height / 2 + 26}" fill="#96a2b6" font-size="14" text-anchor="middle">NO FRAME</text>`)
    content.push('</g>')
  }
  samples.forEach((row, i) => {
    if (before) cell(i * 2, row, before.get(row.frame), 'A')
    cell(before ? i * 2 + 1 : i, row, after.get(row.frame), before ? 'B' : '')
  })
  return new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Consolas,DejaVu Sans Mono,monospace">
    <rect width="100%" height="100%" fill="#111722"/>${content.join('')}</svg>`).render().asPng()
}

export async function capturePilotReview(dir, timeline, options = {}) {
  const samples = pilotSamples(timeline, options)
  const { compare, previous, signal, verify } = options
  const check = async () => { signal?.throwIfAborted(); await verify?.(); signal?.throwIfAborted() }
  if (compare && !previous) throw new Error('对照需要一个候选或试制草稿')
  if (compare && (previous.fps !== timeline.fps || previous.width !== timeline.width || previous.height !== timeline.height))
    throw new Error('前后画幅和帧率必须相同才能对照')
  const { Resvg } = await import('@resvg/resvg-js')
  const tile = layout(timeline, samples.length, compare)
  await check()
  const after = await samplePixels(dir, timeline, samples, tile, options)
  await check()
  let before
  if (compare) {
    const shared = previous.tracks.some((t) => t.clips.length)
      ? samples.filter(({ frame }) => within(frame, bounds(previous))) : []
    before = shared.length ? await samplePixels(dir, previous, shared, tile, { ...options, observe: undefined }) : new Map()
    await check()
  }
  const notes = []
  const frames = samples.map((sample, i) => {
    const { frame } = sample
    const item = after.get(frame)
    const other = before?.get(frame)
    const reference = compare ? other : i && after.get(samples[i - 1].frame)
    const pixels = reviewPixels(item.pixels, reference?.pixels)
    if (pixels.deviation < 2 && pixels.contrastSpan < 18) notes.push({ frame, code: 'uniform',
      hint: '接近单色。若非留白或淡入淡出，请检查可见区间、透明度、裁剪和图层顺序。' })
    if (compare && !other) notes.push({ frame, code: 'missing-before', hint: '原稿在该时刻没有可比较的画面。' })
    return { ...sample, seconds: round(frame / timeline.fps), compositor: item.compositor, sha256: item.sha256,
      ...(other && { beforeSha256: other.sha256 }), pixels }
  })
  const compared = frames.filter((row) => row.pixels.meanRgbDelta !== undefined)
  if (compared.length && compared.every((row) => row.pixels.meanRgbDelta < .1)) notes.push({
    code: compare ? 'similar-draft' : 'held',
    hint: compare ? '抽检帧变化很小。请补看改动发生的帧或检查上层遮挡。' :
      '抽检画面相近。若预期有运动，请补看动作中点并检查动画是否超出片段。' })
  const image = board(Resvg, tile, samples, timeline.fps, after, before)
  if (!image.length || image.length > 16 * 1024 * 1024) throw new Error('试制拼图过大或未完成')
  await check()
  return { image, backend: 'drawai', exposure: after.get(samples[0]?.frame)?.exposure, sha256: hash(image), frames, notes,
    sheet: { width: tile.w, height: tile.h, columns: tile.columns, rows: tile.rows, tileWidth: tile.width, tileHeight: tile.height,
      order: compare ? '每行左 A 为原稿，右 B 为试制稿。相同帧号对照。' : '按所列帧号从左到右、从上到下排列。' },
    evidence: (compare ? '对照原稿' : '对照上一张抽检帧') +
      '的缩略图，RGB 均差按 0–255 计，changedPercent 统计三通道平均绝对差至少 8 的像素百分比。仅作复核提示，未检查未抽帧的时刻、声音或审美。' }
}
