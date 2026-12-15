import assert from 'node:assert/strict'
import { existsSync, readFileSync, mkdirSync, mkdtempSync, writeFileSync, utimesSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { bezierPoints, easeProgress } from '../src/motion/keyframes.js'
import { normalizeTimeline, timelineRevision } from '../src/motion/timeline.js'
import { writeTimeline, readTimeline } from '../src/motion/project.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { decodePng } from '../src/raster.js'
import { openMotionPreview } from './motion-preview-test.mjs'
import { inspectPreviewStorage, cleanPreviewStorage } from '../src/motion/preview-storage.js'
import { previewVideoDirectory } from '../src/motion/preview-media.js'
import { movingBadge } from './motion-lottie-fixture.mjs'
import { notationScene } from './motion-html-fixture.mjs'
import { glbFixture } from './motion-glb-fixture.mjs'

const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'sequence-editor-'))
const nativeOnly = process.argv.includes('--native')
if (nativeOnly) process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(dir, 'missing-runtime')
const main = (...clips) => ({ id: 'main', role: 'main', clips })
const seq = (id, name, shotId) => ({
  id, name, recipeId: 'sequence', sourceDurationFrames: 48, file: '',
  sequence: { tracks: [main({ id: 'instance', shotId, startFrame: 0, durationFrames: 48 })] },
})
const timeline = normalizeTimeline({
  version: 2, width: 640, height: 360, fps: 24, durationInFrames: 96,
  shots: [
    { id: 'picture', name: '测试图', recipeId: 'image', file: 'picture.png', sourceDurationFrames: 48 },
    seq('inner', '产品特写', 'picture'), seq('outer', '产品展示', 'inner'),
  ],
  tracks: [main({ id: 'instance', shotId: 'outer', startFrame: 0, durationFrames: 48 },
    { id: 'repeat', shotId: 'outer', startFrame: 48, durationFrames: 48 })],
})
assert.deepEqual(normalizeTimeline(timeline).tracks, timeline.tracks, '默认空叠加轨重复规范化应一致')
let current = timeline
const saves = []
const exportsRequested = []
const oldRange = join(previewVideoDirectory(dir), 'range-' + 'a'.repeat(64) + '.mp4')
async function request(body) {
  if (body.action === 'exposure-preview') {
    assert.equal(body.baseRevision, timelineRevision(current))
    assert.equal(body.samples, 8)
    assert.equal(body.shutter, .5)
    return { ok: true, image: readFileSync(join(dir, 'assets', 'picture.png')).toString('base64'),
      exposure: { count: body.samples }, revision: body.baseRevision, frame: body.frame }
  }
  if (body.action === 'render') {
    exportsRequested.push(body)
    return { ok: true, job: { id: 'fine', kind: 'film', backend: 'drawai', status: 'done' } }
  }
  if (body.action === 'preview-storage') return { ok: true, storage: inspectPreviewStorage(dir, current, body) }
  if (body.action === 'clean-preview-storage') return { ok: true, removed: cleanPreviewStorage(dir, current, body) }
  if (body.action === 'save') {
    assert.equal(body.baseRevision, timelineRevision(current))
    saves.push(body)
    current = body.operations ? applyTimelineCommands(current, body.operations).timeline : normalizeTimeline(body.timeline)
    writeTimeline(dir, current)
  }
  return { ok: true, revision: timelineRevision(current), applied: body.operations?.length, timeline: current, jobs: [] }
}
let preview
async function snapshot(name) {
  if (!preview?.page || !process.env.DRAWAI_KEEP_TEST_OUTPUT) return
  const result = await preview.page._client().send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(dir, name + '.png'), Buffer.from(result.value.data, 'base64'))
}

