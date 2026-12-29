import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { vectorControls, moveVectorControl, controlsBox } from './vector-handles.js'
import { attributeAt } from './vector-attributes.js'

function interpolate(name, pair, progress) {
  const key = 'attr.' + name
  return attributeAt({ from: { [key]: pair[0] }, to: { [key]: pair[1] } }, key, progress)
}

export function ShapeControls({ field, element }) {
  const [pair, edit] = React.useState(null)
  const [error, fail] = React.useState('')
  const name = field.slice(5)
  const button = React.useRef(null)
  const inputs = () => ['from', 'to'].map((side) => button.current.form.elements.namedItem(side + '-' + field))
  function open() {
    const values = inputs().map((el) => el.value.trim())
    try {
      interpolate(name, values, .5)
      fail('')
      edit(values)
    } catch (e) { fail(e.message) }
  }
  function apply(values) {
    const form = button.current.form
    inputs().forEach((input, i) => { input.value = values[i] })
    edit(null)
    form.requestSubmit()
  }
  return <>
    <button ref={button} className="wb-btn wh-trigger" type="button" onClick={open}>
      <svg width="19" height="15" viewBox="0 0 24 18" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M2 14C9 14 13 4 22 4M3 4H21"/><rect x="1" y="12" width="4" height="4"/><circle cx="3" cy="4" r="2"/>
      </svg>{tr('调整形状')}</button>
    {error && <div role="alert">{error}</div>}
    {pair && <ShapeDialog name={name} element={element} initial={pair} cancel={() => edit(null)} accept={apply}/>}
  </>
}

function Coordinate({ label, value, disabled, update }) {
  const display = +value.toFixed(4)
  return <label>{label}
    <input aria-label={tr('控制点 ') + label} disabled={disabled} type="number" step="any" key={display}
      defaultValue={display} onBlur={(e) => {
        const v = e.target.valueAsNumber
        if (!Number.isFinite(v) || v === display || !update(v)) e.target.value = display
      }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}/>
  </label>
}

