import assert from 'node:assert/strict'
import { vectorControls, moveVectorControl, controlsBox } from '../src/motion/vector-handles.js'
import { echoScene } from '../examples/motion/echo.mjs'

const paths = [
  'M 0 0 C 2 -12 8 14 10 15 Q 10 1 20 5 S 60 2 19 21 T 5 4 Z',
  'm 30 30 c 20 10 -4 20 15 5 -3 0 27 10 18 21 Z m 1 4 l 5 9 6 10',
  'M 8 20 q 9 56 -17 20 t 20 -40 s 10 16 11 3 T 40 40 z l 90 2',
  'M 0 0 3 4 5 7 h30 v-52 H105 V60 zM200 0L 210 20',
]
const coords = ({ nodes }) => nodes.map((v) => [v.x, v.y])
let moves = 0
for (const path of paths) {
  const shape = vectorControls('d', path)
  assert.ok(controlsBox(shape).slice(2).every((v) => v > 0))
  for (const point of shape.nodes) {
    const { index, x, y } = point
    assert.equal(moveVectorControl(shape, index, x, y), path)
    const changed = vectorControls('d', moveVectorControl(shape, index, x + .25, y - 4, false))
    assert.deepEqual(changed.layout, shape.layout)
    assert.equal(changed.nodes[index].x, point.ix === -1 ? x : x + .25)
    assert.equal(changed.nodes[index].y, point.iy === -1 ? y : y - 4)
    if (!/[hHvV]/.test(path)) {
      for (let i = 0; i < shape.nodes.length; i++)
        if (i !== index) assert.deepEqual(coords(changed)[i], coords(shape)[i])
    }
    assert.deepEqual(coords(vectorControls('d', moveVectorControl(changed, index, x, y, false))), coords(shape))
    moves++
  }
}
const closed = vectorControls('d', 'M0 0C10 20 44 18 56 12C70 17 30 2 0 0Z')
const changed = vectorControls('d', moveVectorControl(closed, 0, 2, 3))
assert.deepEqual(coords(changed), [[2, 3], [12, 23], [44, 18], [56, 12], [70, 17], [32, 5], [2, 3]])
const points = vectorControls('points', '1,2 4,8 10,15')
assert.equal(moveVectorControl(points, 1, -15, 27), '1 2 -15 27 10 15')
assert.throws(() => moveVectorControl(points, 1, 1000001, 0))
assert.throws(() => moveVectorControl(points, 55, 0, 1))
console.log('PASS 绝对、相对、重复命令，闭合锚点、跟随手柄、点列与单轴约束', moves, '次往返')
if (process.argv.includes('--unit')) process.exit(0)

