import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentFixture } from './check-agent-bridge.mjs'
import { normalizeTimeline } from '../lib/motion/timeline-ops.js'
import { applyTimelineCommands } from '../lib/motion/commands.js'
import { creativeModes, fidelityModes, resolvedFidelity, recommendCreative, creativePolicyOf } from '../lib/motion/creative-policy.js'
import { checkBrief, measureColor } from '../lib/motion/creative-checks.js'
import { syncCreativeNotes } from '../lib/motion/creative-notes.js'
import { assertCreativeDelivery, creativeOverview, reviseCreative, guardCreativeCommit } from '../lib/motion/creative-guard.js'

mkdirSync('.tmp', { recursive: true })
const base = mkdtempSync(resolve('.tmp', 'brief-'))
const image = (id) => ({ id, file: id + '.png', recipeId: 'image', width: 320, height: 180 })
const track = (clips, id = 'main') => ({ id, role: id, clips })
const clip = (id, shotId, startFrame = 0) => ({ id, shotId, startFrame, durationFrames: 60, inOffset: 0 })
const required = { origin: 'user', level: 'required' }
const bind = (original, rules, dir = base) => reviseCreative(dir, original, { brief: { rules } })
try {
  mkdirSync(join(base, 'assets'))
  for (const id of ['pic', 'new']) writeFileSync(join(base, 'assets', id + '.png'), id)
  const timeline = normalizeTimeline({
    version: 2, width: 640, height: 360, fps: 30, durationInFrames: 60,
    shots: [image('pic'), image('new'),
      { id: 'type', file: '', recipeId: 'graphic', graphic: { preset: 'title', title: '原字' }, sourceDurationFrames: 60 },
      { id: 'master', file: '', recipeId: 'sequence', sourceDurationFrames: 60,
        sequence: { tracks: [track([clip('paper','pic')]), track([clip('head','type')], 'overlay')] } }],
    tracks: [track([clip('main','master')])],
  })
  assert.equal(resolvedFidelity(timeline), 'open')
  assert.equal(creativePolicyOf(timeline).reference, 'strict')
  for (const mode of Object.keys(creativeModes)) for (const fidelity of Object.keys(fidelityModes)) {
    const chosen = reviseCreative(base, timeline, { mode, fidelity, clips:[{ clipId: 'main', mode: 'free', fidelity: 'replica' }] })
    const pick = recommendCreative(chosen, { code: false, failedPilots: 3 })
    assert.equal(pick.preference, mode)
    assert.equal(pick.mode, mode === 'auto' ? 'stable' : mode)
    assert.equal(pick.fidelity, fidelity)
    assert.equal(recommendCreative(chosen, {}, 'main').fidelity, 'replica')
    assert.equal(recommendCreative(chosen, { failedPilots: 3 }, 'main').mode, 'free')
    assert.throws(() => reviseCreative(base, chosen, { clips: [{ clipId: 'main', fidelity: 'open' }] }), /工作台/)
  }
  assert.throws(() => creativePolicyOf({ creative: { ...creativePolicyOf(timeline), version: 3 } }), /版本/)
  const reference = reviseCreative(base, timeline, { brief: { references: [{ sourceId: 'pic', use: '纸底', area: [0, 0, 1, .6] }] } })
  assert.equal(resolvedFidelity(reference), 'style')
  const rules = [
    { ...required, id: 'logo', check: 'asset', sourceId: 'pic', minFrames: 60, minWidth: 300, description: '展示原图' },
    { ...required, id: 'template', check: 'template', sourceId: 'master', clipId: 'main', description: '仅改标题或底图',
      slots: [{ clipId: 'head', field: 'title', maxLength: 4 }, { clipId: 'paper', field: 'shotId', allowed: ['new'] }] },
    { id: 'heading', check: 'text', text: '新字', description: '新字' },
    { id: 'tone', check: 'color', color: '#ff0000', area: [.5,0,.5,1], min: .9, description: '右侧红色', frame: 8 },
    { id: 'feel', check: 'review', dimension: 'visual', description: '纸张撕边不规则' },
  ]
  const chosen = bind(reference, rules)
  const wrong = (r) => () => bind(reference, [r])
  assert.throws(wrong({ ...rules[3], level: 'required' }), /用户明确/)
  assert.throws(wrong({ ...rules[3], area: [1, 0, .2, .5] }), /area/)
  assert.throws(wrong({ ...rules[3], min: 1.1 }), /min/)
  assert.throws(wrong({ ...rules[0], minWidth: -1 }), /minWidth/)
  assert.throws(wrong({ ...rules[0], hash: 'fake' }), /hash/)
  assert.throws(() => reviseCreative(base, chosen, { brief: { remove: ['logo'] } }), /工作台/)
  const pixels = { width: 2, height: 1, data: Uint8Array.of(0,0,0,255,255,1,3,255) }
  assert.equal(measureColor(pixels, { ...rules[3], max: 1 }).pass, true)
  const report = checkBrief(base, chosen, new Map([[8, pixels]]))
  assert.deepEqual(report.results.map((r) => r.status), ['pass','pass','fail','pass','pending'])
  assertCreativeDelivery(base, chosen)
  const edit = (value, patch) => applyTimelineCommands(value, [{ op: 'edit_sequence', instancePath: ['main'], sourceId: 'master',
    instanceSourceIds: ['instance'], operations: [{ op: 'update_clip', clipId: 'head', patch }] }]).timeline
  const changed = edit(chosen, { parameters: { title: '新字' } })
  assert.equal(changed.shots.at(-1).id, 'instance')
  assert.equal(checkBrief(base, changed).results[2].status, 'pass')
  assertCreativeDelivery(base, changed)
  guardCreativeCommit(base, chosen, changed, false)
  assert.throws(() => assertCreativeDelivery(base, edit(chosen, { parameters: { title: '换成很长的字' } })), /字数/)
  assert.throws(() => assertCreativeDelivery(base, edit(chosen, { opacity: .4 })), /替换槽/)
  const illicit = structuredClone(changed)
  illicit.shots.find((v) => v.id === 'master').sequence.tracks[0].clips[0].opacity = .6
  assert.throws(() => guardCreativeCommit(base, chosen, illicit, false), /模板原件/)
  const replacement = reviseCreative(base, changed, { brief: { remove: ['logo'] } }, { desktop: true })
  replacement.shots.at(-1).sequence.tracks[0].clips[0].shotId = 'new'
  assertCreativeDelivery(base, replacement)
  writeFileSync(join(base, 'assets', 'new.png'), 'unapproved')
  assert.throws(() => assertCreativeDelivery(base, replacement), /图片/)
  const color = { ...rules[3], ...required }
  const conflict = bind(timeline, [color, { ...color, id: 'no-red', min: 0, max: .01 }])
  assert.throws(() => assertCreativeDelivery(base, conflict), /冲突/)
  writeFileSync(join(base, 'assets', 'pic.png'), 'changed')
  assert.equal(checkBrief(base, chosen).references[0].status, 'changed')
  assert.throws(() => assertCreativeDelivery(base, chosen), /展示原图/)
  const note = join(base, 'STYLE.md')
  writeFileSync(note, '# 批注\n不可丢失\n')
  syncCreativeNotes(base, chosen)
  const saved = readFileSync(note, 'utf8')
  syncCreativeNotes(base, chosen)
  assert.equal(readFileSync(note, 'utf8'), saved)
  writeFileSync(note, saved.replace('展示原图', '保留这一句手改'))
  syncCreativeNotes(base, reviseCreative(base, chosen, { direction: '偏离：字体 不是豁免' }))
  assert.match(readFileSync(note, 'utf8'), /保留这一句手改[\s\S]*不可丢失/)
  assert.doesNotMatch(readFileSync(note, 'utf8'), /偏离：字体/)
  console.log('PASS 16 种辅助与参考组合、强制冲突、原件指纹、允许的模板替换槽、局部取色及批注保护')
} finally { rmSync(base, { recursive: true, force: true }) }

