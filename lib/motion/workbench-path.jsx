import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { workbenchPlanOf } from './timeline-ops.js'
import { applyTimelineCommands } from './commands.js'
import { keyframeValueAt, pathHeading, positionOnCurve, springSettings } from './keyframes.js'
import { isPosition, readMotionPath, withMotionPath, between, hasMotionPath } from './spatial-path.js'
import { EasingSelect, CurveEditor } from './workbench-curve.jsx'
import { useWorkbenchPreview } from './workbench-preview-frame.js'

const css = `
.wb-path{width:min(1100px,calc(100vw - 22px));max-height:calc(100vh - 22px);background:var(--wb-bg-panel);color:var(--wb-text);border:1px solid var(--wb-border);border-radius:15px;padding:0;box-shadow:0 24px 80px #0005;overflow:hidden}
.wb-path::backdrop{background:#090d18aa;backdrop-filter:blur(3px)}
.wb-path>div{max-height:calc(100vh - 26px);display:flex;flex-direction:column}
.wb-path header,.wb-path footer,.wb-path .wp-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.wb-path header,.wb-path footer{padding:13px 16px}
.wb-path footer{border-top:1px solid var(--wb-border);justify-content:flex-end}
.wb-path header{border-bottom:1px solid var(--wb-border)}
.wb-path h2{font-size:16px;margin:0}
.wb-path header b,.wb-path small,.wb-path .wp-caption{font-size:12px;color:var(--wb-muted);font-weight:400;line-height:1.6;overflow-wrap:anywhere}
.wb-path header b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:34vw}
.wb-path main{display:grid;grid-template-columns:minmax(0,1fr) 260px;min-height:0;overflow:auto;overscroll-behavior:contain}
.wb-path .wp-edit{padding:16px;display:flex;gap:13px;flex-direction:column;min-width:0}
.wb-path .wp-edit .wp-line{flex-wrap:nowrap;font-size:12px;font-variant-numeric:tabular-nums}
.wb-path .wp-edit input[type=range]{min-width:50px;flex:1;accent-color:var(--wb-accent)}
.wb-path .wp-preview{height:clamp(240px,53vh,540px);flex:1 0 auto;position:relative;border-radius:9px;background:#0c0e16;box-shadow:inset 0 0 0 1px var(--wb-border);overflow:hidden}
.wb-path .wp-surface{position:absolute;inset:8%;background:none}
.wb-path .wp-drawing{position:absolute;inset:0;width:100%;height:100%;z-index:3;touch-action:none;user-select:none}
.wb-path .wp-grid{fill:none;stroke:#dae4ff40;stroke-width:1;vector-effect:non-scaling-stroke;pointer-events:none}
.wb-path .wp-handle{cursor:grab;outline:none}
.wb-path .wp-handle:focus-visible>circle:last-child{stroke:#ffdb57;stroke-width:4}
.wb-path .wp-side{min-width:0;padding:15px;display:flex;flex-direction:column;gap:13px;background:var(--wb-bg);border-left:1px solid var(--wb-border);overflow:auto;max-height:68vh;overscroll-behavior:contain}
.wb-path .wp-side label{display:grid;gap:6px;flex:1;min-width:0;font-size:12px;color:var(--wb-muted);margin:0;text-align:left}
.wb-path .wp-side label:has(input[type=checkbox]){display:flex;align-items:center;font-size:13px;color:var(--wb-text);cursor:pointer}
.wb-path .wp-side label input[type=checkbox]{margin:0;width:15px;height:15px}
.wb-path .wp-side input[type=number],.wb-path .wp-side select{height:30px;width:100%;min-width:0;font-size:13px}
.wb-path .wp-coordinates{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.wb-path .wp-side .wb-btn{flex:1;justify-content:center}
.wb-path .wp-side strong{font-size:13px}
.wb-path [role=alert]{color:var(--wb-danger);margin-right:auto;font-size:12px;max-width:60ch}
.wb-path footer small{margin-right:auto}
@media(max-width:820px){
.wb-path main{display:block}
.wb-path .wp-preview{height:36vh;min-height:150px}
.wb-path .wp-edit{padding:10px}
.wb-path .wp-edit .wp-line{flex-wrap:wrap}
.wb-path .wp-edit input[type=range]{order:4;flex-basis:100%}
.wb-path .wp-side{max-height:none;border:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}
}
@media(max-width:480px){.wb-path .wp-side{grid-template-columns:minmax(0,1fr)}.wb-path footer small{display:none}}
`

