// Drive the bundled workbench and a real project. Capture the final request without encoding a large movie.
import assert from 'node:assert/strict'
import { BIT_DEPTH_PIXEL_FORMAT } from '../src/motion/render-settings.js'
import { motionProjectBrowser } from './motion-project-browser.mjs'

const fixture = await motionProjectBrowser('导出规格')
const { a, b, session } = fixture
try {
  const baseRevision = (await a.call('reload')).revision
  await a.call('save', { baseRevision, operations: [
    { op: 'set_project_spec', spec: { width: 540, height: 960, fps: 24, duration: 3 } },
    { op: 'set_render_settings', render: { scale: 1, samples: 2, shutter: .25 } },
  ] })
  const { timeline: original } = await a.call('reload')
  const saves = [], renders = []
  const { page, stop } = await a.open((body, send) => {
    if (body.action === 'save') saves.push(body.operations)
    if (body.action === 'render') {
      renders.push(body)
      return { ok: true, job: { id: 'preset83', kind: 'film', backend: 'drawai', status: 'done' } }
    }
    return send()
  })
  await page.setViewport({ width: 375, height: 760, deviceScaleFactor: 1 })
  await page.evaluate(async () => {
    window.language = detail => dispatchEvent(new CustomEvent('drawai:language', { detail }))
    window.field = name => one('.wb-inspector select[aria-label="' + name + '"]')
    window.openSettings = async name => {
      one('.wb-more summary').click()
      const target = button(name, '.wb-more')
      const r = target.getBoundingClientRect()
      if (!target.contains(document.elementFromPoint(r.x + 10, r.y + 8))) throw Error('Unreachable menu action ' + name)
      target.click()
      await until(() => one('.wb-inspector.open h4')?.textContent === name, name)
    }
    await until(() => one('.wb-inspector').inert, '窄屏收起属性')
    language('zh')
    await until(() => button('导出规格', '.wb-more'), '中文菜单')
    if (one('.wb-export-spec').offsetWidth) throw Error('窄屏摘要挤占顶部操作')
    await openSettings('导出规格')
    if (field('导出分辨率').value || field('导出帧率').value ||
        !field('导出帧率').selectedOptions[0].textContent.includes('24 fps')) throw Error('未跟随工程')
    change(field('导出分辨率'), '4k')
    change(field('导出帧率'), '60')
    const formats = field('导出色深')
    change(formats, formats.options[1].value)
    await until(() => one('.wb-inspector').innerText.includes('High 10'), 'H.264 提示')
    language('en')
    await until(() => field('Export bit depth') && field('Export codec'), 'live language switch')
    const text = one('.wb-inspector').innerText
    if (/[\u4e00-\u9fff]/.test(text) || !text.includes('Borders') || !text.includes('audio timing') ||
        !text.includes('output bit depth')) throw Error('English inspector ' + text)
    change(field('Export codec'), 'av1')
    await until(() => one('.wb-inspector [role=note]')?.textContent.includes('AV1 encodes'), 'AV1 note')
    change(field('Export codec'), 'h265')
    await until(() => one('.wb-export-spec').textContent.includes('4K · 60 fps · 10-bit · H.265'), 'summary')
  })
  await page.setViewport({ width: 1440, height: 840, deviceScaleFactor: 1 })
  await page.evaluate(async () => {
    await until(() => one('.wb-export-spec').offsetWidth, 'desktop summary')
    await openSettings('Project settings')
    if (one('.wb-inspector [name=fps]').value !== '24' || one('.wb-inspector [name=width]').value !== '540')
      throw Error('Export settings changed the project')
    one('.wb-export-spec').click()
    await until(() => field('Export frame rate')?.value === '60', 'open from summary')
    language('zh')
    await until(() => button('导出规格', '.wb-more'), '切回中文')
    one('.wb-more summary').click()
    change(one('select[aria-label="成片导出引擎"]'), 'drawai-2x')
    button('时间采样与精确抽帧', '.wb-more').click()
    await until(() => one('.wb-exposure[open]'), '时间采样')
    button('8', '.wb-exposure').click()
    await until(() => button('采用 8 次采样', '.wb-exposure'), '8 次')
    button('采用 8 次采样', '.wb-exposure').click()
    await until(() => !one('.wb-exposure'), '关闭时间采样')
    one('.wb-export').click()
    await until(() => document.body.innerText.includes('preset83'), '保存并导出')
  })
  const pixelFormat = BIT_DEPTH_PIXEL_FORMAT[10]
  const patches = changes => changes.map(render => ({ op: 'set_render_settings', render }))
  assert.deepEqual(saves, [patches([{ width: 3840, height: 2160 }, { fps: 60 }, { pixelFormat }, { codec: 'av1' }, { codec: 'h265' }])])
  const saved = await b.call('reload')
  assert.deepEqual(saved.timeline, { ...original, render: { ...original.render, width: 3840, height: 2160, fps: 60, pixelFormat, codec: 'h265' } })
  assert.equal(renders.length, 1)
  const [request] = renders
  assert.deepEqual([request.baseRevision, request.backend, request.scale, request.samples], [saved.revision, 'drawai', 2, 8])
  for (const key of ['codec', 'pixelFormat', 'width', 'height', 'fps', 'render']) assert.ok(!(key in request), key)
  await page.evaluate(async () => {
    change(field('导出分辨率'), '')
    change(field('导出帧率'), '')
    await until(() => one('.wb-export-spec').textContent.includes('540×960 · 24 fps'), '跟随工程')
    one('.wb-save').click()
    await until(() => !one('.wb-save.dirty'), '保存跟随工程')
  })
  assert.deepEqual(saves[1], patches([{ width: null, height: null }, { fps: null }]))
  assert.deepEqual((await b.call('reload')).timeline.render, { ...original.render, codec: 'h265', pixelFormat })
  await stop()

  const reader = await session('reader', 'read-only')
  const view = await reader.open()
  await view.page.evaluate(async () => {
    one('.wb-export-spec').click()
    await until(() => one('.wb-inspector select'), '只读导出规格')
    const fields = [...document.querySelectorAll('.wb-inspector select')]
    if (fields.length !== 4 || !fields.every(el => el.disabled) || fields[3].value !== 'h265')
      throw Error('只读设置未保留或可修改')
  })
  console.log('PASS 工作台中英文导出规格、窄屏入口、工程隔离、临时采样与超采样、清除覆盖和只读回显')
} finally { await fixture.close() }
