// Observation is attached to the same render as the user's preview.
// A review never needs to render the same frame again to inspect its colors.
import { layerCheck, inspectLayers, requiredFrameCheck } from './creative-layers.js'
import { decodePng } from '../raster.js'
import { measureColor, checkBrief } from './creative-checks.js'
import { prepareProof, saveProof, proofImage, getProof, confirmProofAttachment } from './creative-evidence.js'
import { creativeDirectory } from './creative-files.js'
import { withFileLease } from './file-lease.js'
import { withCanvasProjectLock } from './project-lock.js'
import { readTimeline } from './timeline-store.js'
import { capturePilotReview, pilotSamples } from './pilot-review.js'
import { previewProject } from './preview.js'
import { inspectCreativeDelivery } from './creative-guard.js'

export function colorObserver(timeline) {
  const rules = timeline.creative?.brief?.rules.filter((r) => r.check === 'color') || []
  const frames = new Map(), actual = new Map(), seen = new Set()
  const targets = new Set((timeline.creative?.brief?.rules || []).filter(layerCheck).map((v) => v.frame))
  let kept = 0
  function observe(frame, png) {
    if (targets.has(frame)) {
      seen.add(frame)
      if (kept + png.length <= 32 * 1024 * 1024) { actual.set(frame, png); kept += png.length }
    }
    const active = rules.filter((r) => r.frame === frame)
    if (!active.length) return
    const pixels = decodePng(png)
    const measurements = new Map(active.map((rule) => [rule.id, measureColor(pixels, rule)]))
    frames.set(frame, { measurements })
  }
  return { frames, observe, async inspect(dir, options) {
    if (!seen.size || !options.isolatedScenes) return
    try { await inspectLayers(dir, timeline, [...seen], frames, { ...options, actual }) }
    finally { actual.clear() }
  } }
}

function prepare(dir, timeline, options) {
  if (!options.isolatedScenes) return null
  try { return prepareProof(dir, timeline, options) }
  catch (e) {
    if (options.trial || options.clipId || options.signal?.aborted) throw e
    return { warning: e.message }
  }
}

async function record(dir, timeline, prepared, options) {
  if (!prepared || prepared.warning) return { enabled: false, warning: prepared?.warning }
  try {
    return await withCanvasProjectLock(options.lockKey || dir, () => {
      options.verify?.()
      options.signal?.throwIfAborted()
      return saveProof(dir, readTimeline(dir), prepared, options)
    })
  } catch (e) {
    if (options.trial || options.signal?.aborted) throw e
    options.verify?.()
    return { enabled: false, warning: e.message }
  }
}

export async function attachEvidence(attachments, image, name) {
  if (!image || !attachments?.saveImage) return {}
  try {
    const result = await attachments.saveImage({ data: image, mediaType: 'image/png', name })
    if (!result?.attachmentId) return {}
    // saveImage() may normalize oversized PNG to WebP and returns the metadata
    // of the stored object. Prefer it over the pre-normalization PNG bytes.
    return { attachment: {
      attachmentId: String(result.attachmentId),
      mediaType: typeof result.mediaType === 'string' && result.mediaType ? result.mediaType : 'image/png',
      bytes: Number.isFinite(Number(result.bytes)) ? Number(result.bytes) : image.length,
      width: Number.isFinite(Number(result.width)) ? Number(result.width) : image.readUInt32BE(16),
      height: Number.isFinite(Number(result.height)) ? Number(result.height) : image.readUInt32BE(20),
      ...(typeof result.name === 'string' && result.name ? { name: result.name } : {}),
    } }
  } catch { return { attachmentWarning: '图像附件服务不可用。保留实测数据，视觉复核待完成。' } }
}

