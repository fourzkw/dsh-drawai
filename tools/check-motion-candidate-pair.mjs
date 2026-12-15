import assert from 'node:assert/strict'
import { join } from 'node:path'
import { motionProjectBrowser } from './motion-project-browser.mjs'
import { importGlb } from '../lib/motion/glb.js'
import { radioModel } from './motion-radio-model.mjs'
import { createConnection } from '../lib/studio/connections.js'
import { connectAgent } from '../lib/studio/agent.js'

const fixture = await motionProjectBrowser('拾音 · 构图比较')
const { a, b, project } = fixture
process.env.DRAWAI_HOME = join(fixture.base, 'profile')
delete process.env.DRAWAI_PROJECT_LIBRARY
delete process.env.DSH_HOME
let agent
try {
  const graphic = { ...importGlb(radioModel()), turns: 0 }
  const clipId = 'air-01'
  const { revision } = await a.edit({ action: 'apply', baseRevision: (await a.call('reload')).revision, operations: [
    { op: 'create_graphic', sourceId: 'model', name: '拾音 AIR 01', graphic, durationFrames: 90 },
    ...[clipId, 'air-02'].map((id, i) => ({ op: 'insert_clip', clipId: id,
      shotId: 'model', startFrame: i * 90, durationFrames: 90, role: 'main' })),
  ] })
  const grant = createConnection({ projectId: project.id, clipId, label: 'Codex', propose: true })
  agent = await connectAgent({ connection: grant.id })
  const propose = (requestId, description, keys, id = clipId) => ({ requestId, baseRevision: revision,
    description, operations: [{ op: 'set_keyframes', clipId: id, keyframes: keys.flatMap(([property, first, last]) =>
      [{ property, frame: 0, value: first, easing: 'easeInOut' }, { property, frame: 85, value: last }]) }] })
  const first = await agent.call('propose', propose('detail', '跟随刻度，侧向推进', [['camera.zoom', 1, 1.54], ['model.yaw', 0, 48]]))
  const second = await b.edit({ action: 'propose', ...propose('far', '正面拉远，保留轮廓', [['camera.zoom', 1, .74]]) })
  const other = await b.edit({ action: 'propose', ...propose('next', '片尾', [['camera.zoom', 1, .9]], 'air-02') })
  let intercept = false
  const { page, screenshot } = await a.open(async (body, send) => {
    const result = await send()
    // In the second comparison a peer has saved an edit between the two reads.
    if (intercept && body.action === 'review-candidate' && body.id === first.candidate.id)
      return { ...result, revision: 'peer-save' }
    return result
  })
  await page.setViewport({ width: 1430, height: 904, deviceScaleFactor: 1 })
  await page.evaluate(async (left) => {
    window.press = (text) => {
      const item = button(text, '.wb-candidates')
      if (!item || item.disabled) throw Error('按钮不可用 ' + text)
      item.click()
    }
    window.pick = (text) => Array.from(document.querySelectorAll('.wb-candidates nav button'))
      .find((v) => v.textContent.includes(text))?.click()
    window.ready = (text = '采用候选') => button(text, '.wb-candidates')?.disabled === false
    window.source = () => one('[aria-label="左侧对照"]')
    window.scrub = () => one('[aria-label="对比播放头"]')
    one('.wb-candidate-toggle').click()
    await until(() => ready(), '片尾参考')
    if (source()) throw Error('不应并排不同镜头')
    pick('正面拉远')
    await until(() => ready() && source(), '原稿和主候选')
    if (source().options.length !== 2 || source().options[1].value !== left) throw Error('候选范围不对')
    change(scrub(), '67')
    await until(() => scrub().value === '67', '定位')
    change(source(), left)
    await until(() => ready('采用 A') && ready('采用 B'), '两版预览')
    if (scrub().value !== '67') throw Error('切换后未保留帧')
    const captions = Array.from(document.querySelectorAll('.wb-candidates figcaption b')).map((v) => v.textContent)
    if (!captions[0]?.includes('Codex') || !captions[1]?.includes('DSH')) throw Error('左右身份混淆 ' + captions)
    if (document.querySelectorAll('.wb-candidates iframe.active').length !== 2) throw Error('同时预览数量不正确')
    await new Promise((r) => setTimeout(r, 480))
  }, first.candidate.id)
  await screenshot('studio-candidate-pair')
  await page.evaluate(async () => {
    press('循环对比')
    await until(() => scrub().value !== '67', '同步播放')
    press('暂停对比')
    press('拒绝 B')
    await until(() => button('确认拒绝', '.wb-candidates'), '拒绝确认')
    if (ready('采用 A') || ready('采用 B')) throw Error('拒绝确认时不应允许采用')
    press('取消')
    change(source(), '')
    await until(() => ready(), '返回原稿')
  })
  intercept = true
  await page.evaluate(async (left) => {
    change(source(), left)
    await until(() => one('.wb-candidates [role="alert"]')?.textContent.includes('版本'), '版本冲突')
    if (ready('采用 A') || ready('采用 B')) throw Error('允许了过期对照')
    change(source(), '')
    await until(() => ready(), '切回原稿')
  }, first.candidate.id)
  intercept = false
  assert.equal((await b.call('reload')).revision, revision)
  await page.evaluate(async (left) => {
    change(source(), left)
    await until(() => ready('采用 A'), '重新加载对照')
    press('采用 A')
    await until(() => !one('.wb-candidates'), '采用左侧方案')
  }, first.candidate.id)
  const saved = await b.call('reload')
  const chosen = saved.timeline.tracks.flatMap((t) => t.clips).find((v) => v.id === clipId)
  assert.ok(chosen.keyframes.some((k) => k.property === 'model.yaw' && k.value === 48))
  assert.ok(!chosen.keyframes.some((k) => k.value === .74))
  const rows = (await a.call('candidates')).candidates
  for (const [v, state] of [[first, 'accepted'], [second, 'pending'], [other, 'pending']])
    assert.equal(rows.find((r) => r.id === v.candidate.id)?.status, state)
  assert.ok(!(await b.request('review-candidate', { id: second.candidate.id })).payload.ok)
  const tail = await b.call('review-candidate', { id: other.candidate.id })
  assert.ok(tail.rebased)
  console.log('PASS Chrome 同镜头 A/B 同步播放、切回原片保留帧、版本差异拦截、采用 A 不写入 B 且其他镜头可继续比较')
} finally {
  agent?.close()
  await fixture.close()
}
