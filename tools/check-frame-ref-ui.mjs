// Exercise the real editor with a project shared by two independent sessions.
import assert from 'node:assert/strict'
import { parseFragment } from 'parse5'
import { compileWebScene } from '../src/motion/web-scene.js'
import { parseFrameRef, validateFrameRef } from '../src/motion/frame-ref.js'
import { motionProjectBrowser } from './motion-project-browser.mjs'
import { movingScene } from './motion-html-fixture.mjs'

const fixture = await motionProjectBrowser('Frame reference')
const { a, b, session, project } = fixture
try {
  await a.call('save', { baseRevision: (await a.call('reload')).revision, operations: [
    { op: 'create_graphic', sourceId: 'title', name: 'News', graphic: { preset: 'title', title: 'News' }, durationFrames: 60 },
    { op: 'insert_clip', clipId: 'main', role: 'main', shotId: 'title', startFrame: 0, durationFrames: 60 },
    { op: 'create_graphic', sourceId: 'card', name: 'Card', graphic: compileWebScene(parseFragment(movingScene)) },
    { op: 'insert_clip', clipId: 'overlay', role: 'overlay', shotId: 'card', startFrame: 2, durationFrames: 36 },
    { op: 'add_caption', subtitleId: 'caption', shotId: 'card', text: 'Headline', startFrame: 2, endFrame: 32 },
  ] })
  const { timeline, revision } = await a.call('reload')
  const verify = (json, expected) => {
    const ref = parseFrameRef(json)
    validateFrameRef(ref, { timeline, projectId: project.id, currentRevision: revision })
    assert.deepEqual(ref, { ...expected, revision, projectId: project.id })
  }

  const { page, stop } = await a.open()
  await page.setViewport({ width: 375, height: 760, deviceScaleFactor: 1 })
  const primary = await page.evaluate(async () => {
    window.language = detail => dispatchEvent(new CustomEvent('drawai:language', { detail }))
    window.openRef = async (scope = '.wb-more') => {
      if (scope === '.wb-more') one('.wb-more summary').click()
      const trigger = button('复制帧锚点', scope)
      if (!trigger) throw Error('Missing frame reference trigger in ' + scope)
      if (scope === '.wb-more') {
        const box = trigger.getBoundingClientRect()
        if (!trigger.contains(document.elementFromPoint(box.x + 8, box.y + 8))) throw Error('Unreachable frame menu')
      }
      trigger.click()
      await until(() => one('.wb-frame-ref[open]'), 'frame reference dialog')
    }
    window.closeRef = async () => {
      button('关闭', '.wb-frame-ref').click()
      await until(() => !one('.wb-frame-ref'), 'dialog dismissed')
    }
    window.jsonField = () => one('.wb-frame-ref textarea')
    window.step = (key = 'ArrowRight') => one('.wb-root').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    language('zh')
    await until(() => button('复制帧锚点', '.wb-more'), 'localized menu')
    await openRef()
    await until(jsonField, 'automatic single clip')
    const dialog = one('.wb-frame-ref')
    if (dialog.scrollWidth > dialog.clientWidth || dialog.offsetWidth > innerWidth) throw Error('Narrow dialog overflow')
    language('en')
    await until(() => button('Copy', '.wb-frame-ref'), 'English command')
    if (/[\u4e00-\u9fff]/.test(dialog.innerText) || !dialog.innerText.includes('Paste the frameRef')) throw Error(dialog.innerText)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied = text } } })
    button('Copy', '.wb-frame-ref').click()
    await until(() => one('.wb-frame-ref [role=status]')?.textContent === 'Copied', 'copied')
    language('zh')
    await until(() => button('关闭', '.wb-frame-ref'), 'Chinese command')
    await closeRef()
    return window.copied
  })
  verify(primary, { clipId: 'main', globalFrame: 0, localFrame: 0 })
  await page.setViewport({ width: 1440, height: 820, deviceScaleFactor: 1 })
  const refs = await page.evaluate(async () => {
    step(); step(); step()
    await openRef()
    await until(() => one('.wb-frame-ref select'), 'ambiguous clips')
    if (one('.wb-frame-ref select').value || jsonField()) throw Error('Ambiguous clip was auto-selected')
    change(one('.wb-frame-ref select'), 'overlay')
    await until(jsonField, 'choose overlay')
    const fields = document.querySelectorAll('.wb-frame-ref select')
    change(fields[1], 'product')
    change(fields[2], 'caption')
    await until(() => jsonField().value.includes('cueId'), 'caption selected')
    navigator.clipboard.writeText = async () => { throw new Error('denied') }
    button('复制', '.wb-frame-ref').click()
    await until(() => one('.wb-frame-ref [role=status]')?.textContent.includes('手动复制'), 'clipboard fallback')
    const input = jsonField()
    if (document.activeElement !== input || input.selectionStart || input.selectionEnd !== input.value.length)
      throw Error('Manual copy did not select all JSON')
    const combined = input.value
    await closeRef()
    selectClip(0)
    if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
    await until(() => one('[aria-label="关键帧目标"]'), 'element inspector')
    change(one('[aria-label="关键帧目标"]'), 'product')
    await openRef('.wb-inspector')
    await until(jsonField, 'element selection')
    const element = jsonField().value
    await closeRef()
    const caption = one('.wb-clip.caption')
    caption.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    window.dispatchEvent(new PointerEvent('pointerup'))
    await until(() => one('.wb-clip.caption.selected'), 'caption inspector')
    await openRef('.wb-inspector')
    await until(jsonField, 'bound caption selection')
    const subtitle = jsonField().value
    await closeRef()
    step('ArrowLeft'); step('ArrowLeft')
    await openRef()
    await until(() => one('.wb-frame-ref').innerText.includes('所选字幕内'), 'outside selected caption')
    if (jsonField()) throw Error('Unrelated anchor at wrong frame')
    await closeRef()
    one('.wb-more summary').click()
    button('导出规格', '.wb-more').click()
    await until(() => one('[aria-label="导出帧率"]'), 'export preset')
    change(one('[aria-label="导出帧率"]'), '60')
    await until(() => one('.wb-save.dirty'), 'dirty')
    await openRef()
    await until(() => one('.wb-frame-ref').innerText.includes('请先保存修改'), 'draft blocked')
    if (jsonField()) throw Error('Copied an unsaved revision')
    return { combined, element, subtitle }
  })
  const onOverlay = { clipId: 'overlay', globalFrame: 3, localFrame: 1 }
  verify(refs.combined, { ...onOverlay, elementId: 'product', cueId: 'caption' })
  verify(refs.element, { ...onOverlay, elementId: 'product' })
  verify(refs.subtitle, { ...onOverlay, cueId: 'caption' })
  await stop()
  const query = await b.edit({ action: 'query', frameRef: refs.combined, select: 'elements' })
  assert.deepEqual(query.frameRef, parseFrameRef(refs.combined))
  assert.deepEqual(query.items.map(item => item.id), ['product'])
  assert.equal((await b.call('reload')).revision, revision, 'dialog must never save drafts')
  const reader = await session('reader', 'read-only')
  const view = await reader.open()
  const ref = await view.page.evaluate(async () => {
    one('.wb-more summary').click()
    button('复制帧锚点', '.wb-more').click()
    await until(() => one('.wb-frame-ref textarea'), 'read-only reference')
    return one('.wb-frame-ref textarea').value
  })
  assert.equal(ref, primary)
  await b.call('save', { baseRevision: revision, operations: [{ op: 'set_render_settings', render: { fps: 60 } }] })
  await view.page.evaluate(async () => {
    button('复制', '.wb-frame-ref').click()
    await until(() => one('.wb-frame-ref')?.innerText.includes('无法确认当前工程版本'), 'remote version changed')
    if (one('.wb-frame-ref textarea')) throw Error('Stale reference copied')
  })
  console.log('PASS frame reference selection, clipboard fallback, bilingual narrow screen, draft and revision guards')
} finally { await fixture.close() }
