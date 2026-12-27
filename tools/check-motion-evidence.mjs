import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentFixture } from './check-agent-bridge.mjs'
import { motionProjectBrowser } from './motion-project-browser.mjs'
import { creativeOverview, reviseCreative } from '../lib/motion/creative-guard.js'
import { prepareProof, saveProof, addFeedback, memoryOverview, getProof } from '../lib/motion/creative-evidence.js'
import { recommendCreative } from '../lib/motion/creative-policy.js'
import { timelineRevision } from '../lib/motion/timeline.js'
import { Resvg } from '@resvg/resvg-js'

const sha = (data) => createHash('sha256').update(data).digest('hex')
const trial = { id: 'dial-light' }
const clipId = 'radio-1'
const capabilities = { code: true, vision: true, modelVersion: 'unit-build-01' }
const review = { results: [] }
const observation = (status, frame = 52) => ({ dimension: 'visual', status, frame, observed: true, detail: '第 52 帧检查底色' })
const result = (proof, revision, status) => ({ evidenceId: proof.evidenceId, baseRevision: revision, results: [observation(status)] })
const store = async () => {
  const f = await agentFixture()
  try {
    const { dir, timeline, revision } = await f.read()
    const prepare = (t, c) => prepareProof(dir, t, { capabilities, frames: [52], clipId, trial: { id: c } })
    const make = (t, c, color) => {
      const image = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="` +
        color + `"/></svg>`).render().asPng()
      const report = { frames: [{ frame: 52, sha256: sha(image) }] }
      return saveProof(dir, t, prepare(t, c), { report, review, image, elapsedMs: 34, attached: true })
    }
    const report = (t, id = clipId) => {
      const suggestion = recommendCreative(t, capabilities, id)
      const info = memoryOverview(dir, t, capabilities, id, suggestion)
      return { suggestion, info }
    }
    const first = make(timeline, 'one', 'red')
    assert.equal(getProof(dir, timeline, first.evidenceId).current, true)
    addFeedback(dir, timeline, result(first, revision, 'fail'))
    assert.equal(report(timeline).suggestion.byDimension.visual.mode, 'assisted')
    const repeat = make(timeline, 'two', 'red')
    addFeedback(dir, timeline, result(repeat, revision, 'fail'))
    assert.equal(report(timeline).suggestion.byDimension.visual.failures, 1)
    const again = make(timeline, 'three', 'blue')
    addFeedback(dir, timeline, result(again, revision, 'fail'))
    assert.equal(report(timeline).suggestion.byDimension.visual.mode, 'stable')
    assert.equal(report(timeline).suggestion.byDimension.motion.mode, 'free')
    const local = structuredClone(timeline)
    local.tracks.flatMap((v) => v.clips).find((v) => v.id === 'radio-2').opacity = .1
    assert.equal(report(local).suggestion.byDimension.visual.failures, 2)
    assert.equal(report(local, 'radio-2').info.matching, 0)
    local.tracks.flatMap((v) => v.clips).find((v) => v.id === clipId).opacity = .1
    assert.equal(getProof(dir, local, first.evidenceId).current, false)
    assert.throws(() => addFeedback(dir, local, result(first, timelineRevision(local), 'pass')), /变化/)
    const free = reviseCreative(dir, timeline, { mode: 'free' })
    for (const color of ['red', 'blue']) addFeedback(dir, free, result(make(free, 'manual' + color, color), timelineRevision(free), 'fail'))
    assert.equal(report(free).suggestion.byDimension.visual.mode, 'free')
    const disabled = reviseCreative(dir, free, { evidence: false }, { desktop: true })
    assert.equal(report(disabled).info.enabled, false)
    assert.throws(() => reviseCreative(dir, free, { evidence: false }), /工作台/)
    assert.equal(prepareProof(dir, disabled), null)
    const index = join(dir, '.out', 'creative', 'evidence', 'history.json')
    const content = readFileSync(index, 'utf8')
    assert.doesNotMatch(content, /unit-build-01|data:image|attachments|sourceCode|authorization|token/i)
    const current = getProof(dir, timeline, first.evidenceId)
    writeFileSync(join(dir, '.out', 'creative', 'evidence', current.sheet.sha256 + '.png'), 'replaced')
    assert.throws(() => getProof(dir, timeline, first.evidenceId), /变化/)
    writeFileSync(index, '{"version":1,"entries":[]}')
    assert.match(report(timeline).info.warning, /损坏/)
    console.log('PASS 传递证据、重复像素去重、分维度建议、未改镜头、失效证据、手动自由、停用和损坏索引')
  } finally { await f.close() }
}