async function review(dir, timeline, options) {
  options.verify?.()
  const video = options.video || timeline
  if (options.clipId && options.frames == null) {
    const target = video.tracks.flatMap((t) => t.clips).find((c) => c.id === options.clipId)
    if (target) options = { ...options, scoped: true,
      range: { startFrame: target.startFrame, endFrame: target.startFrame + target.durationFrames } }
  }
  const frames = pilotSamples(video, options).map((v) => v.frame)
  const prepared = prepare(dir, timeline, { ...options, backend: 'drawai', frames })
  if (prepared?.replay) {
    const row = prepared.replay
    const image = proofImage(dir, row)
    const attached = await attachEvidence(options.attachments, image, 'drawai-pilot-' + row.sheet.sha256.slice(0, 12) + '.png')
    options.verify?.()
    if (!row.attached && attached.attachment) await withCanvasProjectLock(options.lockKey || dir, () => {
      options.verify?.()
      confirmProofAttachment(dir, row.evidenceId, row.sheet.sha256)
    })
    const { image: omitted, ...proof } = getProof(dir, timeline, row.evidenceId, { requireCurrent: true })
    const actual = new Map()
    for (const result of row.checks) if (['color', 'visibility', 'overlap', 'contrast'].includes(result.check) && result.coverage != null) {
      if (!actual.has(result.frame)) actual.set(result.frame, { measurements: new Map() })
      const { coverage, pixels, threshold, overlap, ratio, qualifying, bounds, reason, scope } = result
      actual.get(result.frame).measurements.set(result.id, { coverage, pixels, threshold, overlap, ratio, qualifying, bounds, reason, scope,
        pass: result.status === 'pass' })
    }
    const assessment = checkBrief(dir, video, actual)
    return { ...attached, report: { frames: row.frames, review: assessment, sha256: row.sheet.sha256, backend: row.backend, sheet: row.sheet,
      proof: { ...proof, replay: true }, replay: true, issues: inspectCreativeDelivery(dir, video, assessment),
      note: '已复用相同输入和试制画面，不重复计次。请看 proof.checks 中的实测值。' } }
  }
  const signal = options.trial ? AbortSignal.any([options.signal, AbortSignal.timeout(Math.max(1,
    Math.ceil(prepared.remainingMs)))].filter(Boolean)) : options.signal
  const start = performance.now()
  const observer = colorObserver(video)
  const { image, ...report } = await capturePilotReview(dir, video, { ...options, signal, observe: observer.observe })
  await observer.inspect(dir, { ...options, signal })
  const elapsedMs = performance.now() - start
  const assessment = checkBrief(dir, video, observer.frames)
  const attached = await attachEvidence(options.attachments, image, 'drawai-pilot-' + report.sha256.slice(0, 12) + '.png')
  options.verify?.()
  const proof = await record(dir, timeline, prepared, { ...options, signal, image, report, review: assessment,
    elapsedMs, backend: 'drawai', attached: !!attached.attachment, operationCount: options.operations?.length || 0 })
  return { ...attached, report: { ...report, proof, review: assessment, issues: inspectCreativeDelivery(dir, video, assessment) } }
}

export function reviewWithEvidence(dir, timeline, options) {
  if (!options.trial) return review(dir, timeline, options)
  if (!options.isolatedScenes) throw new Error('自动试制仅在 DSH 中启用')
  options.verify?.()
  // Serialize trial budgets without blocking ordinary edits, reads or previews.
  return withFileLease(creativeDirectory(dir, 'trials', true), () => review(dir, timeline, options), { signal: options.signal })
}

export async function previewWithEvidence(dir, timeline, options) {
  if (!options.isolatedScenes) return previewProject(dir, { ...options, timeline })
  // A plain contact sheet is disposable. Only an explicit review, a saved
  // preference or a matching delivery check should start a proof workflow.
  const requested = options.clipId || timeline.creative?.evidence === true ||
    timeline.creative?.brief?.rules.some((r) => requiredFrameCheck(r) && options.frames?.includes(r.frame))
  const prepared = requested ? prepare(dir, timeline, options) : null
  let image
  const observer = requested ? colorObserver(timeline) : null
  const start = performance.now()
  const preview = await previewProject(dir, { ...options, timeline, attachments: undefined,
    onSheet: (bytes) => { image = bytes }, observe: observer?.observe })
  if (observer && preview.backend === 'drawai') await observer.inspect(dir, options)
  options.verify?.()
  const elapsedMs = performance.now() - start
  const attached = await attachEvidence(options.attachments, image, 'preview-' + Date.now() + '.png')
  if (!observer) return { ...preview, ...attached }
  const review = checkBrief(dir, timeline, observer.frames)
  const frames = preview.frames.map((v, index) => ({ frame: v.frame, sha256: preview.originals[index] }))
  const proof = await record(dir, timeline, prepared, { ...options, elapsedMs, report: { frames }, image,
    review, attached: !!attached.attachment, cropped: !!preview.crop, operationCount: 0, backend: preview.backend })
  return { ...preview, ...attached, review, proof, issues: inspectCreativeDelivery(dir, timeline, review) }
}
