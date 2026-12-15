import assert from 'node:assert/strict'
import { withCanvas } from './canvas-browser.mjs'

const nodes = [
  { id: 'a', x: 30, y: 120, w: 180, h: 68, label: '整理用户反馈', style: 'rounded=1;fillColor=#edf4ff;strokeColor=#628fe1;fontSize=17;' },
  { id: 'b', x: 310, y: 120, w: 180, h: 68, label: '评估与排期', style: 'rounded=1;fillColor=#effaf3;strokeColor=#3baf75;fontSize=17;' },
  { id: 'c', x: 590, y: 120, w: 180, h: 68, label: '验收与发布', style: 'rounded=1;fillColor=#f5f2ff;strokeColor=#836dd6;fontSize=17;' },
]
const edges = ['a', 'b'].map((from, i) => ({ id: 'e' + i, from, to: i ? 'c' : 'b',
  style: 'edgeStyle=orthogonalEdgeStyle;rounded=1;endArrow=classic;strokeColor=#617797;' }))
const close = (value, expected, tolerance = .1) => assert.ok(Math.abs(value - expected) < tolerance, value + ' vs ' + expected)

await withCanvas({ nodes, edges }, async ({ send, evaluate, tick, box, click, drag, key, shot, viewport }) => {
  const view = () => evaluate(() => {
    const svg = document.querySelector('.drawai-canvas > svg')
    const v = svg.viewBox.baseVal
    return { x: v.x, y: v.y, w: v.width, h: v.height, scale: svg.getBoundingClientRect().width / v.width }
  })
  const wheel = async (args, n = 1) => {
    await evaluate(({ args, n }) => {
      const el = document.querySelector('.drawai-canvas')
      for (let i = 0; i < n; i++) el.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true, cancelable: true, clientX: 389, clientY: 328, ...args,
      }))
    }, { args, n })
    await tick()
  }
  const nav = '.drawai-navigation '
  const node = 'g[data-node-id="b"]'
  const space = async type => {
    await send('Input.dispatchKeyEvent', { type, code: 'Space', key: ' ', windowsVirtualKeyCode: 32 })
    await tick()
  }
  const canvas = await box('.drawai-canvas')
  close((await view()).scale, 1)
  await click(node)
  const origin = await box(node)
  const before = await view()
  await space('keyDown')
  await drag(origin, { x: origin.x + 75, y: origin.y + 32 })
  await space('keyUp')
  const after = await view()
  close(before.x - after.x, 75)
  close(before.y - after.y, 32)
  assert.ok(await box('.drawai-sel'))
  await space('keyDown')
  await click({ x: 100, y: 110 })
  await space('keyUp')
  assert.ok(await box('.drawai-sel'), 'space-click keeps selection')
  await drag(await box(node), origin, { button: 'middle' })
  close((await view()).x, before.x, 1.5)
  const at = await view()
  await wheel({ deltaY: 3, deltaX: 1.25 }, 18)
  let next = await view()
  close(next.x - at.x, 22.5)
  close(next.y - at.y, 54)
  await wheel({ shiftKey: true, deltaY: 100 })
  close((await view()).x - next.x, 100)
  next = await view()
  await wheel({ ctrlKey: true, deltaY: -20 }, 10)
  const zoom = await view()
  close(zoom.w, next.w * Math.exp(-.4))
  close(zoom.x + (389 - canvas.left) / zoom.scale, next.x + (389 - canvas.left) / next.scale)
  close(zoom.y + (328 - canvas.top) / zoom.scale, next.y + (328 - canvas.top) / next.scale)
  await wheel({ deltaY: 120 })
  assert.ok((await view()).w > zoom.w, 'detented wheel zooms')
  await key('0', 2)
  close((await view()).scale, 1)
  await key('2', 8)
  assert.ok((await view()).scale > 3, 'fit selection')
  close((await box(node)).x, canvas.x, 2)
  await key('1', 8)
  assert.ok((await view()).scale < 2, 'fit drawing')
  await click(nav + '[aria-label="放大"]')
  await click(nav + '[aria-label="小地图"]')
  const map = await box('.drawai-map')
  const old = await view()
  await drag(map, { x: map.x + 31, y: map.y + 4 })
  assert.ok((await view()).x > old.x + 65)
  await click({ x: map.left + 9, y: map.y })
  assert.ok((await view()).x < old.x, 'click outside overview viewport recenters')
  await key('1', 8)
  await click({ x: 100, y: 130 })
  await shot('canvas-navigation')
  await click('.drawai-zoom-value')
  await shot('canvas-zoom-options')
  await click('.drawai-zoom-menu [title="平移"]')
  const panMode = await view()
  await wheel({ deltaY: -120 })
  close((await view()).w, panMode.w)
  close((await view()).y, panMode.y - 120 / panMode.scale)
  await click('.drawai-zoom-value')
  await click('.drawai-zoom-menu [title="缩放"]')
  await wheel({ deltaY: 8 })
  assert.ok((await view()).w > panMode.w)
  await click('.drawai-zoom-value')
  await key('Escape')
  assert.equal(await evaluate(() => !!document.querySelector('.drawai-zoom-menu')), false)
  await key('1', 8)
  const previous = await view()
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  const touch = (type, points) => send('Input.dispatchTouchEvent', { type,
    touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  await touch('touchStart', [[230, 185], [430, 185]])
  await touch('touchMove', [[200, 200], [500, 200]])
  await touch('touchEnd', [])
  await tick()
  const pinched = await view()
  close(pinched.w / previous.w, 2 / 3, .015)
  close(pinched.x + (350 - canvas.left) / pinched.scale, previous.x + (330 - canvas.left) / previous.scale, 1.5)
  await viewport(380, 620)
  await tick()
  close((await view()).scale, pinched.scale, .01)
  const bar = await box('.drawai-zoom-bar')
  assert.ok(bar.left >= 0 && bar.right < 380)
  assert.equal(await evaluate(() => window.writes), 0, 'camera actions never modify the document')
})
console.log('Canvas navigation: pan, zoom, anchor, shortcuts, minimap, touch, wheel preferences and resize passed.')
