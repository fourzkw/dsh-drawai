import assert from 'node:assert/strict'
import { applyTimelineCommands } from '../lib/motion/commands.js'
import { glbElements, importGlb } from '../lib/motion/glb.js'
import { keyframeValueAt } from '../lib/motion/keyframes.js'
import { motionProjectBrowser } from './motion-project-browser.mjs'
import { radioModel } from './motion-radio-model.mjs'

const fixture = await motionProjectBrowser('拾音 · 空间路径')
const { a, b } = fixture
try {
  const graphic = { ...importGlb(radioModel()), turns: 0 }
  const knob = glbElements(graphic.glb).find((v) => v.label === '调频旋钮').id
  const clipId = 'air-01', sourceId = 'model'
  const { revision } = await a.edit({ action: 'apply', baseRevision: (await a.call('reload')).revision, operations: [
    { op: 'create_graphic', sourceId, name: '拾音 AIR 01', graphic, durationFrames: 90 },
    { op: 'insert_clip', shotId: sourceId, clipId, role: 'main', startFrame: 0, durationFrames: 90 },
    { op: 'update_clip', clipId, patch: { transform: { scale: .58 } } },
    { op: 'set_keyframes', clipId, keyframes: [{ frame: 0, property: 'camera.zoom', value: 1.1 }] },
  ] })
  const before = (await b.call('reload')).timeline
  const { page, screenshot } = await a.open()
  const position = await page.evaluate(async () => {
    selectClip()
    if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
    await until(() => one('.wb-path-toggle'), '打开路径')
    one('.wb-path-toggle').click()
    await until(() => one('.wb-path iframe.active'), '独立画面试制')
    window.pathButton = (name) => button(name, '.wb-path')
    window.handle = () => one('[aria-label="第 1 点出射手柄"]')
    const rect = handle().getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
  for (const [type, buttons, delta] of [['mousePressed', 1, 0], ['mouseMoved', 1, 86], ['mouseReleased', 0, 86]]) {
    await page._client().send('Input.dispatchMouseEvent', { type, button: 'left', buttons,
      x: position.x - delta * .5, y: position.y + delta, clickCount: 1 })
  }
  await page.evaluate(async (y) => {
    const rect = handle().getBoundingClientRect()
    if (Math.abs(rect.y + rect.height / 2 - y - 86) > 2) throw Error('手柄未响应实际拖动')
    change(one('[aria-label="路径缓动"]'), 'spring')
    await until(() => one('.wb-path .wb-spring'), '弹簧控制')
    const slider = one('.wb-path [aria-label="衰减强度"]')
    change(slider, '7')
    await until(() => slider.value === '7', '调整阻尼')
    slider.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }))
    one('.wb-path input[type=checkbox]').click()
    change(one('[aria-label="路径预览帧"]'), '14')
    await until(() => one('[aria-label="路径预览帧"]').value === '14', '跳到路径中段')
    await new Promise((r) => setTimeout(r, 280))
  }, position.y)
  await screenshot('motion-path')
  assert.equal((await b.call('reload')).revision, revision)
  await page.evaluate(async () => {
    pathButton('插入锚点').click()
    await until(() => one('[aria-label="当前锚点"]').options.length === 3, '插点保留弧线')
    pathButton('循环预览').click()
    await until(() => Number(one('[aria-label="路径预览帧"]').value) > 18, '实际播放')
    pathButton('暂停').click()
    pathButton('应用路径').click()
    await until(() => !one('.wb-path') && one('.wb-save.dirty') && button('编辑空间路径'), '提交草稿')
    one('button[aria-label="撤销"]').click()
    await until(() => button('绘制空间路径'), '撤销')
    one('button[aria-label="重做"]').click()
    await until(() => button('编辑空间路径'), '重做')
    one('.wb-save').click()
    await until(() => !one('.wb-save.dirty'), '保存路径')
  })
  const next = (await b.call('reload')).timeline
  const rows = next.tracks[0].clips[0].keyframes
  assert.equal(rows.length, 7)
  assert.equal(rows.find((r) => r.property === 'camera.zoom').value, 1.1)
  assert.equal(rows.filter((r) => r.orient).length, 2)
  const first = rows.find((r) => r.property === 'transform.x')
  assert.equal(first.easing, 'spring(1.5,7)')
  assert.notEqual(first.spatial[0], -before.width * .2 * .46)
  assert.ok(Math.abs(keyframeValueAt(rows, 'transform.rotation', 9)) > 0)
  console.log('PASS Chrome 登记实际拖拽、回摆、插点、循环预览、撤销重做及跨工作区重开')

  const nested = applyTimelineCommands(next, [{ op: 'capture_sequence', sourceId: 'sub', clipIds: [clipId] }]).timeline
  const childOf = (timeline) => timeline.shots.find((s) => s.id === 'sub').sequence.tracks.flatMap((r) => r.clips)[0]
  const op = { op: 'set_motion_path', clipId: childOf(nested).id, elementId: knob, orient: true, points: [
    { frame: 0, x: 0, y: 0, out: [0, -30], easing: 'inertia' }, { frame: 80, x: 20, y: 0, in: [10, 20] },
  ] }
  const updated = applyTimelineCommands(nested, [{ op: 'edit_sequence', sourceId: 'sub', operations: [op] }]).timeline
  assert.equal(childOf(updated).elementKeyframes[knob].length, 4)
  assert.deepEqual(childOf(updated).keyframes, rows)
  console.log('PASS 子序列内单个 GLB 节点添加空间路径，主动画保持不变')
} finally { await fixture.close() }
