// Search, select, append, undo and verify the saved order using the actual editor.
import assert from 'node:assert/strict'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const fixture = await motionProjectBrowser('回家的路')
const { a } = fixture
try {
  const empty = await a.open()
  await empty.page.setViewport({ width: 1366, height: 810, deviceScaleFactor: 1 })
  await empty.page.evaluate(async () => {
    await until(() => one('.wb-source-empty') && one('.wb-tips'), '新工程入口')
    if (one('.wb-library-search,.wb-library-filters,.wb-arrange') || one('.wb-tips').open)
      throw Error('空工程无需筛选、追加或展开教程')
    one('.wb-tips summary').click()
    if (!one('.wb-tips').open || !one('.wb-tips').innerText.includes('分割')) throw Error('找不到分割快捷键')
    one('.wb-tips summary').click()
  })
  await empty.screenshot('workbench-start')
  await empty.stop()

  const { revision } = await a.call('reload')
  const names = ['雨夜 A', '车站', '雨夜 B', '午后']
  await a.edit({ action: 'apply', baseRevision: revision, operations: [
    ...names.map((name, i) => ({ op: 'create_graphic', sourceId: 'title-' + i, name,
      graphic: { preset: 'title', title: name }, durationFrames: 30 })),
    { op: 'insert_clip', role: 'main', shotId: 'title-3', clipId: 'opening', startFrame: 0, durationFrames: 30 },
  ] })
  const { page, screenshot } = await a.open()
  await page.setViewport({ width: 1366, height: 810, deviceScaleFactor: 1 })
  await page.evaluate(async () => {
    const find = (text) => change(one('.wb-library-search input'), text)
    const count = (n) => one('.wb-arrange')?.textContent.includes(n + ' 项')
    await until(() => count(3), '自动跳过已上轨素材')
    find('Ａ 雨夜')
    await until(() => count(1) && one('.wb-source-name').innerText === '雨夜 A', '全角字母与多关键词')
    find('查不到')
    await until(() => button('清除筛选') && !one('.wb-arrange'), '无结果时不能加入隐藏项')
    button('清除筛选').click()
    await until(() => count(3), '清空筛选')
    find('雨夜')
    await until(() => count(2) && document.querySelectorAll('.wb-source').length === 2, '雨夜筛选')
    if (one('.wb-library-filter .count').textContent !== '2') throw Error('分类数量与实际结果不一致')
  })
  await screenshot('workbench-filter')
  await page.evaluate(async () => {
    const clips = () => document.querySelectorAll('.wb-clip:not(.caption):not(.audio)').length
    one('.wb-arrange').click()
    await until(() => clips() === 3 && !one('.wb-arrange') && one('.wb-save.dirty'), '批量追加')
    button('撤销').click()
    await until(() => clips() === 1 && one('.wb-arrange'), '整组撤销')
    button('重做').click()
    await until(() => clips() === 3 && !one('.wb-arrange'), '整组重做')
    one('.wb-save').click()
    await until(() => !one('.wb-save.dirty'), '保存')
  })
  const { timeline } = await a.call('reload')
  assert.deepEqual(timeline.tracks[0].clips.map((clip) => clip.shotId), ['title-3', 'title-0', 'title-2'])
  assert.equal(timeline.shots.length, 4)
  console.log('PASS 空工程、剪辑技巧、多关键词筛选、追加范围和顺序、撤销重做与保存')
} finally { await fixture.close() }
