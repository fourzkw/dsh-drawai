import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, linkSync } from 'node:fs'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { decodePng } from '../lib/raster.js'
import { agentFixture } from './check-agent-bridge.mjs'
import { runFfmpeg } from '../lib/motion/ffmpeg.js'
import { analyzeReference } from '../lib/motion/reference-analysis.js'
import { segmentSignals, frameSignals } from '../lib/motion/reference-signals.js'
import { creativeDirectory, readCreativeFile } from '../lib/motion/creative-files.js'

const art = (ink, x = 50) => new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect x="` + x +
  `" y="10" width="100" height="80" fill="` + ink + `"/></svg>`).render().asPng()
const ink = art('#ef3210')
const signals = frameSignals(decodePng(ink))
assert.equal(signals.palette[0].coverage, .4)
assert.deepEqual(signals.foregroundEstimate.box, [.25, .1, .5, .8])
const rows = Array.from({ length: 6 }, (_, frame) => ({ frame, ...frameSignals(decodePng(art('#ef3210', frame * 10))) }))
assert.deepEqual(segmentSignals(rows, 30, 6, 1).shots[0].estimatedTravel, [.25, 0])
assert.equal(frameSignals({ width: 1, height: 1, data: Uint8Array.of(0,0,0,0) }).palette.length, 0)
console.log('PASS 透明轮廓、颜色占比和主体中心位移')
if (!process.argv.includes('--unit')) {
  let saved
  const f = await agentFixture({ attachments: { saveImage({ data }) { saved = data; return { attachmentId: 'evidence' } } } })
  try {
    const { dir } = await f.post('workbench-session', { path: f.path })
    const call = async (action, args = {}) => {
      const result = await f.host.tool('dsh', 'motion_project', { path: f.path, action, reveal: false, ...args })
      if (result.image) assert.equal(result.image.attachmentId, 'evidence')
      return JSON.parse(result.details)
    }
    const analyze = (sourceId, analysis = {}) => call('analyze_reference', { sourceId, analysis })
    const file = join(f.root, 'dsh', 'edge.png')
    writeFileSync(file, ink)
    const { sourceId, source, revision } = await call('import_image', { file, baseRevision: f.revision })
    assert.equal((await call('import_image', { file, baseRevision: revision })).sourceId, sourceId)
    const image = await analyze(sourceId)
    assert.equal(image.sha256, createHash('sha256').update(ink).digest('hex'))
    assert.equal(image.attached, true)
    assert.equal(decodePng(saved).width, image.summary.sheet.width)
    assert.equal(image.summary.frames[0].palette[0].color, '#ef3210')
    assert.equal(image.summary.frames[0].nonOpaque, .6)
    assert.equal(image.summary.cuts, undefined)
    assert.equal(image.cached, false)
    assert.equal((await analyze(sourceId)).cached, true)
    const crop = await analyze(sourceId, { area: [.25,.1,.5,.8] })
    assert.notEqual(crop.analysisId, image.analysisId)
    assert.equal(crop.summary.frames[0].nonOpaque, 0)
    await assert.rejects(analyze(sourceId, { area: [-.1,0,1,1] }), /area/)
    await assert.rejects(analyze(sourceId, { file: '../outside.png' }), /不支持/)
    await assert.rejects(call('import_image', { file: join(f.root, 'outside.png') }), /工作区|不存在/)
    const current = await call('creative', { baseRevision: revision,
      creative: { brief: { references: [{ sourceId, use: '剪影轮廓', confirmed: true }] } } })
    const ref = await analyze(sourceId)
    assert.equal(ref.binding, 'pinned')
    assert.equal(ref.cached, false)
    await call('creative', { baseRevision: current.revision, creative: { direction: '改变题字' } })
    assert.equal((await analyze(sourceId)).cached, true)
    const snapshot = (await f.read()).timeline
    const changed = await analyzeReference(dir, { ...snapshot, width: 500 }, sourceId)
    assert.notEqual(changed.analysisId, ref.analysisId)
    const cache = creativeDirectory(dir, 'references')
    writeFileSync(join(cache, ref.analysisId + '.json'), '{')
    assert.equal((await analyze(sourceId)).cached, false)
    linkSync(file, join(cache, 'linked.png'))
    assert.throws(() => readCreativeFile(cache, 'linked.png', 1e6), /类型/)
    const original = join(dir, 'assets', source.file)
    assert.deepEqual(readFileSync(original), ink)
    writeFileSync(original, art('#1177cc'))
    assert.equal((await analyze(sourceId)).binding, 'changed')
    writeFileSync(original, ink)
    const model = await analyze('model')
    assert.equal(model.attached, false)
    assert.ok(model.summary.items[0].geometry.triangles > 0)
    assert.ok(model.summary.items[0].elements.some((v) => v.id === f.knob))
    console.log('PASS DSH 图片登记、原件核对、附件、裁切、缓存失效、模型可编辑范围和链接拒绝')
    const video = join(f.root, 'dsh', 'cut.mp4')
    await runFfmpeg(['-f','lavfi','-i','color=red:duration=1:size=320x180:rate=30',
      '-f','lavfi','-i','color=blue:duration=1:size=320x180:rate=30',
      '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]','-c:v','libx264','-pix_fmt','yuv420p', video], { cwd: f.root })
    const media = await call('import_video', { file: video })
    const result = await analyze(media.sourceId, { frames: [7, 41] })
    assert.equal(result.summary.decodedSamples, 60)
    assert.deepEqual(result.summary.cuts.map((v) => v.frame), [30])
    for (const frame of [0, 7, 29, 30, 41, 59]) assert.ok(result.summary.frames.some((v) => v.frame === frame))
    const range = await analyze(media.sourceId, { startFrame: 20, endFrame: 40 })
    assert.deepEqual(range.summary.cuts.map((v) => v.frame), [30])
    assert.equal(range.summary.decodedSamples, 20)
    await assert.rejects(analyze(media.sourceId, { endFrame: 3000 }), /区间/)
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(analyzeReference(dir, (await f.read()).timeline, media.sourceId, {}, { signal: controller.signal }), /aborted/)
    f.host.sessions.get('dsh').mode = 'read-only'
    await assert.rejects(analyze(media.sourceId), /可写|未获工程访问权|只读/)
    console.log('PASS 实际视频解码、切点前后取样、范围、取消与只读拒绝')
  } finally { await f.close() }
}