const integration = async () => {
  let received, offline = false
  const f = await agentFixture({ attachments: { saveImage({ data }) {
    if (offline) throw Error('offline')
    received = sha(data)
    return { attachmentId: received }
  } } })
  try {
    const { dir } = await f.read()
    const call = async (name, args) => {
      const result = await f.host.tool('dsh', name, { path: f.path, ...args })
      if (result.image) assert.equal(result.image.attachmentId, received)
      return JSON.parse(result.details)
    }
    const project = (args) => call('motion_project', { action: 'creative', clipId, capabilities, ...args })
    const ordinary = await call('motion_edit', { action: 'get' })
    assert.ok(ordinary.creative.policy)
    for (const key of ['review', 'plan', 'evidence']) assert.equal(ordinary.creative[key], undefined)
    const full = await project()
    assert.ok(full.review && full.plan && full.evidence)
    const plain = await call('motion_preview', { backend: 'drawai', frames: [52] })
    assert.equal(plain.frames[0].frame, 52)
    assert.ok(received)
    assert.equal(plain.proof, undefined)
    assert.equal(plain.review, undefined)
    assert.equal(existsSync(join(dir, '.out', 'creative', 'evidence', 'history.json')), false)
    const { revision } = await project({ baseRevision: f.revision, creative: { brief: { rules: [{
      description: '绿色背景', check: 'color', id: 'green', origin: 'user', level: 'required', min: .95,
      clipId, color: '#12ab14', frame: 52, tolerance: 4,
    }] } } })
    const required = await call('motion_preview', { backend: 'drawai', frames: [52] })
    assert.equal(required.review.results[0].id, 'green')
    assert.ok(required.proof.evidenceId)
    const preview = (ink, extra = {}) => call('motion_preview', { trial, capabilities, clipId, frames: [52],
      operations: [{ op: 'create_code_scene', sourceId: 'cover', clipId: 'fill', startFrame: 40,
        durationFrames: 40, runtime: 'canvas', source: 'ctx.fillStyle="' + ink + '";ctx.fillRect(0,0,width,height)' }],
      baseRevision: revision, compare: true, ...extra })
    const first = await preview('#983313')
    assert.equal(first.proof?.attempts, 1, JSON.stringify(first.proof))
    assert.equal(first.proof.attached, true)
    assert.equal(first.proof.creativeQuality, 'unrated')
    assert.equal(first.issues[0].code, 'brief_color')
    assert.equal(received, first.proof.sheet.sha256)
    const replay = await preview('#983313')
    assert.equal(replay.proof.evidenceId, first.proof.evidenceId)
    assert.equal(replay.proof.replay, true)
    assert.equal(replay.proof.attempts, 1)
    assert.equal(replay.issues[0].code, 'brief_color')
    const feedback = (proof, results) => project({ action: 'feedback', baseRevision: revision, evidenceId: proof.evidenceId, results })
    await assert.rejects(feedback(first.proof, [observation('fail', 51)]), /实帧/)
    await assert.rejects(feedback(first.proof, [{ ...observation('fail'), observed: false }]), /未实际看图/)
    const rated = await feedback(first.proof, [observation('fail'), { ...observation('blocked'), dimension: 'assets' }])
    assert.equal(rated.suggestion.byDimension.visual.failures, 1)
    assert.equal(rated.suggestion.byDimension.assets.failures, 0)
    assert.equal((await feedback(first.proof, [observation('fail')])).proof.replay, true)
    await assert.rejects(feedback(first.proof, [observation('pass')]), /已有结论/)
    const second = await preview('#145bce')
    assert.equal(second.proof.attempts, 2)
    const after = await project()
    assert.equal(after.suggestion.byDimension.visual.mode, 'stable')
    assert.equal(after.suggestion.byDimension.elements.mode, 'free')
    assert.equal((await project({ capabilities: { ...capabilities, modelVersion: 'different' } })).evidence.matching, 0)
    assert.equal((await project({ clipId: 'radio-2' })).evidence.matching, 0)
    assert.equal(creativeOverview(dir, (await f.read()).timeline, capabilities, clipId).evidence.matching, 2)
    const third = await preview('#12ab14')
    assert.equal(third.proof.attempts, 3)
    assert.equal(third.review.results[0].coverage, 1)
    assert.equal(third.issues.length, 0)
    assert.notEqual(third.frames[0].sha256, third.frames[0].beforeSha256)
    await assert.rejects(preview('#fff'), /预算/)
    assert.equal((await preview('#12ab14')).proof.replay, true)
    const accepted = await feedback(third.proof, [observation('pass')])
    assert.equal(accepted.suggestion.byDimension.visual.failures, 0)
    assert.equal(accepted.suggestion.byDimension.visual.mode, 'free')
    const paired = await preview('#495752', { frames:[52,53], trial:{ id:'multi-frame' } })
    const batch = [observation('fail'), { ...observation('pass',53), detail:'第 53 帧位置正确' }]
    const saved = await feedback(paired.proof, batch)
    assert.deepEqual(saved.proof.results.filter(v=>v.basis==='visual').map(v=>v.frame), [52,53])
    assert.equal((await feedback(paired.proof, batch)).proof.replay,true)
    await assert.rejects(feedback(paired.proof,[observation('pass')]),/已有结论/)
    assert.equal(saved.suggestion.byDimension.visual.failures, 1)
    const restored = await project({ action: 'evidence', evidenceId: first.proof.evidenceId })
    assert.equal(received, first.sha256)
    assert.equal(restored.proof.current, true)
    offline = true
    const original = await call('motion_preview', { frames: [52], clipId, backend: 'drawai' })
    assert.ok(original.attachmentWarning)
    assert.equal(original.proof.attached, false)
    assert.equal(original.review.results[0].status, 'fail')
    await assert.rejects(feedback(original.proof, [observation('pass')]), /图像附件/)
    await feedback(original.proof, [observation('unrated')])
    offline = false
    const returned = await project({ action: 'evidence', evidenceId: original.proof.evidenceId })
    assert.equal(returned.proof.attached, true)
    await feedback(original.proof, [observation('fail')])
    assert.equal((await f.read()).revision, revision)
    console.log('PASS DSH 跨调用真实预览、候选取色、附件重放、缺图未评、预算三次、反馈复核和时间线不变')
  } finally { await f.close() }
}

