import assert from 'node:assert/strict'
import { join } from 'node:path'
import { motionProjectBrowser } from './motion-project-browser.mjs'
import { importGlb } from '../lib/motion/glb.js'
import { radioModel } from './motion-radio-model.mjs'
import { createConnection, revokeConnection } from '../lib/studio/connections.js'
import { connectAgent } from '../lib/studio/agent.js'

const fixture = await motionProjectBrowser('拾音 · 共同制作')
const { a, b, project } = fixture
process.env.DRAWAI_HOME = join(fixture.base, 'profile')
delete process.env.DRAWAI_PROJECT_LIBRARY
delete process.env.DSH_HOME
let agent
try {
  const graphic = { ...importGlb(radioModel()), turns: 0 }
  const { revision } = await a.edit({ action: 'apply', baseRevision: (await a.call('reload')).revision, operations: [
    { op: 'create_graphic', sourceId: 'model', name: '拾音 AIR 01', graphic, durationFrames: 90 },
    ...['radio-1', 'radio-2', 'radio-3'].map((clipId, i) => ({ op: 'insert_clip', clipId,
      shotId: 'model', startFrame: i * 90, durationFrames: 90, role: 'main' })),
  ] })
  const grant = createConnection({ projectId: project.id, clipId: 'radio-1', label: 'Codex', propose: true })
  const unused = createConnection({ projectId: project.id, clipId: 'radio-3', label: '剪辑助手', propose: true })
  agent = await connectAgent({ connection: grant.id })
  const { page, screenshot } = await a.open()
  await page.setViewport({ width: 1400, height: 910, deviceScaleFactor: 1 })
  await page.evaluate(async () => {
    window.clickTask = (label, root = '.wb-candidates') => {
      const btn = button(label, root)
      if (!btn || btn.disabled) throw Error('按钮不可用 ' + label + ' / ' + one(root)?.innerText)
      btn.click()
    }
    window.field = (name) => one('[aria-label="' + name + '"]')
    window.step = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    window.fillTask = async (clip, target, brief) => {
      change(field('目标镜头'), clip)
      await step()
      const routes = field('接收任务的 Agent')
      const option = Array.from(routes.options).find((o) => o.text.includes(target))
      if (!option) throw Error('找不到接收方 ' + routes.textContent)
      change(routes, option.value)
      change(field('镜头要求'), brief)
      await step()
    }
    one('.wb-candidate-toggle').click()
    await until(() => button('镜头任务', '.wb-candidates'), '候选窗口')
    clickTask('镜头任务')
    await until(() => field('接收任务的 Agent')?.options.length >= 3, '读取连接')
    await fillTask('radio-1', 'Codex', '跟随拨盘轻推镜头，最后落在右边刻度。保留产品原色。')
    if (field('接收任务的 Agent').textContent.includes('剪辑助手')) throw Error('列出了越界连接')
    clickTask('＋ 添加')
    await step()
    await fillTask('radio-2', 'DSH', '中景留白，给旁白一个呼吸的间隙。')
    clickTask('＋ 添加')
    await step()
    await fillTask('radio-3', '所有', '镜头缓慢拉远，收在第一帧的构图上。')
    clickTask('候选对比')
    await step()
    clickTask('镜头任务')
    await step()
    if (!field('镜头要求').value.includes('缓慢拉远')) throw Error('切换丢失草稿')
    clickTask('关闭')
    await step()
    clickTask('保留草稿')
    await step()
    clickTask('派发 3 项任务')
    await until(() => document.querySelectorAll('.wa-task').length === 3, '派发三项')
  })
  const tasks = async () => (await b.call('agent-assignments')).tasks
  const [first, middle, last] = await tasks()
  assert.equal(first.routeLabel, 'Codex')
  const claim = (v) => ({ taskAction: 'claim', assignmentId: v.id, requestId: 'take-' + v.id })
  const lease = await agent.call('assignment', claim(first))
  const dsh = await b.edit({ action: 'assignment', ...claim(middle) })
  const draft = { claimId: lease.claimId, assignmentId: first.id, description: '轻推镜头，逐渐移向右边刻度',
    requestId: 'closer', baseRevision: revision, operations: [{ op: 'set_keyframes', clipId: 'radio-1', keyframes: [
      { frame: 0, property: 'camera.zoom', value: 1, easing: 'easeInOut' },
      { frame: 87, property: 'camera.zoom', value: 1.64 },
      { frame: 0, property: 'model.yaw', value: -4, easing: 'easeInOut' },
      { frame: 85, property: 'model.yaw', value: 52 },
    ] }] }
  const submitted = await agent.call('propose', draft)
  assert.equal(submitted.candidate.assignmentId, first.id)
  assert.equal((await b.call('reload')).revision, revision)
  await page.evaluate(async () => {
    await until(() => one('.wa-task[data-status=review]') && one('.wa-task[data-status=claimed]'), '自动更新')
    if (!one('.wa-task[data-status=claimed]').textContent.includes('DSH')) throw Error('领取方')
    await fillTask('radio-1', 'Codex', '另做一版固定机位。保持环境光，只让旋钮的反光跟随节拍移动。')
  })
  await screenshot('studio-assignments')

  for (const width of [830, 390, 340, 1400]) {
    await page.setViewport({ width, height: width === 1400 ? 910 : 712, deviceScaleFactor: 1 })
    await page.evaluate(async () => {
      await step()
      for (const el of document.querySelectorAll('.wb-candidates, .wa-view, .wa-compose, .wa-task, .wa-list')) {
        if (el.scrollWidth > el.clientWidth + 1) throw Error(el.className + ' 横向溢出 ' + [el.clientWidth, el.scrollWidth])
      }
      const rect = one('.wb-candidates').getBoundingClientRect()
      if (rect.left < 0 || rect.right > innerWidth || rect.bottom > innerHeight) throw Error('弹窗越界')
    })
    if (width === 390) await screenshot('studio-assignments-mobile')
  }
  await page.evaluate(async () => {
    change(field('镜头要求'), '')
    await step()
    clickTask('重派', '.wa-task[data-status=claimed]')
    await step()
    change(field('镜头要求'), '中景保持静止，结尾再推进。')
    await step()
    clickTask('确认重派')
    await until(() => one('.wa-task[data-status=open]')?.textContent.includes('第 2 轮'), '重派')
  })
  await assert.rejects(b.edit({ action: 'assignment', taskAction: 'renew', assignmentId: middle.id,
    claimId: dsh.claimId, requestId: 'no-more' }), /失效/)
  await page.evaluate(async (id) => {
    const root = '.wa-task[data-id="' + id + '"]'
    clickTask('取消任务', root)
    await step()
    clickTask('确认取消', root)
    await until(() => one(root)?.dataset.status === 'cancelled', '归档')
    clickTask('进行中 2')
    await step()
    clickTask('比较候选')
    await until(() => button('采用候选', '.wb-candidates')?.disabled === false, '定向打开待审候选')
    if (!one('.wb-candidates article').textContent.includes('轻推镜头')) throw Error('候选不匹配')
    change(field('对比播放头'), '62')
    await step()
    await new Promise((r) => setTimeout(r, 300))
  }, last.id)
  await screenshot('studio-assignment-review')
  await page.evaluate(async () => {
    clickTask('采用候选')
    await until(() => !one('.wb-candidates'), '采用')
    one('.wb-candidate-toggle').click()
    await step()
    clickTask('镜头任务')
    await until(() => button('已结束 2', '.wb-candidates'), '任务归档')
    clickTask('已结束 2')
    await until(() => one('.wa-task[data-status=accepted]'), '已采用')
    clickTask('关闭')
  })
  const changed = await b.call('reload')
  assert.notEqual(changed.revision, revision)
  assert.equal((await tasks()).find((v) => v.id === first.id).status, 'accepted')
  revokeConnection(unused.id, project.id)
  console.log('PASS Chrome 批量派发、分镜授权、草稿、自动刷新、340–1400 像素、重派、取消和定向对比后采用')
  const reader = await fixture.session('reader', 'read-only')
  const window = await reader.open()
  await window.page.evaluate(async () => {
    one('.wb-candidate-toggle').click()
    await until(() => button('镜头任务', '.wb-candidates'), '只读候选')
    button('镜头任务', '.wb-candidates').click()
    await until(() => one('.wa-task'), '只读任务')
    if (one('.wa-send') || one('.wa-compose textarea') || button('取消任务', '.wa-view') || button('重派', '.wa-view'))
      throw Error('只读控件可见')
  })
  console.log('PASS 另一工作区只读可见进度和比较入口，不显示派发、重派和取消')
} finally {
  agent?.close()
  await fixture.close()
}
