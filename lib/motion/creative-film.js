// Inspect the encoded video, not just the lossless pre-encode screenshots.
// Stage the file beside its destination. Failed hard checks preserve the last
// approved movie. Optional evidence never grants access outside the job.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { inspectLayers, layerCheck, requiredFrameCheck } from './creative-layers.js'
import { decodePng } from '../raster.js'
import { timelineRevision } from './timeline.js'
import { outputRange } from './core/transport-clock.js'
import { runFfmpeg } from './ffmpeg.js'
import { outputFrameCount, videoMetadata } from './export/video-output.js'
import { resolveRenderSettings } from './render-settings.js'
import { checkBrief, briefIssues, measureColor } from './creative-checks.js'
import { fileHash } from './creative-identity.js'
import { board } from './contact-board.js'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

// Review on demand. Choosing a visual style, changing the fidelity or adding
// an advisory rule shouldn't cause a second decode of a finished movie.
export function filmReview(timeline, options) {
  const policy = timeline.creative
  if (options.operation !== 'full' || !options.isolatedScenes || !policy) return
  const measured = policy.brief?.rules.some(requiredFrameCheck)
  const persist = policy.evidence ?? !!measured
  if (persist || (!options.frameRange && (measured || policy.requirements?.audioRoles?.length))) return { persist }
}

export function filmSamples(timeline, range) {
  const [first, last] = range
  const placed = new Set([first, last])
  const add = (frame) => { if (Number.isInteger(frame) && frame >= first && frame <= last && placed.size < 9) placed.add(frame) }
  for (const item of timeline.creative?.brief?.rules || []) if (item.level === 'required') add(item.frame)
  for (const item of timeline.creative?.brief?.rules || []) add(item.frame)
  add(first + Math.floor((last - first) / 2))
  for (const t of timeline.tracks) if (t.role === 'main') for (const c of t.clips) {
    add(c.startFrame - 1)
    add(c.startFrame)
  }
  for (const t of timeline.tracks) for (const c of t.clips) {
    if (placed.size >= 9) break
    for (const key of [...(c.keyframes || []), ...Object.values(c.elementKeyframes || {}).flat()]) add(c.startFrame + key.frame)
  }
  for (let i = 1; i < 8; i++) add(first + Math.round((last - first) * i / 8))
  return [...placed].sort((a,b) => a-b)
}

