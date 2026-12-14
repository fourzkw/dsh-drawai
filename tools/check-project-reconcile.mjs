import assert from 'node:assert/strict'
import { compareCanvasChanges } from '../src/project-reconcile.js'

const base = {
  revision: 'r1', layers: [{ id: '1', name: 'Layer' }],
  nodes: [{ id: 'a', label: 'A', x: 10, layer: '1' }, { id: 'b', label: 'B', x: 20, layer: '1' }],
  edges: [], drawOrder: ['a', 'b'], meta: { pinned: true },
}
const draft = structuredClone(base)
draft.nodes[0].x += 10
draft.nodes.push({ id: 'c', x: 30 })
draft.drawOrder = ['b', 'a', 'c']
const remote = structuredClone(base)
remote.revision = 'r2'
remote.nodes[1].label = '拾音'
remote.nodes.push({ id: 'd', x: 40 })
remote.drawOrder.push('d')
let result = compareCanvasChanges(base, draft, remote)
assert.equal(result.pending, 0)
assert.deepEqual(result.errors, [])
assert.equal(result.doc.revision, 'r2')
assert.deepEqual(result.doc.drawOrder, ['b', 'a', 'c', 'd'])
assert.equal(result.doc.nodes[0].x, 20)
assert.equal(result.doc.nodes[1].label, '拾音')
assert.equal(base.nodes[0].x, 10)

remote.nodes[0].x = 90
result = compareCanvasChanges(base, draft, remote)
assert.equal(result.pending, 1)
assert.equal(result.rows.find((r) => !r.side).id, 'nodes/a')
const choices = new Map([['nodes/a', 'local']])
assert.equal(compareCanvasChanges(base, draft, remote, choices).doc.nodes[0].x, 20)
choices.set('nodes/a', 'remote')
assert.equal(compareCanvasChanges(base, draft, remote, choices).doc.nodes[0].x, 90)
remote.layers[0].locked = true
choices.set('nodes/a', 'local')
result = compareCanvasChanges(base, draft, remote, choices)
assert.equal(result.doc.nodes[0].x, 90, '新锁定图层不能被过时草稿覆盖')
assert.equal(result.rows.find((row) => row.id === 'nodes/a').protectedCell, true)
remote.layers[0].locked = false
remote.nodes.splice(0, 1)
draft.edges.push({ id: 'e', source: 'a', target: 'b' })
choices.set('nodes/a', 'remote')
assert.match(compareCanvasChanges(base, draft, remote, choices).errors.join(), /连接的节点已删除/)
choices.set('nodes/a', 'local')
assert.deepEqual(compareCanvasChanges(base, draft, remote, choices).errors, [])
draft.nodes[0].parent = 'b'
remote.nodes[0].parent = 'a'
assert.match(compareCanvasChanges(base, draft, remote, choices).errors.join(), /循环引用/)
const reordered = { ...base, nodes: [{ x: 10, id: 'a', __routePreview: [1, 2], layer: '1', label: 'A' }, base.nodes[1]] }
assert.equal(compareCanvasChanges(base, draft, reordered).pending, 0)
console.log('PASS 画布三方比较，独立改动、冲突选择、锁定图层、悬空连线和分组循环')
