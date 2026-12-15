// Compare the actual ink of the SVG label with the active editable overlay.
// Ranges and computed styles alone cannot detect a misplaced glyph baseline.
import assert from 'node:assert/strict'
import { withCanvas } from './canvas-browser.mjs'

// node tools/check-text-geometry-ui.mjs --extended adds wide-screen, high zoom cases.
const extended = process.argv.includes('--extended')

async function zoomTo({ box, evaluate, tick }, node, zoom) {
  const selector = 'g[data-node-id="' + node.id + '"]'
  const factor = (await box(selector)).w / node.w
  // Keep each wheel event under the editor's per-event zoom cap.
  const delta = -Math.log(zoom / factor) / .002
  const steps = Math.ceil(Math.abs(delta) / 90)
  if (steps) {
    await evaluate(({ delta, steps }) => {
      const canvas = document.querySelector('.drawai-canvas')
      const rect = canvas.getBoundingClientRect()
      for (let i = 0; i < steps; i++) canvas.dispatchEvent(new WheelEvent('wheel', {
        deltaY: delta / steps, ctrlKey: true, clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2, bubbles: true, cancelable: true,
      }))
    }, { delta, steps })
    await tick()
  }
  const actual = (await box(selector)).w / node.w
  assert.ok(Math.abs(actual - zoom) < .01, 'expected scale ' + zoom + ', actual ' + actual)
}

const nodes = [
  { id: 'one', x: 100, y: 60, w: 310, h: 96, label: '中文输入 DrawAI', style: 'fontSize=18;align=left;verticalAlign=top;spacing=10;lineHeight=1.4;' },
  { id: 'two', x: 490, y: 60, w: 310, h: 96, label: '英文 Review\n第二行内容', style: 'fontSize=16;align=right;spacing=12;lineHeight=1.6;letterSpacing=1;paragraphSpacing=8;' },
  { id: 'three', x: 100, y: 214, w: 310, h: 116, label: '评审 DrawAI\n要点 03',
    labelHtml: '<b>评审 </b><span style="font-size:30px">DrawAI</span><br>要点 <i>03</i>',
    style: 'fontSize=18;align=center;lineHeight=1.5;paragraphSpacing=5;' },
  { id: 'four', x: 490, y: 214, w: 310, h: 116, label: '合作流程，明确阶段验收。Start review and iterate with the team.',
    style: 'fontSize=18;whiteSpace=wrap;align=left;verticalAlign=bottom;spacing=12;lineHeight=1.5;' },
  { id: 'five', x: 100, y: 384, w: 310, h: 108, label: '首行\n\n末行', style: 'align=left;spacing=14;fontSize=18;lineHeight=1.4;paragraphSpacing=2;' },
  { id: 'six', x: 490, y: 384, w: 310, h: 108, label: '范围与边界\nTypography', style: 'fontFamily=Microsoft YaHei;fontStyle=1;fontSize=25;lineHeight=1.4;' },
]
await withCanvas({ nodes }, async ({ send, evaluate, click, key, tick, box, shot }) => {
  await evaluate(() => {
    const css = document.createElement('style')
    css.textContent = '.drawai-sel,.drawai-handle,.drawai-type-tools{visibility:hidden!important}.drawai-rich-edit{caret-color:transparent!important}'
    document.head.append(css)
  })
  const image = async () => (await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })).value.data
  const ink = (data, frame) => evaluate(async ({ data, frame }) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const canvas = document.createElement('canvas')
    const w = canvas.width = Math.floor(frame.w - 8), h = canvas.height = Math.floor(frame.h - 8)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, -Math.round(frame.left + 4), -Math.round(frame.top + 4))
    const pixels = ctx.getImageData(0, 0, w, h).data
    const bands = []
    for (let y = 0; y < h; y++) {
      let l = w, r = -1
      for (let x = 0; x < w; x++) {
        if (pixels[(y * w + x) * 4] >= 145) continue
        l = Math.min(l, x)
        r = x
      }
      if (r < 0) continue
      let band = bands.at(-1)
      if (!band || y - band.bottom > 4) { band = { l, r, top: y, bottom: y }; bands.push(band) }
      band.l = Math.min(l, band.l)
      band.r = Math.max(r, band.r)
      band.bottom = y
    }
    return bands.map(b => [b.l, b.r, b.top, b.bottom])
  }, { data, frame })
  const failures = []
  const levels = extended ? [1, .62, 1.25, 1.5, 1.75, 2, .8] : [1, .62]
  for (const zoom of levels) {
    await zoomTo({ box, evaluate, tick }, nodes[0], zoom)
    await shot('type-scale-' + zoom)
    const before = await image()
    for (const { id } of nodes) {
      const selector = 'g[data-node-id="' + id + '"]'
      const frame = await box(selector)
      const scale = frame.w / 310
      const display = await ink(before, frame)
      await click(selector, 2)
      assert.ok(await evaluate(() => !!document.querySelector('.drawai-rich-edit')), 'can edit ' + id)
      const editor = await ink(await image(), frame)
      await key('Escape')
      await key('Escape')
      const offsets = editor.map((line, i) => line.map((v, j) => v - (display[i]?.[j] || 0)))
      const max = Math.max(...offsets.flat().map(Math.abs))
      console.log(id, Math.round(scale * 100) + '%', JSON.stringify(offsets))
      if (!display.length || display.length !== editor.length || max > Math.max(3, 2 * scale)) failures.push({ id, scale, display, editor })
    }
  }
  assert.deepEqual(failures, [], 'line breaks and glyph positions remain stable when entering edit mode')
}, extended ? { width: 1920, height: 1160 } : {})
console.log('Canvas text geometry: actual glyph bounds checked at ' + (extended ? 7 : 2) + ' zoom levels.')

