import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { assistTimeline } from '../lib/motion/creative-assist.js'
import { planAssistTiming, suggestedFrames } from '../lib/motion/assist-timing.js'
import { normalizeTimeline } from '../lib/motion/timeline-ops.js'
import { applyTimelineCommands } from '../lib/motion/commands.js'
import { agentFixture } from './check-agent-bridge.mjs'
import { connectAgent } from '../lib/studio/agent.js'
import { decodePng } from '../lib/raster.js'
import { capturePilotReview } from '../lib/motion/pilot-review.js'

const model = { fps: 30, audio: [{ id: 'voice', from: 87, durationInFrames: 44 }],
  shots: [{ id: 'brief', recipeId: 'video', sourceDurationFrames: 18 },
    { id: 'sequence', recipeId: 'sequence', sourceDurationFrames: 33 }] }
const schedule = (totalFrames, sections, startFrame = 0) =>
  planAssistTiming(model, { startFrame, totalFrames }, sections)
const grouped = schedule(240, [
  { title: '序章' }, { title: '三座浮岛的来信，抵达港口' }, { cueId: 'voice', title: '白昼' },
  { assetId: 'brief' }, { title: '夜航' }, { title: '平安靠岸', durationFrames: 25 },
])
assert.equal(grouped.schedule.coveredFrames, 240)
assert.ok(grouped.slots[0].durationFrames < grouped.slots[1].durationFrames)
assert.deepEqual(grouped.slots.map((row) => row.startFrame).slice(2), [87, 131, 149, 215])
assert.equal(grouped.slots[2].durationFrames, 44)
assert.equal(grouped.slots[3].durationFrames, 18)
assert.equal(grouped.slots[5].durationFrames, 25)
const spaced = schedule(100, [{ assetId: 'sequence' }, { title: '固定', startFrame: 70, durationFrames: 25 }], 5)
assert.deepEqual(spaced.schedule.gaps, [{ startFrame: 38, endFrame: 70 }, { startFrame: 95, endFrame: 105 }])
assert.equal(spaced.schedule.coveredFrames, 58)
assert.throws(() => schedule(50, [{ cueId: 'voice' }]), /起点/)
assert.throws(() => schedule(50, [{ assetId: 'brief', durationFrames: 20 }]), /短于/)
assert.throws(() => schedule(62, [{ title: '甲', durationFrames: 60 }, { title: '乙' }, { title: '丙' }]), /还缺 2 帧/)
assert.throws(() => schedule(120, [{ title: '甲', startFrame: 59 }, { title: '乙', startFrame: 33 }]), /顺序/)
assert.throws(() => schedule(-1, [{}]), /整数/)
assert.equal(suggestedFrames({ title: '👩‍🎨'.repeat(10) }, 24), suggestedFrames({ title: '字'.repeat(10) }, 24))
console.log('PASS 固定区间、旁白对齐、短视频上限、预留空隙、超时提示及组合文字')
let seed = 152026
const rand = (n) => Math.floor(((seed = seed * 16807 % 2147483647) / 2147483647) * n)
for (let i = 0; i < 3200; i++) {
  const n = 1 + rand(24), start = rand(300)
  const sections = Array.from({ length: n }, (_, index) => {
    const title = '一'.repeat(rand(30) + 1)
    if (index === 0) return { title }
    const type = rand(4)
    if (type === 0) return { title, assetId: 'brief' }
    if (type === 1) return { title, assetId: 'sequence' }
    return type === 2 ? { title, durationFrames: rand(80) + 2 } : { title }
  })
  const minimum = sections.reduce((total, row) => total + (row.durationFrames || 2), 0)
  const duration = minimum + rand(1810)
  const rows = schedule(duration, sections, start)
  let cursor = start
  for (const [k, slot] of rows.slots.entries()) {
    assert.equal(slot.startFrame, cursor)
    assert.ok(Number.isInteger(slot.durationFrames) && slot.durationFrames >= 2)
    if (sections[k].durationFrames) assert.equal(slot.durationFrames, sections[k].durationFrames)
    if (sections[k].assetId) assert.ok(slot.durationFrames <= (sections[k].assetId === 'brief' ? 18 : 33))
    cursor += slot.durationFrames
  }
  assert.equal(cursor, start + duration)
  assert.deepEqual(rows.schedule.gaps, [])
}
console.log('PASS 3200 组可复现的随机排期，起止、素材上限及整数总长全部一致')

