import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { decodePng } from '../raster.js'
import { animationElements, graphicImages } from './graphics.js'
import { glbSummary } from './glb.js'
import { lottieSummary } from './lottie.js'
import { identityOf, referenceInput } from './creative-brief.js'
import { decisionHash, sourceIdentity } from './creative-identity.js'
import { creativeDirectory, readCreativeFile, pruneCreativeFiles, writeCreativeFile } from './creative-files.js'
import { runFfmpeg } from './ffmpeg.js'
import { board } from './contact-board.js'
import { frameSignals, segmentSignals, referenceFrames } from './reference-signals.js'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const version = 1
const formats = { '.png': 'png_pipe', '.jpg': 'jpeg_pipe', '.jpeg': 'jpeg_pipe', '.webp': 'webp_pipe',
  '.mp4': 'mov', '.mov': 'mov', '.mkv': 'matroska', '.webm': 'matroska' }
const limit = 3 * 1024 * 1024
const fail = (message) => { throw new Error('参考分析 · ' + message) }

function inventory(timeline, source) {
  const sources = new Map(timeline.shots.map((v) => [v.id, v]))
  const items = [], seen = new Set()
  function visit(s) {
    if (!s || seen.has(s.id) || seen.size >= 64) return
    seen.add(s.id)
    const g = s.graphic
    const controls = g?.program?.controls || []
    const dependencies = [...(s.referenceIds || []), ...Object.values(graphicImages(g) || {})]
    const clips = s.sequence?.tracks.flatMap((t) => t.clips.map((c) => ({
      track: t.id, role: t.role, clipId: c.id, sourceId: c.shotId, startFrame: c.startFrame,
      durationFrames: c.durationFrames, inOffset: c.inOffset, transform: c.transform,
      keyframes: c.keyframes?.slice(0, 32), nodes: Object.entries(c.elementKeyframes || {}).slice(0, 16)
        .map(([id, keys]) => ({ id, keys: keys.slice(0, 12) })),
      possibleSlots: sources.get(c.shotId)?.recipeId === 'image' ? ['shotId'] :
        ['title', 'lowerThird'].includes(sources.get(c.shotId)?.graphic?.preset) ? ['title', 'subtitle'] : [],
    }))) || []
    const animated = new Set([timeline, ...timeline.shots.map((v) => v.sequence).filter(Boolean)].flatMap((owner) =>
      owner.tracks.flatMap((t) => t.clips.filter((c) => c.shotId === s.id).flatMap((c) => Object.keys(c.elementKeyframes || {})))))
    const elements = [...animationElements(s)].sort((a, b) => Number(animated.has(b.id)) - Number(animated.has(a.id)))
    const row = { sourceId: s.id, type: g?.preset || s.recipeId, duration: s.sourceDurationFrames, dependencies,
      ...(g?.model === 'glb' && { geometry: glbSummary(g.glb) }),
      ...(g?.preset === 'lottie' && { animation: lottieSummary(g.animation) }),
      ...(g?.program && { runtime: g.program.runtime, controls, code: '未执行，仅列出声明的可编辑参数和资源依赖' }),
      ...(s.recipeId === 'scene' && { code: '仅记录场景及组件摘要，未执行代码' }),
      totalElements: elements.length, elements: elements.slice(0, 256).map(({ id, label }) => ({ id, label, animated: animated.has(id) })),
      ...(clips.length && { totalClips: clips.length, clips: clips.slice(0, 48) }) }
    if (JSON.stringify(items).length + JSON.stringify(row).length > 64000) {
      items.push({ sourceId: s.id, type: row.type, totalClips: clips.length, truncated: true })
    } else items.push(row)
    for (const id of [...dependencies, ...clips.map((c) => c.sourceId)]) visit(sources.get(id))
  }
  visit(source)
  return { items, maxSources: 64, unknown: ['原版未声明的内部图层、字体和替换规则需要另行核实。没有运行参考代码。'] }
}