// Desktop enables automatic spacing between Han and Latin characters on <html>.
// Use a long, independently authored label and a scaled, legacy text frame.
const mixed = {
  id: 'mixed', x: 0, y: 0, w: 2600, h: 180,
  label: '在DrawAI中将A组流程交给B组审核，使用Plan2记录本周AI进度。'.repeat(12),
  style: 'text=1;whiteSpace=wrap;html=1;fontSize=64.1;align=left;verticalAlign=middle;drawaiTextFit=wrap;',
}
await withCanvas({ nodes: [mixed] }, async ({ evaluate, click, box, key, tick }) => {
  const selector = 'g[data-node-id="mixed"]'
  await zoomTo({ box, evaluate, tick }, mixed, .2424)
  await click(selector)
  const display = () => evaluate(() => {
    const bounds = document.querySelector('.drawai-sel').getBoundingClientRect()
    const spans = [...document.querySelectorAll('text[data-node-id="mixed"] tspan')]
    return spans.map(span => {
      const r = span.getBoundingClientRect()
      return { text: span.textContent, left: r.left, right: r.right, overflow: r.right - bounds.right }
    })
  })
  const standalone = await display()
  assert.ok(standalone.length > 6)
  await evaluate(() => { document.documentElement.style.textAutospace = 'normal' })
  await tick()
  const desktop = await display()
  assert.ok(desktop.every(line => line.overflow < 1), 'host spacing must not push SVG text past the selection')
  assert.deepEqual(desktop, standalone, 'the host must not change the rendered advances')
  await key('F2')
  const active = await evaluate(() => {
    const editor = document.querySelector('.drawai-rich-edit')
    const bounds = editor.getBoundingClientRect()
    const text = editor.firstChild
    const lines = [], range = document.createRange()
    for (let i = 0; i < text.length; i++) {
      range.setStart(text, i)
      range.setEnd(text, i + 1)
      const rect = range.getBoundingClientRect()
      if (!lines.length || Math.abs(lines.at(-1).top - rect.top) > 2) lines.push({ top: rect.top, text: '' })
      lines.at(-1).text += text.data[i]
      lines.at(-1).right = rect.right
      lines.at(-1).bottom = rect.bottom
    }
    return { lines, bottom: bounds.bottom }
  })
  assert.deepEqual(active.lines.map(l => l.text), desktop.map(l => l.text), 'every line keeps the same ending on focus')
  assert.ok(active.lines.at(-1).bottom <= active.bottom + 1, 'the last line stays inside the editor')
  assert.ok(active.lines.every((l, i) => Math.abs(l.right - desktop[i].right) < 2), 'right edges match at fractional zoom')
  await key('Escape')
  assert.deepEqual(await display(), standalone)
  assert.equal(await evaluate(() => window.writes), 0)
})
console.log('Host and standalone: mixed-script text fits and keeps its line endings when editing at 24.24%.')