try {
  mkdirSync(join(dir, 'assets'))
  await runFfmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=640x360', '-frames:v', '1', 'assets/picture.png'], { cwd: dir })
  writeTimeline(dir, timeline)
  preview = await openMotionPreview(dir, timeline, { editor: { boot: { revision: timelineRevision(timeline), nativeOnly }, request } })
  const { page } = preview
  mkdirSync(previewVideoDirectory(dir), { recursive: true })
  writeFileSync(oldRange, 'range')
  const oldTime = new Date(Date.now() - 172800000)
  utimesSync(oldRange, oldTime, oldTime)
  const first = await page.evaluate(async () => {
    const wait = window.wait = async (predicate, message) => {
      const start = performance.now()
      while (!predicate() && !window.errors.length && performance.now() - start < 14000)
        await new Promise((resolve) => requestAnimationFrame(resolve))
      if (!predicate() || window.errors.length) throw Error(message + ' ' + JSON.stringify(window.errors) + document.body.innerText.slice(-360))
    }
    const select = window.sel = (selector) => document.querySelector(selector)
    const btn = window.btn = (name, root = '.wb-seq') =>
      [...document.querySelectorAll(root + ' button')].find((button) => button.textContent.trim() === name)
    const input = window.rangeInput = (selector, value) => {
      const element = select(selector)
      element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, String(value))
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const shown = window.shown = (target, root = '.wb-seq') => {
      const stage = select(root + ' iframe.active')?.contentDocument?.querySelector('[data-drawai-frame]')
      return stage?.dataset.drawaiFrame === String(target)
    }
    await wait(() => select('.wb-stage iframe.active'), '主播放器')
    const engine = select('select[aria-label="预览引擎"]')
    if (window.__DRAWAI_WORKBENCH__.nativeOnly && (engine.value !== 'media' ||
      select('select[aria-label="成片导出引擎"]').value !== 'drawai')) throw Error('独立工作台未启用 DrawAI 播放和导出')
    engine.value = 'media'
    engine.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => shown(0, '.wb-preview-col'), '混合预览')
    select('button[title="下一帧 →"]').click()
    await wait(() => shown(1, '.wb-preview-col'), '主播放头跳帧')
    const resource = '.wb-resources[open]'
    const openResources = () => select('button[aria-label="预览资源"]').click()
    const budget = () => Number(select(resource + ' [role=meter]')?.getAttribute('aria-valuemax')) / 1048576
    openResources()
    await wait(() => budget() === 48, '混合预览默认预算')
    btn('节省', resource).click()
    await wait(() => budget() === 24 && shown(1, '.wb-preview-col'), '切换缓存预算保留主播放头')
    if (localStorage.getItem('drawai.workbench.preview-budget') !== 'compact') throw Error('未记忆资源设置')
    btn('释放空闲缓存', resource).click()
    await wait(() => /已释放|没有空闲缓存/.test(select(resource + ' [role=status]')?.textContent), '清理空闲缓存')
    btn('关闭', resource).click()
    await wait(() => !select(resource + ' [role=meter]'), '资源窗口关闭')
    openResources()
    await wait(() => budget() === 24, '再次读取预览资源')
    btn('均衡', resource).click()
    await wait(() => budget() === 48 && shown(1, '.wb-preview-col'), '重置资源预算')
    btn('检查用量', resource).click()
    await wait(() => select('#wb-disk-goal'), '检查磁盘缓存')
    if (btn('清理旧缓存', resource)) throw Error('默认目标未超限')
    select('#wb-disk-goal').value = '0'
    select('#wb-disk-goal').dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => btn('清理旧缓存', resource), '选择旧缓存')
    btn('清理旧缓存', resource).click()
    await wait(() => btn('取消', resource), '确认清理')
    btn('取消', resource).click()
    await wait(() => btn('清理旧缓存', resource), '先取消清理')
    btn('清理旧缓存', resource).click()
    await wait(() => btn('确认清理', resource), '再次确认')
    btn('确认清理', resource).click()
    await wait(() => select('.wb-disk')?.innerText.includes('已清理 1 份') &&
      btn('刷新用量', resource) && !btn('清理旧缓存', resource) && shown(1, '.wb-preview-col'), '仅清理旧分段')
    btn('关闭', resource).click()
    const card = [...document.querySelectorAll('.wb-source')].find((el) => el.textContent.includes('产品展示'))
    const edit = [...card.querySelectorAll('button')].find((b) => b.textContent === '编辑')
    edit.click()
    await wait(() => shown(0) && btn('进入下一级'), '子序列')
    input('.wb-seq-controls input', 11)
    await wait(() => shown(11), '子序列跳帧')
    btn('进入下一级').click()
    await wait(() => shown(0) && select('.wb-seq-path strong')?.textContent === '产品特写', '孙序列')
    input('.wb-seq-controls input', 17)
    await wait(() => shown(17), '指定局部帧')
    input('.wb-seq-right input[type="range"]', 58)
    await wait(() => select('.wb-seq-right')?.textContent.includes('透明度 58%'), '透明度')
    btn('记录').click()
    await wait(() => select('.wb-seq-right')?.textContent.includes('透明度 @ 17'), '局部关键帧')
    btn('保存工程').click()
    await wait(() => select('.wb-seq')?.textContent.includes('已保存整个工程'), '保存')
    return { path: select('.wb-seq-path').innerText, export: !!select('option[value="drawai"]'), errors: window.errors }
  })
  assert.deepEqual(first.errors, [])
  assert.equal(existsSync(oldRange), false)
  console.log('PASS preview budget, rapid reopen, idle release, disk review, cancellation and cleanup retain the playhead')
  assert.ok(first.export)
  assert.match(first.path, /产品特写/)
  assert.equal(saves.length, 1)
  assert.ok(saves[0].operations.every((op) => op.op === 'edit_sequence' && op.sourceId === 'inner'))
  const saved = readTimeline(dir)
  const inner = saved.shots.find((source) => source.id === 'inner').sequence.tracks[0].clips[0]
  assert.equal(inner.opacity, .58)
  assert.equal(inner.keyframes[0].frame, 17)
  assert.deepEqual(saved.tracks, timeline.tracks)
  console.log('PASS navigate two levels, record local frame 17 and save only scoped commands with colliding clip IDs')
  await snapshot('editor')
  const result = await page.evaluate(async () => {
    const { sel, btn, wait, shown } = window
    btn('分割').click()
    await wait(() => document.querySelectorAll('.wb-seq-lane button').length === 2, '分割')
    btn('撤销').click()
    await wait(() => document.querySelectorAll('.wb-seq-lane button').length === 1, '撤销')
    btn('重做').click()
    await wait(() => document.querySelectorAll('.wb-seq-lane button').length === 2, '重做')
    btn('产品展示').click()
    await wait(() => shown(11) && sel('.wb-seq-path strong')?.textContent === '产品展示', '恢复上一层播放头')
    btn('返回主合成').click()
    await wait(() => !sel('.wb-seq') && shown(1, '.wb-preview-col'), '恢复主播放头')
    return { errors: window.errors, players: document.querySelectorAll('.wb-stage-frame').length }
  })
  assert.deepEqual(result, { errors: [], players: 1 })
  console.log('PASS child split, global undo and redo, breadcrumb, independent parent playheads and release')
  const graphicEdit = await page.evaluate(async () => {
    const { btn, sel, wait, rangeInput } = window
    const picker = sel('select[aria-label="添加动态图形"]')
    const graphics = () => [...document.querySelectorAll('.wb-source')].filter((node) => node.textContent.includes('动态图形'))
    const add = () => {
      picker.value = 'title'
      picker.dispatchEvent(new Event('change', { bubbles: true }))
    }
    add()
    await wait(() => graphics().length === 1 && sel('input[aria-label="动效标题"]'), '插入动态图形')
    btn('撤销', '.wb-tl-toolbar').click()
    await wait(() => !graphics().length, '整体撤销')
    add()
    const title = 'input[aria-label="动效标题"]'
    await wait(() => graphics().length === 1 && sel(title), '再次插入动态图形')
    sel(title).focus()
    rangeInput(title, '运动中的图形')
    await wait(() => sel(title).value === '运动中的图形', '设置标题')
    sel('.wb-save').click()
    await wait(() => sel('.wb-save')?.textContent === '已保存', '保存动效')
    const step = sel('button[title="下一帧 →"]')
    for (let n = 1; n <= 18; n++) {
      step.click()
      await wait(() => window.shown(n + 1, '.wb-preview-col'), '标题播放')
    }
    return window.errors
  })
  assert.deepEqual(graphicEdit, [])
  const updated = readTimeline(dir)
  const graphics = updated.shots.filter((s) => s.recipeId === 'graphic')
  assert.equal(graphics.length, 1)
  const graphicClip = updated.tracks.flatMap((track) => track.clips).find((clip) => clip.shotId === graphics[0].id)
  assert.equal(graphicClip.startFrame, 1)
  assert.equal(graphicClip.parameters.title, '运动中的图形')
  console.log('PASS add, undo and customize a graphic in the editor, then reload the project from disk')
  await snapshot('graphic')
  // An iframe with a different color scheme can paint a white canvas even
  // when getComputedStyle reports a transparent body. Check actual pixels.
  await page.setViewport({ width: 1920, height: 870, deviceScaleFactor: 1 })
  for (const theme of ['dark', 'light']) {
    const sample = await page.evaluate(async (theme) => {
      document.documentElement.dataset.drawaiTheme = theme
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))
      const frame = document.querySelector('.wb-stage iframe.active')
      const { left, top, width, height } = frame.getBoundingClientRect()
      if ((width - height * 16 / 9) / 2 < 20) throw Error('预览区未产生横向留白 ' + width + '×' + height)
      const color = getComputedStyle(frame.closest('.wb-stage')).backgroundColor
      return { x: Math.round(left + 12), y: Math.round(top + height / 2), color: color.match(/\d+/g).slice(0, 3).map(Number) }
    }, theme)
    const capture = await page._client().send('Page.captureScreenshot', { format: 'png' })
    const image = decodePng(Buffer.from(capture.value.data, 'base64'))
    const offset = (sample.y * image.width + sample.x) * 4
    assert.deepEqual([...image.data.slice(offset, offset + 3)], sample.color, theme + ' 预览留白颜色')
  }
  console.log('PASS wide preview margins match the dark and light workbench themes')
  const models = await page.evaluate(async () => {
    const { sel, wait, rangeInput } = window
    document.documentElement.dataset.drawaiTheme = 'dark'
    const picker = sel('select[aria-label="添加动态图形"]')
    const choose = (field, value) => {
      field.value = value
      field.dispatchEvent(new Event('change', { bubbles: true }))
    }
    choose(picker, 'three')
    await wait(() => sel('select[aria-label="三维模型"]'), '三维属性')
    choose(sel('select[aria-label="三维模型"]'), 'rings')
    await wait(() => sel('select[aria-label="三维模型"]').value === 'rings', '模型替换')
    rangeInput('input[aria-label="俯仰角"]', -32)
    await wait(() => sel('input[aria-label="俯仰角"]').value === '-32' &&
      document.body.innerText.includes('Three.js'), '设置俯仰角')
    const thumbnail = () => [...document.querySelectorAll('.wb-source')].find((card) =>
      card.textContent.includes('Three.js'))?.querySelector('canvas')
    await wait(() => thumbnail()?.width === 320, '三维素材缩略图')
    const pixels = thumbnail().getContext('2d').getImageData(0, 0, 320, 200).data
    sel('.wb-save').click()
    await wait(() => sel('.wb-save')?.textContent === '已保存', '三维模型保存')
    return { errors: window.errors, painted: pixels.some((value) => value > 0) }
  })
  assert.deepEqual(models, { errors: [], painted: true })
  const modelTimeline = readTimeline(dir)
  const model = modelTimeline.shots.find((s) => s.graphic?.preset === 'three')
  const instance = modelTimeline.tracks.flatMap((track) => track.clips).find((clip) => clip.shotId === model.id)
  assert.equal(instance.parameters.model, 'rings')
  assert.equal(instance.parameters.tilt, -32)
  await snapshot('three')
  console.log('PASS Three.js thumbnail, inspector changes and persistence')
  const vector = await page.evaluate(async (data) => {
    const { sel, wait, rangeInput } = window
    const input = sel('input[aria-label="导入 Lottie JSON"]')
    const files = new DataTransfer()
    files.items.add(new File([JSON.stringify(data)], 'badge.json', { type: 'application/json' }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => sel('input[aria-label="Lottie 倍速"]'), '导入本地 Lottie')
    rangeInput('input[aria-label="Lottie 倍速"]', 1.6)
    await wait(() => sel('input[aria-label="Lottie 倍速"]').value === '1.6', 'Lottie 倍速')
    sel('input[aria-label="Lottie 反向播放"]').click()
    await wait(() => sel('input[aria-label="Lottie 反向播放"]').checked, 'Lottie 反向播放')
    sel('.wb-save').click()
    await wait(() => sel('.wb-save')?.textContent === '已保存', '保存 Lottie')
    return window.errors
  }, movingBadge())
  assert.deepEqual(vector, [])
  const lottie = readTimeline(dir)
  const badge = lottie.shots.find((s) => s.graphic?.preset === 'lottie')
  assert.equal(badge.name, 'badge')
  assert.equal(badge.sourceDurationFrames, 48)
  assert.deepEqual(lottie.tracks.flatMap((track) => track.clips).find((c) => c.shotId === badge.id).parameters,
    { rate: 1.6, reverse: true })
  console.log('PASS local Lottie file selection, speed, reverse and save')
  const markupErrors = await page.evaluate(async (source) => {
    const { sel, wait, rangeInput } = window
    const input = sel('input[aria-label="导入 HTML 动画"]')
    const files = new DataTransfer()
    files.items.add(new File([source], 'card.html', { type: 'text/html' }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    const rate = 'input[aria-label="HTML 倍速"]'
    const title = 'input[aria-label="动效标题"]'
    await wait(() => sel(rate) && sel(title)?.value === '第一章', '导入本地 HTML')
    if (sel('input[aria-label="动效副标题"]')) throw Error('没有声明副标题')
    sel(title).focus()
    rangeInput(title, '动画标题')
    await wait(() => sel(title).value === '动画标题', 'HTML 标题')
    if (!sel('[aria-label="静态时间线"]')?.textContent.includes('已转换 3 段动画')) throw Error('时间线转换未完成')
    const price = 'input[aria-label="HTML 文字 price"]'
    if (sel(price)?.value !== '200') throw Error('未发现自定义 HTML 字段')
    sel(price).focus()
    rangeInput(price, '129')
    await wait(() => sel(price).value === '129', '自定义 HTML 字段')
    const choose = window.chooseKey = (root, name, value) => {
      const field = sel(root + 'select[aria-label="' + name + '"]')
      field.value = value
      field.dispatchEvent(new Event('change', { bubbles: true }))
    }
    sel('details[aria-label="编辑动画段"]').open = true
    const field = (name) => 'input[aria-label="动画段' + name + '"]'
    const applySegment = () => window.btn('应用此段', '.wb-tween').click()
    rangeInput(field('时长（秒）'), 1.3)
    applySegment()
    await wait(() => sel('.wb-tween [role="alert"]')?.textContent.includes('重叠'), '拒绝同属性时间重叠')
    rangeInput(field('时长（秒）'), .875)
    rangeInput(field('水平位移终点'), 170)
    choose('', '动画段缓动', 'power2.out')
    applySegment()
    const changed = () => !window.btn('恢复此段', '.wb-tween').disabled
    await wait(changed, '单独修改动画段')
    window.btn('恢复此段', '.wb-tween').click()
    await wait(() => !changed() && sel(field('水平位移终点')).value === '192', '还原动画段')
    window.btn('撤销', '.wb-tl-toolbar').click()
    await wait(() => changed() && sel(field('水平位移终点')).value === '170', '一步还原数值和缓动')
    choose('', '关键帧目标', 'product')
    await wait(() => sel('select[aria-label="元素动画预设"]'), '产品动画目标')
    choose('', '元素动画预设', 'rise_in')
    await wait(() => document.querySelectorAll('.wb-keyframe-row').length === 4 &&
      document.querySelectorAll('.wb-clip.selected .wb-keyframe-marker').length === 2, '图层动画与标记')
    rangeInput(rate, 1.2)
    await wait(() => sel(rate).value === '1.2', 'HTML 倍速')
    sel('input[aria-label="HTML 循环播放"]').click()
    await wait(() => sel('input[aria-label="HTML 循环播放"]').checked, 'HTML 循环播放')
    sel('.wb-save').click()
    await wait(() => sel('.wb-save')?.textContent === '已保存', '保存 HTML')
    return window.errors
  }, notationScene)
  assert.deepEqual(markupErrors, [])
  const html = readTimeline(dir)
  const card = html.shots.find((s) => s.graphic?.preset === 'html')
  assert.equal(card.graphic.scene.motion.length, 3)
  assert.ok(!JSON.stringify(card).includes('gsap.min.js'))
  assert.equal(card.name, 'card')
  assert.equal(card.sourceDurationFrames, 48)
  assert.equal(card.graphic.title, '第一章')
  assert.deepEqual(html.tracks.flatMap((track) => track.clips).find((c) => c.shotId === card.id).parameters,
    { title: '动画标题', texts: { price: '129' }, rate: 1.2, loop: true,
      tweens: { 1: { duration: .875, ease: 'power2.out', to: { x: 170 } } } })
  assert.equal(card.graphic.scene.motion[1].to.x, 192)
  assert.equal(card.graphic.texts.price, '200')
  const mainProduct = html.tracks.flatMap((track) => track.clips).find((c) => c.shotId === card.id)
  assert.equal(mainProduct.elementKeyframes.product.length, 4)
  assert.equal(mainProduct.keyframes, undefined)
  console.log('PASS local HTML selection, editable field discovery, title, rate, loop and save')
  const grading = await page.evaluate(async () => {
    const { sel, wait, rangeInput, btn } = window
    const panel = 'details[aria-label="调色"]'
    sel(panel + ' summary').click()
    const brightness = 'input[aria-label="调色亮度"]'
    const hue = 'input[aria-label="调色色相"]'
    rangeInput(brightness, 80)
    await wait(() => sel(brightness).value === '80' && !btn('重置调色', panel).disabled, '亮度')
    btn('重置调色', panel).click()
    await wait(() => sel(brightness).value === '100' && btn('重置调色', panel).disabled, '重置调色')
    rangeInput(hue, -35)
    await wait(() => sel(hue).value === '-35', '色相')
    sel('.wb-save').click()
    await wait(() => sel('.wb-save')?.textContent === '已保存', '保存调色')
    return window.errors
  })
  assert.deepEqual(grading, [])
  const graded = readTimeline(dir).tracks.flatMap((track) => track.clips).find((c) => c.shotId === card.id)
  assert.deepEqual(graded.appearance, { grade: { hue: -35 } })
  assert.equal(graded.parameters.title, '动画标题')
  console.log('PASS color controls, reset, saving the grade independently of HTML parameters')
  const nestedErrors = await page.evaluate(async () => {
    const { sel, wait, btn, rangeInput, chooseKey, shown } = window
    btn('存为子序列', '.wb-tl-toolbar').click()
    const asset = () => [...document.querySelectorAll('.wb-source')].find((el) => el.textContent.includes('子序列 3'))
    await wait(() => asset(), '另存为独立子序列')
    const edit = [...asset().querySelectorAll('button')].find((el) => el.textContent === '编辑')
    edit.click()
    const root = '.wb-seq-right '
    const price = root + 'input[aria-label="HTML 文字 price"]'
    await wait(() => shown(0) && sel(price)?.value === '129', '子场景保留主片段设置')
    sel(price).focus()
    rangeInput(price, '88')
    await wait(() => sel(price).value === '88', '子场景独立文案')
    rangeInput('.wb-seq-controls input', 17)
    await wait(() => shown(17) && sel(root + '.wb-keyframe-editor').textContent.includes('第 17 帧'), '子场景局部帧')
    chooseKey(root, '关键帧目标', 'price')
    await wait(() => sel(root + 'select[aria-label="元素动画预设"]'), '价格图层')
    chooseKey(root, '关键帧属性', 'transform.x')
    await wait(() => sel(root + 'select[aria-label="关键帧属性"]').value === 'transform.x', '内部元素横向移动')
    btn('记录').click()
    const key = root + 'input[aria-label="关键帧值"]'
    await wait(() => sel(key) && sel(root + '.wb-keyframe-row').innerText.includes('17'), '价格关键帧')
    sel(key).focus()
    rangeInput(key, -28)
    await wait(() => sel(key).value === '-28', '子场景价格移动 28 像素')
    btn('撤销').click()
    await wait(() => sel(key)?.value === '0', '撤销元素位置')
    btn('重做').click()
    await wait(() => sel(key)?.value === '-28' && sel(price).value === '88', '恢复元素位置')
    sel(key).scrollIntoView({ block: 'center' })
    btn('保存工程').click()
    await wait(() => sel('.wb-seq')?.textContent.includes('已保存整个工程'), '保存内部元素动画')
    return window.errors
  })
  assert.deepEqual(nestedErrors, [])
  const nestedSave = readTimeline(dir)
  const child = nestedSave.shots.find((s) => s.name === '子序列 3').sequence.tracks.flatMap((t) => t.clips)[0]
  assert.equal(child.parameters.texts.price, '88')
  assert.deepEqual(child.elementKeyframes.product, mainProduct.elementKeyframes.product)
  assert.deepEqual(child.elementKeyframes.price, [{ property: 'transform.x', frame: 17, value: -28, easing: 'linear' }])
  assert.deepEqual(nestedSave.tracks.flatMap((t) => t.clips).find((c) => c.id === graded.id), graded)
  console.log('PASS scoped HTML fields, element animation, clip markers, undo, redo and nested-only save')
  await snapshot('nested-elements')
  const mesh = await page.evaluate(async (encoded) => {
    const { btn, sel, wait, rangeInput, chooseKey } = window
    btn('返回主合成').click()
    await wait(() => !sel('.wb-seq'), '返回主合成导入模型')
    const files = new DataTransfer()
    files.items.add(new File([Uint8Array.from(atob(encoded), (s) => s.charCodeAt(0))], 'desk.glb', { type: 'model/gltf-binary' }))
    const input = sel('input[aria-label="导入 GLB 模型"]')
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    const yaw = 'input[aria-label="起始朝向"]'
    await wait(() => sel(yaw) && sel('[aria-label="GLB 信息"]')?.textContent.includes('6 个三角形'), '显示 GLB 模型详情')
    if (sel('select[aria-label="三维材质"]').value !== 'original') throw Error('导入后应保留原始材质')
    rangeInput(yaw, 55)
    await wait(() => sel(yaw).value === '55', '设置模型起始角')
    chooseKey('', '三维材质', 'metal')
    await wait(() => sel('select[aria-label="三维材质"]').value === 'metal', '设置模型材质')
    const angle = 'input[aria-label="主光方位"]', rough = 'input[aria-label="粗糙度偏移"]'
    sel(angle).closest('details').open = true
    rangeInput(angle, -52)
    await wait(() => sel(angle).value === '-52', '旋转主光源')
    rangeInput(rough, -.23)
    await wait(() => sel(rough).value === '-0.23', '偏移粗糙度')
    btn('还原素材灯光与表面', 'details').click()
    await wait(() => sel(angle).value === '0' && sel(rough).value === '0', '恢复原始布光')
    rangeInput(angle, 42)
    await wait(() => sel(angle).value === '42', '保存主光方位')
    const zoom = 'input[aria-label="镜头倍率"]'
    sel(zoom).closest('details').open = true
    rangeInput(zoom, 2.45)
    await wait(() => sel(zoom).value === '2.45', '三维镜头倍率')
    chooseKey('', '关键帧属性', 'camera.zoom')
    await wait(() => sel('select[aria-label="关键帧属性"]').value === 'camera.zoom', '镜头记录')
    btn('记录', '.wb-keyframe-editor').click()
    await wait(() => sel('input[aria-label="关键帧值"]')?.value === '2.45', '镜头关键帧默认值')
    chooseKey('', '关键帧目标', 'node-2')
    await wait(() => sel('select[aria-label="元素动画预设"]'), '选择 GLB 节点')
    if (sel('option[value="camera.zoom"]')) throw Error('镜头属性不能用于节点')
    chooseKey('', '元素动画预设', 'pulse')
    await wait(() => sel('option[value="node-2"]')?.textContent.includes('◆3'), '为模型节点添加缩放关键帧')
    sel('.wb-save').click()
    await wait(() => sel('.wb-save')?.textContent === '已保存', '保存模型')
    return window.errors
  }, glbFixture().toString('base64'))
  assert.deepEqual(mesh, [])
  const importedModel = readTimeline(dir)
  const asset = importedModel.shots.find((item) => item.name === 'desk')
  assert.equal(asset.graphic.model, 'glb')
  assert.equal(asset.graphic.glb.data, glbFixture().toString('base64'))
  const glbClip = importedModel.tracks.flatMap((t) => t.clips).find((c) => c.shotId === asset.id)
  assert.deepEqual(glbClip.parameters, { yaw: 55, surface: 'metal', keyAngle: 42, zoom: 2.45 })
  assert.equal(glbClip.keyframes[0].property, 'camera.zoom')
  assert.equal(glbClip.keyframes[0].value, 2.45)
  assert.deepEqual(glbClip.elementKeyframes['node-2'].map((k) => k.value), [1, 1.08, 1])
  console.log('PASS local GLB model selection, geometry summary, node animation, material, yaw and self-contained save')
  await snapshot('glb')
  const handles = await page.evaluate(async () => {
    const { sel, btn, wait, chooseKey, rangeInput } = window
    chooseKey('', '关键帧缓动', 'custom')
    await wait(() => sel('.wb-bezier'), '展开贝塞尔曲线')
    btn('快起', '.wb-bezier').click()
    const field = (id) => 'input[aria-label="贝塞尔 ' + id + '"]'
    await wait(() => sel(field('X1'))?.value === '0.16', '应用快起曲线')
    rangeInput(field('X2'), .78)
    await wait(() => sel(field('X2')).value === '0.78', '修改贝塞尔终点')
    sel('.wb-bezier').scrollIntoView({ block: 'center', behavior: 'instant' })
    const svg = sel('.wb-bezier svg')
    const project = (x, y) => {
      const point = new DOMPoint(14 + x * 200, 114 - y * 100).matrixTransform(svg.getScreenCTM())
      return { x: point.x, y: point.y }
    }
    return [project(.16, .78), project(.19, .68), project(.23, .71)]
  })
  const pointer = async (type, position) => {
    await page._client().send('Input.dispatchMouseEvent', {
      type, ...position, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
    })
    await page.evaluate(() => new Promise(requestAnimationFrame))
  }
  await pointer('mousePressed', handles[0])
  await pointer('mouseMoved', handles[1])
  await pointer('mouseMoved', handles[2])
  await pointer('mouseReleased', handles[2])
  const curve = await page.evaluate(async () => {
    const { sel, btn, wait } = window
    const points = () => [...document.querySelectorAll('.wb-bezier input')].map((el) => el.valueAsNumber)
    await wait(() => Math.abs(points()[0] - .23) < .012 && Math.abs(points()[1] - .71) < .012, '拖动曲线')
    const after = points()
    btn('撤销', '.wb-tl-toolbar').click()
    await wait(() => points()[0] === .16 && points()[1] === .78 && points()[2] === .78, '一步撤销拖动')
    btn('重做', '.wb-tl-toolbar').click()
    await wait(() => String(points()) === String(after), '还原曲线')
    sel('.wb-save').click()
    await wait(() => sel('.wb-save')?.textContent === '已保存', '保存贝塞尔曲线')
    return after
  })
  const curveClip = readTimeline(dir).tracks.flatMap((t) => t.clips).find((c) => c.id === glbClip.id)
  const easing = curveClip.elementKeyframes['node-2'][0].easing
  assert.deepEqual(bezierPoints(easing), curve)
  assert.deepEqual(curveClip.keyframes, glbClip.keyframes)
  const progress = await page.evaluate((easing) => {
    const effect = new KeyframeEffect(document.createElement('div'), [{ opacity: 0 }, { opacity: 1 }],
      { duration: 1000, easing, fill: 'both' })
    const animation = new Animation(effect)
    animation.pause()
    const samples = [.05, .1, .28, .5, .8, .99].map((t) => {
      animation.currentTime = t * 1000
      return [t, effect.getComputedTiming().progress]
    })
    animation.cancel()
    return samples
  }, easing)
  for (const [t, expected] of progress) assert.ok(Math.abs(easeProgress(t, easing) - expected) < .0001, 'CSS curve @' + t)
  await snapshot('curve')
  console.log('PASS Bézier graph, numeric controls, drag, single undo/redo, project save and browser timing', easing)
  await page.evaluate(async () => {
    window.sel('button[aria-label="时间采样与精确抽帧"]').click()
    await window.wait(() => document.querySelector('.wb-exposure[open]'), '时间采样')
    window.btn('8', '.wb-exposure').click()
    await window.wait(() => document.querySelector('.wb-proof img')?.naturalWidth === 640, '按快门抽帧')
    window.btn('采用 8 次采样', '.wb-exposure').click()
    await window.wait(() => !document.querySelector('.wb-exposure'), '关闭抽帧')
    const menu = window.sel('select[aria-label="成片导出引擎"]')
    menu.value = 'drawai-2x'
    menu.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise(requestAnimationFrame)
    window.btn('导出成片', 'header').click()
    await window.wait(() => document.body.innerText.includes('已提交导出') || document.body.innerText.includes('fine'), '提交精细导出')
  })
  assert.equal(exportsRequested.length, 1)
  assert.deepEqual([exportsRequested[0].backend, exportsRequested[0].scale], ['drawai', 2])
  assert.equal(exportsRequested[0].samples, 8)
  assert.equal(exportsRequested[0].shutter, .5)
  assert.equal(exportsRequested[0].sampleCaptions, false)
  console.log('PASS workbench checks a still and requests 2x + 8 temporal samples without changing the project')
  if (nativeOnly) {
    assert.ok(!existsSync(join(dir, 'entry.gen.jsx')) && !existsSync(process.env.DRAWAI_VIDEO_RUNTIME_DIR))
    console.log('PASS prebuilt editor and standalone player without a video runtime')
  }
} catch (error) {
  await snapshot('failure')
  throw error
} finally {
  await preview?.close()
  if (process.env.DRAWAI_KEEP_TEST_OUTPUT) console.log(dir)
  else rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
