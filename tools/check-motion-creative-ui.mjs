import assert from 'node:assert/strict'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const fixture = await motionProjectBrowser()
const { a, b, session } = fixture
const direction = '冷灰色晨雾里，收音机的暖色刻度逐格亮起。'
try {
  const plan = await a.edit({ action: 'assist', assist: { title: '拾音', subtitle: '此刻，城市醒来', durationFrames: 80 } })
  await a.edit({ action: 'apply', baseRevision: plan.revision, operations: plan.operations })
  const { page, stop, screenshot } = await a.open()
  const clipId = await page.evaluate(async (direction) => {
    selectClip()
    await until(() => one('.wb-clip.selected'), '选择标题')
    one('.wb-creative-toggle').click()
    await until(() => one('.wb-creative[open]'), '创作设置')
    const btn = window.btn = (text) => button(text, '.wb-creative')
    btn('自由创作').click()
    change(one('.wb-creative textarea'), direction)
    change(one('.wb-creative select[aria-label="当前片段创作方式"]'), 'assisted')
    await until(() => one('[aria-label="当前片段方向"]'), '片段设置')
    change(one('[aria-label="当前片段方向"]'), '按刻度错开每个字的起点')
    await until(() => btn('自由创作').getAttribute('aria-pressed') === 'true', '自由创作')
    return one('.wb-cr-box strong').dataset.clipId
  }, direction)
  await screenshot('creative-editor')
  await page.evaluate(async () => {
    btn('交付要求').click()
    await until(() => one('.wb-creative input[type="number"]'), '交付要求')
    change(one('.wb-creative textarea'), '拾音')
    change(document.querySelectorAll('.wb-creative input[type="number"]')[1], '1')
    btn('锁定内容 · 0').click()
    await until(() => one('.wb-creative input[type="checkbox"]'), '锁定内容')
    one('.wb-creative input[type="checkbox"]').click()
    await until(() => btn('解除锁定'), '锁定选中片段')
    btn('保存设置').click()
    await until(() => !one('.wb-creative'), '确认设置')
  })
  await stop()
  const state = await b.call('reload')
  const creative = state.timeline.creative
  assert.equal(creative.direction, direction)
  assert.equal(creative.mode, 'free')
  assert.deepEqual(creative.clips, [{ clipId, mode: 'assisted', direction: '按刻度错开每个字的起点' }])
  assert.deepEqual(creative.requirements.texts, ['拾音'])
  assert.equal(creative.requirements.minLayers, 1)
  assert.equal(creative.locks[0].id, clipId)
  console.log('PASS Chrome 创作方向、片段偏好、交付要求和锁定跨工作区读取')

  const next = await b.open()
  await next.page.setViewport({ width: 390, height: 712, deviceScaleFactor: 1 })
  const narrow = await next.page.evaluate(async () => {
    const btn = window.btn = (text) => button(text, '.wb-creative')
    const trigger = one('.wb-creative-toggle')
    trigger.click()
    await until(() => one('.wb-creative[open] textarea'), '窄屏设置')
    const dialog = one('.wb-creative')
    const rect = trigger.getBoundingClientRect()
    return { width: dialog.offsetWidth, right: dialog.getBoundingClientRect().right, overflow: one('.wb-creative main').scrollWidth - one('.wb-creative main').clientWidth,
      direction: one('.wb-creative textarea').value, trigger: [rect.left, rect.right, rect.width] }
  })
  await next.screenshot('creative-narrow')
  assert.ok(narrow.width <= 390 && narrow.right <= 390 && narrow.overflow <= 1, JSON.stringify(narrow))
  assert.equal(narrow.direction, direction)
  assert.ok(narrow.trigger[0] >= 0 && narrow.trigger[1] <= 390 && narrow.trigger[2] > 0)
  await next.page.evaluate(async () => {
    btn('稳定制作').click()
    await until(() => btn('稳定制作').getAttribute('aria-pressed') === 'true', '修改未提交设置')
    btn('关闭').click()
    await until(() => btn('确认放弃设置'), '保护未保存设置')
    btn('确认放弃设置').click()
    await until(() => !one('.wb-creative'), '关闭创作设置')
    one('.wb-creative-toggle').click()
    await until(() => btn('自由创作')?.getAttribute('aria-pressed') === 'true', '放弃草稿')
    btn('锁定内容 · 1').click()
    await until(() => btn('解除锁定'), '已有锁定')
    btn('解除锁定').click()
    await until(() => btn('锁定内容 · 0'), '解锁后保存')
    btn('保存设置').click()
    await until(() => !one('.wb-creative'), '解除锁定')
  })
  await next.stop()
  assert.equal((await a.call('reload')).timeline.creative.locks.length, 0)
  console.log('PASS Chrome 窄屏布局、放弃草稿和解锁', narrow.trigger)
  const reader = await session('reader', 'read-only')
  const read = await reader.open()
  const forbidden = await read.page.evaluate(async () => {
    one('.wb-creative-toggle').click()
    await until(() => one('.wb-creative[open]'), '只读创作设置')
    return { save: !!one('.wb-creative [type=submit]'), writable: !!one('.wb-creative textarea:enabled,.wb-creative select:enabled,.wb-cr-mode button:enabled') }
  })
  assert.deepEqual(forbidden, { save: false, writable: false })
  console.log('PASS Chrome 只读工程设置')
} finally {
  await fixture.close()
}
