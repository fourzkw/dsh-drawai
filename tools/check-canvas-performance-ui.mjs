// Count work inside real CanvasView commits instead of asserting hardware-dependent
// elapsed times. The optional timing report is useful when trying new scene changes.
import assert from 'node:assert/strict'
import { withCanvas } from './canvas-browser.mjs'
import { composeClientBody } from './build.mjs'
import { parseStyle, styleGet, stylePatch } from '../src/style-kernel.js'

const style = 'fontSize=16;rounded=1;whiteSpace=wrap;strokeColor=#7293d9;fillColor=#eaf3ff;'
assert.equal(styleGet(style, 'fontSize'), '16')
parseStyle(style).fontSize = '12'
assert.equal(styleGet(style, 'fontSize'), '16', 'mutable parse results stay isolated')
assert.equal(styleGet(stylePatch(style, { fontSize: '32' }), 'fontSize'), '32')
const nodes = [], edges = []
const line = 'edgeStyle=orthogonalEdgeStyle;rounded=1;drawaiRoutingMode=manual;'
for (let i = 0; i < 1000; i++) {
  nodes.push({ id: 'n' + i, label: '流程节点 ' + i, x: i % 10 * 190, y: Math.floor(i / 10) * 125, w: 130, h: 60, style })
  if (i % 10) edges.push({ id: 'e' + i, from: 'n' + (i - 1), to: 'n' + i, style: line })
}
nodes[997].style = stylePatch(style, { fontSize: '28' })
nodes.push({ id: 'far', label: '屏幕外起点，超长标签仍然可见'.repeat(4), x: -430, y: 178, w: 50, h: 32, style: 'text;whiteSpace=nowrap;align=left;' })
nodes.push({ id: 'hidden', x: 100, y: 50, w: 50, h: 20, label: '不可见', layer: '2', style })
edges.push({ id: 'crossing', sourcePoint: { x: -500, y: 330 }, targetPoint: { x: 4400, y: 330 }, style: 'edgeStyle=none;' })
const doc = { nodes, edges, drawOrder: ['n22', 'n23', 'e23'], layers: [
  { id: '1', name: '主图', visible: true }, { id: '2', name: '隐藏', visible: false },
] }
let body = composeClientBody()
const counters = ['applyLocal', 'updateDocumentRoutes', 'buildGeometry', 'contentBounds', 'commitDoc', 'routeEdgeStyled', 'previewMovement']
for (const name of counters) {
  const start = body.indexOf('function ' + name + '(')
  assert.notEqual(start, -1, name)
  const at = body.indexOf('{', start) + 1
  body = body.slice(0, at) + ' if(window.work) window.work.' + name + ' = (window.work.' + name + '||0) + 1;\n' + body.slice(at)
}
body = body.replace('const setViewOverride = viewState[1]', `const setViewOverride = viewState[1]
window.inspectCanvas = { view: setViewOverride, selectedIds, doc, exportSvg: () => buildExportSvg({format:'svg',range:'all',scale:1}) }
`)
await withCanvas(doc, async ({ evaluate, waitFor, box, tick, mouse, key, click, drag, shot }) => {
  const sample = 'g[data-node-id="n22"]'
  const reset = async () => {
    await evaluate(() => {
      const root = document.querySelector('.drawai-canvas')
      window.inspectCanvas.view({ x: -50, y: -45, w: root.clientWidth, h: root.clientHeight })
    })
    await tick()
  }
  const clear = () => evaluate(() => { window.work = {} })
  const work = () => evaluate(() => window.work)
  const pose = () => evaluate(() => window.inspectCanvas.doc.nodes[22].x)
  const camera = () => evaluate(() => document.querySelector('.drawai-canvas>svg').getAttribute('viewBox'))
  const stats = () => evaluate(() => ({
    nodes: document.querySelectorAll('g.drawai-node').length, edges: document.querySelectorAll('g[data-cell-id]').length,
    hasFar: !!document.querySelector('g[data-node-id="far"]'), hasHidden: !!document.querySelector('g[data-node-id="hidden"]'),
    cross: !!document.querySelector('g[data-cell-id="crossing"]'), hasLast: !!document.querySelector('g[data-node-id="n999"]'),
  }))
  await reset()
  const first = await stats()
  assert.ok(first.nodes >= 36 && first.nodes < 100 && first.edges < 100, JSON.stringify(first))
  assert.ok(!first.hasHidden && !first.hasLast && first.hasFar && first.cross, 'cull distant objects but keep overflowing labels and crossing edges')
  const origin = await camera()
  const start = await box(sample)
  await clear()
  const blank = { x: 641, y: 273 }
  const middle = { button: 'middle', buttons: 4 }
  await drag(blank, { x: blank.x + 180, y: blank.y + 95 }, middle)
  assert.notEqual(await camera(), origin)
  await reset()
  const pan = await work()
  for (const k of ['contentBounds','applyLocal','buildGeometry','routeEdgeStyled','commitDoc']) assert.equal(pan[k] || 0, 0, 'pan avoids ' + k)
  await click(sample)
  await clear()
  await mouse('mousePressed', start)
  await mouse('mouseMoved', { x: start.x + 80, y: start.y + 10 })
  await tick()
  assert.equal(await pose(), 380, 'a drag is transient')
  assert.ok((await box(sample + ' .drawai-sel')).x > start.x + 55, 'preview moves immediately')
  assert.equal((await work()).applyLocal || 0, 0, 'no writes before release')
  await key('Escape')
  await mouse('mouseReleased', { x: start.x + 80, y: start.y + 10 })
  await tick()
  assert.equal(await pose(), 380)
  assert.equal(await camera(), origin)
  assert.equal((await work()).commitDoc || 0, 0, 'cancel keeps history clean')
  await clear()
  // Many events inside a single frame, then release without a final frame.
  await evaluate(() => {
    const c = document.querySelector('.drawai-canvas')
    const n = c.querySelector('g[data-node-id="n22"]')
    const r = n.querySelector('.drawai-sel').getBoundingClientRect()
    const send = (to, type, dx) => to.dispatchEvent(new PointerEvent(type, { pointerId: 11, pointerType: 'mouse',
      isPrimary: true, bubbles: true, cancelable: true, clientX: r.x + r.width / 2 + dx, clientY: r.y + r.height / 2, button: 0, buttons: type === 'pointerup' ? 0 : 1 }))
    send(n, 'pointerdown', 0)
    for (let i = 1; i <= 60; i++) send(c, 'pointermove', i)
    send(c, 'pointerup', 60)
  })
  await tick()
  assert.equal(await pose(), 440, 'release flushes the final sample')
  assert.equal(await camera(), origin)
  const dropped = await work()
  assert.equal(dropped.applyLocal, 1)
  assert.equal(dropped.commitDoc, 1)
  assert.equal(dropped.updateDocumentRoutes, 1)
  assert.ok(dropped.routeEdgeStyled <= 4, 'only the moved endpoints need new routes ' + JSON.stringify(dropped))
  assert.equal(dropped.buildGeometry, 1, 'share the committed geometry between routing and paint')
  assert.ok(dropped.previewMovement <= 2, JSON.stringify(dropped))
  await waitFor(() => window.saved.nodes[22].x === 440)
  assert.equal(await evaluate(() => window.saved.layers.length), 2)
  assert.equal(await evaluate(() => window.saved.drawOrder[0]), 'n22')
  await key('z', 2)
  assert.equal(await pose(), 380, 'one undo restores everything')
  await key('y', 2)
  assert.equal(await pose(), 440)
  await shot('large-canvas')
  const detail = () => evaluate(() => {
    const canvas = document.querySelector('.drawai-canvas > svg')
    const visible = selector => getComputedStyle(canvas.querySelector(selector)).display !== 'none'
    return { text: visible('g[data-node-id=n22] text'), hint: visible('g[data-node-id=n22] .drawai-line-hint'),
      step: Number(canvas.querySelector('pattern').getAttribute('width')) }
  })
  assert.deepEqual(await detail(), { text: true, hint: false, step: 10 })
  await evaluate(() => window.inspectCanvas.view(null))
  await tick()
  const overview = await detail()
  assert.ok(!overview.text && overview.hint && overview.step >= 80, JSON.stringify(overview))
  assert.ok(await evaluate(() => getComputedStyle(document.querySelector('g[data-node-id=n997] text')).display !== 'none'), 'larger typography stays legible')
  await shot('canvas-overview')
  const all = await evaluate(() => {
    const result = window.inspectCanvas.exportSvg()
    const xml = new XMLSerializer().serializeToString(result.node)
    return [xml.includes('data-node-id="n999"'), xml.includes('data-node-id="hidden"'), xml.includes('流程节点 999'), xml.includes('drawai-line-hint')]
  })
  assert.ok(all[0] && !all[1] && all[2] && !all[3], 'viewport culling never crops exports ' + JSON.stringify(all))
  await evaluate(() => window.inspectCanvas.view({ x: 900, y: 11900, w: 1139, h: 731 }))
  await tick()
  assert.equal((await stats()).hasLast, true)
  await reset()
  assert.deepEqual(await detail(), { text: true, hint: false, step: 10 }, 'real text returns on zoom in')
  await click('g[data-node-id="n44"]', 2)
  assert.equal(await evaluate(() => document.querySelector('.drawai-rich-edit')?.textContent), '流程节点 44', 'restored cells dispatch to current handlers')
  await key('Escape')
  await click(sample)
  await key('a', 2)
  const selected = await stats()
  assert.ok(selected.nodes < 100 && selected.edges < 100 && selected.hasFar && selected.cross, 'selection does not disable viewport culling')
  assert.ok((await evaluate(() => window.inspectCanvas.selectedIds.length)) > 1800)
  const begin = await box(sample + ' .drawai-sel')
  const end = { x: begin.x + 80, y: begin.y + 50 }
  const lastX = () => evaluate(() => window.inspectCanvas.doc.nodes[999].x)
  const firstX = await lastX()
  await clear()
  await mouse('mousePressed', begin)
  await mouse('mouseMoved', end)
  await tick()
  const groupPreview = await stats()
  assert.match(await evaluate(() => document.querySelector('.drawai-cells')?.getAttribute('transform') || ''), /^translate\(80 50\)/)
  assert.equal((await work()).buildGeometry || 0, 0, 'translate the cell layer, never rebuild geometry for whole-page drags')
  assert.ok(groupPreview.nodes < 100 && groupPreview.cross && groupPreview.hasFar)
  assert.ok(((await work()).routeEdgeStyled || 0) < 5, 'internal group routes use translated points')
  assert.equal(await lastX(), firstX, 'preview is not committed')
  await mouse('mouseReleased', end)
  await tick()
  assert.equal(await lastX(), firstX + 80, 'the last node moved too')
  assert.equal(await evaluate(() => document.querySelector('.drawai-cells').hasAttribute('transform')), false)
  assert.equal(await evaluate(() => window.inspectCanvas.doc.nodes.find(n => n.id === 'hidden').x), 100)
  assert.equal(await evaluate(() => window.inspectCanvas.doc.edges.find(e => e.id === 'crossing').sourcePoint.x), -420)
  assert.equal((await work()).commitDoc, 1)
  await key('z', 2)
  assert.equal(await lastX(), firstX, 'undo restores the complete selection')
  console.log('Visible subset:', first, 'Pan:', pan, 'One drag:', dropped)
}, { body })
console.log('Canvas performance: culling, route reuse, capture, batching, cancellation, undo, metadata and complete exports passed.')
