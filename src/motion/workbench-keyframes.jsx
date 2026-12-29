import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { linkedKeyframes, shiftKeyframes } from './keyframes.js'

const css = `
.wb-kf-ruler{margin:8px 0 5px;padding:10px;background:var(--wb-bg);border:1px solid var(--wb-border);border-radius:9px;display:grid;grid-template-columns:minmax(0,1fr);gap:7px}
.wb-kf-scroll{overflow-x:auto;min-width:0;scrollbar-width:thin}
.wb-kf-scroll .wb-kf-label>button{position:sticky;left:0;z-index:3;background:var(--wb-bg);height:21px}
.wb-kf-ruler .wb-kf-top,.wb-kf-ruler .wb-kf-options{display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:11px;color:var(--wb-muted)}
.wb-kf-top>span{margin-right:auto}
.wb-kf-ruler .wb-kf-label{display:flex;align-items:center;gap:4px;font-size:11px;color:var(--wb-muted)}
.wb-kf-ruler .wb-kf-label button{width:52px;flex:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-align:left;background:none;color:inherit;border:none;font:inherit;padding:0;cursor:pointer}
.wb-kf-ruler .wb-kf-track{position:relative;flex:1;margin:0 7px;height:21px;touch-action:none;user-select:none;background:linear-gradient(var(--wb-border-strong),var(--wb-border-strong)) center / 100% 1px no-repeat}
.wb-kf-ruler .wb-kf-track:before{content:'';position:absolute;inset:4px 0;pointer-events:none;background:repeating-linear-gradient(90deg,var(--wb-border-strong) 0 1px,transparent 1px 25%);border-right:1px solid var(--wb-border-strong)}
.wb-kf-ruler .wb-kf-head{pointer-events:none;position:absolute;top:-2px;bottom:-2px;width:1px;background:var(--wb-accent)}
.wb-kf-ruler .wb-kf-track button{padding:0;background:none;border:0;position:absolute;width:14px;height:21px;top:0;transform:translateX(-50%);touch-action:none;cursor:ew-resize}
.wb-kf-ruler .wb-kf-track button:after{display:block;content:'';margin:auto;width:8px;height:8px;transform:rotate(45deg);border:1px solid var(--wb-bg);border-radius:1px;background:var(--wb-muted)}
.wb-kf-ruler .wb-kf-track button[aria-pressed=true],.wb-kf-ruler .wb-kf-track button:hover{z-index:2}
.wb-kf-ruler .wb-kf-track button[aria-pressed=true]:after{width:10px;height:10px;background:var(--wb-accent);border-color:var(--wb-text)}
.wb-kf-ruler .wb-kf-track button:hover:after{background:var(--wb-text)}
.wb-kf-ruler .wb-btn{font-size:11px;min-height:24px;padding:4px 7px}
.wb-kf-ruler .wb-kf-options input[type=number]{width:62px;height:26px;padding:3px 5px}
.wb-kf-ruler [role=alert]{color:var(--wb-danger);font-size:12px}
`
const id = (row) => row.property + '@' + row.frame
const point = ({ property, frame }) => ({ property, frame })
const signed = (n) => n > 0 ? '+' + n : String(n)