export async function inspectFilm(dir, timeline, movie, cwd, { range, backend, signal, persist = true, render, verify }) {
  const whole = !range
  const [first, last] = range || [0, timeline.durationInFrames - 1]
  const run = (args) => runFfmpeg(args, { cwd, signal, timeoutMs: 90000, log: 'verify.log' })
  const info = videoMetadata(await run(['-stats', '-i', movie, '-map', '0:v:0', '-c:v', 'copy', '-f', 'null', '-']))
  const settings = resolveRenderSettings(timeline, render)
  if (info.frames !== outputFrameCount(timeline, settings, last - first + 1) ||
    info.width !== settings.width || info.height !== settings.height || !info.fps ||
    Math.abs(info.fps - settings.fps) > .01) throw new Error('解码规格与导出设置不一致 ' + JSON.stringify(info))
  if (whole && timeline.creative?.requirements?.audioRoles?.length && !info.audio)
    throw new Error('用户要求音轨，成片未检测到声音流')
  const rules = (timeline.creative?.brief?.rules || []).filter((v) => v.check === 'color' && v.frame >= first && v.frame <= last && (persist || v.level === 'required'))
  const frames = persist ? filmSamples(timeline, [first, last]) : []
  const probes = (timeline.creative?.brief?.rules || [])
    .filter((v) => layerCheck(v) && v.frame >= first && v.frame <= last && (persist || v.level === 'required'))
  const sampleFrames = new Set([...frames, ...rules.map((r) => r.frame), ...probes.map((r) => r.frame)])
  const pictures = new Map(), observations = new Map(), samples = []
  const Resvg = persist && (await import('@resvg/resvg-js')).Resvg
  const width = Math.min(448, info.width, Math.max(1, Math.round(364 * info.width / info.height)))
  const height = Math.round(width * info.height / info.width)
  // Project color probes cover content, excluding any letterbox or pillarbox.
  const scale = Math.min(info.width / timeline.width, info.height / timeline.height)
  const sx = timeline.width * scale / info.width, sy = timeline.height * scale / info.height
  function measure(pixels, rule) {
    if (info.width * timeline.height === info.height * timeline.width) return measureColor(pixels, rule)
    const [x, y, w, h] = rule.area
    return measureColor(pixels, { ...rule, area: [(1 - sx) / 2 + sx * x, (1 - sy) / 2 + sy * y, w * sx, h * sy] })
  }
  const temp = join(cwd, 'sample.png')
  for (const frame of [...sampleFrames].sort((a,b) => a-b)) {
    signal?.throwIfAborted()
    // CFR frame n begins at n / fps. Use a small negative epsilon so a
    // rounded seek never crosses the target timestamp.
    const outputFrame = Math.min(info.frames - 1, Math.round((frame - first) * info.fps / timeline.fps))
    const at = Math.max(0, outputFrame / info.fps - .00001)
    await run(['-loglevel', 'error', '-ss', at.toFixed(6), '-i', movie, '-map','0:v:0', '-an', '-frames:v', '1',
      '-vf', 'format=rgba', '-threads', '2', temp])
    const bytes = readFileSync(temp)
    rmSync(temp)
    const active = rules.filter((r) => r.frame === frame)
    if (active.length) {
      const pixels = decodePng(bytes)
      observations.set(frame, { measurements: new Map(active.map((r) => [r.id, measure(pixels, r)])) })
    }
    if (frames.includes(frame)) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
        '"><image width="100%" height="100%" preserveAspectRatio="none" href="data:image/png;base64,' +
        bytes.toString('base64') + '"/></svg>'
      const png = new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng()
      pictures.set(frame, { png })
    }
    samples.push({ frame, outputFrame, sha256: digest(bytes), onSheet: frames.includes(frame) })
  }
  if (probes.length && backend === 'drawai') {
    await inspectLayers(dir, timeline, probes.map((r) => r.frame), observations, { signal, render, verify, requiredOnly: !persist })
  }
  const checks = checkBrief(dir, timeline, observations, { requiredOnly: !persist })
  if (whole) {
    const missing = checks.results.filter((r) => r.level === 'required' && r.status === 'pending')
    const failures = briefIssues(checks)
    if (failures.length || missing.length) throw Object.assign(new Error('成片复核未通过。' +
      [...failures.map((v) => v.message), ...missing.map((v) => v.id + ' 未测')].join('。')),
    { code: 'creative_delivery', issues: failures })
  }
  if (!persist) return null
  const columns = Math.min(3, frames.length)
  const w = 12 + columns * (width + 12), h = 12 + Math.ceil(frames.length / columns) * (height + 38)
  const image = board(Resvg, { width, height, columns, w, h }, frames.map((frame) => ({ frame })), timeline.fps, pictures)
  const receipt = { version: 1, revision: timelineRevision(timeline), backend, info, first, last,
    sha256: fileHash(cwd, basename(movie)), samples, checks, sheet: { width: w, height: h, bytes: image.length, sha256: digest(image) },
    basis: '颜色基于成片解码，分层检查基于工程无损对照帧。音轨存在不等于音画同步，主观观感另验。' }
  writeFileSync(movie + '.creative.png', image, { flag: 'wx' })
  writeFileSync(movie + '.creative.json', JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
  return { revision: receipt.revision, sha256: receipt.sha256, frames, info, sheet: receipt.sheet,
    failures: checks.results.filter((v) => v.status === 'fail').map((v) => v.id),
    pending: checks.results.filter((v) => v.status === 'pending').map((v) => v.id) }
}

export function verifiedFilm(dir, timeline, output, options, start, { persist }) {
  const controller = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
  const range = outputRange(options.frameRange, timeline.durationInFrames)
  mkdirSync(dirname(output), { recursive: true })
  const cwd = mkdtempSync(join(dirname(output), '.film-verify-'))
  const movie = join(cwd, 'film.mp4')
  const clean = () => rmSync(cwd, { force: true, recursive: true, maxRetries: 4, retryDelay: 100 })
  let handle
  try { handle = start({ ...options, output: movie, timeline, signal }) }
  catch (error) { clean(); throw error }
  const cancel = () => { controller.abort(new Error('已取消渲染')); handle.cancel?.() }
  const promise = handle.promise.then(async (result) => {
    signal.throwIfAborted()
    options.onProgress?.({ phase: 'verifying', progress: .985, message: '正在解码成片并核对要求' })
    const evidence = await inspectFilm(dir, timeline, movie, cwd, { range, backend: handle.backend, signal, persist, render: options.render, verify: options.verifyInputs })
    signal.throwIfAborted()
    options.verifyInputs?.()
    for (const suffix of ['.sync.json', '.creative.png', '.creative.json']) {
      if (existsSync(movie + suffix)) renameSync(movie + suffix, output + suffix)
    }
    renameSync(movie, output)
    return { ...result, ...(evidence && { evidence }) }
  }).finally(clean)
  return { ...handle, output, cancel, promise }
}

export function filmEvidenceImage(dir, job) {
  if (!job?.outputOwned || job.status !== 'done' || !job.evidence?.sheet || !/^job-[a-z0-9]+-[0-9a-f]{16}$/.test(job.id) ||
    !['film','pilot'].includes(job.kind)) throw new Error('没有可用的成片取样')
  const relative = join('.out', 'jobs', job.id, job.kind + '.mp4')
  if (resolve(dir, relative) !== resolve(job.output) || fileHash(dir, relative) !== job.evidence.sha256 ||
    fileHash(dir, relative + '.creative.png') !== job.evidence.sheet.sha256) throw new Error('成片或取样已变化，请重新导出')
  return readFileSync(job.output + '.creative.png')
}