function ShapeDialog({ name, element, initial, cancel, accept }) {
  const ref = React.useRef(null)
  const stage = React.useRef(null)
  const drag = React.useRef(null)
  const [pair, write] = React.useState(initial)
  const [pct, scrub] = React.useState(100)
  const [selected, choose] = React.useState(0)
  const [linked, link] = React.useState(true)
  const [ghost, see] = React.useState(true)
  const [history, remember] = React.useState([])
  const [problem, fail] = React.useState('')
  const shapes = React.useMemo(() => pair.map((v) => vectorControls(name, v)), [name, pair])
  const fit = () => controlsBox(...shapes)
  const [view, bounds] = React.useState(fit)
  const [scale, zoom] = React.useState(1)
  const side = pct === 0 ? 0 : pct === 100 ? 1 : -1
  const drawing = side >= 0 ? shapes[side] : null
  const point = drawing?.nodes[selected]
  const show = pct === 0 ? pair[0] : pct === 100 ? pair[1] : interpolate(name, pair, pct / 100)
  const art = (shape, dashed = false) => {
    const props = { vectorEffect: 'non-scaling-stroke', strokeWidth: dashed ? 1.6 : 2.6,
      stroke: dashed ? '#a7a6ea' : '#60edd3', fill: 'none', opacity: dashed ? .58 : 1,
      strokeDasharray: dashed ? '6 6' : undefined }
    if (name === 'd') return <path d={shape} {...props}/>
    return element?.tag === 'polygon' ? <polygon points={shape} {...props}/> : <polyline points={shape} {...props}/>
  }
  React.useLayoutEffect(() => {
    const node = ref.current
    node.showModal()
    stage.current.focus({ preventScroll: true })
    return () => node.close()
  }, [])
  React.useLayoutEffect(() => {
    const update = () => {
      const m = stage.current.getScreenCTM()
      if (m?.a > 0) zoom(1 / m.a)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [view])
  const change = (start, x, y, keep) => {
    try {
      const path = moveVectorControl(start.shape, start.index, x, y, linked)
      const next = start.pair.slice()
      next[start.side] = path
      if (keep && path !== start.pair[start.side]) remember((stack) => [...stack.slice(-31), start])
      write(next)
      fail('')
      return true
    } catch (e) { fail(e.message); return false }
  }
  function undo() {
    const prior = history.at(-1)
    if (!prior) return
    write(prior.pair); choose(prior.index); scrub(prior.side * 100)
    remember(history.slice(0, -1)); fail('')
  }
  const changePoint = (x, y) => point && change({ pair, index: selected, shape: drawing, side }, x, y, true)
  function coordinates(event) {
    const { clientX, clientY } = event
    return new DOMPoint(clientX, clientY).matrixTransform(stage.current.getScreenCTM().inverse())
  }
  function begin(event, node) {
    if (drag.current || event.button !== 0) return
    event.preventDefault()
    const p = coordinates(event)
    choose(node.index)
    stage.current.focus({ preventScroll: true })
    stage.current.setPointerCapture(event.pointerId)
    drag.current = { pair, index: node.index, shape: drawing, side,
      dx: node.x - p.x, dy: node.y - p.y, pointer: event.pointerId }
  }
  function slide(event, done = false) {
    const start = drag.current
    if (!start || start.pointer !== event.pointerId) return
    const p = coordinates(event)
    const ok = change(start, p.x + start.dx, p.y + start.dy, done)
    if (done) {
      if (!ok) write(start.pair)
      drag.current = null
    }
  }
  function abort() {
    if (drag.current) write(drag.current.pair)
    drag.current = null
  }
  function keydown(e) {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); cancel(); return }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); return }
    const delta = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]
    if (point && delta && !drag.current) {
      e.preventDefault()
      const step = e.shiftKey ? 10 : e.altKey ? .1 : 1
      changePoint(point.x + delta[0] * step, point.y + delta[1] * step)
    }
  }
  return <dialog ref={ref} className="wh-dialog" aria-label={tr('调整形状')} onKeyDown={keydown}
    onCancel={(event) => { event.preventDefault(); cancel() }} onPointerDown={(e) => e.stopPropagation()}>
    <div className="wh-body">
      <div className="wh-top">
        <div><strong>{tr('调整形状')}</strong><span>{element?.label || (name === 'd' ? tr('路径') : tr('点列'))}</span></div>
        <div>
          <button type="button" className="wb-btn" onClick={() => bounds(fit())}>{tr('适应画布')}</button>
          <button type="button" className="wb-btn" disabled={!history.length} onClick={undo}>{tr('撤销调整')}</button>
        </div>
      </div>
      <div className="wh-plot">
        <svg ref={stage} className="wh-svg" tabIndex={0} viewBox={view.join(' ')} aria-label={tr('形状控制点')}
          onPointerMove={(e) => slide(e)} onPointerUp={(e) => slide(e, true)} onPointerCancel={abort}
          onLostPointerCapture={abort}>
          {ghost && side !== 0 && art(pair[0], true)}
          {ghost && side !== 1 && art(pair[1], true)}
          {art(show)}
          {drawing?.guides.map(([a, b]) => <line key={a + ':' + b} x1={drawing.nodes[a].x} y1={drawing.nodes[a].y}
            x2={drawing.nodes[b].x} y2={drawing.nodes[b].y} stroke="#e1def2" opacity=".6"
            strokeWidth="1" vectorEffect="non-scaling-stroke"/>)}
          {drawing?.nodes.map((v) => {
            const active = selected === v.index
            if (!active && (v.twin === selected || v.twin < v.index)) return null
            return <g data-point={v.index} key={v.index} className="wh-handle" onPointerDown={(e) => begin(e, v)}
              transform={'translate(' + v.x + ' ' + v.y + ') scale(' + scale + ')'}>
              <circle r="11" fill="transparent"/>
              {active && <circle r="9" fill="#ffb461" fillOpacity=".25" stroke="#ffbc77"/>}
              {v.control ? <circle r={4} fill={active ? '#ffbc77' : '#e5e2ff'} stroke="#151522"/> :
                <rect x={-5} y={-5} width={10} height={10} rx={1.7} fill={active ? '#ffbc77' : '#60edd3'} stroke="#112329"/>}
              <title>{(v.control ? tr('控制点 ') : tr('锚点 ')) + (v.index + 1)}</title>
            </g>
          })}
        </svg>
        <div className="wh-marker">{side === 0 ? tr('起点') : side === 1 ? tr('终点') : tr('形变预览')} · {pct}%</div>
      </div>
      <div className="wh-slider">
        <button type="button" className="wb-btn" aria-pressed={side === 0} onClick={() => scrub(0)}>{tr('起点')}</button>
        <input type="range" aria-label={tr('形变进度')} min={0} max={100} value={pct} onChange={(e) => scrub(+e.target.value)}/>
        <button type="button" className="wb-btn" aria-pressed={side === 1} onClick={() => scrub(100)}>{tr('终点')}</button>
      </div>
      {point ? <div className="wh-fields">
        <select value={selected} aria-label={tr('选择控制点')} onChange={(e) => choose(+e.target.value)}>
          {drawing.nodes.map((p) => <option key={p.index} value={p.index}>
            {p.index + 1} · {p.control ? tr('控制点') : tr('锚点')} {name === 'd' ? p.command : ''}
          </option>)}
        </select>
        <Coordinate label="X" value={point.x} disabled={point.ix < 0} update={(x) => changePoint(x, point.y)}/>
        <Coordinate label="Y" value={point.y} disabled={point.iy < 0} update={(y) => changePoint(point.x, y)}/>
        {!!drawing.guides.length && <label><input type="checkbox" checked={linked}
          onChange={(e) => link(e.target.checked)}/>{tr('跟随锚点')}</label>}
        <label><input type="checkbox" checked={ghost} onChange={(e) => see(e.target.checked)}/>{tr('对照轮廓')}</label>
      </div> : <div className="wh-explain">{tr('当前按形变比例预览。选择起点或终点继续编辑。')}</div>}
      {problem && <div role="alert">{problem}</div>}
      <div className="wh-bottom">
        <span>{tr('拖动方形锚点或圆形手柄。方向键微调，Shift 加速。')}</span>
        <div>
          <button type="button" className="wb-btn" onClick={cancel}>{tr('取消')}</button>
          <button type="button" className="wb-btn primary" onClick={() => accept(pair)}>{tr('应用此段')}</button>
        </div>
      </div>
    </div>
  </dialog>
}
