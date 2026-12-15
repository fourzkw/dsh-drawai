import assert from 'node:assert/strict'
import { withCanvas } from './canvas-browser.mjs'
import { composeClientBody } from './build.mjs'

// Detect a full-scene render on hover, even if no document write made it to the host.
const body = composeClientBody()
  .replace('const setViewOverride = viewState[1]', 'const setViewOverride = viewState[1];window.live = doc')
  .replace('function renderDiagram(doc, mode, uid, svgRef, ui, view) {',
    '$& window.drawCount = (window.drawCount || 0) + 1;')
const style = 'rounded=1;whiteSpace=wrap;fillColor=#edf4ff;strokeColor=#699ae8;fontColor=#233c68;fontSize=17;'
const nodes = [
  { id: 'a', x: 100, y: 150, w: 130, h: 60, label: '收集反馈', style },
  { id: 'b', x: 360, y: 150, w: 130, h: 60, label: '确定方案', style },
  { id: 'c', x: 620, y: 150, w: 130, h: 60, label: '评审与排期', style },
]
const edges = ['a', 'b'].map((from, i) => ({ id: 'e'+i, from, to: i ? 'c' : 'b',
  style: 'edgeStyle=orthogonalEdgeStyle;rounded=1;strokeColor=#7085a6;endArrow=classic;' }))
const ghost = '.drawai-placement-preview'
const shape = ghost + ' .drawai-placement-shape'
const node = id => 'g[data-node-id="' + id + '"]'
const near = (a,b) => assert.ok(Math.abs(a - b) < 1.1, a + ' vs ' + b)
const sameRect = (a,b) => { for (const k of ['left','top','w','h']) near(a[k], b[k]) }

await withCanvas({ nodes, edges }, async ({ evaluate, mouse, tick, key, click, box, shot, send }) => {
  const state = () => evaluate(() => window.live)
  const has = selector => evaluate(s => !!document.querySelector(s), selector)
  const move = async (p, modifiers = 0) => { await mouse('mouseMoved', p, { button: 'none', modifiers }); await tick() }
  const start = { x: 245, y: 157 }
  await click(start)
  await move(start)
  await key('r')
  assert.ok(await has(ghost), 'tool opens at the last cursor position without requiring a second movement')
  const base = await box(node('b'))
  const before = await evaluate(() => window.drawCount)
  for (let i = 0; i < 12; i++) await mouse('mouseMoved', { x: 260 + i * 20, y: 205 }, { button: 'none' })
  await tick()
  assert.equal(await evaluate(() => window.drawCount), before, 'preview does not re-render the diagram')
  const aim = { x: base.x + 4, y: base.y + 162 }
  await move(aim)
  const shown = await box(shape)
  near(shown.x, base.x)
  assert.equal(await evaluate(() => document.querySelector('.drawai-size-badge').textContent), '130 × 60')
  assert.ok(await has(ghost + ' line'))
  assert.equal(await evaluate(({x,y}) => !!document.elementFromPoint(x,y).closest('.drawai-placement-preview'), aim), false)
  await shot('node-placement')
  await move(aim, 1)
  near((await box(shape)).x, aim.x)
  near((await box(shape)).y, aim.y)
  assert.ok(!(await has(ghost + ' line')))
  await move(aim)
  await move(await box('.drawai-zoom-value'))
  assert.ok(!(await has(ghost)), 'overlay clears above canvas controls')
  await move(aim)
  await key('Escape')
  assert.ok(!(await has(ghost)))
  assert.equal((await state()).nodes.length, 3)
  assert.equal(await evaluate(() => window.writes), 0)
  await key('r')
  await click(aim)
  assert.ok(!(await has(ghost)))
  const placed = (await state()).nodes.at(-1)
  sameRect(shown, await box(node(placed.id)+' > rect:first-child'))
  await key('z',2)
  assert.equal((await state()).nodes.length, 3)
  await key('o')
  await move(start)
  await mouse('mousePressed', start)
  const end = { x: start.x + 168, y: start.y + 87 }
  await mouse('mouseMoved', end)
  await tick()
  assert.ok(await has(shape + ' ellipse'))
  assert.equal(await evaluate(() => document.querySelector('.drawai-size-badge').textContent), '168 × 87')
  await key('Escape')
  await mouse('mouseReleased', end)
  await tick()
  assert.ok(!(await has(ghost)))
  assert.equal((await state()).nodes.length, 3, 'aborted draw does not fall back to a click')
  await key('t')
  await move(start)
  assert.ok(await has('[data-preview-shape="text"]'))
  await key('v')
  assert.ok(!(await has(ghost)))
  await click('.drawai-rail [aria-label="图形"]')
  await click('.drawai-rail-panel [title="判定"]')
  await move(aim)
  assert.ok(await has('[data-preview-shape="diamond"]'))
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: aim.x, y: aim.y, deltaX: 0, deltaY: -120, modifiers: 2 })
  await tick(); await tick()
  const afterZoom = await box(shape)
  assert.ok(afterZoom.w > shown.w + 10)
  assert.ok(Math.abs(afterZoom.x - aim.x) < 9)
  await click(aim)
  const diamond = (await state()).nodes.at(-1)
  sameRect(afterZoom, await box(node(diamond.id) + ' > :first-child'))
  await key('z',2)
  await key('0',2)
  await click(node('a'))
  const plus = '[data-direction="e"] .drawai-link'
  await move(await box(plus))
  const neighbor = await box(shape)
  assert.ok(neighbor.top > base.bottom || neighbor.bottom < base.top, 'preview avoids the occupied position')
  assert.ok(await has(ghost + ' > path'))
  await shot('node-neighbor')
  await click(plus)
  assert.ok(!(await has(ghost)))
  sameRect(neighbor, await box('g.drawai-node:last-child > :first-child'))
  await key('Escape')
  assert.equal((await state()).nodes.length, 3)
  await click('.drawai-rail [aria-label="表格"]')
  await move(aim)
  assert.ok(await has('[data-preview-shape="table"]'))
  await key('Escape')
}, {body})

await withCanvas({nodes: [
  { id: 'group', x: 80, y: 40, w: 580, h: 310, label: '本周计划', style: 'container=1;fillColor=#f1f6ff;' },
]}, async ({ box, click, key, mouse, tick, evaluate }) => {
  const at = await box(node('group'))
  await click({x: 100, y: 120})
  await key('r')
  await mouse('mouseMoved', at, {button: 'none'})
  await tick()
  const proposed = await box(shape)
  await click(at)
  const added = await evaluate(() => window.live.nodes.at(-1))
  assert.equal(added.parent, 'group', 'placements inside sections go to the section')
  sameRect(proposed, await box(node(added.id)+' > :first-child'))
}, { body })
console.log('Canvas placement: hover, isolated rendering, snap, Alt, zoom, shapes, cancel, neighbor, table and sections passed.')
