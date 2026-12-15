// Exercise the same draft and revision checks in a real workbench and two hosts.
import assert from 'node:assert/strict'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const f = await motionProjectBrowser('海上来信 · 标题试排')
let capture
try {
  const { a, b } = f
  const html = `<section data-width="1280" data-height="720" data-duration="6">
    <svg width="1280" height="720" viewBox="0 0 1280 720">
      <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#274961"/><stop offset="1" stop-color="#f5b594"/>
      </linearGradient></defs>
      <rect width="1280" height="720" fill="url(#sky)"/>
      <circle id="sun" cx="873" cy="230" r="127" fill="#ffe7ac"/>
      <path d="M0 412L334 388L483 351L828 414L1152 373L1280 326V720H0Z" fill="#476073"/>
      <path d="M0 409H1280V720H0Z" fill="#2e6376"/>
      <path d="M0 442Q312 580 716 467Q1170 380 1280 459V720H0Z" fill="#265667"/>
      <path d="M0 549Q275 424 845 576Q1118 660 1280 549V720H0Z" fill="#163446"/>
      <path d="M468 453L573 296V453Z M587 353V453H641Z M457 464H663L631 493H492Z" fill="#fff8d9"/>
    </svg>
    <script>const tl=gsap.timeline({paused:true});tl.to('#sun',{attr:{cy:365},duration:6},0)</script></section>`
  const seed = await a.edit({ action: 'apply', baseRevision: (await a.call('reload')).revision, operations: [
    { op: 'create_web_scene', role: 'main', sourceId: 'sea', clipId: 'coast', name: '海上来信', html },
    { op: 'add_caption', captionId: 'line', startFrame: 0, endFrame: 177, text: '那天黄昏，港口的风小了一些。' },
  ] })
  const baseRevision = seed.revision
  assert.ok(baseRevision)
  const input = { baseRevision, lines: ['岛屿'], startFrame: 0, totalFrames: 180 }
  const rejected = async (context, fields, pattern) => assert.match((await context.request('title-layout', fields)).payload.error, pattern)
  await rejected(a, { ...input, lines: [' |foo'] }, /标题/)
  await rejected(a, { ...input, lines: Array(10).fill('test') }, /9 行/)
  await rejected(a, { ...input, lines: [{ assetId: 'sea' }] }, /格式/)
  await rejected(a, { ...input, totalFrames: -1 }, /时长/)
  await rejected(a, { ...input, baseRevision: 'expired' }, /工程版本/)
  const reader = await f.session('reader', 'read-only')
  await rejected(reader, input, /不允许/)
  const { page, screenshot } = await a.open()
  capture = screenshot
  await page.setViewport({ width: 1366, height: 895, deviceScaleFactor: 1 })
  await page.evaluate(async () => {
    window.openTitles = async () => {
      button('标题试排').click()
      await until(() => one('.wb-titles[open]'), '打开试排')
    }
    window.titleButton = (text) => button(text, '.wb-titles')
    window.reviewLayout = async () => {
      change(one('.wb-titles textarea'), '离岸｜DEPARTURE\n等一场日落 ｜ DUSK\n归港｜RETURN')
      await until(() => !titleButton('预览试排').disabled, '预览入口')
      titleButton('预览试排').click()
      const start = performance.now()
      while (!one('.wb-titles [role="alert"]') && !one('.wb-titles img')?.naturalWidth &&
        performance.now() - start < 65000) await new Promise((ok) => setTimeout(ok, 100))
      if (!one('.wb-titles img')?.naturalWidth) throw Error('取图失败 ' + one('.wb-titles').innerText)
      const rows = [...document.querySelectorAll('.wt-paper li')]
      if (rows.length !== 3 || !rows.every((node) => /[左右]上/.test(node.innerText)) ||
        !one('.wt-paper').innerText.includes('9 帧')) throw Error('时段与字幕避让 ' + one('.wt-paper').innerText)
      const image = one('.wt-paper img')
      const first = image.src
      rows[2].querySelector('button').click()
      await until(() => image.src !== first && image.alt.includes('归港') && image.naturalWidth, '选择第三段')
      rows[2].querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
      await until(() => image.alt.includes('等一场日落') && image.naturalWidth, '键盘回到第二段')
    }
    selectClip()
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await openTitles()
    titleButton('所选片段').click()
    await until(() => one('.wt-pair label:last-child input').value === '180', '目标片段帧数')
    await reviewLayout()
  })
  assert.equal((await b.call('reload')).revision, baseRevision, 'preview must not persist')
  await screenshot('studio-titles')
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 })
  await page.evaluate(async () => {
    const paper = one('.wt-paper')
    paper.scrollIntoView({ block: 'start' })
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const panel = one('.wb-titles main')
    if (panel.scrollWidth > panel.clientWidth + 1 || !titleButton('加入时间线').clientWidth) throw Error('手机宽度')
  })
  await screenshot('studio-titles-mobile')
  await page.evaluate(async () => {
    change(one('.wb-titles textarea'), '修改后的文字')
    await until(() => !titleButton('加入时间线'), '修改文字使上次预览失效')
    titleButton('取消').click()
    await until(() => !one('.wb-titles'), '取消')
  })
  assert.equal((await b.call('reload')).revision, baseRevision)
  await page.setViewport({ width: 1366, height: 895, deviceScaleFactor: 1 })
  await page.evaluate(async () => {
    await openTitles()
    await reviewLayout()
    titleButton('加入时间线').click()
    window.clipCount = () => document.querySelectorAll('.wb-clip:not(.audio):not(.caption)').length
    await until(() => !one('.wb-titles') && clipCount() === 4, '加入三个标题')
    one('[aria-label="撤销"]').click()
    await until(() => clipCount() === 1, '整体撤销')
    one('[aria-label="重做"]').click()
    await until(() => clipCount() === 4, '整体重做')
    if (one('.wb-save.dirty')) one('.wb-save').click()
    await until(() => !one('.wb-save.dirty') && one('.wb-save:disabled'), '保存')
  })
  const saved = await b.call('reload')
  assert.notEqual(saved.revision, baseRevision)
  const labels = saved.timeline.shots.filter((s) => s.graphic?.preset === 'lowerThird')
  assert.deepEqual(labels.map((s) => s.graphic.title), ['离岸', '等一场日落', '归港'])
  assert.deepEqual(labels.map((s) => s.graphic.subtitle), ['DEPARTURE', 'DUSK', 'RETURN'])
  const clips = saved.timeline.tracks.flatMap((t) => t.clips).filter((v) => v.id !== 'coast').sort((a, b) => a.startFrame - b.startFrame)
  assert.equal(clips.length, 3)
  assert.equal(clips[2].startFrame + clips[2].durationFrames, 180)
  assert.ok(clips[1].durationFrames > clips[0].durationFrames)
  await rejected(b, { baseRevision, checkOnly: true }, /工程版本/)
  await screenshot('studio-titles-editor')
  console.log('PASS 两工作区标题试排，三段时长', clips.map((c) => c.durationFrames), '九帧测量、字幕避让、修改失效、取消、撤销重做、只读和版本冲突')
} catch (error) {
  await capture?.('studio-titles-failure').catch(() => {})
  throw error
} finally { await f.close() }
