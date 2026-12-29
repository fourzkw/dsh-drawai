import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { bezierPoints, easeProgress, springSettings } from './keyframes.js'

const presets = [
  ['linear', '线性'], ['step', '阶梯'], ['easeIn', '缓入'], ['easeOut', '缓出'], ['easeInOut', '缓入缓出'], ['inertia', '惯性'], ['spring', '弹簧'],
]
const styles = [
  ['快起', [.16, .78, .32, 1]],
  ['平滑', [.42, 0, .58, 1]],
  ['慢起', [.68, 0, .84, .22]],
]
const encode = (points) => 'cubic-bezier(' + points.join(',') + ')'
const rounded = (n) => Math.max(0, Math.min(1, Math.round(n * 1000) / 1000))
const px = (t) => 14 + t * 200
const py = (t) => 114 - t * 100

export function EasingSelect({ label, value, disabled, change }) {
  return <select aria-label={label} disabled={disabled} value={bezierPoints(value) ? 'custom' : springSettings(value) ? 'spring' : value}
    onChange={(e) => change(e.target.value === 'custom' ? encode(styles[1][1]) : e.target.value)}>
    {presets.map(([key, name]) => <option key={key} value={key}>{tr(name)}</option>)}
    <option value="custom">{tr('贝塞尔')}</option>
  </select>
}

function SpringEditor({ value, disabled, change }) {
  const [cycles, damping] = springSettings(value)
  const [preview, set] = React.useState(null)
  const pending = React.useRef(null)
  const [c, d] = preview || [cycles, damping]
  const encode = (pair) => 'spring(' + pair.join(',') + ')'
  const curve = encode([c, d])
  const samples = Array.from({ length: 97 }, (_, i) => easeProgress(i / 96, curve))
  const height = Math.max(1.12, ...samples)
  const y = (p) => 69 - 61 * p / height
  function range(label, i, min, max, step) {
    const pair = (raw) => i === 0 ? [Number(raw), d] : [c, Number(raw)]
    const finish = () => {
      if (!pending.current) return
      const next = pending.current
      pending.current = null
      set(null)
      if (next[0] !== cycles || next[1] !== damping) change(encode(next))
    }
    return <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, margin: '5px 0' }}>
      <span>{label}</span>
      <input aria-label={label} style={{ flex: 1, minWidth: 50 }} type="range" disabled={disabled} min={min} max={max}
        step={step} value={i ? d : c} onChange={(e) => { pending.current = pair(e.target.value); set(pending.current) }} onPointerUp={finish}
        onKeyUp={finish} onBlur={finish} onPointerCancel={() => { pending.current = null; set(null) }} />
      <span>{i ? d : c}</span>
    </label>
  }
  return <div className="wb-spring" style={{ margin: '7px 0' }}>
    <svg viewBox="0 0 224 76" style={{ width: '100%', maxHeight: 90, background: 'var(--wb-bg-panel)', borderRadius: 6 }}>
      <path d={'M6 ' + y(1) + 'H218'} stroke="var(--wb-muted)" fill="none" strokeDasharray="3 4" />
      <polyline points={samples.map((v, i) => [6 + i * 212 / 96, y(v)].join(',')).join(' ')}
        stroke="var(--wb-accent-soft)" strokeWidth="2" fill="none" />
    </svg>
    {range(tr('振荡次数'), 0, .5, 5, .1)}
    {range(tr('衰减强度'), 1, 3, 16, .5)}
  </div>
}

