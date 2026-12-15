import assert from 'node:assert/strict'
import { composeClientBody } from './build.mjs'
import { withCanvas } from './canvas-browser.mjs'
import { buildMxfile, parseMxfile } from '../src/mxfile.js'

const body = composeClientBody().replace('const setViewOverride = viewState[1]',
  'const setViewOverride = viewState[1]; window.inspectCanvas = { doc, selectedIds }')
const style = 'rounded=1;whiteSpace=wrap;fillColor=#eef5ff;strokeColor=#719cea;fontColor=#183456;fontSize=18;'
const nodes = [
  { id: 'a', x: 80, y: 120, w: 182, h: 80, label: '方案评审', style },
  { id: 'b', x: 592, y: 120, w: 182, h: 80, label: '进入开发', style: style.replace('#eef5ff', '#e9faf2') },
  { id: 'c', x: 592, y: 356, w: 182, h: 80, label: '补充设计', style: style.replace('#eef5ff', '#fff3e6') },
]
const edge = { id: 'e1', from: 'a', to: 'b', label: '评审结果',
  style: 'edgeStyle=orthogonalEdgeStyle;rounded=1;drawaiRoutingMode=manual;fontSize=16;strokeColor=#627ca7;endArrow=classic;exitX=1;exitY=0.5;entryX=0;entryY=0.5;' }
const sample = { nodes, edges: [edge], drawOrder: ['e1', 'a', 'b', 'c'] }
const node = id => 'g[data-node-id="' + id + '"]'
const start = '[data-endpoint="from"]'
const end = '[data-endpoint="to"]'
const near = (x, y, tolerance = 1.1) => assert.ok(Math.abs(x-y) < tolerance, x + ' vs ' + y)

