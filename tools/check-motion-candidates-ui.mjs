import assert from 'node:assert/strict'
import { motionProjectBrowser } from './motion-project-browser.mjs'
import { importGlb } from '../lib/motion/glb.js'
import { radioModel } from './motion-radio-model.mjs'

const fixture = await motionProjectBrowser('拾音 · 镜头提案')
const { a, b } = fixture
try {
  const graphic = { ...importGlb(radioModel()), turns: 0 }
  const clipId = 'air-01'
  const { revision } = await a.edit({ action: 'apply', baseRevision: (await a.call('reload')).revision, operations: [
    { op: 'create_graphic', sourceId: 'model', name: '拾音 AIR 01', graphic, durationFrames: 90 },
    { op: 'insert_clip', clipId, shotId: 'model', startFrame: 0, durationFrames: 90, role: 'main' },
  ] })
  const propose = (requestId, description, keys) => b.edit({ action: 'propose', requestId, baseRevision: revision,
    description, operations: [{ op: 'set_keyframes', clipId, keyframes: keys.flatMap(([property, first, last]) =>
      [{ property, frame: 0, value: first, easing: 'easeInOut' }, { property, frame: 85, value: last }]) }] })
  const { page, screenshot } = await a.open()
  const old = await propose('far', '拉远镜头，保留更多留白', [['camera.zoom', .9, .6]])
  const next = await propose('detail', '靠近旋钮，慢慢转向刻度盘', [['camera.zoom', 1, 1.64], ['model.yaw', -4, 52]])
  assert.equal((await a.call('reload')).revision, revision)
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('focus'))
    await until(() => one('.wb-candidate-toggle .wb-compare-tag')?.textContent === '2', '刷新候选数')
    one('.wb-candidate-toggle').click()
    window.compareButton = (name) => button(name, '.wb-candidates')
    window.readyToAdopt = () => compareButton('采用候选')?.disabled === false
    await until(readyToAdopt, '加载对比')
    if (document.querySelectorAll('.wb-candidates iframe.active').length !== 2) throw Error('两份画面未就绪')
    compareButton('循环对比').click()
    const slider = one('[aria-label="对比播放头"]')
    const position = Number(slider.value)
    await until(() => Math.abs(Number(slider.value) - position) > 5, '双画面播放')
    compareButton('暂停对比').click()
    change(slider, '57')
    await until(() => slider.value === '57', '同步定位')
    one('[aria-label="对比下一帧"]').click()
    await until(() => slider.value === '58', '逐帧调整')
    await new Promise((r) => setTimeout(r, 240))
  })
  await screenshot('candidates-side-by-side')
  await page.evaluate(async () => {
    compareButton('采用候选').click()
    await until(() => !one('.wb-candidates') && !one('.wb-save.dirty') && one('.wb-candidate-toggle .wb-compare-tag')?.textContent === '1', '采用方案')
  })
  const saved = await b.call('reload')
  assert.notEqual(saved.revision, revision)
  assert.ok(saved.timeline.tracks[0].clips[0].keyframes.some((v) => v.value === 52))
  console.log('PASS Chrome 两个动态图层播放、共同逐帧定位、采用后另一工作区读到三维关键帧')
  await page.evaluate(async () => {
    one('.wb-candidate-toggle').click()
    await until(() => one('.wb-candidates [role=alert]')?.textContent.includes('已变化'), '同镜头旧候选保留')
    if (readyToAdopt()) throw Error('旧候选仍可采用')
    compareButton('关闭').click()
    one('button[aria-label="撤销"]').click()
    await until(() => one('.wb-save.dirty'), '可撤销')
    one('.wb-candidate-toggle').click()
    await until(() => one('.wb-candidates [role=status]')?.textContent.includes('草稿'), '草稿保护')
    if (readyToAdopt()) throw Error('不能覆盖未保存草稿')
    compareButton('关闭').click()
    one('.wb-save').click()
    await until(() => !one('.wb-save.dirty'), '保存撤销')
    one('.wb-candidate-toggle').click()
    await until(readyToAdopt, '撤销后候选可重新比较')
    compareButton('拒绝').click()
    await until(() => compareButton('确认拒绝'), '复核拒绝')
    compareButton('确认拒绝').click()
    await until(() => one('.wb-candidates')?.textContent.includes('已拒绝'), '归档')
    compareButton('关闭').click()
  })
  assert.equal((await a.call('reload')).revision, revision)
  const { candidates } = await a.call('candidates')
  assert.equal(candidates.find((v) => v.id === old.candidate.id).status, 'rejected')
  assert.equal(candidates.find((v) => v.id === next.candidate.id).status, 'accepted')
  console.log('PASS 保留旧候选、处理草稿、独立撤销、拒绝保留原片')
} finally { await fixture.close() }
