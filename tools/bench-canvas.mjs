// npm run bench:canvas -- 200 1000  (add --multi to select all, --fit to start zoomed out)
// Production React, 1200 × 800 headless Chrome, 100% zoom. The duration runs
// from event dispatch to a committed update, not to the physical presentation.
import { composeClientBody } from './build.mjs'
import { withCanvas } from './canvas-browser.mjs'
const multi = process.argv.includes('--multi')
const fit = process.argv.includes('--fit')
const sizes = process.argv.slice(2).filter(v => v !== '--multi' && v !== '--fit').map(Number)
const samples = Math.max(5, Number(process.env.DRAWAI_BENCH_SAMPLES) || 30)
const body = composeClientBody().replace('const setViewOverride = viewState[1]', `const setViewOverride = viewState[1]
window.resetCamera = setViewOverride
window.selectDiagram = () => setSelectedIds([...doc.nodes, ...doc.edges].map(c => c.id))
React.useLayoutEffect(() => {
  if (window.mark && !window.mark.commit) window.mark.commit = performance.now() - window.mark.start
})`)
const rows = []
for (const count of sizes.length ? sizes : [200, 1000]) {
  if (!Number.isSafeInteger(count) || count < 30 || count > 20000) throw new Error('请输入 30 到 20000 的节点数')
  const nodes = [], edges = []
  for (let i = 0; i < count; i++) {
    nodes.push({ id: 'n' + i, x: i % 10 * 190, y: Math.floor(i / 10) * 125, w: 130, h: 60, label: '流程节点 ' + (i + 1),
      style: 'rounded=1;whiteSpace=wrap;fillColor=#dae8fc;strokeColor=#6c8ebf;fontSize=16;' })
    if (i % 10) edges.push({ id: 'e' + i, from: 'n' + (i - 1), to: 'n' + i,
      style: 'edgeStyle=orthogonalEdgeStyle;rounded=1;drawaiRoutingMode=manual;endArrow=classic;' })
  }
  await withCanvas({ nodes, edges }, async ({ evaluate }) => {
    for (const mode of ['pan', 'zoom', 'drag']) {
      const data = await evaluate(async ({ mode, samples, multi, fit }) => {
        const frame = () => new Promise(requestAnimationFrame)
        const canvas = document.querySelector('.drawai-canvas')
        window.resetCamera(fit ? null : { x: -50, y: -45, w: canvas.clientWidth, h: canvas.clientHeight })
        if (multi) window.selectDiagram()
        await frame(); await frame(); await frame()
        const node = canvas.querySelector('g[data-node-id="n22"]')
        const rect = node.getBoundingClientRect()
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
        const rendered = canvas.querySelectorAll('g.drawai-node').length
        const pointer = (el, type, dx) => el.dispatchEvent(new PointerEvent(type, {
          pointerType: 'mouse', pointerId: 41, isPrimary: true, bubbles: true, cancelable: true, clientX: x + dx, clientY: y,
          button: mode === 'pan' ? 1 : 0, buttons: type === 'pointerup' ? 0 : mode === 'pan' ? 4 : 1,
        }))
        if (mode !== 'zoom') pointer(mode === 'pan' ? canvas : node, 'pointerdown', 0)
        await frame(); await frame(); await frame()
        const times = [], intervals = []
        let dx = 0
        for (let i = 0; i < samples + 6; i++) {
          dx = [10,20,30,40,50,60,50,40,30,20,10,0][i % 12]
          const mark = window.mark = { start: performance.now() }
          if (mode === 'zoom') canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: i % 12 < 6 ? 20 : -20,
            ctrlKey: true, clientX: x, clientY: y, bubbles: true, cancelable: true }))
          else pointer(canvas, 'pointermove', dx)
          await frame()
          for (let j = 0; j < 30 && !mark.commit; j++) await frame()
          const interval = performance.now() - mark.start
          window.mark = null
          if (mark.commit === undefined) throw new Error('画布没有提交更新 ' + mode)
          if (i >= 6) { times.push(mark.commit); intervals.push(interval) }
        }
        if (mode !== 'zoom') pointer(canvas, 'pointerup', dx)
        await frame(); await frame()
        const quantile = (values, q) => Number(values.sort((a,b) => a - b)[Math.ceil(q * samples) - 1].toFixed(2))
        return { rendered, p50ms: quantile(times, .5), p95ms: quantile(times, .95), nextFrameP95ms: quantile(intervals, .95) }
      }, { mode, samples, multi, fit })
      rows.push({ count, edges: edges.length, mode, multi, fit, ...data })
    }
  }, { body })
}
console.table(rows)
