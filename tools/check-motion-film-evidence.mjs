import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { normalizeTimeline } from '../lib/motion/timeline-ops.js'
import { renderProject } from '../lib/motion/render.js'
import { reviseCreative } from '../lib/motion/creative-guard.js'
import { writeTimeline } from '../lib/motion/timeline-store.js'
import { codeGraphic } from '../lib/motion/code-scene.js'
import { filmSamples, filmEvidenceImage, filmReview } from '../lib/motion/creative-film.js'
import { decodePng } from '../lib/raster.js'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const source = 'ctx.fillStyle=frame<5?"#e62218":"#0c60d5";ctx.fillRect(0,0,width,height)'
const original = normalizeTimeline({ version: 2, width: 320, height: 180, fps: 30, durationInFrames: 12,
  shots: [{ id: 'art', recipeId: 'graphic', sourceDurationFrames: 12,
    graphic: codeGraphic({ preset: 'code', program: { runtime: 'canvas', source, controls: [] } }) }],
  tracks: [{ id: 'main', role: 'main', clips: [{ id: 'board', shotId: 'art', startFrame: 0, durationFrames: 12 }] }] })
const rules = [4,5].map((frame, i) => ({ check: 'color', id: 'color-' + frame, color: i ? '#0c60d5' : '#e62218',
  origin: 'user', level: 'required', description: '核对帧 ' + frame, frame, min: .98, tolerance: 8 }))
const timeline = reviseCreative('', original, { brief: { rules } })
const guide = reviseCreative('', original, { fidelity: 'style', brief: { rules: [{ ...rules[0], level: 'guide' }] } })
const full = { operation: 'full', isolatedScenes: true }
assert.equal(filmReview(guide, full), undefined)
assert.deepEqual(filmReview(timeline, full), { persist: true })
assert.equal(filmReview(timeline, { ...full, operation: 'still' }), undefined)
assert.deepEqual(filmReview(reviseCreative('', guide, { evidence: true }, { desktop: true }), full), { persist: true })
assert.deepEqual(filmReview(reviseCreative('', guide, { requirements: { audioRoles: ['bgm'] } }), full), { persist: false })
const frames = filmSamples(timeline, [0,11])
assert.ok([0,4,5,11].every((n) => frames.includes(n)))
assert.ok(filmSamples(timeline,[3,6]).every((n) => n >= 3 && n <= 6))
if (process.argv.includes('--unit')) process.exit(0)
mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp','film-proof-'))
try {
  mkdirSync(join(dir,'assets'))
  writeTimeline(dir, timeline)
  const options = { operation: 'full', backend: 'drawai', isolatedScenes: true, timeline, output: join(dir, 'movie.mp4') }
  const output = join(dir, 'guide.mp4')
  assert.equal((await renderProject(dir, { ...options, timeline: guide, output }).promise).evidence, undefined)
  assert.ok(existsSync(output) && !existsSync(output + '.creative.png') && !existsSync(output + '.creative.json'))
  const initial = await renderProject(dir, options).promise
  assert.equal(initial.evidence.info.frames, 12)
  const receipt = JSON.parse(readFileSync(options.output + '.creative.json','utf8'))
  const sheet = readFileSync(options.output + '.creative.png')
  const image = decodePng(sheet)
  assert.equal(receipt.sheet.sha256, sha(sheet))
  assert.equal(receipt.sha256, sha(readFileSync(options.output)))
  assert.ok(receipt.checks.results.every((v) => v.coverage >= .98))
  const at = (100 * image.width + 50) * 4
  assert.ok(image.data[at] > 150 && image.data[at+1] < 60)
  const wrong = reviseCreative(dir, timeline, { brief: { rules: [{ ...rules[0], color: '#0c60d5' }] } }, { desktop: true })
  await assert.rejects(renderProject(dir, { ...options, timeline: wrong }).promise, /成片复核未通过.*color-4/)
  assert.equal(receipt.sha256, sha(readFileSync(options.output)))
  assert.equal(receipt.sheet.sha256, sha(readFileSync(options.output + '.creative.png')))
  const partial = await renderProject(dir, { ...options, timeline: wrong, frameRange: [3,6], output: join(dir,'pilot.mp4') }).promise
  assert.deepEqual(partial.evidence.failures, ['color-4'])
  assert.deepEqual(partial.evidence.frames,[3,4,5,6])
  const controller = new AbortController()
  await assert.rejects(renderProject(dir, { ...options, signal: controller.signal, onProgress(v) {
    if (v.phase === 'verifying') controller.abort(Error('stop-proof'))
  } }).promise, /stop-proof/)
  assert.equal(receipt.sha256, sha(readFileSync(options.output)))
  assert.ok(!readdirSync(dir).some((s) => s.startsWith('.film-verify-')))
  const disabled = reviseCreative(dir, timeline, { evidence: false }, { desktop: true })
  const wrongDisabled = reviseCreative(dir, wrong, { evidence: false }, { desktop: true })
  await assert.rejects(renderProject(dir, { ...options, timeline: wrongDisabled }).promise, /成片复核未通过.*color-4/)
  assert.equal(receipt.sha256, sha(readFileSync(options.output)))
  const plain = join(dir,'plain.mp4')
  const result = await renderProject(dir, { ...options, timeline: disabled, output: plain }).promise
  assert.equal(result.evidence, undefined)
  assert.ok(existsSync(plain) && !existsSync(plain + '.creative.png'))
  console.log('PASS MP4 解码切点前后实测，完整交付失败保留原版，样片记录偏差，复核取消与按需停用')
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }

const f = await motionProjectBrowser()
try {
  const { a, host, project } = f
  const call = async (tool, params) => JSON.parse((await host.tool('a', tool, { path: project.path, ...params })).details)
  const base = await a.edit({ action: 'get' })
  const change = await a.edit({ action: 'apply', baseRevision: base.revision, operations: [
    { op: 'create_code_scene', name: '切点', clipId: 'clip', sourceId: 'art', runtime: 'canvas', role:'main',
      source, startFrame: 0, durationFrames: 12 }] })
  await call('motion_project', { action: 'creative', baseRevision: change.revision, creative: { brief: { rules } } })
  const { jobId } = await call('motion_render', { action: 'start', backend:'drawai', range: [3, 6] })
  const get = () => call('motion_render', { action: 'status', jobId, review: true })
  let job = await get()
  for (let i = 0; i < 900 && ['running', 'queued'].includes(job.status); i++) { await delay(100); job = await get() }
  assert.equal(job.status,'done',job.error)
  assert.equal(job.evidence.info.frames,4)
  assert.equal(job.returned, false)
  assert.equal(sha(filmEvidenceImage(a.dir, job)), job.evidence.sheet.sha256)
  const ui = await a.call('job', { jobId })
  assert.match(ui.job.evidenceUrl, /proof=1$/)
  writeFileSync(job.output + '.creative.png', 'changed')
  await assert.rejects(get(), /取样已变化/)
  console.log('PASS DSH 任务状态、工作台成片入口、抽帧摘要复查和篡改拒绝')
} finally { await f.close() }
