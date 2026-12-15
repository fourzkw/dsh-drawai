import assert from 'node:assert/strict'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const f = await motionProjectBrowser('双栏剪辑')
try {
  const plan = await f.a.edit({ action: 'assist', assist: { title: '窗台', durationFrames: 96 } })
  await f.a.edit({ action: 'apply', baseRevision: plan.revision, operations: plan.operations })
  const { page, screenshot } = await f.a.open()
  async function size(width, height = 846) {
    await page.setViewport({ width, height, deviceScaleFactor: 1 })
    await page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      await Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition &&
        a.effect.target.matches('.wb-inspector, .wb-library')).map((a) => a.finished.catch(() => {})))
    })
  }
  async function panel(id, open) {
    const value = await page.evaluate(async ({ id, open }) => {
      const pane = one('.wb-' + id)
      const control = one('.' + id + '-toggle')
      await until(() => control.getAttribute('aria-expanded') === String(open) && pane.inert === !open, id + ' ' + open)
      return { width: pane.offsetWidth, docked: getComputedStyle(pane).position !== 'absolute',
        handle: one('.wb-resize.' + id)?.offsetWidth || 0 }
    }, { id, open })
    if (value.docked) assert.equal(value.width >= 200, open, JSON.stringify(value))
    return value
  }
  const toggle = (id) => page.evaluate((id) => one('.' + id + '-toggle').click(), id)
  for (const id of ['library', 'inspector']) {
    const first = await panel(id, true)
    assert.ok(first.handle > 0)
  }
  await page.evaluate(() => {
    one('.wb-resize.library').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }))
  })
  await page.evaluate(async () => until(() => one('.wb-library').offsetWidth === 280, '手动调整素材面板'))
  for (const width of [980, 750, 390, 760, 761, 980]) {
    await size(width, 690)
    await panel('library', false)
    await panel('inspector', width > 760)
    await toggle('library')
    await panel('library', true)
    await panel('inspector', width > 760)
    if (width <= 760) {
      await toggle('inspector')
      await panel('inspector', true)
      await panel('library', false)
      await toggle('library')
      await panel('inspector', false)
    }
    const focused = await page.evaluate(async () => {
      await until(() => !one('.wb-library').inert, '打开素材抽屉')
      one('.wb-library input').focus()
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      return document.activeElement.matches('.library-toggle')
    })
    assert.ok(focused)
    await panel('library', false)
    await size(1360)
    assert.equal((await panel('library', true)).width, 280)
    await panel('inspector', true)
  }
  await screenshot('pane-desktop')
  for (const id of ['library', 'inspector']) { await toggle(id); await panel(id, false) }
  await size(550)
  await toggle('library')
  await panel('library', true)
  await size(1360)
  for (const id of ['library', 'inspector']) await panel(id, false)
  assert.deepEqual(await page.evaluate(() => window.errors), [])
  console.log('PASS 六轮宽窄切换、保留面板宽度与收起选择、抽屉互斥、Esc 返回焦点')
} finally { await f.close() }
