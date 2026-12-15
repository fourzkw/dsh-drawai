// Check real editing in the second half of a split vector scene.
import assert from 'node:assert/strict'
import { echoScene } from '../examples/motion/echo.mjs'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const fixture = await motionProjectBrowser('回声 · 查找声纹')
let failShot
try {
  const { a, b } = fixture
  const { revision, timeline: { fps } } = await a.call('reload')
  const cut = Math.round(fps * 2.25)
  const seed = await a.edit({ action: 'apply', baseRevision: revision, operations: [
    { op: 'create_web_scene', sourceId: 'wire', clipId: 'first', name: '声音的形状', role: 'main', startFrame: 0, html: echoScene() },
    { op: 'split_clip', clipId: 'first', frame: cut, rightClipId: 'second' },
  ] })
  assert.ok(seed.revision)
  const { page, screenshot } = await a.open()
  failShot = screenshot
  await page.setViewport({ width: 1410, height: 920, deviceScaleFactor: 1 })
  const count = await page.evaluate(async () => {
    selectClip(1)
    if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
    await until(() => one('.wb-tween summary'), '查找入口')
    one('.wb-tween summary').click()
    window.findSegment = async () => {
      if (!one('.wt-find').open) one('.wt-find summary').click()
      await until(() => one('.wt-find input'), '查找框')
    }
    window.segments = () => Array.from(document.querySelectorAll('.wt-results button'))
    window.segmentScope = (label) => button(label, '.wt-find-controls').click()
    window.selected = () => one('[aria-label="选择动画段"]')
    window.findText = (q) => change(one('.wt-find input'), q)
    window.step = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    change(one('.wb-tween [name="duration"]'), '0.888')
    await findSegment()
    const total = segments().length
    findText('不存在')
    await until(() => !segments().length, '空结果')
    findText('声纹 10 路径')
    await until(() => segments().length === 3, '按名称和属性匹配')
    segmentScope('片段内')
    await until(() => segments().length === 2, '去除切点之前的动画')
    if (one('.wb-tween [name="duration"]').value !== '0.888' || selected().value !== '0')
      throw Error('筛选时表单或目标被替换')
    segmentScope('已修改')
    await until(() => !segments().length, '尚未修改任何动画段')
    segmentScope('片段内')
    findText('tone-9 attr.d')
    await until(() => segments().length === 2, '图层 ID 和原始属性')
    segments()[0].click()
    await until(() => !one('.wt-find').open && selected().value === '28', '按原编号选择第 29 段')
    one('[aria-label="定位动画段中间"]').click()
    await step()
    await findSegment()
    segmentScope('当前帧')
    await until(() => segments().length === 1 && segments()[0].getAttribute('aria-current') === 'true', '当前帧')
    findText('声纹')
    await until(() => segments().length === 54, '同一时刻的 54 条声纹')
    one('.wt-find').scrollIntoView({ block: 'center' })
    await step()
    return total
  })
  assert.equal(count, 168)
  await screenshot('echo-search')
  await page.evaluate(async () => {
    findText('声纹 10')
    await until(() => segments().length === 1, '单选')
    one('.wt-find input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await until(() => !one('.wt-find').open && selected().value === '28', '键盘选择')
    change(one('.wb-tween [name="duration"]'), '1.64')
    one('.wb-tween button[type="submit"]').click()
    await until(() => selected().selectedOptions[0].textContent.includes('◆'), '修改标记')
    await findSegment()
    segmentScope('已修改')
    findText('')
    await until(() => segments().length === 1 && segments()[0].textContent.includes('声纹 10'), '仅列出当前片段的修改')
    one('[aria-label="撤销"]').click()
    await until(() => !segments().length, '撤销后名单更新')
    one('[aria-label="重做"]').click()
    await until(() => segments().length === 1, '重做后名单更新')
    if (one('.wb-save.dirty')) one('.wb-save').click()
    await until(() => !one('.wb-save.dirty') && one('.wb-save:disabled'), '保存')
  })
  for (const width of [760, 390]) {
    await page.setViewport({ width, height: 838, deviceScaleFactor: 1 })
    await page.evaluate(async () => {
      await step()
      if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
      await until(() => one('.wb-tween summary'), '小窗属性')
      if (!one('.wb-tween').open) one('.wb-tween summary').click()
      await findSegment()
      const panel = one('.wt-find')
      panel.scrollIntoView({ block: 'center' })
      await step()
      if (!panel.clientWidth || panel.scrollWidth > panel.clientWidth + 1) throw Error('小窗查找控件溢出 ' + innerWidth)
    })
  }
  await screenshot('echo-search-mobile')
  const { timeline } = await b.call('reload')
  const clips = timeline.tracks.flatMap((t) => t.clips)
  assert.equal(clips.find((v) => v.id === 'first').parameters?.tweens, undefined)
  assert.deepEqual(clips.find((v) => v.id === 'second').parameters.tweens, { 28: { duration: 1.64 } })
  console.log('PASS 168 段名称、属性、素材时间、当前帧、已改筛选与键盘选择，切分后的后一段独立修改和跨工作区重开')
} catch (err) {
  await failShot?.('echo-search-failure').catch(() => {})
  throw err
} finally { await fixture.close() }