const noop = () => {}
const round = (n) => Math.round(n * 100) / 100
const limit = (n, min, max) => Math.min(max, Math.max(min, n))

function initialPath({ timeline, clip, rows, offset }) {
  const end = clip.durationFrames - 1
  const existing = readMotionPath(rows, [], offset)
  if (existing.length >= 2) return existing
  const { x, y } = existing[0] || offset
  const span = timeline.width * .2
  const rise = timeline.height * .30
  return [{ frame: 0, x: round(x - span), y, out: [round(x - span * .46), round(y - rise)], orient: false, easing: 'easeInOut' },
    { frame: end, x: round(x + span), y, in: [round(x + span * .46), round(y - rise)], orient: false, easing: 'linear' }]
}

function updatePosition(points, index, kind, x, y) {
  const p = points[index]
  const next = points.slice()
  if (kind !== 'knot') {
    next[index] = { ...p, [kind]: [x, y] }
    // Re-authoring a control handle intentionally exits the retained
    // sub-interval of a cut spring for that segment.
    const segment = kind === 'in' ? index - 1 : index
    if (next[segment]?.basis) next[segment] = { ...next[segment], basis: undefined, easingRange: undefined }
  } else {
    const move = ([a, b]) => [round(a + x - p.x), round(b + y - p.y)]
    next[index] = { ...p, x, y, ...(p.in && { in: move(p.in) }), ...(p.out && { out: move(p.out) }) }
  }
  return next
}

function MotionStage({ preview, result, frame, onError }) {
  const [ok, setReady] = React.useState(false)
  const inputs = React.useMemo(() => ({
    backend: preview.backend, proxyMode: preview.proxyMode, resourceProfile: preview.resourceProfile,
    inputProps: { plan: result.plan }, total: result.total, width: result.plan.width, height: result.plan.height,
    fps: result.plan.fps, loop: false,
  }), [result, preview.backend, preview.proxyMode, preview.resourceProfile])
  const { stageRef, playerRef, loadPreview } = useWorkbenchPreview(inputs, {
    playhead: frame, mediaBase: String(preview.mediaBase || '').replace(/\/$/, ''),
    previewMediaBase: String(preview.previewMediaBase || '').replace(/\/$/, ''),
    onFrame: noop, onPlaying: noop, onError,
  })
  React.useEffect(() => {
    let active = true
    if (preview.url) loadPreview(preview.url).then(() => { if (active) setReady(true) })
      .catch((e) => { if (active) onError(e) })
    return () => { active = false }
  }, [preview.url, loadPreview])
  React.useLayoutEffect(() => { if (ok) playerRef.current?.seekTo(frame) }, [frame, ok])
  return <div className="wp-surface" ref={stageRef} />
}