export function KeyframeRuler({ rows, labels, duration, frame, disabled, move, seek, effects = [] }) {
  const [selection, setSelection] = React.useState([])
  const [detail, setDetail] = React.useState(false)
  const viewport = React.useRef(null)
  const focusAfterMove = React.useRef(null)
  const [sound, setSound] = React.useState('')
  const cue = effects.find((item) => item.id === sound)
  const [offset, setOffset] = React.useState('1')
  const [error, setError] = React.useState('')
  const [preview, setPreview] = React.useState(0)
  const gesture = React.useRef(null)
  const anchor = React.useRef(null)
  const picked = rows.filter((row) => selection.includes(id(row)))
  const properties = [...new Set(rows.map((row) => row.property))]
  const percent = (frame) => 100 * frame / duration + '%'
  const jump = (at) => seek?.(Math.min(duration - 1, Math.max(0, at)))
  React.useLayoutEffect(() => {
    const area = viewport.current
    const focus = focusAfterMove.current
    focusAfterMove.current = null
    if (focus) {
      const item = [...area.querySelectorAll('.wb-kf-dot')].find((el) =>
        el.dataset.property === focus.property && Number(el.dataset.frame) === focus.frame)
      item?.focus({ preventScroll: true })
    }
    if (!detail) return
    const target = area.querySelector('.wb-kf-dot[aria-pressed=true]') || area.querySelector('.wb-kf-head')
    if (target) area.scrollLeft += target.getBoundingClientRect().left - area.getBoundingClientRect().left - area.clientWidth / 2
  }, [detail, selection])
  function change(group, deltaFrames, copy = false) {
    if (disabled) return
    try {
      const command = { points: group.map(point), deltaFrames, copy }
      shiftKeyframes(rows, command, duration)
      move(command, cue?.id)
      setSelection(group.map((v) => id({ ...v, frame: v.frame + deltaFrames })))
      const first = Math.min(...group.map((v) => v.frame)) + deltaFrames
      anchor.current = first
      jump(first)
      setError('')
    } catch (e) { focusAfterMove.current = null; setError(e.message) }
  }
  function choose(row, e) {
    setError('')
    const multi = e.ctrlKey || e.metaKey
    const at = anchor.current
    let next
    if (e.shiftKey && at != null) {
      next = rows.filter((v) => v.property === row.property && v.frame >= Math.min(row.frame, at) && v.frame <= Math.max(row.frame, at))
    } else {
      anchor.current = row.frame
      next = multi ? (selection.includes(id(row)) ? picked.filter((v) => !linkedKeyframes(rows, [row]).includes(v)) : [...picked, row])
        : selection.includes(id(row)) && picked.length > 1 ? picked : [row]
    }
    next = linkedKeyframes(rows, next)
    setSelection(next.map(id))
    return next
  }
  function start(row, e) {
    if (e.button !== 0) return
    const selected = choose(row, e)
    if (disabled || !selected.length || e.ctrlKey || e.metaKey || e.shiftKey) return
    const target = e.currentTarget
    gesture.current = { x: e.clientX, width: target.parentNode.getBoundingClientRect().width,
      pointer: e.pointerId, selected, origin: rows, row, delta: 0 }
    target.setPointerCapture(e.pointerId)
  }
  function drag(e) {
    const current = gesture.current
    if (!current || e.pointerId !== current.pointer) return
    const raw = Math.round((e.clientX - current.x) * duration / Math.max(1, current.width))
    const frames = current.selected.map((v) => v.frame)
    current.delta = Math.max(-Math.min(...frames), Math.min(duration - Math.max(...frames), raw))
    setPreview(current.delta)
  }
  function end(e, cancel) {
    const g = gesture.current
    if (!g || g.pointer !== e.pointerId) return
    gesture.current = null
    setPreview(0)
    if (cancel) return
    if (g.origin !== rows) return setError(tr('关键帧已变化，请重新选择'))
    if (g.delta) change(g.selected, g.delta, e.altKey)
    else { setSelection([id(g.row)]); jump(g.row.frame) }
  }
  function keyboard(row, e) {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.stopPropagation()
      e.preventDefault()
      const delta = (e.shiftKey ? 10 : 1) * (e.key === 'ArrowLeft' ? -1 : 1)
      focusAfterMove.current = { property: row.property, frame: row.frame + delta }
      change(selection.includes(id(row)) ? picked : [row], delta, e.altKey)
    }
  }
  return <div className="wb-kf-ruler" role="group" aria-label={tr('关键帧时间调整')} onKeyDown={(e) => {
    if (e.code === 'Space' || e.key === 'Enter') e.stopPropagation()
  }}>
    <style>{css}</style>
    <div className="wb-kf-top">
      <span>{preview ? tr('偏移 ') + signed(preview) + tr(' 帧') : picked.length ? tr('选中 ') + picked.length + tr(' 个关键帧') : tr('点选定位 · 拖动改时间')}</span>
      <button type="button" className="wb-btn" aria-pressed={detail} onClick={() => setDetail(!detail)}
        title={tr('展开密集关键帧，横向滚动查看')}>{detail ? tr('全览') : tr('精细')}</button>
      <button type="button" className="wb-btn" onClick={() => {
        setSelection(picked.length === rows.length ? [] : rows.map(id)); setError('')
      }}>{picked.length === rows.length ? tr('取消全选') : tr('全选')}</button>
    </div>
    <div ref={viewport} className="wb-kf-scroll">
    <div style={{ minWidth: detail ? Math.min(1000000, 70 + duration * 15) : 0 }}>
    {properties.map((property) => {
      const items = rows.filter((r) => r.property === property)
      const name = labels[property] || property
      return <div className="wb-kf-label" key={property}>
        <button type="button" onClick={() => { setSelection(items.map(id)); setError('') }} title={tr('选中全部') + name + tr('关键帧')}>{name}</button>
        <div className="wb-kf-track">
          {frame >= 0 && frame <= duration && <div className="wb-kf-head" style={{ left: percent(frame) }} />}
          {items.map((row) => {
            const picked = selection.includes(id(row))
            const target = row.frame + (picked ? preview : 0)
            return <button type="button" className="wb-kf-dot" key={row.frame}
              aria-label={name + tr('关键帧 ') + row.frame} aria-pressed={picked}
              data-property={property} data-frame={row.frame} style={{ left: percent(target) }}
              title={name + ' · ' + tr('第 {frame} 帧', { frame: target }) + ' · ' + Number(row.value.toFixed(3)) + tr('，Ctrl 多选，Shift 区间，Alt 拖动复制')}
              onClick={(e) => { if (e.detail === 0) { choose(row, e); jump(row.frame) } }}
              onKeyDown={(e) => keyboard(row, e)} onPointerDown={(e) => start(row, e)} onPointerMove={drag}
              onPointerUp={(e) => end(e, false)} onPointerCancel={(e) => end(e, true)} onLostPointerCapture={(e) => end(e, true)} />
          })}
        </div>
      </div>
    })}
    </div>
    </div>
    {picked.length > 0 && !disabled && <div className="wb-kf-options">
      {!!effects.length && <label style={{ display:'flex', width:'100%', alignItems:'center', gap:5 }}>
        {tr('同时移动音效')}
        <select aria-label={tr('同时移动音效')} style={{ flex:1, minWidth:0 }} value={cue?.id || ''} onChange={(e) => setSound(e.target.value)}>
          <option value="">{tr('仅移动关键帧')}</option>
          {effects.map((v) => <option key={v.id} value={v.id}>{v.name || v.file || v.id} {tr('· 第')} {v.from} {tr('帧')}</option>)}
        </select>
      </label>}
      <span>{tr('偏移')}</span>
      <input type="number" aria-label={tr('关键帧偏移帧数')} step="1" value={offset} onChange={(e) => setOffset(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); change(picked, Number(offset)) } }} />
      <span>{tr('帧')}</span>
      <button type="button" className="wb-btn" onClick={() => change(picked, Number(offset))}>{tr('平移')}</button>
      <button type="button" className="wb-btn" disabled={!!cue} onClick={() => change(picked, Number(offset), true)}>{tr('复制')}</button>
    </div>}
    <small className="wb-mini">{tr('Ctrl 多选 · Shift 连选 · 方向键微调')}</small>
    {error && <div role="alert">{error}</div>}
  </div>
}
