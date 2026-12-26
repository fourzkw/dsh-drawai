// Exercise the actual canvas and selection toolbar, including the old empty video node.
import assert from 'node:assert/strict'
import { audioNodeData, motionNodeData } from '../src/motion-core.js'
import { withCanvas } from './canvas-browser.mjs'

const nodes = [
  { id: 'movie', x: 10, y: 90, w: 112, h: 72, label: '视频', data: motionNodeData() },
  { id: 'audio', x: 170, y: 90, w: 84, h: 72, label: '音频', data: audioNodeData() },
]
await withCanvas({ nodes }, async ({ evaluate, waitFor, click, box, tick, key }) => {
  const inView = async (selector) => {
    await waitFor(s => !!document.querySelector(s), selector)
    await tick()
    const r = await box(selector)
    assert.ok(r.left >= 7 && r.top >= 7 && r.right <= 313 && r.bottom <= 293, selector + ' ' + JSON.stringify(r))
  }
  await click('.drawai-node[data-node-id="movie"]')
  await inView('.drawai-video-action-toolbar:popover-open')
  const accept = await evaluate(() => {
    const original = HTMLInputElement.prototype.click
    let accepted = ''
    HTMLInputElement.prototype.click = function () {
      accepted = this.accept
      this.dispatchEvent(new Event('cancel'))
    }
    try { document.querySelector('button[aria-label="上传视频"]').click() }
    finally { HTMLInputElement.prototype.click = original }
    return accepted
  })
  assert.match(accept, /video\/mp4/)
  await click('.drawai-video-actions button[aria-label="信息"]')
  await waitFor(() => document.querySelector('.drawai-video-info')?.textContent.includes('空视频节点'))
  assert.equal(await evaluate(() => !!document.querySelector('.drawai-video-actions [aria-label="删除"]')), true)
  await click('.drawai-video-actions button[aria-label="信息"]')
  await waitFor(() => !document.querySelector('.drawai-video-info'))
  await key('Escape')
  await click('.drawai-node[data-node-id="audio"]')
  await inView('[aria-label="音频节点操作"]:popover-open')
  await click('summary[aria-label="音频设置"]')
  await inView('.drawai-palette-panel:popover-open')
  const details = await evaluate(() => {
    const el = document.querySelector('.drawai-palette-panel:popover-open')
    const area = [el, ...el.querySelectorAll('*')].find(item =>
      item.scrollHeight > item.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(item).overflowY))
    if (area) area.scrollTop = 60
    return { scrolled: area?.scrollTop > 0, upload: [...el.querySelectorAll('button')].some(b => b.textContent === '上传音频') }
  })
  assert.deepEqual(details, { scrolled: true, upload: true })
  assert.deepEqual(await evaluate(() => window.canvasErrors), [])
}, { width: 320, height: 300 })
console.log('Node toolbars: upload, info, delete and scrollable audio settings in a 320×300 canvas')