function rangeOf(source, ref, request, timeline) {
  const video = source.recipeId === 'video'
  const fps = video ? Number(source.fps || timeline.fps) : 1
  if (!Number.isFinite(fps) || fps <= 0 || fps > 240) fail('无有效帧率')
  const count = video ? Math.round(source.seconds * fps) || source.sourceDurationFrames : 1
  const startFrame = request.startFrame ?? 0
  const endFrame = request.endFrame ?? Math.min(count, startFrame + Math.ceil(20 * fps))
  if (![count, startFrame, endFrame].every(Number.isSafeInteger) || startFrame < 0 || endFrame > count ||
    endFrame <= startFrame || endFrame - startFrame > 60 * fps) fail('请指定素材范围内不超过 60 秒的半开区间')
  if (ref.frames.length > 9 || ref.frames.some((v) => v < startFrame || v >= endFrame))
    fail('指定来源帧必须在分析区间内，最多 9 个')
  return { startFrame, endFrame, fps, step: Math.ceil((endFrame - startFrame) / 360), count }
}

// Force a local codec/container. In particular never pass an unknown playlist,
// SVG, HTML document or model code to an automatic demuxer.
async function decodeReference(dir, source, ref, range, signal) {
  const { fps, startFrame, endFrame, step } = range
  const { file, width, height } = source
  const format = formats[extname(file).toLowerCase()]
  const video = source.recipeId === 'video'
  if (!format || format.endsWith('_pipe') === video) fail('支持 PNG、JPEG、WebP、MP4、MOV、WebM 或 MKV')
  if (![width, height].every((v) => Number.isInteger(v) && v > 0 && v <= 16384) ||
    width * height > 32 * 1024 * 1024) fail('素材尺寸未知或超过 32 兆像素')
  const path = join(dir, 'assets', file)
  if (statSync(path).size > (video ? 512 : 32) * 1024 * 1024) fail('素材过大，请先截取代表段')
  const [x, y, w, h] = ref.area
  const left = Math.floor(x * width), top = Math.floor(y * height)
  const cw = Math.min(width - left, Math.ceil(w * width)), ch = Math.min(height - top, Math.ceil(h * height))
  const scale = Math.min(1, 256 / Math.max(cw, ch))
  const outWidth = Math.max(1, Math.round(cw * scale)), outHeight = Math.max(1, Math.round(ch * scale))
  const filters = [step > 1 && 'select=not(mod(n\\,' + step + '))',
    'crop=' + cw + ':' + ch + ':' + left + ':' + top + ':exact=1',
    'scale=' + outWidth + ':' + outHeight + ':flags=area', 'format=rgba'].filter(Boolean)
  const scratch = mkdtempSync(join(tmpdir(), 'drawai-reference-'))
  try {
    await runFfmpeg(['-loglevel', 'error', '-protocol_whitelist', 'file', '-f', format,
      ...(startFrame ? ['-ss', String(startFrame / fps)] : []), '-noautorotate', '-threads', '2', '-i', path,
      '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', filters.join(','), '-frames:v', String(Math.ceil((endFrame - startFrame) / step)),
      '-fps_mode', 'passthrough', '-threads', '2', '-start_number', '0', 'frame-%04d.png'],
    { cwd: scratch, timeoutMs: 60000, signal })
    const files = readdirSync(scratch).filter((f) => /^frame-\d{4}\.png$/.test(f)).sort()
    if (!files.length) fail('没有解码出有效画面')
    let previous
    const rows = files.map((name, i) => {
      signal?.throwIfAborted()
      const pixels = decodePng(readFileSync(join(scratch, name)))
      const signals = frameSignals(pixels, previous, ref.area)
      previous = pixels.data
      return { frame: startFrame + i * step, ...signals }
    })
    const actualEnd = Math.min(endFrame, rows.at(-1).frame + step)
    const segments = segmentSignals(rows, fps, actualEnd, step)
    const samples = referenceFrames(rows, segments.cuts, segments.shots, ref.frames)
    const png = new Map(samples.map(({ frame }) => [frame, { png: readFileSync(join(scratch, files[(frame - startFrame) / step])) }]))
    const { Resvg } = await import('@resvg/resvg-js')
    const columns = Math.min(3, samples.length)
    const tile = { width: outWidth, height: outHeight, columns, rows: Math.ceil(samples.length / columns),
      w: 12 + columns * (outWidth + 12), h: 12 + Math.ceil(samples.length / columns) * (outHeight + 38) }
    const image = board(Resvg, tile, samples, fps, png)
    const summary = { type: source.recipeId, width, height, area: ref.area, decodedSamples: rows.length,
      frames: samples, ...(video && { ...segments, fps, startFrame, endFrame: actualEnd,
        timing: '帧号按素材标称帧率估计，长区间按步长选最近帧。变帧率素材需另核对时间戳。' }),
      sheet: { width: tile.w, height: tile.h, sha256: sha(image), bytes: image.length },
      unknown: ['颜色角色与主体轮廓基于边缘、透明度和色差估算。字体、材质、光照和遮挡关系待看画面。',
        ...(!video ? ['单张图片没有可测的运动信息。'] : [])] }
    return { summary, image }
  } finally { rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }) }
}