await withCanvas(sample, async ({ send, evaluate, tick, box, key, click, mouse, drag, shot }) => {
  const state = () => evaluate(() => window.inspectCanvas.doc)
  const current = async () => (await state()).edges[0]
  const has = selector => evaluate(sel => !!document.querySelector(sel), selector)
  const move = async (at, modifiers = 0) => { await mouse('mouseMoved', at, {button: 'none', modifiers}); await tick() }
  const path = () => evaluate(() => document.querySelector('[data-cell-id="e1"] .drawai-edge-hit').getAttribute('d'))
  const press = async pos => { await mouse('mousePressed',pos); await tick() }
  const release = async (pos, modifiers = 0) => { await mouse('mouseReleased',pos,{modifiers}); await tick() }
  const a = await box(node('a')), b = await box(node('b')), c = await box(node('c'))
  const before = await current()
  const line = { x: a.right + 52, y: a.y }
  await move(line)
  assert.ok(await has(start) && await has(end), 'hover shows both handles before selecting')
  near((await box(end)).w, 26)
  const to = await box(end)
  near(to.x, b.left)
  await move({x: to.x + 10, y: to.y})
  const under = await evaluate(p => document.elementFromPoint(p.x+10,p.y).closest('[data-endpoint]')?.dataset.endpoint, to)
  assert.equal(under, 'to', 'a grip remains hittable ten pixels inside a node painted above the edge')
  await shot('edge-hover')
  await press({x:to.x+10, y:to.y})
  await move({x:to.x+11, y:to.y+1})
  await release({x:to.x+11, y:to.y+1})
  assert.deepEqual(await current(), before, 'a click cannot detach an endpoint')
  assert.deepEqual(await evaluate(() => window.inspectCanvas.selectedIds), ['e1'])
  assert.equal(await evaluate(() => window.writes), 0)
  const grip = await box('[data-edge-segment="0"]')
  const label = await box('text[data-edge-label="e1"]')
  assert.ok(grip.right < label.left || grip.left > label.right, 'segment grip leaves the label readable')
  await shot('edge-grips')
  const top = { x: c.x, y: c.top - 10 }
  await press(await box(end))
  for (const at of [{ x: c.left + 3, y: c.y }, { x: c.right - 3, y: c.y },
    { x: c.x, y: c.bottom - 3 }, { x: c.x, y: c.top + 3 }]) {
    await move(at)
    const hint = await box('.drawai-endpoint-hint[data-attached="true"]')
    assert.ok(hint.bottom < c.top || hint.top > c.bottom || hint.right < c.left || hint.left > c.right,
      'the hint stays outside the connected shape')
  }
  await move(top)
  assert.ok(await has(node('c') + ' .drawai-anchor-on'))
  assert.ok(await has('.drawai-endpoint-hint[data-attached="true"]'))
  assert.ok(!(await has('.drawai-selection-toolbar')), 'no floating toolbar in the drop path')
  assert.equal((await current()).to, 'b', 'preview never mutates the document')
  const proposed = await path()
  near((await box(end)).y, c.top)
  near((await box(end)).x, (await box('.drawai-anchor-on')).x) // Anchors follow the half-grid, including imported boxes.
  await shot('edge-reconnect')
  await release(top)
  assert.equal((await current()).to, 'c')
  assert.match((await current()).style, /entryY=0;/)
  assert.equal(await path(), proposed, 'pointer up keeps the previewed route')
  assert.ok(!(await has('.drawai-endpoint-hint')))
  await key('z',2)
  assert.deepEqual(await current(), before, 'one undo restores the previous path')
  await key('y',2)
  assert.equal((await current()).to, 'c')
  await key('z',2)
  await click(line)
  await press(await box(start))
  await move(top)
  await key('Escape')
  await release(top)
  assert.deepEqual(await current(), before)
  assert.ok(!(await has('.drawai-endpoint-hint')), 'Esc cancels the live route')
  const blank = { x:a.x+73, y:c.y+39 }
  await drag(await box(start),blank)
  const loose = await current()
  assert.equal(loose.from,undefined)
  assert.ok(loose.sourcePoint)
  assert.equal(loose.to,'b')
  assert.doesNotMatch(loose.style,/exit[XY]=/)
  await click(await box(start))
  assert.deepEqual(await current(), loose, 'a free endpoint click never inherits a prior preview')
  await drag(await box(start), {x:c.left-9, y:c.y})
  const bound = await current()
  assert.equal(bound.from, 'c')
  assert.equal(bound.sourcePoint, undefined, 'reattachment clears stale free coordinates')
  assert.match(bound.style, /exitX=0;/)
  const round = parseMxfile(buildMxfile(await state()).text).doc.edges[0]
  assert.equal(round.from, 'c')
  assert.equal(round.to, 'b')
  assert.equal(round.sourcePoint, undefined)
  await key('z',2)
  await key('z',2)
  await click(line)
  await press(await box(end))
  const beside = { x: c.left-8, y: c.y+6 }
  await move(beside)
  const alt = async type => {
    await send('Input.dispatchKeyEvent',{type,key:'Alt',code:'AltLeft',windowsVirtualKeyCode:18,modifiers:type==='keyDown'?1:0})
    await tick()
  }
  await alt('keyDown')
  assert.ok(!(await has('.drawai-hot-ring')), 'Alt detaches without requiring another pointer move')
  near((await box(end)).x, beside.x)
  await alt('keyUp')
  assert.ok(await has('.drawai-hot-ring'))
  await alt('keyDown')
  await shot('edge-detach')
  await release(beside,1)
  await alt('keyUp')
  assert.equal((await current()).to, undefined)
  assert.ok((await current()).targetPoint)
  near((await box(end)).x, beside.x)
  near((await box(end)).y, beside.y)
  await key('z',2)
  await click(line)
  const pos = await box(end)
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:pos.x,y:pos.y,deltaX:0,deltaY:-255,modifiers:2})
  await tick(); await tick()
  near((await box(end)).w,26)
  const zoomTarget = await box(node('b'))
  const nearTop = { x:zoomTarget.x, y:zoomTarget.top-14 }
  const farTop = { x:zoomTarget.x, y:zoomTarget.top-25 }
  await press(await box(end))
  await move(nearTop)
  assert.ok(await has('.drawai-anchor-on'))
  await move(farTop)
  assert.ok(!(await has('.drawai-anchor-on')), 'snap radius stays constant in screen pixels')
  await move(nearTop)
  await release(nearTop)
  assert.match((await current()).style, /entryY=0;/)
  assert.equal((await current()).to, 'b', 'change sides on the same node')
  const frame = await box('.drawai-canvas')
  await drag({ x: 250, y: 240 }, { x: 250 + frame.right - zoomTarget.right - 64, y: 240 }, { button: 'middle' })
  const shifted = await box(node('b'))
  near(frame.right - shifted.right, 64, 2)
  await press(await box(end))
  await move({ x: shifted.right - 5, y: shifted.y })
  const hint = await box('.drawai-endpoint-hint[data-attached="true"]')
  assert.ok(hint.right < frame.right && hint.left > frame.left, 'the hint remains inside the viewport')
  assert.ok(hint.bottom < shifted.top || hint.top > shifted.bottom, 'when space runs out on the right, the hint moves above or below')
  await key('Escape')
  await release({ x: shifted.right - 5, y: shifted.y })
}, { body })

