import assert from 'node:assert/strict'
import { composeClientBody } from './build.mjs'
import { withCanvas } from './canvas-browser.mjs'

const body = composeClientBody().replace('const setViewOverride = viewState[1]',
  'const setViewOverride = viewState[1]; window.inspectDoc = doc')
const node = { id: 'first', label: '设计评审', style: 'text;align=left;fontSize=20;whiteSpace=wrap;', x: 100, y: 50, w: 270, h: 45 }
const html = '<!--StartFragment--><p><strong>里程碑</strong> <span style="font-size:15pt;color:#1268cc;text-decoration-line:underline" onclick="bad()">Review</span></p>\n' +
  '<ol start="2"><li><p>产品验证</p></li><li><em>验收</em></li></ol><div hidden>不显示</div>' +
  '<style>.drawai-canvas {display:none}</style><svg onload="bad()"><text>omit</text></svg><img onerror="bad()"><script>bad()</script><!--EndFragment-->'
const plain = '里程碑 Review\n2. 产品验证\n3. 验收'
await withCanvas({ nodes: [node] }, async ({ key, click, box, tick, evaluate, waitFor, shot }) => {
  const state = () => evaluate(() => window.inspectDoc)
  const paste = async (html, plain, shift = false) => {
    const consumed = await evaluate(({ html, plain, shift }) => {
      const target = document.activeElement
      target.dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, key: 'v', code: 'KeyV', shiftKey: shift, bubbles: true }))
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', plain)
      if (html) clipboardData.setData('text/html', html)
      const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
      target.dispatchEvent(event)
      return event.defaultPrevented
    }, { html, plain, shift })
    assert.equal(consumed, true, 'canvas handles paste')
    await tick()
  }
  const root = await box('.drawai-canvas')
  const blank = { x: root.x - 270, y: root.y + 190 }
  const first = 'g[data-node-id="first"]'
  const editor = () => evaluate(() => document.querySelector('.drawai-rich-edit')?.innerHTML)
  await click(blank)
  await paste(html, plain)
  const created = (await state()).nodes.at(-1)
  assert.equal(created.label, plain)
  assert.match(created.labelHtml, /font-weight: bold/)
  assert.match(created.labelHtml, /font-size: 20px/)
  assert.match(created.labelHtml, /color: rgb\(18, 104, 204\)/)
  assert.match(created.labelHtml, /underline/)
  assert.match(created.labelHtml, /italic/)
  assert.doesNotMatch(created.labelHtml, /onclick|img|onerror|svg|script|omit|不显示|display/)
  await waitFor(() => window.saved.nodes.length === 2)
  assert.equal(await evaluate(() => window.saved.nodes[1].label), plain)
  await shot('canvas-paste')
  await key('z', 2)
  assert.equal((await state()).nodes.length, 1, 'one undo for a pasted text block')
  await paste(html, plain, true)
  assert.equal((await state()).nodes[1].label, plain)
  assert.ok(!(await state()).nodes[1].labelHtml, 'plain paste without formatting on canvas')
  await key('z', 2)
  await click(first)
  await key('Enter')
  await paste(html, plain)
  assert.match(await editor(), /里程碑/)
  assert.doesNotMatch(await editor(), /onclick|onerror|script|svg|omit|不显示/)
  assert.equal((await state()).nodes[0].label, node.label, 'paste edits only the draft')
  await key('z', 2)
  assert.equal(await evaluate(() => document.querySelector('.drawai-rich-edit').textContent), node.label, 'native undo restores the replaced selection')
  await key('a', 2)
  await paste(html, plain)
  await key('Enter', 2)
  const changed = (await state()).nodes[0]
  assert.equal(changed.label, plain)
  assert.match(changed.labelHtml, /font-weight:\s*(bold|700)|<b>/)
  assert.match(changed.labelHtml, /underline/)
  await click(first, 2)
  await key('a', 2)
  assert.equal(await evaluate(() => getSelection().toString().replace(/\u00a0/g, ' ')), plain)
  await key('Escape')
  await key('z', 2)
  assert.equal((await state()).nodes[0].label, node.label)
  await click(first)
  await key('Enter')
  await paste(html, plain, true)
  await key('Enter', 2)
  assert.equal((await state()).nodes[0].label, plain)
  assert.ok(!(await state()).nodes[0].labelHtml, 'plain paste in editor')
  await click(first)
  await key('Enter')
  await paste('', '第一行\r\n第二行')
  await key('Enter', 2)
  assert.equal((await state()).nodes[0].label, '第一行\n第二行')
}, { body })
console.log('Canvas paste: paragraphs, numbers, formatting, sanitation, plain text and editor/canvas undo passed.')
