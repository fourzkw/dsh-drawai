import assert from 'node:assert/strict'
import { composeClientBody } from './build.mjs'
import { withCanvas } from './canvas-browser.mjs'

const body = composeClientBody().replace('const setViewOverride = viewState[1]',
  'const setViewOverride = viewState[1]; window.inspectDoc = doc')
const style = 'rounded=1;whiteSpace=wrap;arcSize=24;fontSize=18;fillColor=#ecf5ff;strokeColor=#8bbaff;fontColor=#203963;'
const nodes = [
  { id: 'a', label: '需求评审', x: 0, y: 100, w: 160, h: 72, style },
  { id: 'b', label: '上线验证', x: 650, y: 100, w: 160, h: 72, style: style.replace('#ecf5ff', '#ecfaf8').replace('#8bbaff', '#6dc4b9') },
]
const edge = { id: 'e1', from: 'a', to: 'b', label: '设计确认',
  style: 'edgeStyle=none;endArrow=classic;lineHeight=1.5;paragraphSpacing=6;fontSize=20;fontColor=#304660;letterSpacing=1;' }
await withCanvas({ nodes, edges: [edge] }, async ({ evaluate, click, key, waitFor, box, insert, tick, shot, mouse }) => {
  const state = () => evaluate(() => window.inspectDoc.edges[0])
  const editor = '.drawai-rich-edit'
  const text = 'text[data-edge-label=e1]'
  const active = () => evaluate(() => document.activeElement?.matches('.drawai-rich-edit'))
  const label = await box(text)
  await click({ x: label.left + 9, y: label.y }, 2)
  assert.ok(await active(), 'double click an edge label opens an inline editor')
  assert.equal(await evaluate(() => document.querySelectorAll('text[data-edge-label=e1],.drawai-handle').length), 0)
  assert.equal(await evaluate(() => getComputedStyle(document.activeElement).letterSpacing), '1px')
  await key('a', 2)
  await insert('评审通过')
  await key('Enter')
  await insert('Design review')
  await key('a', 2)
  await key('b', 2)
  const draft = await box(editor)
  assert.ok(Math.abs(draft.h - 66) < 1, 'two lines and paragraph spacing')
  assert.ok(Math.abs(draft.x - label.x) < 1)
  assert.equal((await state()).label, edge.label)
  await shot('edge-text-edit')
  await key('Enter', 2)
  const committed = await state()
  assert.equal(committed.label, '评审通过\nDesign review')
  assert.match(committed.labelHtml, /<b>|font-weight:\s*(bold|700)/)
  await waitFor(() => window.saved.edges[0].label.includes('Design review'))
  const lines = await evaluate(() => [...document.querySelectorAll('text[data-edge-label=e1]')].map(el => {
    const box = el.getBoundingClientRect()
    return { text: el.textContent, x: box.left + box.width/2, y: box.top + box.height/2, weight: getComputedStyle(el.querySelector('tspan')).fontWeight }
  }))
  assert.deepEqual(lines.map(l => l.text), ['评审通过', 'Design review'])
  assert.ok(lines.every(l => l.weight === '700' && Math.abs(l.x - draft.x) < 2), JSON.stringify(lines))
  assert.ok(Math.abs(lines[1].y - lines[0].y - 36) < 1)
  await key('F2')
  assert.ok(await active())
  await key('a', 2)
  await click('summary[aria-label="字号"]')
  await click('[aria-label="字号面板"] [aria-label="字号：24"]')
  assert.ok(await active())
  await key('Escape')
  assert.deepEqual(await state(), committed, 'escape discards inline formatting')
  await key('Enter')
  assert.ok(await active())
  assert.equal(await evaluate(() => getSelection().toString()), committed.label)
  await insert('再次确认')
  await key('Escape')
  assert.deepEqual(await state(), committed)
  await key('z', 2)
  assert.equal((await state()).label, edge.label, 'one undo restores label and formatting')
  await key('y', 2)
  assert.deepEqual(await state(), committed)
  await click({ x: 240, y: 190 })
  await shot('edge-text')
  await click(text)
  await key('i', 2)
  assert.match((await state()).style, /fontStyle=2;/)
  await key('z', 2)
  await key('v')
  const hit = await box(text)
  await mouse('mousePressed', hit)
  await mouse('mouseMoved', { x: hit.x + 37, y: hit.y + 60 })
  await tick()
  await mouse('mouseReleased', { x: hit.x + 37, y: hit.y + 60 })
  await tick()
  assert.ok((await box(text)).y > hit.y + 25, 'styled labels are draggable')
}, { body })
console.log('Edge text: inline typing, marks, letter/line spacing, re-open, resize, cancel, undo and drag passed.')
