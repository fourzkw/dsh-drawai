import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { runFfmpeg } from '../lib/motion/ffmpeg.js'
import { RenderJobs, jobFilmPath, ownedMovieFile } from '../lib/motion/jobs.js'
import { qaDir } from '../lib/motion/qa.js'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const fixture = await motionProjectBrowser('夜班车')
const { a, b, session } = fixture
try {
  const plan = await a.edit({ action: 'assist', assist: { title: '回家路上', durationFrames: 60 } })
  await a.edit({ action: 'apply', baseRevision: plan.revision, operations: plan.operations })
  const { timeline, revision: baseRevision } = await a.call('reload')
  const before = await a.call('check', { baseRevision })
  assert.ok(Array.isArray(before.issues) && !before.filmId && !before.stale)
  assert.match((await b.request('check', { baseRevision: 'old' })).payload.error, /工程已变化/)
  const draft = await a.call('check', { timeline, file: 'ignore.mp4' })
  assert.equal(draft.revision, null)
  assert.equal(draft.filmId, undefined)
  assert.equal((await a.call('reload')).revision, baseRevision)
  assert.equal(existsSync(qaDir(a.dir)), false)

  // A real encoded test signal and a deliberate pause. Register the file
  // exactly as an export would, without needing a production rendering job.
  const jobs = new RenderJobs()
  const job = await jobs.create({ dir: a.dir, kind: 'film' })
  const output = jobFilmPath(a.dir, job.id)
  mkdirSync(dirname(output), { recursive: true })
  const seconds = timeline.durationInFrames / timeline.fps
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=' + timeline.width + 'x' + timeline.height + ':r=' + timeline.fps,
    '-f', 'lavfi', '-i', 'sine=frequency=625:sample_rate=48000', '-t', String(seconds),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-c:a', 'aac', output], { cwd: dirname(output) })
  jobs.update(job, { status: 'done', endedAt: new Date().toISOString(), timelineRevision: baseRevision, output, outputOwned: true })
  assert.equal(ownedMovieFile(a.dir, job), output)
  assert.throws(() => ownedMovieFile(a.dir, { ...job, output: join(a.dir, 'elsewhere.mp4') }), /路径/)
  assert.throws(() => ownedMovieFile(a.dir, { ...job, id: '../other' }), /不存在/)
  // A different cut finished later. A late job must not displace this version.
  const other = await jobs.create({ dir: a.dir, kind: 'film' })
  const different = jobFilmPath(a.dir, other.id)
  mkdirSync(dirname(different), { recursive: true })
  copyFileSync(output, different)
  jobs.update(other, { status: 'done', endedAt: new Date().toISOString(), timelineRevision: 'other', output: different, outputOwned: true })
  assert.equal((await b.call('check', { baseRevision })).filmId, job.id)
  assert.match((await b.request('check', { baseRevision, filmId: '../other' })).payload.error, /当前工程版本/)
  assert.match((await a.request('check', { timeline, filmId: job.id })).payload.error, /当前工程版本/)
  const reader = await session('reader', 'read-only')
  assert.ok(!(await reader.call('check', { baseRevision })).filmId)
  assert.match((await reader.request('check', { baseRevision, filmId: job.id })).payload.error, /只读/)
  console.log('PASS 结构检查不写草稿，成片检查限定工程、任务、版本和权限')

  const actions = []
  const { page, stop, screenshot } = await a.open((body, send) => {
    actions.push(body)
    return send()
  })
  const widths = [320, 375, 390, 480, 560, 580, 640, 768, 910, 940, 1180, 1210, 1280, 1366, 1540, 1920]
  const failures = []
  for (const width of widths) {
    await page.setViewport({ width, height: 790, deviceScaleFactor: 1 })
    const size = await page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(done))
      const bar = one('.wb-header')
      const title = one('.wb-title')
      if (!title.dataset.original) title.dataset.original = title.textContent
      title.textContent = '假如你能看到和每个人剩余的见面次数 · 这是一段很长的工程名'
      const triggers = ['.wb-check-toggle', '.wb-creative-toggle', '.wb-save', '.wb-export', '.wb-more summary']
        .map((name) => document.querySelector(name).getBoundingClientRect())
      const height = bar.offsetHeight
      const overflow = Math.max(bar.scrollWidth - bar.clientWidth, ...triggers.map((r) => r.right - innerWidth))
      const visible = triggers.every((r) => r.left >= 0 && r.width > 16 && r.height > 20)
      title.textContent = title.dataset.original
      return { width: innerWidth, height, overflow, visible }
    })
    if (size.height > 53 || size.overflow > 1 || !size.visible) failures.push(size)
  }
  assert.deepEqual(failures, [], '顶部操作换行或溢出 ' + JSON.stringify(failures))
  await page.setViewport({ width: 390, height: 695, deviceScaleFactor: 1 })
  await page.evaluate(async () => {
    document.documentElement.dataset.drawaiTheme = 'light'
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const drawers = [one('.wb-inspector'), one('.wb-library')].filter(Boolean)
    await Promise.all(drawers.flatMap((el) => el.getAnimations()).map((animation) => animation.finished.catch(() => {})))
    if (document.querySelectorAll('button[aria-label="撤销"]').length !== 1 ||
      document.querySelectorAll('button[aria-label="重做"]').length !== 1) throw Error('撤销或重做入口重复')
    const menu = one('.wb-more')
    if (menu.open || one('.wb-candidate-toggle').offsetWidth) throw Error('非常用操作没有默认收起')
    menu.querySelector('summary').click()
    await until(() => menu.open && button('导出剪映草稿').offsetWidth, '导出设置')
    for (const text of ['工程规格', '镜头候选', '时间采样与精确抽帧', '导出剪映草稿']) {
      const el = button(text, '.wb-more')
      if (!el || !el.offsetWidth || !menu.contains(document.elementFromPoint(el.getBoundingClientRect().x + 10,
        el.getBoundingClientRect().y + 8))) throw Error(text + ' 不可操作')
    }
  })
  await screenshot('workbench-menu-mobile')
  await page.evaluate(async () => {
    const summary = one('.wb-more summary')
    summary.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    if (one('.wb-more').open || document.activeElement !== summary) throw Error('Esc 应收起菜单并回到更多')
    summary.click()
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    if (one('.wb-more').open) throw Error('点击外部没有关闭菜单')
    document.documentElement.dataset.drawaiTheme = 'dark'
  })
  console.log('PASS 16 种宽度的单行工具栏、窄屏菜单、按键与焦点')
  await page.setViewport({ width: 1366, height: 790, deviceScaleFactor: 1 })
  await screenshot('workbench-compact')
  await page.evaluate(async () => {
    one('.wb-check-toggle').click()
    await until(() => one('.wb-check-film'), '工程检查')
    if (!one('.wb-checks[open]')) throw Error('检查对话框没有打开')
    one('.wb-check-film').click()
  })
  let state
  for (let i = 0; i < 300; i++) {
    state = await page.evaluate(() => {
      const text = one('.wb-checks')?.innerText
      return { text, busy: !!one('.wb-checks [role=status]'), jump: !!one('.wb-checks .wb-jump') }
    })
    if (!state.busy && !state.text?.includes('检测中')) break
    await new Promise((done) => setTimeout(done, 200))
  }
  assert.match(state.text, /LUFS/)
  assert.match(state.text, /dBFS/)
  assert.match(state.text, /纯黑段/)
  assert.doesNotMatch(state.text, /近乎空白|画面变化很少|动能量|assist-/)
  assert.ok(state.jump, state.text)
  await screenshot('workbench-checks')
  await page.setViewport({ width: 390, height: 786, deviceScaleFactor: 1 })
  await page.evaluate(async () => {
    document.documentElement.dataset.drawaiTheme = 'light'
    const box = one('.wb-checks')
    if (box.scrollWidth > box.clientWidth + 1) throw Error('窄屏检查面板溢出')
    if (box.getBoundingClientRect().bottom > innerHeight) throw Error('检查按钮被遮挡')
  })
  await screenshot('workbench-checks-mobile')
  await page.evaluate(async () => {
    one('.wb-checks .wb-jump').click()
    await until(() => !one('.wb-checks'), '定位后返回时间线')
    if (window.errors.length) throw Error(JSON.stringify(window.errors))
  })
  await stop()
  assert.equal(actions.filter((body) => body.action === 'check').length, 2)
  assert.ok(!actions.some((body) => ['render', 'save', 'creative'].includes(body.action)))
  assert.equal(existsSync(join(qaDir(a.dir), 'report.json')), false)
  assert.equal((await a.call('reload')).revision, baseRevision)
  const tool = (name, args) => fixture.host.tool('a', name, { path: fixture.project.path, ...args })
  const inspect = (file) => tool('motion_qa', { action: 'inspect', ...(file && { file }) })
  const checked = JSON.parse((await inspect()).details)
  assert.equal(checked.file, output, '默认选择本版本的整片')
  assert.equal(checked.timelineRevision, baseRevision)
  assert.ok(checked.quality.analysis.frameQa)
  const previous = readFileSync(join(qaDir(a.dir), 'report.json'), 'utf8')
  const change = await b.call('creative', { baseRevision, patch: { direction: '换一班车' } })
  const next = await a.call('check', { baseRevision: change.revision })
  assert.ok(next.stale && !next.filmId)
  assert.match((await a.request('check', { baseRevision: change.revision, filmId: job.id })).payload.error, /当前工程版本/)
  await assert.rejects(inspect(), /当前版本/)
  await assert.rejects(tool('motion_audio_verify', {}), /当前版本/)
  await assert.rejects(tool('motion_export', { action: 'run' }), /当前版本/)
  const reference = JSON.parse((await inspect(output)).details)
  assert.equal(reference.persisted, false)
  assert.notEqual(reference.timelineRevision, change.revision)
  assert.equal(reference.quality.analysis.frameQa, false)
  assert.equal(readFileSync(join(qaDir(a.dir), 'report.json'), 'utf8'), previous)
  const saved = JSON.parse((await tool('motion_qa', { action: 'report' })).details)
  assert.equal(saved.revision, baseRevision)
  assert.equal(saved.stale, true)
  assert.equal(saved.currentRevision, change.revision)
  for (const select of ['qa', 'quality']) assert.equal((await a.edit({ action: 'query', select })).items[0].stale, true)
  console.log('PASS 工具与工作台同选当前版本，指定旧片只作对照，旧报告与新时间线隔离')
  console.log('PASS Chrome 实测黑场定位、响度和峰值、窄屏布局、旧成片失效，未改时间线')
} finally { await fixture.close() }