function PathDrawing({ timeline, points, keys, selected, frame, setPoints, focus, hide }) {
  const { width: w, height: h } = timeline
  const parent = React.useRef(null)
  const drag = React.useRef(null)
  const [scale, zoom] = React.useState(1)
  React.useLayoutEffect(() => {
    const element = parent.current
    const resize = new ResizeObserver(() => {
      const matrix = element.getScreenCTM()
      if (matrix?.a > 0) zoom(1 / matrix.a)
    })
    resize.observe(element)
    return () => resize.disconnect()
  }, [])
  const position = (e) => {
    const screen = parent.current.getScreenCTM()
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(screen.inverse())
  }
  function start(event, index, kind, x, y) {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    const { x: u, y: v } = position(event)
    parent.current.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, index, kind, x, y, u, v, original: points }
    focus(index, kind === 'knot')
  }
  function move(event) {
    const d = drag.current
    if (event.pointerId !== d?.id) return
    const { x, y } = position(event)
    const snap = (n) => !event.altKey && Math.abs(n / scale) < 4 ? 0 : round(n)
    const tx = snap(d.x + x - d.u), ty = snap(d.y + y - d.v)
    setPoints(updatePosition(d.original, d.index, d.kind, tx, ty))
  }
  function cancel() {
    const d = drag.current
    if (d) { drag.current = null; setPoints(d.original) }
  }
  function handle(index, kind, x, y) {
    const isAnchor = kind === 'knot'
    const label = tr('第 {index} 点', { index: index + 1 }) + (isAnchor ? tr('锚点') : kind === 'in' ? tr('入射手柄') : tr('出射手柄'))
    return <g key={kind} className="wp-handle" tabIndex={0} role="button" aria-label={label}
      onPointerDown={(e) => start(e, index, kind, x, y)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focus(index, true); return }
        const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
        if (delta) {
          e.preventDefault()
          focus(index, false)
          const step = e.shiftKey ? 10 : 1
          setPoints(updatePosition(points, index, kind, x + delta[0] * step, y + delta[1] * step))
        }
      }}>
      <circle cx={x} cy={y} r={13 * scale} fill="transparent" />
      <circle cx={x} cy={y} r={(isAnchor ? 6 : 4.8) * scale} stroke={isAnchor ? '#fafaff' : '#ffcf7c'}
        strokeWidth={2 * scale} fill={isAnchor ? (selected === index ? '#9165ff' : '#171829') : '#4d2b13'} />
    </g>
  }
  const x = keyframeValueAt(keys, 'transform.x', frame)
  const y = keyframeValueAt(keys, 'transform.y', frame)
  const angle = pathHeading(keys, frame)
  const path = React.useMemo(() => points.map((p, i) => {
    if (!i) return 'M ' + p.x + ' ' + p.y
    const from = points[i - 1]
    if (springSettings(from.easing) && keys.length) {
      return Array.from({ length: 48 }, (_, n) => {
        const at = from.frame + (p.frame - from.frame) * (n + 1) / 48
        return 'L ' + positionOnCurve(keys, at).map(round).join(' ')
      }).join(' ')
    }
    return 'C ' + [...(from.out || between(from, p, 1 / 3)), ...(p.in || between(from, p, 2 / 3)), p.x, p.y].join(' ')
  }).join(' '), [points, keys])
  return <svg ref={parent} className="wp-drawing" viewBox={[-w / 1.68, -h / 1.68, w / .84, h / .84].join(' ')}
    aria-label={tr('路径与控制点')} onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
    onPointerUp={(e) => { if (e.pointerId === drag.current?.id) drag.current = null }}
    onKeyDown={(e) => { if (e.key === 'Escape' && drag.current) { e.preventDefault(); cancel() } }}>
    {!hide && <>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} className="wp-grid" />
      <path d={'M0 ' + -h / 2 + 'V' + h / 2 + 'M' + -w / 2 + ' 0H' + w / 2} className="wp-grid" strokeDasharray={5 * scale} />
      <path d={path} stroke="#120c2caa" strokeWidth={5 * scale} fill="none" />
      <path d={path} stroke="#b29bff" strokeWidth={2.5 * scale} fill="none" />
      {points.map((p, i) => <g key={i}>
        {['in', 'out'].map((kind) => p[kind] && <g key={kind}>
          <line x1={p.x} y1={p.y} x2={p[kind][0]} y2={p[kind][1]} stroke="#ffcf7c" strokeWidth={1.4 * scale} />
          {handle(i, kind, ...p[kind])}
        </g>)}
        {handle(i, 'knot', p.x, p.y)}
      </g>)}
      <g transform={'translate(' + x + ' ' + y + ') rotate(' + angle + ') scale(' + scale + ')'} pointerEvents="none">
        <circle r="9" fill="none" stroke="#51e4e8" strokeWidth="2" />
        {points.some((v) => v.orient) && <path d="M11 0H25M20 -5L25 0L20 5" fill="none" stroke="#51e4e8" strokeWidth="2" />}
      </g>
    </>}
  </svg>
}