// A drag updates the path immediately and commits a single command on
// release. Escape and lost capture discard the uncommitted handle position.
export function CurveEditor({ value, range, disabled, change }) {
  const [preview, setPreview] = React.useState(null)
  const drag = React.useRef(null)
  const saved = bezierPoints(value)
  if (springSettings(value)) return <SpringEditor key={value} value={value} disabled={disabled} change={change} />
  if (!saved) return null
  const points = preview || saved
  const [x1, y1, x2, y2] = points
  function commit(next) {
    if (!disabled && next.some((n, i) => n !== saved[i])) change(encode(next))
  }
  function cancel() {
    drag.current = null
    setPreview(null)
  }
  function locate(event) {
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) return saved
    const position = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    const next = [...saved]
    next[drag.current.offset] = rounded((position.x - 14) / 200)
    next[drag.current.offset + 1] = rounded((114 - position.y) / 100)
    return next
  }
  function handle(offset, name) {
    const cx = px(points[offset]), cy = py(points[offset + 1])
    return <g key={offset} data-handle={offset / 2 + 1}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0 || drag.current) return
        event.preventDefault()
        const svg = event.currentTarget.ownerSVGElement
        svg.focus()
        svg.setPointerCapture(event.pointerId)
        drag.current = { id: event.pointerId, offset }
      }}>
      <title>{name}</title>
      <circle cx={cx} cy={cy} r="12" fill="transparent" />
      <circle cx={cx} cy={cy} r="5.3" fill="var(--wb-bg-panel)" stroke="var(--wb-accent-soft)" strokeWidth="2" />
    </g>
  }
  return <div className="wb-bezier" role="group" aria-label={tr('贝塞尔曲线')}>
    <div className="wb-curve-styles">
      {styles.map(([name, preset]) => <button className="wb-btn" key={name} type="button" disabled={disabled}
        aria-pressed={encode(points) === encode(preset)} onClick={() => commit(preset)}>{tr(name)}</button>)}
    </div>
    <svg viewBox="0 0 228 128" tabIndex={disabled ? -1 : 0} aria-label={tr('横轴为时间，纵轴为动画进度')}
      onKeyDown={(ev) => { if (ev.key === 'Escape' && drag.current) { ev.stopPropagation(); cancel() } }}
      onPointerMove={(ev) => { if (ev.pointerId === drag.current?.id) setPreview(locate(ev)) }}
      onPointerUp={(ev) => {
        if (ev.pointerId !== drag.current?.id) return
        if (preview) commit(locate(ev))
        cancel()
      }}
      onLostPointerCapture={cancel} onPointerCancel={cancel}>
      <rect x="14" y="14" width="200" height="100" rx="1" fill="var(--wb-bg-panel)" />
      <path fill="none" stroke="var(--wb-border-strong)" strokeWidth=".8"
        d="M14 14H214V114H14Z M64 14V114 M114 14V114 M164 14V114 M14 39H214 M14 64H214 M14 89H214" />
      {range && !preview && <rect x={px(range[0])} y="14" width={(range[1] - range[0]) * 200}
        height="100" fill="var(--wb-accent)" opacity=".18" />}
      <path stroke="var(--wb-dim)" strokeDasharray="3 3" d="M14 114L214 14" />
      <path stroke="var(--wb-accent-soft)" opacity=".7" fill="none"
        d={'M14 114L' + px(x1) + ' ' + py(y1) + ' M214 14L' + px(x2) + ' ' + py(y2)} />
      <path d={'M14 114C' + [px(x1), py(y1), px(x2), py(y2), 214, 14].join(' ')}
        stroke="var(--wb-accent-soft)" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      {[0, .25, .5, .75, 1].map((t) => <circle key={t} cx={px(t)} cy={py(easeProgress(t, encode(points)))}
        r={t === 0 || t === 1 ? 3.5 : 2} fill="var(--wb-text)" />)}
      {handle(0, tr('起点控制柄'))}
      {handle(2, tr('终点控制柄'))}
    </svg>
    <div className="wb-curve-values">
      {['X1', 'Y1', 'X2', 'Y2'].map((name, index) => <label key={name}>{name}
        <input aria-label={tr('贝塞尔 ') + name} type="number" min="0" max="1" step="any" disabled={disabled}
          value={points[index]} onChange={(e) => {
            const n = e.target.valueAsNumber
            if (Number.isFinite(n)) commit(points.map((v, i) => i === index ? rounded(n) : v))
          }} />
      </label>)}
    </div>
    {range && <span className="wb-mini">{tr('高亮为裁剪后区间，修改将使用完整曲线。')}</span>}
  </div>
}
