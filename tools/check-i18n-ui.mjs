import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withCanvas } from './canvas-browser.mjs'
import { startStudio } from '../lib/studio/server.js'

// Both surfaces use the production picker. A project title and a shape label
// intentionally match UI message keys to catch accidental content translation.
const home = mkdtempSync(join(tmpdir(), 'drawai-lang-ui-'))
process.env.DRAWAI_HOME = home
delete process.env.DSH_HOME
delete process.env.DRAWAI_PROJECT_LIBRARY
const node = { id: 'label', x: 70, y: 130, w: 136, h: 64, label: '文件', style: 'rounded=1;fontSize=16;' }
let studio
try {
  await withCanvas({ nodes: [node] }, async ({ page, waitFor, evaluate, tick }) => {
    async function choose(language) {
      await waitFor(() => document.querySelector('.drawai-language select') !== null)
      await evaluate(language => {
        const picker = document.querySelector('.drawai-language select')
        picker.value = language
        picker.dispatchEvent(new Event('change', { bubbles: true }))
      }, language)
      await tick()
    }
    await choose('zh')
    await waitFor(() => document.querySelector('.drawai-root[lang=zh-CN]') && document.body.innerText.includes('导出'))
    await evaluate(() => { window.initialCanvas = document.querySelector('.drawai-canvas > svg') })
    const writes = await evaluate(() => window.writes)
    await choose('en')
    await waitFor(() => document.querySelector('.drawai-root[lang=en]') && document.body.innerText.includes('Export'))
    assert.equal(await evaluate(() => document.querySelector('g[data-node-id="label"]').textContent.includes('文件')), true)
    assert.equal(await evaluate(() => window.initialCanvas === document.querySelector('.drawai-canvas > svg')), true)
    assert.equal(await evaluate(() => window.writes), writes)
    assert.equal(await evaluate(() => localStorage.getItem('drawai.language')), 'en')
    await choose('zh')
    await waitFor(() => document.body.innerText.includes('导出'))
    console.log('PASS canvas live switching preserves the canvas, label and save count')

    studio = await startStudio({ native: true })
    await page.goto({ url: studio.url, timeout: 15000 })
    await choose('en')
    await waitFor(() => document.documentElement.lang === 'en' && document.querySelector('h1')?.textContent === 'My projects'
      && !!document.querySelector('.ds-actions .ds-main:enabled'))
    await evaluate(() => document.querySelector('.ds-actions .ds-main').click())
    await waitFor(() => !!document.querySelector('form input'))
    await evaluate(() => {
      const input = document.querySelector('form input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '文件')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await tick()
    await evaluate(() => document.querySelector('form .ds-main').click())
    await waitFor(() => document.querySelector('.ds-editor:not([hidden]) .drawai-root[lang=en]') && document.body.innerText.includes('Export'))
    await choose('zh')
    await waitFor(() => document.documentElement.lang === 'zh-CN' && document.body.innerText.includes('导出'))
    await choose('en')
    await waitFor(() => document.documentElement.lang === 'en' && document.body.innerText.includes('Export'))
    assert.equal(await evaluate(() => document.querySelector('header .ds-tab span')?.textContent), '文件')
    await waitFor(async () => (await (await fetch('/studio/session', { method: 'POST' })).json()).language === 'en')
    await studio.close()
    studio = await startStudio({ native: true })
    await page.goto({ url: studio.url, timeout: 15000 })
    await waitFor(() => document.querySelector('h1')?.textContent === 'My projects' && document.querySelector('.ds-library strong')?.textContent === '文件')
    assert.equal(await evaluate(() => document.querySelector('.drawai-language select').value), 'en')
    console.log('PASS Studio library, project creation, canvas switching, unmodified project name and restart')
  })
} finally {
  await studio?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