function Coordinate({ title, value, min, max, onValue }) {
  const [text, update] = React.useState(null)
  function commit(raw) {
    update(null)
    if (!raw.trim() || !Number.isFinite(+raw)) return
    const n = min == null ? round(Number(raw)) : limit(Math.round(+raw), min, max)
    if (n !== value && Math.abs(n) <= 1e6) onValue(n)
  }
  return <label>{title}<input type="number" aria-label={title} min={min} max={max} step={1}
    value={text ?? round(value)} onChange={(e) => update(e.target.value)}
    onBlur={(e) => { if (text !== null) commit(e.target.value) }}
    onKeyDown={(e) => {
      if (e.key === 'Enter') e.currentTarget.blur()
      if (e.key === 'Escape' && text !== null) { e.preventDefault(); update(null) }
    }} /></label>
}

export function PathEditor({ timeline, preview, clip, rows, elementId, initial, offset, disabled, submit, close }) {
  const dialog = React.useRef(null)
  const [base] = React.useState(() => ({ timeline, clip, rows, offset }))
  const [points, setPoints] = React.useState(() => initialPath(base))
  const [index, select] = React.useState(0)
  const [playing, play] = React.useState(false)
  const [hide, clean] = React.useState(false)
  const [error, fail] = React.useState('')
  const end = base.clip.durationFrames - 1
  const [frame, seek] = React.useState(() => limit(initial, 0, end))
  const current = points[index] || points[0]
  const changed = base.timeline !== timeline || clip.id !== base.clip.id
  const at = (f) => { play(false); seek(limit(f, 0, end)) }
  const result = React.useMemo(() => {
    try {
      const operation = { op: 'set_motion_path', clipId: base.clip.id, ...(elementId && { elementId }), points }
      const keys = withMotionPath(base.rows, points, base.clip.durationFrames)
      const { timeline: trial } = applyTimelineCommands(base.timeline, [operation])
      return { operation, keys, plan: workbenchPlanOf(trial, preview.fontFaces, preview.theme), total: trial.durationInFrames }
    } catch (e) { return { error: e.message } }
  }, [base, points, elementId, preview.fontFaces, preview.theme])
  React.useEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  React.useEffect(() => {
    if (!playing) return
    const origin = performance.now(), first = frame
    let id
    const tick = (now) => {
      const elapsed = Math.floor(Math.max(0, now - origin) * timeline.fps / 1000)
      seek((first + elapsed) % (end + 1))
      id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [playing, end, timeline.fps])
  function focus(i, jump) {
    select(i)
    play(false)
    if (jump) at(points[i].frame)
  }
  function patch(fields) {
    setPoints((items) => items.map((v, i) => i === index ? { ...v, ...fields } : v))
    if ('frame' in fields) at(fields.frame)
  }
  function addPoint() {
    if (!result.keys || points.length >= 100 || points.some((v) => v.frame === frame)) return
    const next = readMotionPath(result.keys, [frame])
    select(next.findIndex((p) => p.frame === frame))
    setPoints(next)
  }
  function removePoint() {
    const rest = points.filter((_, i) => i !== index)
    deleteEndHandles(rest)
    const i = Math.min(index, rest.length - 1)
    select(i); at(rest[i].frame); setPoints(rest)
  }
  function deleteEndHandles(rest) {
    rest[0] = { ...rest[0], in: undefined }
    rest[rest.length - 1] = { ...rest.at(-1), out: undefined }
  }
  function straighten() {
    const next = points[index + 1]
    setPoints(points.map((p, i) => i === index ? { ...p, out: between(p, next, 1 / 3), easingRange: undefined, basis: undefined }
      : i === index + 1 ? { ...p, in: between(current, p, 2 / 3) } : p))
  }
  const hasNext = index < points.length - 1
  const any = base.rows.some(isPosition)
  const warning = changed ? tr('原片段有新修改，请取消并重新打开路径。') : result.error || error
  const changeEasing = (easing) => patch({ easing, easingRange: undefined, basis: undefined })
  return <dialog className="wb-path" ref={dialog} aria-label={tr('空间路径')} onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); close() }}>
    <style>{css}</style>
    <div>
      <header><h2>{tr('空间路径')}</h2><b>{elementId || clip.id}</b><div className="wb-spacer" />
        <button className="wb-btn" onClick={() => clean(!hide)} aria-pressed={hide}>{hide ? tr('显示路径') : tr('隐藏路径')}</button>
        <button className="wb-btn" onClick={() => { play(false); setPoints(initialPath(base)); select(0) }}>{tr('重置')}</button>
      </header>
      <main>
        <div className="wp-edit">
          <div className="wp-preview">
            {result.plan && <MotionStage preview={preview} result={result} frame={base.clip.startFrame + frame}
              onError={(e) => fail(tr('预览失败 · ') + e.message)} />}
            <PathDrawing timeline={base.timeline} points={points} keys={result.keys || []} frame={frame} selected={index}
              focus={focus} setPoints={setPoints} hide={hide} />
          </div>
          <div className="wp-line">
            <button className="wb-btn" disabled={!result.plan} onClick={() => play(!playing)}>{playing ? tr('暂停') : tr('循环预览')}</button>
            <input type="range" min={0} max={end} step={1} aria-label={tr('路径预览帧')} value={frame} onChange={(e) => at(+e.target.value)} />
            <span>{frame} / {end} {tr('帧')}</span>
            <button className="wb-btn" onClick={addPoint}
              disabled={playing || !result.keys || points.length >= 100 || points.some((v) => v.frame === frame)}>{tr('插入锚点')}</button>
          </div>
          <small>{tr('拖动白色锚点改变位置，金色手柄调整弧度。方向键微调，按住 Shift 每次移动 10 像素。')}{elementId && tr('元素位移以原位置为零点。')}</small>
        </div>
        <div className="wp-side">
          <label>{tr('当前锚点')}<select aria-label={tr('当前锚点')} value={index} onChange={(e) => focus(+e.target.value, true)}>
            {points.map((p, i) => <option key={i} value={i}>{tr('锚点')} {i + 1} {tr('· 第')} {p.frame} {tr('帧')}</option>)}
          </select></label>
          <div className="wp-coordinates" key={index}>
            <Coordinate title={tr('位置 X')} value={current.x}
              onValue={(n) => setPoints((items) => updatePosition(items, index, 'knot', n, items[index].y))} />
            <Coordinate title={tr('位置 Y')} value={current.y}
              onValue={(n) => setPoints((items) => updatePosition(items, index, 'knot', items[index].x, n))} />
          </div>
          <Coordinate title={tr('到达帧')} value={current.frame} min={index ? points[index - 1].frame + 1 : 0}
            max={hasNext ? points[index + 1].frame - 1 : base.clip.durationFrames} onValue={(frame) => patch({ frame })} />
          {hasNext && <div>
            <label>{tr('前往下一点')}<EasingSelect label={tr('路径缓动')} value={current.easing} change={changeEasing} /></label>
            <CurveEditor value={current.easing} range={current.easingRange} change={changeEasing} />
          </div>}
          <label><input type="checkbox" checked={points.slice(0, -1).every((v) => v.orient)}
            onChange={(e) => {
              const orient = e.target.checked
              setPoints((items) => items.map((v) => ({ ...v, orient })))
            }} />{tr('沿路径朝向')}</label>
          <div className="wp-line">
            <button className="wb-btn" disabled={!hasNext} onClick={straighten}>{tr('拉直此段')}</button>
            <button className="wb-btn" disabled={points.length <= 2} onClick={removePoint}>{tr('移除此点')}</button>
          </div>
          <small>{tr('沿路径朝向会叠加原有旋转角度。旋转、透明度和缩放仍可单独调整。')}</small>
        </div>
      </main>
      <footer>
        {warning ? <span role="alert">{warning}</span> :
          <small>{any && !hasMotionPath(base.rows) ? tr('将原位置关键帧对齐到同一条路径，按 X 轴缓动播放。') : tr('坐标相对中心 · 预览静音 · 确认后可撤销')}</small>}
        <button className="wb-btn" onClick={close}>{tr('取消')}</button>
        <button className="wb-btn primary" disabled={changed || disabled || !result.operation}
          onClick={() => { submit(result.operation); close() }}>{tr('应用路径')}</button>
      </footer>
    </div>
  </dialog>
}
