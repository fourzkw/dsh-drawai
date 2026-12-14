import assert from 'node:assert/strict'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const fixture = await motionProjectBrowser()
const { a, b } = fixture
let release
try {
  const plan = await a.edit({ action: 'assist', assist: { sections: [
    { title: '调频', durationFrames: 48 }, { title: '终曲', durationFrames: 48 },
  ] } })
  await a.edit({ action: 'apply', baseRevision: plan.revision, operations: plan.operations })
  const initial = await a.call('reload')
  const opacity = (timeline) => timeline.tracks[0].clips.map((v) => v.opacity)
  const values = async () => opacity((await a.call('reload')).timeline)
  async function remote(index, value) {
    const { timeline, revision } = await b.call('reload')
    timeline.tracks[0].clips[index].opacity = value
    return b.call('save', { baseRevision: revision, timeline })
  }
  const invalid = structuredClone(initial.timeline)
  invalid.tracks[0].clips[0].opacity = .88
  const fail = await a.request('creative', { timeline: invalid, baseRevision: initial.revision, patch: { mode: 'bad' } })
  assert.equal(fail.payload.ok, false)
  assert.deepEqual(await values(), [1, 1], '失效设置和时间轴必须一起回滚')
  assert.match((await a.request('save', { timeline: invalid, force: true })).payload.error, /baseRevision/)

  let hold = true, entered
  const enteredSave = new Promise((resolve) => { entered = resolve })
  const deferred = new Promise((resolve) => { release = resolve })
  const { page, screenshot } = await a.open(async (body, send) => {
    if (body.action === 'save' && hold) { hold = false; entered(); await deferred }
    return send()
  })
  await page.evaluate(async () => {
    selectClip()
    if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
    window.opacityInput = () => [...document.querySelectorAll('.wb-field')]
      .find((v) => v.querySelector('label')?.textContent.startsWith('透明度'))?.querySelector('input[type=range]')
    window.adjust = async (amount) => {
      await until(() => opacityInput(), '找到透明度')
      opacityInput().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      change(opacityInput(), String(amount))
      await until(() => one('.wb-save.dirty') && Number(opacityInput().value) === amount, '本地草稿')
    }
    await adjust(40)
    one('.wb-save').click()
  })
  await Promise.race([enteredSave, new Promise((_, reject) => setTimeout(() => reject(Error('保存请求未发出')), 5000).unref())])
  await page.evaluate(async () => { await adjust(62) })
  release()
  await page.evaluate(async () => {
    await until(() => one('.wb-save.dirty:enabled'), '先前响应不清空新草稿')
    if (Number(opacityInput().value) !== 62) throw Error('丢失待保存值')
    one('.wb-creative-toggle').click()
    await until(() => button('保存时间轴与设置'), '合并提交入口')
    button('组件辅助', '.wb-creative').click()
    await until(() => button('组件辅助', '.wb-creative').getAttribute('aria-pressed') === 'true', '组件辅助偏好')
    button('保存时间轴与设置').click()
    await until(() => !one('.wb-creative') && !one('.wb-save.dirty'), '一次提交时间轴和设置')
  })
  const saved = await b.call('reload')
  assert.deepEqual(opacity(saved.timeline), [.62, 1])
  assert.equal(saved.timeline.creative.mode, 'assisted')
  console.log('PASS 延迟保存不丢后续修改，设置和时间轴同一事务提交')

  await page.evaluate(async () => { await adjust(31) })
  await remote(1, .75)
  assert.equal((await a.request('save', { timeline: saved.timeline, baseRevision: saved.revision, force: true })).payload.conflict, true)
  await page.evaluate(async () => {
    window.compare = async () => {
      if (!button('比较修改')) one('.wb-save').click()
      await until(() => button('比较修改'), '并发修改提示')
      button('比较修改').click()
      await until(() => one('.wb-review[open]'), '三方比较')
    }
    await compare()
    await until(() => button('合并并保存') && !button('合并并保存').disabled, '自动合入')
  })
  await remote(0, .97)
  await page.evaluate(async () => {
    button('合并并保存').click()
    await until(() => one('.wb-review [role=alert]')?.textContent.includes('又有修改') && one('.wb-review .needs'), '更新的第三个版本')
    if (!button('合并并保存').disabled) throw Error('冲突未解决就可以提交')
  })
  assert.deepEqual(await values(), [.97, .75])
  await screenshot('draft-compare')
  await page.evaluate(async () => {
    one('.wb-review .wb-choices button').click()
    await until(() => !button('合并并保存').disabled, '确认本地选择')
    button('合并并保存').click()
    await until(() => !one('.wb-review') && !one('.wb-draft-conflict'), '提交结果')
  })
  assert.deepEqual(await values(), [.31, .75])
  await page.evaluate(async () => {
    one('button[aria-label="撤销"]').click()
    await until(() => one('.wb-save.dirty'), '撤销合并')
    one('.wb-save').click()
    await until(() => !one('.wb-save.dirty'), '保存撤销结果')
  })
  assert.deepEqual(await values(), [.97, .75])
  console.log('PASS Chrome 两地同时改动、第三次提交失效、手工比较、保存与独立撤销')
  const target = await page.evaluate(async () => {
    await adjust(19)
    await until(() => Object.keys(sessionStorage).some((v) => v.startsWith('drawai-workbench-draft:')), '标签页保存草稿')
    const key = Object.keys(sessionStorage).find((v) => v.startsWith('drawai-workbench-draft:'))
    const data = JSON.parse(sessionStorage.getItem(key))
    if (data.timeline.tracks[0].clips[0].opacity !== .19 || data.base.tracks[0].clips[0].opacity !== .97)
      throw Error('草稿与基础版本不一致')
    return location.href
  })
  // The preview helper serves its original fixture again on navigation.
  // A later disk edit will be retrieved separately by the real review API.
  await remote(1, .52)
  const client = page._client()
  client.on('Page.javascriptDialogOpening', ({ type }) => {
    if (type === 'beforeunload') void client.send('Page.handleJavaScriptDialog', { accept: true })
  })
  await page.goto({ url: target, timeout: 20000 })
  const recovered = await page.evaluate(async () => {
    const start = performance.now()
    while (!document.querySelector('.wb-save.dirty') && performance.now() - start < 10000)
      await new Promise((r) => requestAnimationFrame(r))
    return { conflict: !!document.querySelector('.wb-draft-conflict'),
      clip: document.querySelector('.wb-clip.selected')?.textContent }
  })
  assert.equal(recovered.conflict, true)
  assert.match(recovered.clip, /19%/)
  assert.deepEqual(await values(), [.97, .52])
  console.log('PASS Chrome 刷新后恢复选区与草稿，并阻止覆盖其他版本')
} finally {
  release?.()
  await fixture.close()
}
