import assert from 'node:assert/strict'
import { shiftKeyframes, keyframeValueAt } from '../lib/motion/keyframes.js'
import { applyTimelineCommands } from '../lib/motion/commands.js'
import { glbElements, importGlb } from '../lib/motion/glb.js'
import { radioModel } from './motion-radio-model.mjs'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const property = 'transform.rotation'
const keys = (property, pairs) => pairs.map(([frame, value]) => ({ property, value, frame, easing: 'easeInOut' }))
const rotation = keys(property, [[0, 0], [4, 0], [28, -61.27], [35, -55.34], [54, -96.84], [57, -98.82], [71, -98.82]])
const p = (frame) => ({ property, frame })
const operation = { points: [p(57)], deltaFrames: 12 }
const shifted = shiftKeyframes(rotation, operation, 72)
assert.deepEqual(shifted, rotation.map((v) => v.frame === 57 ? { ...v, frame: 69 } : v))
for (const at of [0, 11, 35, 54, 69, 71]) {
  assert.equal(keyframeValueAt(shifted, property, at), keyframeValueAt(rotation, property, at))
}
assert.notEqual(keyframeValueAt(shifted, property, 58), keyframeValueAt(rotation, property, 58))
for (const patch of [{ deltaFrames: 0 }, { deltaFrames: 14 }, { deltaFrames: -60 }, { deltaFrames: .6 },
  { points: [p(45)] }, { points: [p(57), p(57)] }, { points: [] }, { copy: 'yes' }]) {
  assert.throws(() => shiftKeyframes(rotation, { ...operation, ...patch }, 72))
}
assert.deepEqual(shiftKeyframes(rotation, { points: [p(54), p(57)], deltaFrames: 3 }, 72).map((k) => k.frame),
  [0, 4, 28, 35, 57, 60, 71])
assert.equal(shiftKeyframes(rotation, { ...operation, copy: true }, 72).length, rotation.length + 1)
assert.throws(() => shiftKeyframes(rotation, { points: [p(54), p(57)], deltaFrames: 3, copy: true }, 72))
console.log('PASS 原子平移、复制、目标占用、越界与未选关键帧')

const fixture = await motionProjectBrowser()
const { a, b } = fixture
try {
  const graphic = { ...importGlb(radioModel()), turns: 0 }
  const nodes = glbElements(graphic.glb)
  const knob = nodes.find((n) => n.label === '调频旋钮').id
  const pointer = nodes.find((n) => n.label === '调谐指针').id
  const clipId = 'radio-1'
  const op = { op: 'shift_keyframes', clipId, elementId: knob, ...operation }
  await a.edit({ action: 'apply', baseRevision: (await a.call('reload')).revision, operations: [
    { op: 'create_graphic', sourceId: 'model', graphic, durationFrames: 72, name: '拾音' },
    { op: 'insert_clip', shotId: 'model', clipId, role: 'main', startFrame: 0, durationFrames: 72 },
    { op: 'set_element_keyframes', clipId, elementId: knob, keyframes: rotation },
    { op: 'set_element_keyframes', clipId, elementId: pointer, keyframes: keys('transform.x', [[0, 0], [57, -81]]) },
  ] })
  const before = (await a.call('reload')).timeline
  const layer = before.tracks.find((t) => t.clips.some((v) => v.id === clipId))
  assert.ok(layer)
  const locked = structuredClone(before)
  locked.tracks.find((t) => t.id === layer.id).locked = true
  assert.throws(() => applyTimelineCommands(locked, [op]), /锁定/)
  const sourceId = 'nested'
  const nested = applyTimelineCommands(before, [{ op: 'capture_sequence', sourceId, clipIds: [clipId] }]).timeline
  const getChild = (t) => t.shots.find((s) => s.id === sourceId).sequence.tracks.flatMap((v) => v.clips)[0]
  const child = applyTimelineCommands(nested, [{ op: 'edit_sequence', sourceId, operations: [{ ...op, clipId: getChild(nested).id }] }]).timeline
  assert.deepEqual(getChild(child).elementKeyframes[knob], shifted)
  assert.deepEqual(getChild(nested).elementKeyframes[knob], rotation)
  console.log('PASS 锁定轨拒绝更改，嵌套三维节点可独立调整')

  const { page, screenshot } = await a.open()
  const location = await page.evaluate(async (knob) => {
    selectClip()
    if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
    const selector = 'select[aria-label="关键帧目标"]'
    await until(() => one(selector), '目标选择')
    change(one(selector), knob)
    window.dot = (frame) => one('.wb-kf-dot[data-frame="' + frame + '"]')
    await until(() => dot(57), '旋钮关键帧')
    dot(28).scrollIntoView({ block: 'center', behavior: 'instant' })
    await new Promise((r) => requestAnimationFrame(r))
    const rect = dot(28).getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, width: dot(28).parentElement.getBoundingClientRect().width }
  }, knob)
  for (const [type, buttons, frames] of [['mousePressed', 1, 0], ['mouseMoved', 1, -9], ['mouseReleased', 0, -9]]) {
    await page._client().send('Input.dispatchMouseEvent', { type, button: 'left', buttons,
      x: location.x + location.width * frames / 72, y: location.y, clickCount: 1 })
  }
  await page.evaluate(async () => {
    window.historyStep = async (action, frame) => {
      one('button[aria-label="' + action + '"]').click()
      await until(() => dot(frame), action + frame)
    }
    await until(() => dot(19), '鼠标拖动时间')
    await historyStep('撤销', 28)
    dot(57).click()
    window.by = async (value) => {
      const selector = 'input[aria-label="关键帧偏移帧数"]'
      await until(() => one(selector), '偏移输入')
      change(one(selector), String(value))
      await until(() => Number(one(selector).value) === value, '更新偏移')
      button('平移', '.wb-kf-ruler').click()
    }
    await by(14)
    await until(() => one('.wb-kf-ruler [role=alert]') && dot(57), '阻止碰撞')
    await by(12)
    await until(() => dot(69) && !dot(57), '延后十二帧')
    await historyStep('撤销', 57)
    await historyStep('重做', 69)
    dot(69).click()
    button('精细', '.wb-kf-ruler').click()
    await until(() => dot(71).getBoundingClientRect().left - dot(69).getBoundingClientRect().left >= 28, '分离相邻关键帧')
    dot(69).focus()
    dot(69).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await until(() => dot(68) && document.activeElement === dot(68), '方向键保留焦点')
    dot(68).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await until(() => dot(69) && document.activeElement === dot(69), '方向键连续移动')
    one('.wb-kf-ruler').scrollIntoView({ block: 'center', behavior: 'instant' })
    await until(() => one('.wb-save.dirty'), '保存按钮')
  })
  await screenshot('keyframe-knob')
  await page.evaluate(async () => {
    one('.wb-save').click()
    await until(() => !one('.wb-save.dirty'), '保存旋钮')
  })
  const after = (await b.call('reload')).timeline
  const expected = structuredClone(before)
  expected.tracks.flatMap((v) => v.clips).find((v) => v.id === clipId).elementKeyframes[knob] = shifted
  assert.deepEqual(after, expected)
  console.log('PASS Chrome 拖动、碰撞、旋钮结束点 57→69、撤销、重做、保存和异地重开全量比较')
} finally { await fixture.close() }
