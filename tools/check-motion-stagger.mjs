import assert from 'node:assert/strict'
import { graphemes, textParts, textSchedule, typographyOptions } from '../lib/motion/type-layout.js'
import { applyTimelineCommands } from '../lib/motion/commands.js'
import { graphicOptions } from '../lib/motion/graphics.js'
import { glbElements, importGlb } from '../lib/motion/glb.js'
import { scheduleElements } from '../lib/motion/native-production.js'
import { motionProjectBrowser } from './motion-project-browser.mjs'
import { radioModel } from './motion-radio-model.mjs'

const emoji = '👨‍👧‍👦'
assert.deepEqual(graphemes('你' + emoji + 'e\u0301'), ['你', emoji, 'e\u0301'])
assert.deepEqual(textParts('DrawAI Studio!', 'word'), ['DrawAI ', 'Studio!'])
for (const unit of ['glyph', 'word', 'line', 'all']) {
  const sample = '你好，「拾音」 FM 104.2 ' + emoji
  assert.equal(textParts(sample, unit).join(''), sample)
}
const short = textSchedule(120, typographyOptions({ order: 'center', staggerFrames: 5 }), 30)
const centered = textSchedule(14, typographyOptions({ order: 'center' }), 90, [5, 9])
assert.equal(centered[2].start, 0)
assert.ok(Math.min(...centered.slice(5).map((row) => row.start)) > Math.max(...centered.slice(0, 5).map((row) => row.start)))
assert.equal(short[59].start, 0)
assert.equal(short[60].start, 0)
assert.equal(short[0].start, short.at(-1).start)
assert.ok(short.every((v) => v.end <= 24.00001))
assert.deepEqual(textSchedule(3, typographyOptions({ order: 'reverse' }), 120).map((v) => v.start), [4, 2, 0])
assert.deepEqual(scheduleElements(5, 20, { delayFrames: 4, staggerFrames: 3, durationFrames: 8 }).map((v) => v.delayFrames), [4, 7, 10, 13, 16])
for (const typography of [{ unit: 'unknown' }, { durationFrames: -2 }, { staggerFrames: .2 }, { easing: 'javascript' }, { rule: 1 }]) {
  assert.throws(() => graphicOptions({ preset: 'title', typography }))
}
assert.throws(() => graphicOptions({ preset: 'three', typography: {} }))
assert.equal(graphicOptions({ preset: 'title' }).typography, undefined)
console.log('PASS 字素簇、词组、标点、中心向外、长文案和短片段时长压缩')
if (process.argv.includes('--unit')) process.exit(0)

const fixture = await motionProjectBrowser('拾音 · 动态排版')
const { a, b } = fixture
try {
  const typography = { unit: 'word', motion: 'scale', order: 'forward', durationFrames: 15, staggerFrames: 4 }
  const assist = await a.edit({ action: 'assist', assist: { sections: [
    { title: '让每个频率，都有回响', subtitle: 'AIR 01     /     FIELD RECORDINGS', durationFrames: 90,
      color: '#faeee3', accent: '#ff794f', background: '#0f3c41', typography },
  ] } })
  assert.deepEqual(assist.operations.find((v) => v.op === 'create_graphic').graphic.typography, typography)
  await a.edit({ action: 'apply', baseRevision: assist.revision, operations: assist.operations })
  const screen = await a.open()
  await screen.page.evaluate(async () => {
    selectClip()
    if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
    await until(() => one('[aria-label="文字编排"]'), '可编辑排版')
    const editor = one('[aria-label="文字编排"]')
    editor.open = true
    editor.scrollIntoView({ block: 'center' })
    const set = async (name, value) => {
      const input = one('[aria-label="' + name + '"]')
      change(input, value)
      await new Promise(requestAnimationFrame)
      if (input.value !== value) throw Error(name + ' 没有保存')
    }
    await set('入场分组', 'glyph')
    await set('入场顺序', 'center')
    await set('错峰间隔', '3')
    await set('文字动作', 'rise')
    await set('文字缓动', 'spring')
    one('.wb-save').click()
    await until(() => !one('.wb-save.dirty'), '保存排版')
    editor.scrollIntoView({ block: 'center' })
  })
  const saved = await b.call('reload')
  const values = saved.timeline.tracks[0].clips[0].parameters.typography
  assert.deepEqual([values.unit, values.order, values.staggerFrames, values.motion, values.easing], ['glyph', 'center', 3, 'rise', 'spring'])
  console.log('PASS 助手排版命令在工作台继续修改并经另一工作区确认')
  await screen.page.evaluate(async () => {
    const toggle = one('button[title="播放/暂停 Space"]')
    toggle.click()
    await until(() => +one('.wb-transport .wb-mini').textContent.split(' ')[1] >= 29, '标题播放')
    toggle.click()
    await new Promise(requestAnimationFrame)
  })
  await screen.screenshot('type-stagger')
  await screen.stop()
  const model = importGlb(radioModel())
  const nodes = glbElements(model.glb).slice(0, 3)
  const clipId = 'air'
  await b.edit({ action: 'apply', baseRevision: saved.revision, operations: [
    { op: 'create_graphic', sourceId: 'radio', graphic: model, durationFrames: 75 },
    { op: 'insert_clip', shotId: 'radio', clipId, role: 'main', startFrame: 0, durationFrames: 75 },
  ] })
  const fresh = await a.call('reload')
  assert.equal(fresh.timeline.tracks[0].clips[0].id, clipId)
  const group = { op: 'apply_animation_preset', clipId, elementIds: nodes.map((v) => v.id),
    durationFrames: 15, staggerFrames: 6, preset: 'rise_in' }
  assert.throws(() => applyTimelineCommands(fresh.timeline, [{ ...group, elementIds: ['bad', group.elementIds[0]] }]))
  assert.throws(() => applyTimelineCommands(fresh.timeline, [{ ...group, staggerFrames: -1 }]))
  assert.equal(fresh.timeline.tracks[0].clips[0].elementKeyframes, undefined)
  const second = await a.open()
  await second.page.evaluate(async () => {
    selectClip()
    if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
    await until(() => one('.wb-stagger'), '元素错峰')
    one('.wb-stagger').open = true
    await until(() => document.querySelectorAll('.wb-stagger input[type=checkbox]').length >= 3, '选择部件')
    for (const input of [...document.querySelectorAll('.wb-stagger input[type=checkbox]')].slice(0, 3)) {
      input.click()
      await new Promise(requestAnimationFrame)
    }
    change(one('[aria-label="元素开始间隔"]'), '6')
    await new Promise(requestAnimationFrame)
    button('倒序', '.wb-stagger').click()
    await new Promise(requestAnimationFrame)
    button('应用到 3 个元素', '.wb-stagger').click()
    await until(() => one('.wb-save.dirty'), '一次性写入各部件')
    one('.wb-save').click()
    await until(() => !one('.wb-save.dirty'), '保存三维部件')
  })
  const updated = (await b.call('reload')).timeline.tracks[0].clips[0]
  assert.deepEqual(nodes.map((v) => updated.elementKeyframes[v.id][0].frame), [12, 6, 0])
  console.log('PASS 选择多个三维部件、倒序、错峰、拒绝无效记录与跨窗口保存')
} finally { await fixture.close() }
