import assert from 'node:assert/strict'
import { estimatedLayoutCheck } from '../src/svg-export.js'
import { composeClientBody } from './build.mjs'
import { withCanvas } from './canvas-browser.mjs'

const normal = 'rounded=1;fontSize=16;fillColor=#eaf3ff;strokeColor=#6494dd;'
const fixed = 'text;whiteSpace=wrap;fontSize=18;lineHeight=1.4;align=left;verticalAlign=top;spacing=0;drawaiTextFit=fixed;'
const layers = [{ id: '1', name: '主画布' }, { id: '2', name: '只读', locked: true }, { id: '3', visible: false }]
const nodes = [
  { id: 'wrap', label: '客户调研与需求优先级确认', x: 30, y: 40, w: 105, h: 55, style: normal + 'whiteSpace=nowrap;' },
  { id: 'left', label: '排期', x: 440, y: 50, w: 132, h: 76, style: normal },
  { id: 'right', label: '设计', x: 534, y: 78, w: 140, h: 72, style: normal },
  { id: 'fixed', label: '里程碑目标\n完成首轮评审', x: 30, y: 252, w: 218, h: 26, style: fixed },
  { id: 'locked', label: '此图层已锁定，不能直接调整', x: 440, y: 260, w: 140, h: 24, layer: '2', style: fixed },
  { id: 'secret', label: '隐藏文字不会进入检查', x: 440, y: 260, w: 140, h: 8, layer: '3', style: fixed },
]
const doc = { layers, nodes, edges: [] }
const copy = structuredClone(doc)
const estimate = estimatedLayoutCheck(doc)
assert.equal(estimate.measurement, 'estimated')
assert.equal(estimate.checkedNodes, 5)
assert.equal(estimate.issues.filter(i => i.kind === 'text-overflow').length, 3)
assert.equal(estimate.issues.filter(i => i.kind === 'node-overlap').length, 1)
assert.ok(!estimate.issues.some(i => i.ids.includes('secret')))
assert.deepEqual(doc, copy, 'layout check is read-only')
assert.equal(estimatedLayoutCheck({ nodes: [
  { ...nodes[1], id: 'section', x: 10, y: 10, w: 800, h: 400, style: 'container=1;' },
  { ...nodes[1], parent: 'section' }, { ...nodes[2], x: 572, y: 50, parent: 'section' },
] }).issues.length, 0, 'section contains its children and touching borders do not overlap')
assert.equal(estimatedLayoutCheck({ nodes: Array.from({ length: 90 }, (_, i) => ({ ...nodes[1], id: 'n' + i })) }).issues.length, 24)
assert.equal(estimatedLayoutCheck({ nodes: [{ ...nodes[1] }, { ...nodes[1], id: 'over' }] }).issues[0].kind, 'text-overlap')
const body = composeClientBody().replace('const setViewOverride = viewState[1]', 'const setViewOverride = viewState[1];window.testDoc = doc')
await withCanvas(doc, async ({ box, click, key, evaluate, shot, tick, viewport }) => {
  const panel = '.drawai-layout-review'
  const counts = () => evaluate(() => ({
    found: document.querySelectorAll('.drawai-review-row').length,
    canFit: document.querySelectorAll('.drawai-review-fit').length,
  }))
  await click('.drawai-zoom-value')
  await click('.drawai-zoom-menu [title="排版检查"]')
  assert.ok((await box('g[data-node-id="right"]')).right < (await box(panel)).left, 'panel opens beside the drawing')
  await shot('canvas-layout-review')
  assert.deepEqual(await counts(), { found: 4, canFit: 2 })
  assert.equal(await evaluate(() => window.writes), 0)
  await click('[data-issue="node-overlap"] .drawai-review-locate')
  const area = await box(panel)
  const focus = await box('g[data-node-id="right"]')
  assert.ok(focus.right < area.left, 'framed selection clears panel')
  await click('.drawai-review-fit')
  assert.deepEqual(await counts(), { found: 3, canFit: 1 })
  let node = await evaluate(() => window.testDoc.nodes.find(n => n.id === 'wrap'))
  assert.match(node.style, /whiteSpace=wrap/)
  assert.equal(node.label, nodes[0].label)
  await click('.drawai-review-fit')
  assert.deepEqual(await counts(), { found: 2, canFit: 0 })
  node = await evaluate(() => window.testDoc.nodes.find(n => n.id === 'fixed'))
  assert.ok(node.h > 26 && node.w === 218)
  await key('z', 2)
  assert.deepEqual(await counts(), { found: 3, canFit: 1 })
  assert.equal(await evaluate(() => window.testDoc.nodes.find(n => n.id === 'locked').h), 24)
  await viewport(440, 690)
  await tick()
  const mobilePanel = await box(panel)
  assert.ok(mobilePanel.bottom < 690 && mobilePanel.left >= 0 && mobilePanel.right <= 440)
  await key('Escape')
  assert.equal(await evaluate(() => !!document.querySelector('.drawai-layout-review')), false)
}, { body })
console.log('Layout review: estimated and browser checks, visibility, bounded output, focus, locked layers, fitting and undo passed.')