async function browser() {
  const f = await motionProjectBrowser()
  try {
    const { a, host, project } = f
    const plan = await a.edit({ action: 'assist', assist: { title: '有声', durationFrames: 80 } })
    await a.edit({ action: 'apply', baseRevision: plan.revision, operations: plan.operations })
    const preview = JSON.parse((await host.tool('a', 'motion_preview', { path: project.path, review: true, frames: [12] })).details)
    assert.ok(preview.proof.evidenceId)
    assert.equal(preview.proof.attached, false)
    const { page, stop, screenshot } = await a.open()
    await page.evaluate(async () => {
      one('.wb-creative-toggle').click()
      const btn = (text) => button(text, '.wb-creative')
      await until(() => one('.wb-cr-more'), '更多设置')
      one('.wb-cr-more summary').click()
      await until(() => btn('视觉规范')?.offsetWidth, '规范')
      btn('视觉规范').click()
      await until(() => btn('整片 · 预览 · 1 帧'), '有图的试制记录')
      btn('整片 · 预览 · 1 帧').click()
      await until(() => one('[alt="试制画面"]')?.naturalWidth && one('[aria-label="实帧反馈"]'), '查看画面')
      change(one('[aria-label="实帧反馈"]'), '测试复核记录')
      change(one('[aria-label="复核结论"]'), 'pass')
      await until(() => !btn('记录复核').disabled, '可以提交')
      btn('记录复核').click()
      await until(() => one('.wb-creative [role="status"]')?.textContent.includes('复核已记录'), '提交复核')
    })
    await screenshot('creative-evidence')
    await stop()
    const inspected = await a.call('creative')
    assert.equal(inspected.revision, preview.revision)
    assert.equal(inspected.evidence.recent[0].results.at(-1).reviewer, 'workbench')
    console.log('PASS Chrome 工作台按帧复核试制记录，未改时间线')
  } finally { await f.close() }
}

await store()
if (!process.argv.includes('--unit')) {
  await integration()
  await browser()
}
