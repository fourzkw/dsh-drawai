import assert from 'node:assert/strict'
import { composeClientBody } from './build.mjs'
import { withCanvas } from './canvas-browser.mjs'

const body = composeClientBody().replace('  function canvasSelectionSnapshot(nodes, edges) {',
  '  window.pickForWorkbench = importWorkbenchCanvasNodes\n  function canvasSelectionSnapshot(nodes, edges) {')
const nodes = [
  { id: 'left', label: '开场', x: 0, y: 100, w: 120, h: 75, style: 'rounded=1;fillColor=#eeeeff;' },
  { id: 'right', label: '片尾', x: 310, y: 100, w: 130, h: 75, style: 'rounded=1;fillColor=#eeffee;' },
  { id: 'locked', label: '锁定', x: 100, y: 300, w: 120, h: 75, style: '', layer: '2' },
]
const edges = [{ id: 'line', from: 'left', to: 'right', label: '过场', style: 'endArrow=classic;' }]
const layers = [{ id: '1', name: '画布', visible: true }, { id: '2', name: '底稿', locked: true, visible: true }]

await withCanvas({ nodes, edges, layers }, async ({ box, click, mouse, tick, evaluate, waitFor }) => {
  await evaluate(() => {
    const original = window.fetch
    window.imports = []
    window.fetch = async (url, options) => {
      const payload = JSON.parse(options.body)
      if (payload.action !== 'workbench-import') return original(url, options)
      window.imports.push(payload)
      return { ok: true, json: async () => ({ ok: true, sources: payload.items, cues: [] }) }
    }
  })
  await click('g[data-node-id="left"]')
  const right = await box('g[data-node-id="right"]')
  await mouse('mousePressed', right, { modifiers: 8 })
  await mouse('mouseReleased', right, { modifiers: 8 })
  await tick()
  await click('button[aria-label="加入剪辑素材"]')
  await waitFor(() => window.imports.length === 1)
  const [combined] = await evaluate(() => window.imports)
  assert.equal(combined.page, 1)
  assert.equal(combined.projectId, 'test-canvas')
  assert.equal(combined.revision, 'initial')
  assert.equal(combined.items.length, 1)
  assert.deepEqual(combined.items[0].nodeIds, ['left', 'right'])
  assert.match(combined.items[0].snapshot, /过场/)
  assert.doesNotMatch(combined.items[0].snapshot, /锁定/)
  const added = await evaluate(() => window.pickForWorkbench(['right', 'left', 'left'], 27))
  assert.equal(added.ok, true, added.message)
  const separate = await evaluate(() => window.imports[1])
  assert.equal(separate.page, 1)
  assert.equal(separate.projectId, 'test-canvas')
  assert.equal(separate.revision, 'initial')
  assert.equal(separate.atFrame, 27)
  assert.deepEqual(separate.items.map((item) => item.sourceNodeId), ['left', 'right'])
  assert.ok(separate.items.every((item) => item.type === 'static' && !item.snapshot.includes('过场')))
  const locked = await evaluate(() => window.pickForWorkbench(['locked']))
  assert.equal(locked.ok, false)
  assert.match(locked.message, /锁定/)
  assert.equal(await evaluate(() => window.imports.length), 2, '锁定节点不会提交导入请求')
  assert.equal(await evaluate(() => window.writes), 0, '导入原有素材不改写画布')
}, { body, host: { pageIndex: 1, pageCount: 2, pageNames: ['首页', '次页'], projectId: 'test-canvas' } })
console.log('PASS 第二页画布合并选区与工作台逐项导入，校验页码、版本、项目、连线、播放头与锁定图层')