const { motionProjectBrowser } = await import('./motion-project-browser.mjs')
const fixture = await motionProjectBrowser('回声 · 形状控制点')
let failed
try {
  const { a, b } = fixture
  const seed = await a.edit({ action: 'apply', baseRevision: (await a.call('reload')).revision, operations: [
    { op: 'create_web_scene', sourceId: 'wire', clipId: 'loop', name: '声音的形状', role: 'main', startFrame: 0, html: echoScene() },
  ] })
  const { page, screenshot } = await a.open()
  failed = screenshot
  await page.setViewport({ width: 1400, height: 885, deviceScaleFactor: 1 })
  const start = await page.evaluate(async () => {
    selectClip()
    if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
    await until(() => one('.wb-tween summary'), '动画段')
    one('.wb-tween summary').click()
    window.shapeField = (name) => one('.wb-tween [name="' + name + '"]')
    window.shapeStep = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    window.openShape = async () => {
      one('.wh-trigger').click()
      await until(() => one('.wh-dialog[open]') && one('.wh-handle[data-point="2"]'), '形状编辑窗口')
      await shapeStep()
    }
    window.shapeClick = (label) => {
      const el = button(label, '.wh-dialog')
      if (!el || el.disabled) throw Error('不可用 ' + label)
      el.click()
    }
    const original = shapeField('to-attr.d').value
    await openShape()
    const handle = one('.wh-handle[data-point="2"]')
    const { x, y, width, height } = handle.getBoundingClientRect()
    const p = { x: x + width / 2, y: y + height / 2 }
    if (!document.elementFromPoint(p.x, p.y)?.closest('[data-point="2"]')) throw Error('手柄不可见')
    return { ...p, original, scale: one('.wh-svg').getScreenCTM().a }
  })
  const pointer = (type, dx, dy, buttons = 1) => page._client().send('Input.dispatchMouseEvent',
    { type, button: 'left', buttons, clickCount: 1, x: start.x + dx, y: start.y + dy })
  await pointer('mousePressed', 0, 0)
  await pointer('mouseMoved', 11, -3)
  await pointer('mouseMoved', 42, -15)
  await pointer('mouseReleased', 42, -15, 0)
  const next = await page.evaluate(async () => {
    await until(() => !button('撤销调整', '.wh-dialog').disabled, '拖动圆形手柄')
    if (one('[aria-label="选择控制点"]').value !== '2') throw Error('拖动错误的点')
    const node = one('.wh-svg')
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }))
    await shapeStep()
    return Array.from(document.querySelectorAll('.wh-fields input[type=number]'), (input) => +input.value)
  })
  const base = vectorControls('d', start.original).nodes[2]
  assert.ok(Math.abs(next[0] - base.x - 42 / start.scale) < .1, JSON.stringify({ next, base }))
  assert.ok(Math.abs(next[1] - base.y + 15 / start.scale - 10) < .1)
  await screenshot('echo-handles')
  await page.evaluate(async () => {
    shapeClick('撤销调整')
    await shapeStep()
    change(one('[aria-label="形变进度"]'), '45')
    await until(() => one('.wh-marker').innerText.includes('45%') && !one('.wh-handle'), '中间形状')
  })
  await screenshot('echo-handle-preview')
  await page.evaluate(async () => {
    shapeClick('起点')
    await shapeStep()
    const menu = one('[aria-label="选择控制点"]')
    if (menu.value !== '2') throw Error('切换端点时应保留同一控制点')
    change(menu, '0')
    await shapeStep()
    one('.wh-svg').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await shapeStep()
    shapeClick('终点')
    await shapeStep()
    shapeClick('应用此段')
    await until(() => !one('.wh-dialog') && one('[aria-label="选择动画段"]').selectedOptions[0].textContent.includes('◆'), '应用两端调整')
    await openShape()
  })
  for (const [width, height] of [[820, 695], [390, 798], [1280, 720]]) {
    await page.setViewport({ width, height, deviceScaleFactor: 1 })
    await page.evaluate(async () => {
      await shapeStep()
      const modal = one('.wh-dialog')
      if (!modal || modal.scrollWidth > modal.clientWidth + 1 || one('.wh-svg').clientHeight < 142)
        throw Error('形状编辑器尺寸失效 ' + innerWidth)
    })
    if (width === 390) await screenshot('echo-handles-mobile')
  }
  await page.evaluate(async () => {
    one('.wh-svg').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await shapeStep()
    shapeClick('取消')
    await shapeStep()
    one('[aria-label="撤销"]').click()
    await until(() => !one('[aria-label="选择动画段"]').selectedOptions[0].textContent.includes('◆'), '撤销应用')
    one('[aria-label="重做"]').click()
    await until(() => one('[aria-label="选择动画段"]').selectedOptions[0].textContent.includes('◆'), '重做应用')
    if (one('.wb-save.dirty')) one('.wb-save').click()
    await until(() => !one('.wb-save.dirty') && one('.wb-save:disabled'), '保存')
  })
  const saved = await b.call('reload')
  assert.notEqual(saved.revision, seed.revision)
  const track = saved.timeline.shots.find((v) => v.id === 'wire').graphic.scene.motion[0]
  const edits = saved.timeline.tracks.flatMap((v) => v.clips).find((v) => v.id === 'loop').parameters.tweens
  assert.deepEqual(Object.keys(edits), ['0'])
  assert.equal(track.to['attr.d'], start.original)
  const moved = vectorControls('d', edits[0].to['attr.d']).nodes[2]
  assert.ok(Math.abs(moved.x - next[0]) < .01 && Math.abs(moved.y - next[1] + 10) < .01)
  const original = vectorControls('d', track.from['attr.d']).nodes[0]
  assert.equal(vectorControls('d', edits[0].from['attr.d']).nodes[0].x, original.x + 1)
  console.log('PASS Chrome 真鼠标拖动、键盘微调、局部撤销、形变预览、三种尺寸、应用与取消、全局撤销重做和跨工作区重开')
} catch (error) {
  await failed?.('echo-handles-failure').catch(() => {})
  throw error
} finally { await fixture.close() }
