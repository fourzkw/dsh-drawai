import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import { scoreCorners } from '../lib/motion/assist-placement.js'
import { graphicOptions, labelPlacements } from '../lib/motion/graphics.js'
import { capturePilotReview } from '../lib/motion/pilot-review.js'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const image = (x, y) => {
  const width = 160, height = 90, pixels = new Uint8Array(4 * width * height)
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    if ((i < 80) === x && (j < 45) === y) continue
    if ((i + j) % 2) pixels.fill(255, (j * width + i) * 4, (j * width + i + 1) * 4)
  }
  return { width, height, pixels }
}
for (const key of Object.keys(labelPlacements)) {
  const quiet = image(key.endsWith('left'), key.startsWith('top'))
  const score = scoreCorners([quiet], { title: '风' }, new Set(), 'bottom-left')
  assert.equal(score.placement, key)
  assert.ok(!scoreCorners([quiet], { title: '风' }, new Set(['bottom']), 'top-left').placement.startsWith('bottom'))
}
assert.throws(() => graphicOptions({ preset: 'title', placement: 'bottom-left' }))
assert.throws(() => graphicOptions({ preset: 'lowerThird', placement: 'left' }))
console.log('PASS 四角细节变化与字幕避让，拒绝不支持的位置')
const f = await motionProjectBrowser('岛屿 · 版面避让')
const capture = process.argv.includes('--capture')
try {
  const current = await f.a.edit({ action: 'get' })
  const lines = Array.from({ length: 24 }, (_, i) =>
    `<path d="M${i * 26 + 4} -70Q${i * 24} 239 ${i * 31 - 90} 409" stroke-width="8" stroke="#ffd576" fill="none"/>`).join('')
  const html = `<section data-width="1280" data-height="720" data-duration="4">
    <svg width="1280" height="720" viewBox="0 0 1280 720">
      <rect width="1280" height="720" fill="#102f49"/>
      <circle cx="434" cy="250" r="194" fill="#ea5942"/>
      ${lines}
      <path d="M0 380Q500 290 840 415Q1100 504 1280 351V720H0Z" fill="#297c91"/>
      <path d="M0 443Q496 620 802 482Q1080 341 1280 458V720H0Z" fill="#205970"/>
      <path d="M0 570Q376 469 830 610Q1051 680 1280 531V720H0Z" fill="#12273d"/>
      <path d="M789 412L878 288V412Z M894 362V412H940Z M777 424H968L942 449H815Z" fill="#fff2cc"/>
    </svg></section>`
  const init = await f.a.edit({ action: 'apply', baseRevision: current.revision, operations: [
    { op: 'create_web_scene', role: 'main', sourceId: 'island', clipId: 'view', html },
    { op: 'add_caption', captionId: 'line', startFrame: 0, endFrame: 114, text: '黄昏前，海面上的风渐渐停了。' },
  ] })
  const assist = { totalFrames: 114, sections: [{ title: '岛屿日记', subtitle: 'THE STILL SEA' }] }
  const a = await f.a.edit({ action: 'assist', assist })
  assert.equal(a.ranges[0].placement, 'top-left')
  const b = await f.a.edit({ action: 'assist', assist: { ...assist, autoPlace: true } })
  assert.equal(b.ranges[0].placement, 'top-right', JSON.stringify(b.placementReview))
  assert.equal(b.placementReview.results[0].costs.length, 4)
  assert.equal(b.placementReview.frames.length, 3)
  const { timeline: original, revision } = await f.b.call('reload')
  assert.equal(init.revision, revision)
  const c = await f.a.edit({ action: 'assist', assist: { ...assist, autoPlace: true,
    sections: [{ ...assist.sections[0], placement: 'bottom-right' }] } })
  assert.equal(c.ranges[0].placement, 'bottom-right')
  assert.equal(c.placementReview.frames.length, 0)
  assert.ok(c.notes.some((v) => v.code === 'captions'))
  console.log('PASS 字幕避让、三帧底图选位与显式选择，工作区未写入', JSON.stringify(b.placementReview.results[0]))
  await f.a.edit({ action: 'apply', operations: b.operations, baseRevision: revision })
  const { timeline } = await f.b.call('reload')
  const id = b.ranges[0].labelId
  const paired = await capturePilotReview(f.a.dir, timeline, { frames: [58], compare: true, previous: original })
  assert.ok(paired.frames[0].pixels.changedPercent > 1)
  if (capture) writeFileSync(resolve('.tmp/island-pair.png'), paired.image)

  const { page, screenshot } = await f.a.open()
  await page.evaluate(async (id) => {
    const clip = one('[data-clip-id="' + id + '"]')
    clip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, ctrlKey: true, button: 0 }))
    const input = () => one('[aria-label="信息条位置"]')
    await until(() => input()?.value === 'top-right', '自动放在右上')
    change(input(), 'bottom-left')
    await until(() => input()?.value === 'bottom-left', '手动调整')
    one('[aria-label="撤销"]').click()
    await until(() => input()?.value === 'top-right', '撤销换位')
    one('[aria-label="重做"]').click()
    await until(() => input()?.value === 'bottom-left', '重做换位')
    input().scrollIntoView({ block: 'center' })
  }, id)
  await screenshot('island-editor')
  await page.evaluate(async () => {
    one('.wb-save').click()
    await until(() => one('.wb-save:disabled') && !one('.wb-save.dirty'), '保存')
  })
  const reopened = await f.b.call('reload')
  const clip = reopened.timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === id)
  assert.equal(clip.parameters.placement, 'bottom-left')
  assert.equal(reopened.timeline.shots.find((s) => s.id === clip.shotId).graphic.placement, 'top-right')
  console.log('PASS 工作台覆盖位置、撤销重做与跨工作区重开，保持原素材')
} finally { await f.close() }