if (!process.argv.includes('--unit')) {
  const f = await agentFixture()
  try {
    const { dir } = await f.post('workbench-session', { path: f.path })
    const invoke = async (args) => JSON.parse((await f.host.tool('dsh', 'motion_project', { action: 'creative', path: f.path, ...args })).details)
    const rule = { ...required, id: 'tune', check: 'pose', clipId: 'radio-1', frame: 64, elementId: f.knob,
      property: 'transform.rotation', value: -96, tolerance: .1, description: '转动到目标' }
    const choice = await invoke({ baseRevision: f.revision, creative: { mode: 'stable', fidelity: 'replica', direction: '三维产品片',
      brief: { references: [{ sourceId: 'model', use: '机身和旋钮' }], rules: [rule,
        { ...required, id: 'count', check: 'element', elementId: f.knob, frame: 60, min: 1, max: 1, description: '独立旋钮' },
        { ...required, id: 'when', check: 'timing', clipId: 'radio-1', startFrame: 40, endFrame: 80, description: '保留节拍' }] } } })
    assert.equal(choice.issues.length, 0, JSON.stringify(choice.issues))
    assert.equal(choice.review.results[0].actual, -96)
    assert.ok(choice.ruleFields.pose.includes('elementId'))
    assert.equal(choice.plan.reference.shotcraft_search.query, '环绕')
    assert.ok(choice.plan.pilot.frames.includes(64))
    assert.match(readFileSync(join(dir, 'STYLE.md'), 'utf8'), /转动到目标/)
    await assert.rejects(invoke({ baseRevision: choice.revision, creative: { fidelity: 'style' } }), /工作台/)
    const shifted = JSON.parse((await f.host.tool('dsh', 'motion_edit', { path: f.path, action: 'apply',
      baseRevision: choice.revision, operations: f.move.operations })).details)
    const inspected = await invoke({ clipId: 'radio-1' })
    assert.equal(inspected.revision, shifted.revision)
    assert.equal(inspected.issues[0].code, 'brief_pose')
    assert.equal(inspected.review.results[0].local, 24)
    assert.ok(inspected.plan.tasks.find((r) => r.dimension === 'motion').repair.includes('tune'))
    assert.equal(creativeOverview(dir, (await f.read()).timeline).suggestion.fidelity, 'replica')
    console.log('PASS DSH 创作规范按项目修订，独立节点移帧触发局部复测')
  } finally { await f.close() }
}