function cachedResult(folder, key) {
  try {
    const raw = readCreativeFile(folder, key + '.json', limit)
    if (!raw) return null
    const { payload, checksum } = JSON.parse(raw)
    if (payload.key !== key || decisionHash(payload) !== checksum) return null
    const image = payload.png ? Buffer.from(payload.png, 'base64') : undefined
    if (image && (sha(image) !== payload.summary.sheet.sha256 || !image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a','hex')))) return null
    return { summary: payload.summary, image }
  } catch { return null }
}

export async function analyzeReference(dir, timeline, sourceId, request = {}, options = {}) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('analysis 需要对象')
  const { startFrame, endFrame, ...rest } = request
  const saved = timeline.creative?.brief?.references?.find((v) => v.sourceId === sourceId)
  const { hash, ...hints } = saved || {}
  const ref = referenceInput(timeline, { ...hints, ...rest, sourceId })
  const source = timeline.shots.find((v) => v.id === ref.sourceId)
  const media = ['image', 'video'].includes(source.recipeId)
  const range = media ? rangeOf(source, ref, { startFrame, endFrame }, timeline) : null
  const identity = identityOf(dir, timeline, ref.sourceId)
  const key = decisionHash({ version, identity, ref, range, spec: [timeline.width, timeline.height, timeline.fps],
    dimensions: [source.width, source.height], ...(media ? {} : { declaration: source, animated: timeline.tracks.flatMap((t) =>
      t.clips.filter((c) => c.elementKeyframes).map((c) => [c.shotId, Object.keys(c.elementKeyframes)])) }) })
  options.signal?.throwIfAborted()
  options.verify?.()
  const folder = creativeDirectory(dir, 'references', !!options.writeCache)
  const cached = cachedResult(folder, key)
  const result = cached || (media ? await decodeReference(dir, source, ref, range, options.signal) :
    { summary: inventory(timeline, source) })
  options.signal?.throwIfAborted()
  options.verify?.()
  if (media && identityOf(dir, timeline, ref.sourceId) !== identity) fail('分析期间原件变化，请重试')
  if (!cached && options.writeCache) {
    const payload = { key, summary: result.summary, ...(result.image && { png: result.image.toString('base64') }) }
    const content = JSON.stringify({ payload, checksum: decisionHash(payload) })
    if (Buffer.byteLength(content) <= limit) {
      writeCreativeFile(folder, key + '.json', content)
      pruneCreativeFiles(folder, /^[0-9a-f]{64}\.json$/, 16, 24 * 1024 * 1024)
    }
  }
  return { ...result, identity, ...(media && { sha256: sourceIdentity(dir, source).file }), reference: ref,
    binding: !hash ? 'unbound' : hash === identity ? 'pinned' : 'changed', cached: !!cached, version, analysisId: key,
    usage: '仅供观察，未授予复用或替换权限。把观察结果作为建议，保留用户原件、允许的替换项及未确认项。' }
}
