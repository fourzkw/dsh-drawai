import assert from 'node:assert/strict'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const fixture = await motionProjectBrowser('DrawAI · 编辑代码')
const { a, b } = fixture
try {
  const source = 'ctx.fillStyle=require("./ink")\nctx.fillRect(12,9,160,120)'
  const modules = { ink: 'module.exports="#102040"' }
  const initial = await a.edit({ action: 'apply', baseRevision: (await a.call('reload')).revision,
    operations: [{ op: 'create_code_scene', sourceId: 'card', clipId: 'card-a', name: '墨色', runtime: 'canvas',
      role: 'main', durationFrames: 40, source, modules }] })
  assert.equal(initial.success, true, JSON.stringify(initial.codePreview))
  const { page } = await a.open()
  await page.evaluate(async () => {
    selectClip()
    if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
    window.codeEditor = () => one('[aria-label="代码场景源码"]')
    await until(() => codeEditor(), '代码属性')
    codeEditor().closest('details').open = true
    change(one('[aria-label="场景代码文件"]'), 'module.ink')
    await until(() => codeEditor().value.includes('#102040'), '读取模块')
    change(codeEditor(), 'const x=0\nthrow Error("ink failure")')
    await until(() => one('[data-code-review="error"]')?.textContent.includes('ink failure'), '自动试绘错误')
    if (!button('应用源码').disabled) throw Error('错误草稿未阻止应用')
    button('定位第 2 行').click()
    if (codeEditor().selectionStart !== 10) throw Error('行号不准确')
    change(codeEditor(), 'module.exports="#3477ee"')
    await until(() => one('[data-code-review="passed"]') && !button('应用源码').disabled, '自动重试')
    if (one('.wb-save.dirty')) throw Error('未应用的草稿进入时间线')
  })
  assert.equal((await b.call('reload')).revision, initial.revision)
  await page.evaluate(async () => {
    button('放弃输入').click()
    await until(() => !one('[data-code-review]') && codeEditor().value.includes('#102040'), '丢弃')
    change(codeEditor(), 'module.exports="#ee6633"')
    await until(() => one('[data-code-review="passed"]') && !button('应用源码').disabled, '再次试绘')
    button('应用源码').click()
    await until(() => !one('[data-code-review]') && one('.wb-save.dirty'), '应用')
    one('button[aria-label="撤销"]').click()
    await until(() => codeEditor()?.value.includes('#102040'), '撤销')
    one('button[aria-label="重做"]').click()
    await until(() => codeEditor()?.value.includes('#ee6633'), '重做')
    one('.wb-save').click()
    await until(() => !one('.wb-save.dirty'), '保存')
  })
  const saved = (await b.call('reload')).timeline.shots.find((v) => v.id === 'card').graphic.program
  assert.equal(saved.source, source)
  assert.equal(saved.modules.ink, 'module.exports="#ee6633"')
  console.log('PASS editor module preview, line selection, correction, discard, apply, undo/redo and persistence')
} finally { await fixture.close() }
