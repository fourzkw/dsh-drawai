import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { projectHost } from './project-test-host.mjs'
import { blankTimeline } from '../lib/motion/canvas-project.js'
import { normalizeTimeline } from '../lib/motion/timeline.js'
import { applyTimelineCommands } from '../lib/motion/commands.js'
import { fitLines, graphemes } from '../lib/motion/type-layout.js'
import { assistTimeline } from '../lib/motion/creative-assist.js'
import { creativePolicyOf, recommendCreative, scheduledVisuals } from '../lib/motion/creative-policy.js'
import { assertCreativeDelivery, inspectCreativeDelivery, reviseCreative, guardCreativeCommit } from '../lib/motion/creative-guard.js'
import { assertTimelineStyleQuality } from '../lib/motion/style-engine.js'
import { auditTimelineQuality } from '../lib/motion/quality.js'
import { attachEvidence } from '../lib/motion/creative-preview.js'

mkdirSync('.tmp', { recursive: true })
const base = mkdtempSync(resolve('.tmp', 'creative-'))
const host = projectHost(base)
const { connect, tool, post, workbench } = host
async function ok(promise) {
  const { payload } = await promise
  assert.ok(payload.ok, payload.error)
  return payload
}
const reply = async (id, name, args) => JSON.parse((await tool(id, name, args)).details)
try {
  const png = Buffer.alloc(24)
  png.writeUInt32BE(1920, 16)
  png.writeUInt32BE(1080, 20)
  const stored = { attachmentId: 'sha256:webp', mediaType: 'image/webp', bytes: 4567, width: 1920, height: 1080 }
  const saved = []
  const attached = await attachEvidence({ async saveImage(input) { saved.push(input); return stored } }, png, 'preview.png')
  assert.deepEqual(saved, [{ data: png, mediaType: 'image/png', name: 'preview.png' }])
  assert.deepEqual(attached.attachment, stored)
  assert.deepEqual(await attachEvidence({ async saveImage() { return { attachmentId: 'sha256:png' } } }, png, 'preview.png'),
    { attachment: { attachmentId: 'sha256:png', mediaType: 'image/png', bytes: 24, width: 1920, height: 1080 } })
  console.log('PASS 图像附件回执保留归一化后的真实 MIME 与尺寸')

  const sample = blankTimeline()
  assert.equal(creativePolicyOf(sample).reference, 'guide')
  for (const [capabilities, mode] of [
    [{ code: true, vision: true, tools: true }, 'free'],
    [{ tools: true, vision: false }, 'assisted'],
    [{ code: false, vision: false }, 'stable'],
    [{ code: true, vision: true, budget: 'compact' }, 'assisted'],
    [{ failedPilots: 2 }, 'stable'], [{ pilot: 'passed' }, 'free'],
  ]) assert.equal(recommendCreative(sample, capabilities).mode, mode)

  const old = { ...sample, style: { engine: 'three', engines: ['three'], slug: 'custom', name: '旧风格' } }
  delete old.creative
  assert.equal(recommendCreative(sample).mode, 'free')
  assert.equal(creativePolicyOf(old).reference, 'guide')
  assert.ok(assertTimelineStyleQuality(base, old).warnings.some((v) => v.includes('three')))
  const strict = reviseCreative(base, old, { reference: 'strict' })
  assert.throws(() => assertTimelineStyleQuality(base, strict), /拒绝渲染/)
  assert.throws(() => reviseCreative(base, strict, { reference: 'guide' }), /工作台/)
  const guide = reviseCreative(base, strict, { reference: 'guide' }, { desktop: true })
  assert.equal(assertTimelineStyleQuality(base, guide).engine.gated, false)

  const title = { id: 'title', description: '保留片名', check: 'text', text: '拾音' }
  const required = { ...title, origin: 'user', level: 'required' }
  const repeated = reviseCreative(base, sample, { requirements: { texts: ['拾音'] }, brief: { rules: [required] } })
  assert.deepEqual(inspectCreativeDelivery(base, repeated).map((v) => v.code), ['brief_text'])
  const suggestions = reviseCreative(base, sample, { brief: { rules: [title] } })
  assert.equal(reviseCreative(base, suggestions, { brief: { remove: ['title'] } }).creative.brief.rules.length, 0)
  assert.throws(() => reviseCreative(base, repeated, { brief: { remove: ['title'] } }), /工作台/)

  const scene = normalizeTimeline({ ...sample,
    shots: [{ id: 'intro', recipeId: 'scene', file: 'scene-intro.tsx', sourceDurationFrames: 30 }],
    tracks: [{ id: 'main', role: 'main', clips: [{ id: 'intro', shotId: 'intro', startFrame: 0, durationFrames: 30 }] }] })
  mkdirSync(join(base, 'components'))
  writeFileSync(join(base, 'scene-intro.tsx'), 'export { default } from "./components/Title"')
  writeFileSync(join(base, 'components', 'Title.tsx'), 'export { default } from "./Text"')
  const component = join(base, 'components', 'Text.tsx')
  writeFileSync(component, 'export default () => <span>原稿</span>')
  const pinned = reviseCreative(base, scene, { lock: [{ kind: 'clip', id: 'intro' }] })
  writeFileSync(join(base, 'components', 'Other.tsx'), 'export default () => null')
  assert.doesNotThrow(() => guardCreativeCommit(base, pinned, pinned))
  writeFileSync(component, 'export default () => <span>改稿</span>')
  assert.throws(() => guardCreativeCommit(base, pinned, pinned), /锁定/)
  writeFileSync(join(base, 'scene-intro.tsx'), 'export default () => import("./components/Text")')
  const dynamic = reviseCreative(base, scene, { lock: [{ kind: 'clip', id: 'intro' }] })
  assert.equal(dynamic.creative.locks[0].scope, undefined, '动态依赖保留兼容锁')
  writeFileSync(component, 'export default () => null')
  assert.throws(() => guardCreativeCommit(base, dynamic, dynamic), /锁定/)
  console.log('PASS 只锁定实际引用的场景依赖，保留明确要求，合并同一文案提示')

  for (const text of ['转动旋钮，听见另一座城市。', 'Signal / 98.6 FM', '城市北侧\n微弱的光', 'A 👨‍👩‍👧‍👦 信号', 'X'.repeat(160)]) {
    for (const width of [320, 640, 1280]) {
      const measure = (s) => graphemes(s).length
      const { lines, size, height } = fitLines(text, measure, { width, maxSize: 120, maxLines: 5, height: 500 })
      assert.equal(lines.join('').replace(/\s/g, ''), text.replace(/\s/g, ''))
      assert.ok(lines.length <= 5 && height <= 500.01 && lines.every((v) => measure(v) * size <= width))
      assert.ok(lines.every((v) => !/^[。，]/.test(v)))
    }
  }
  assert.equal(graphemes('A👩‍🎨🎙️').length, 3)
  console.log('PASS 自动分配、旧工程提示与显式严格模式、自由选择、横竖版多语言断行')

  const library = async (session) => {
    connect(session)
    return (await ok(post(session, 'project-list'))).ticket
  }
  const project = await ok(post('a', 'project-create', { ticket: await library('a'), title: '拾音' }))
  const { path } = project
  await ok(post('b', 'project-open', { ticket: await library('b'), id: project.id }))
  const first = await ok(post('a', 'workbench-session', { path }))
  const token = new URL(first.url, 'http://localhost').searchParams.get('token')
  const ui = (action, args) => workbench(token, action, args)
  const creative = (more = {}, session = 'a') => reply(session, 'motion_project', { action: 'creative', path, ...more })
  const edit = (more) => reply('b', 'motion_edit', { path, ...more })
  const state = await creative()
  assert.equal(state.legacy, false)
  const intent = { mode: 'free', direction: '冷灰色晨雾与暖色刻度灯', avoid: '商业模板',
    requirements: { texts: ['拾音'], durationFrames: 150, minLayers: 2, threeD: true, audioRoles: ['voice'] } }
  const chosen = await creative({ baseRevision: state.revision, creative: intent })
  assert.equal(chosen.issues.length, 4)
  await assert.rejects(creative({ baseRevision: state.revision, creative: { direction: '旧稿' } }), /revision conflict/)
  const inB = await creative({ capabilities: { failedPilots: 3, code: false } }, 'b')
  assert.equal(inB.suggestion.mode, 'free')
  assert.equal(inB.policy.direction, intent.direction)
  assert.deepEqual(inB.policy, chosen.policy)
  await assert.rejects(creative({ baseRevision: chosen.revision, creative: { mode: 'stable' } }), /工作台/)
  await assert.rejects(creative({ baseRevision: chosen.revision, creative: { requirements: { texts: [] } } }), /工作台/)
  for (const format of ['mp4', 'jianying-project']) {
    assert.match((await ui('render', { baseRevision: chosen.revision, format })).payload.error, /交付要求/)
  }
  await assert.rejects(reply('a', 'motion_render', { path, action: 'start' }), /交付要求/)
  assert.ok(auditTimelineQuality((await ok(ui('reload'))).timeline, { projectDir: first.dir }).issues.some((v) => v.code === 'required_text'))
  const before = readFileSync(join(first.dir, 'timeline.json'))
  const plan = await edit({ action: 'assist', assist: { title: '拾音', subtitle: '此刻，城市醒来', durationFrames: 60 } })
  assert.deepEqual(readFileSync(join(first.dir, 'timeline.json')), before, '辅助预排不写入')
  assert.ok(!plan.issues.some((v) => v.code === 'required_text'))
  const ops = [
    ...plan.operations,
    { op: 'create_graphic', sourceId: 'knob', graphic: { preset: 'three', model: 'rings' }, durationFrames: 60 },
    { op: 'insert_clip', clipId: 'dial', role: 'overlay', shotId: 'knob', startFrame: 0, durationFrames: 60 },
    { op: 'create_graphic', sourceId: 'sign', graphic: { preset: 'title', title: '尾声' }, durationFrames: 60 },
    { op: 'insert_clip', clipId: 'end', role: 'main', shotId: 'sign', startFrame: 80, durationFrames: 60 },
  ]
  const edited = await edit({ action: 'apply', baseRevision: plan.revision, operations: ops })
  const timeline = (await ok(ui('reload'))).timeline
  assert.equal(edited.revision, (await creative()).revision)
  assert.deepEqual(inspectCreativeDelivery(first.dir, timeline).map((v) => v.code), ['required_audio'])
  // A scene keyword, an unused asset or a transparent layer is insufficient.
  const invisible = structuredClone(timeline)
  invisible.tracks[1].clips[0].opacity = 0
  invisible.shots.push({ id: 'fake', file: 'scene-fake.tsx', recipeId: 'scene' })
  writeFileSync(join(first.dir, 'scene-fake.tsx'), '// THREE.WebGLRenderer\nexport default () => null')
  assert.ok(inspectCreativeDelivery(first.dir, invisible).some((v) => v.code === 'required_3d'))
  const hidden = structuredClone(timeline)
  const dial = hidden.tracks.flatMap((v) => v.clips).find((v) => v.id === 'dial')
  dial.keyframes = [{ property: 'opacity', frame: 0, value: 0 }]
  assert.ok(inspectCreativeDelivery(first.dir, hidden).some((v) => v.code === 'required_3d'))
  dial.keyframes = [{ property: 'opacity', frame: 0, value: 0, easing: 'step' }, { property: 'opacity', frame: 30, value: 1 }]
  assert.deepEqual(scheduledVisuals(hidden).find((v) => v.clip.id === 'dial').range, { startFrame: 30, endFrame: 60 })
  dial.keyframes[0].easing = 'linear'
  assert.equal(scheduledVisuals(hidden).find((v) => v.clip.id === 'dial').range.startFrame, 1)
  dial.transform = { x: hidden.width + 1 }
  assert.ok(inspectCreativeDelivery(first.dir, hidden).some((v) => v.code === 'required_3d'))
  writeFileSync(join(first.dir, 'assets', 'voice.wav'), 'voice')
  timeline.audio = [{ id: 'voice', file: 'voice.wav', role: 'voice', from: 0, durationInFrames: 60 }]
  const voice = await ok(ui('save', { timeline, baseRevision: edited.revision }))
  const locked = await creative({ baseRevision: voice.revision, creative: {
    clips: [{ clipId: 'end', mode: 'stable', direction: '克制的停顿' }],
    requirements: { assetIds: ['knob'] }, lock: [{ kind: 'clip', id: 'dial' }, { kind: 'audio', id: 'voice' }],
  } })
  assert.equal(locked.issues.length, 0)
  assert.equal((await creative({ clipId: 'end', capabilities: { vision: true, code: true } })).suggestion.mode, 'stable')
  assert.equal((await creative({ clipId: 'dial', capabilities: { failedPilots: 10 } })).suggestion.mode, 'free')
  const live = (await ok(ui('reload'))).timeline
  assert.doesNotThrow(() => assertCreativeDelivery(first.dir, live))
  const cuePlan = assistTimeline(first.dir, { ...sample, audio: live.audio }, { title: '早安', cueId: 'voice' })
  assert.equal(cuePlan.ranges[0].endFrame, 60)
  const denied = async (operations) => assert.rejects(edit({ action: 'apply', operations, baseRevision: locked.revision }), /锁定/)
  await denied([{ op: 'delete_clip', clipId: 'dial' }])
  await denied([{ op: 'update_audio', cueId: 'voice', patch: { gainDb: -2 } }])
  await denied([{ op: 'set_keyframes', clipId: live.tracks[0].clips[0].id, keyframes: [{ property: 'opacity', frame: 0, value: .2 }] }])
  const hostile = structuredClone(live)
  hostile.shots.find((v) => v.id === 'knob').graphic.model = 'cube'
  assert.match((await ui('save', { timeline: hostile, force: true, baseRevision: locked.revision })).payload.error, /锁定/)
  hostile.creative.locks = []
  assert.match((await ui('save', { timeline: hostile, force: true, baseRevision: locked.revision })).payload.error, /创作要求/)
  await assert.rejects(creative({ baseRevision: locked.revision, creative: { unlock: [{ kind: 'clip', id: 'dial' }] } }), /工作台/)
  assert.equal((await creative()).revision, locked.revision)
  const okEdit = await edit({ action: 'apply', operations: [
    { op: 'set_keyframes', clipId: 'end', keyframes: [{ property: 'opacity', frame: 0, value: .2 }] },
  ], baseRevision: locked.revision })
  assert.notEqual(okEdit.revision, locked.revision)
  writeFileSync(join(first.dir, 'assets', 'voice.wav'), 'other')
  assert.throws(() => assertCreativeDelivery(first.dir, live), /锁定/)
  writeFileSync(join(first.dir, 'assets', 'voice.wav'), 'voice')
  const unlocked = await ok(ui('creative', { baseRevision: okEdit.revision,
    patch: { unlock: [{ kind: 'clip', id: 'dial' }], mode: 'assisted' } }))
  assert.equal(unlocked.policy.locks.length, 1)
  assert.equal(unlocked.policy.mode, 'assisted')
  assert.equal((await creative({}, 'b')).revision, unlocked.revision)
  host.sessions.get('b').mode = 'read-only'
  await assert.rejects(creative({ baseRevision: unlocked.revision, creative: { direction: '禁止' } }, 'b'), /授权|只读/)
  console.log('PASS 全局工程跨模型偏好、素材指纹、交付检查、音轨与区间锁、独立修改和工作台解锁')

  const nested = applyTimelineCommands(live, [{ op: 'capture_sequence', sourceId: 'nest', clipIds: ['dial', 'end'] }]).timeline
  nested.tracks = [{ id: 'main', role: 'main', clips: [{ id: 'n', shotId: 'nest', startFrame: 0, durationFrames: 50, inOffset: 80 }] }]
  const normalized = normalizeTimeline(nested)
  assert.deepEqual(scheduledVisuals(normalized).map((r) => r.source.id), ['sign'])
  assert.throws(() => guardCreativeCommit(first.dir, live, normalized), /锁定/)
  console.log('PASS 裁去的子序列图层不可充当交付内容')
} finally {
  host.dispose()
  rmSync(base, { recursive: true, force: true, maxRetries: 3 })
}