// Automatic routes must preview the same path as a committed edit and survive a file round trip.
await withCanvas({
  nodes, edges: [{ ...edge, style: edge.style.replace('Mode=manual', 'Mode=auto') }],
}, async ({ box, click, mouse, tick, evaluate }) => {
  const path = () => evaluate(() => document.querySelector('.drawai-edge-hit').getAttribute('d'))
  const a = await box(node('a')), c = await box(node('c'))
  await click({ x: a.right + 47, y: a.y })
  await mouse('mousePressed', await box(end))
  const p = { x: c.x, y: c.top - 8 }
  await mouse('mouseMoved', p)
  await tick()
  const preview = await path()
  await mouse('mouseReleased', p)
  await tick()
  assert.equal(await path(), preview)
  const doc = await evaluate(() => window.inspectCanvas.doc)
  const saved = parseMxfile(buildMxfile(doc).text).doc.edges[0]
  assert.equal(saved.to, 'c')
  assert.match(saved.style, /drawaiRoutingMode=auto;/)
  assert.match(saved.style, /entryY=0;/)
}, { body })

// Two candidate shapes are only 10px apart. Neither their array order nor a locked layer wins over the cursor.
await withCanvas({
  layers: [{ id: '1', visible: true }, { id: 'locked', locked: true, visible: true }],
  nodes: [...nodes, { ...nodes[2], id: 'other', x: 784 }, { ...nodes[2], id: 'locked-node', x: 320, layer: 'locked' }],
  edges: [edge, { id: 'locked-edge', layer: 'locked', sourcePoint: { x: 75, y: 280 },
    targetPoint: { x: 295, y: 280 }, style: 'edgeStyle=none;' }],
}, async ({ box, click, mouse, tick, key, evaluate, drag }) => {
  const a = await box(node('a')), c = await box(node('c'))
  const fixed = await box('[data-cell-id="locked-edge"] .drawai-edge-hit')
  await mouse('mouseMoved', fixed, { button: 'none' })
  await tick()
  assert.equal(await evaluate(() => !!document.querySelector('[data-endpoint]')), false)
  for (const x of [c.right - 2, c.right + 3]) {
    await click({ x: a.right + 45, y: a.y })
    await drag(await box(end), { x, y: c.y })
    assert.equal(await evaluate(() => window.inspectCanvas.doc.edges[0].to), 'c')
    await key('z', 2)
    await tick()
  }
  await click({ x: a.right + 45, y: a.y })
  const locked = await box(node('locked-node'))
  await drag(await box(end), { x: locked.x, y: locked.top - 4 })
  const free = await evaluate(() => window.inspectCanvas.doc.edges[0])
  assert.equal(free.to, undefined)
  assert.ok(free.targetPoint)
}, { body })

// Short line, no node at either end. The two handles remain independently usable.
await withCanvas({ nodes: [], edges: [
  { id: 'tiny', style: 'edgeStyle=none;endArrow=classic;', sourcePoint: {x:100, y:140}, targetPoint: {x:110, y:140} }
] }, async ({ box, drag, click, evaluate, tick, key, mouse }) => {
  const path = await box('.drawai-edge-hit')
  await click(path)
  const a = await box(start), b = await box(end)
  assert.ok(b.x-a.x >= 26, 'hit regions do not fully overlap')
  await drag(a,{x:a.x-72, y:a.y-60})
  const first = await evaluate(() => window.inspectCanvas.doc.edges[0])
  assert.equal(first.targetPoint.x,110)
  assert.ok(first.sourcePoint.x < 60)
  await drag(await box(end),{x:b.x+102, y:b.y+64})
  const second = await evaluate(() => window.inspectCanvas.doc.edges[0])
  assert.deepEqual(first.sourcePoint,second.sourcePoint)
  assert.ok(second.targetPoint.x > 180)
  await key('z',2)
  await tick()
  assert.deepEqual(await evaluate(() => window.inspectCanvas.doc.edges[0]),first)
}, { body })

// Preserve custom fractions on the fixed end of a straight line.
await withCanvas({ nodes, edges: [{ ...edge, style: 'edgeStyle=none;exitX=1;exitY=0.25;entryX=0;entryY=0.5;' }] },
  async ({ box, click, mouse, tick, evaluate, drag }) => {
    const a = await box(node('a')), b = await box(node('b')), c = await box(node('c'))
    const line = { x: a.right + 45, y: a.top + 23 }
    await mouse('mouseMoved',line,{button:'none'})
    await tick()
    const tip = await box(end)
    await drag({x:tip.x+8,y:tip.y},{x:c.left-4,y:c.y})
    const moved = await evaluate(() => window.inspectCanvas.doc.edges[0])
    assert.match(moved.style,/exitY=0.25;/)
    assert.equal(moved.to,'c', 'drag a hovered grip directly without a selection click')
    near((await box(start)).y,a.top+a.h/4)
    await click({x:b.x,y:b.y})
  }, { body })
console.log('Canvas endpoints: hover, target size, layers, nearest target, automatic routing, click, pin, free end, cancel, Alt, zoom, XML and history passed.')
