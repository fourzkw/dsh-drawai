import assert from 'node:assert/strict'
import { join } from 'node:path'
import { motionProjectBrowser } from './motion-project-browser.mjs'
import { bloomModel } from './motion-bloom-model.mjs'
import { connectAgent } from '../lib/studio/agent.js'
import { createConnection } from '../lib/studio/connections.js'

const f = await motionProjectBrowser('花时 · 内置动作')
process.env.DRAWAI_HOME = join(f.base, 'profile')
delete process.env.DRAWAI_PROJECT_LIBRARY
delete process.env.DSH_HOME
let agent
try {
  const base = await f.a.edit({ action: 'assist', assist: { title: '花时', durationFrames: 180 } })
  await f.a.edit({ action: 'apply', baseRevision: base.revision, operations: base.operations })
  const { page, screenshot } = await f.a.open()
  await page.setViewport({ width: 1440, height: 960, deviceScaleFactor: 1 })
  const bytes = bloomModel()
  await page.evaluate(async (data) => {
    window.field = (name) => one('[aria-label="' + name + '"]')
    const file = field('导入 GLB 模型')
    const upload = new DataTransfer()
    upload.items.add(new File([Uint8Array.from(atob(data), (x) => x.charCodeAt(0))], 'FLORA.glb', { type: 'model/gltf-binary' }))
    file.files = upload.files
    file.dispatchEvent(new Event('change', { bubbles: true }))
    await until(() => field('模型内置动作')?.options.length === 3, '读取两套动作')
    const take = field('模型内置动作')
    change(take, '-1')
    await until(() => !field('GLB 动作速度'), '关闭动作')
    change(take, '1')
    await until(() => field('GLB 动作速度') && take.options[2].textContent.includes('轻颤'), '第二套动作')
    change(field('GLB 动作速度'), '1.7')
    await until(() => field('GLB 动作速度')?.value === '1.7', '速度')
    field('GLB 循环动作').click()
    field('GLB 反向动作').click()
    take.scrollIntoView({ block: 'center' })
    await until(() => field('GLB 循环动作').checked && field('GLB 反向动作').checked, '循环和反向')
    await new Promise((r) => setTimeout(r, 500))
  }, bytes.toString('base64'))
  await screenshot('bloom-editor')
  await page.evaluate(async () => {
    change(field('关键帧属性'), 'model.progress')
    await until(() => field('关键帧属性').value === 'model.progress', '选择模型动作进度')
    button('记录', '.wb-keyframe-editor').click()
    await until(() => field('关键帧值') && !field('GLB 动作速度'), '进度接管')
    if (Number(field('关键帧值').value) !== 100) throw Error('反向动作起点 ' + field('关键帧值').value)
    one('button[aria-label="撤销"]').click()
    await until(() => field('GLB 动作速度')?.value === '1.7', '撤销恢复自动播放')
    one('button[aria-label="重做"]').click()
    await until(() => field('关键帧值') && !field('GLB 动作速度'), '重做')
    one('.wb-save').click()
    await until(() => one('.wb-save:disabled') && !one('.wb-save.dirty'), '保存')
  })
  const { timeline, revision } = await f.b.call('reload')
  const source = timeline.shots.find((s) => s.graphic?.model === 'glb')
  const clip = timeline.tracks.flatMap((t) => t.clips).find((v) => v.shotId === source.id)
  assert.equal(source.graphic.glb.data, bytes.toString('base64'))
  assert.equal(clip.parameters.glbTake, 1)
  assert.equal(clip.parameters.rate, 1.7)
  assert.ok(clip.parameters.loop && clip.parameters.reverse)
  assert.equal(clip.keyframes.find((k) => k.property === 'model.progress').value, 100)
  const grant = createConnection({ projectId: f.project.id, clipId: clip.id, propose: true, label: '动作设计' })
  agent = await connectAgent({ connection: grant.id })
  const detail = await agent.call('inspect', { clipId: clip.id })
  const track = detail.clips[0]
  assert.equal(track.geometry.animations[1].name, '轻颤')
  assert.ok(!JSON.stringify(detail).includes(source.graphic.glb.data.slice(0, 100)))
  const ops = [{ op: 'update_clip', clipId: clip.id, patch: { parameters: { glbTake: 0 } } },
    { op: 'set_keyframes', clipId: clip.id, keyframes: [{ frame: 0, value: 72, property: 'model.progress' }] }]
  const result = await agent.call('propose', { requestId: 'take0', baseRevision: revision, operations: ops })
  assert.equal((await f.b.call('reload')).revision, revision)
  const review = await f.a.call('review-candidate', { id: result.candidate.id })
  const proposed = review.timeline.tracks.flatMap((t) => t.clips).find((v) => v.id === clip.id)
  assert.equal(proposed.parameters.glbTake, 0)
  assert.equal(proposed.keyframes.find((k) => k.property === 'model.progress').value, 72)
  console.log('PASS Chrome 上传、切换两套动作、关闭、速度、循环、反向、自动姿势打点、撤销重做、跨工作区和局部 Agent 提案')
} finally {
  agent?.close()
  await f.close()
}