const totalFrames = 144
const prompt = { totalFrames, sections: [
  { title: '月台', subtitle: '夜行列车', color: '#070813', background: '#070813', accent: '#070813' },
  { title: '听见铁轨的回声', subtitle: 'A train beyond the river', background: '#ffdc98', color: '#071c33' },
  { title: '下一站，江南', subtitle: '01 · 32', background: '#17395b', durationFrames: 28,
    typography: { motion: 'slide', unit: 'word' } },
] }
const empty = normalizeTimeline({ version: 2, width: 720, height: 1280, fps: 24, durationInFrames: totalFrames, shots: [],
  tracks: [{ id: 'main', role: 'main', clips: [] }] })
const plan = assistTimeline(resolve('.tmp'), empty, prompt)
assert.ok(plan.notes.some((row) => row.index === 0 && row.code === 'contrast'))
assert.ok(plan.notes.some((row) => row.index === 2 && row.code === 'reading'))
const titleOps = plan.operations.filter((v) => v.op === 'create_graphic')
assert.equal(titleOps[2].graphic.typography.motion, 'slide')
const short = assistTimeline(resolve('.tmp'), empty, { totalFrames: 8, title: '保留全部文案', subtitle: '还有副标题' })
assert.equal(short.operations[0].graphic.typography.motion, 'still')
assert.equal(short.operations[0].graphic.title, '保留全部文案')
assert.equal(empty.shots.length, 0)
const planned = applyTimelineCommands(empty, plan.operations).timeline
assert.deepEqual(planned.tracks[0].clips.map((c) => c.startFrame), plan.ranges.map((r) => r.startFrame))
assert.equal(planned.tracks[0].clips.at(-1).startFrame + 28, totalFrames)
assert.equal(assistTimeline(resolve('.tmp'), empty, { title: '沿用旧行为' }).ranges[0].endFrame, 72)
console.log('PASS 已指定的动效可保留，短镜头可直接显示，对比度修正可见，旧调用保留原时长')
if (process.argv.includes('--unit')) process.exit(0)

const test = await agentFixture()
const agent = await connectAgent({ projectId: test.id, edit: true })
const save = (name, image) => {
  if (process.argv.includes('--capture')) writeFileSync(resolve('.tmp', name + '.png'), image)
}
try {
  const { dir } = await test.read()
  const screen = await capturePilotReview(dir, planned, { frames: plan.ranges.map((r) => r.samples[1]) })
  save('pilot-portrait', screen.image)
  assert.ok(screen.frames.every((v) => v.pixels.deviation > 16))
  const { width, height } = decodePng(screen.image)
  assert.ok(width > height)
  const request = { ...prompt, totalFrames: 120, autoPlace: true }
  const dsh = JSON.parse((await test.host.tool('dsh', 'motion_edit', { path: test.path, action: 'assist', assist: request })).details)
  const mcp = await agent.call('assist', request)
  assert.deepEqual(mcp.schedule, dsh.schedule)
  assert.deepEqual(mcp.operations, dsh.operations)
  assert.equal(mcp.schedule.coveredFrames, 120)
  assert.equal(mcp.placementReview.frames.length, 9)
  assert.deepEqual(mcp.placementReview.results.map((v) => v.placement), dsh.placementReview.results.map((v) => v.placement))
  const review = await agent.call('preview', { operations: mcp.operations, baseRevision: mcp.revision,
    frames: mcp.ranges.map((r) => r.samples[1]) })
  save('pilot-assist', review.image)
  assert.ok(review.frames.every((v) => v.pixels.deviation > 10))
  assert.equal((await test.read()).revision, test.revision)
  console.log('PASS 真实竖版标题、横版叠字与工作台同一排期，时间线未写入', mcp.ranges.map((r) => [r.startFrame, r.endFrame]))
} finally {
  agent.close()
  await test.close()
}
