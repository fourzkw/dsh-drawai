import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { compareTimelines } from './timeline-reconcile.js'

const css = `
.wb-review{width:min(700px,calc(100vw - 24px));max-height:calc(100vh - 32px);padding:0;overflow:hidden;background:var(--wb-bg-panel);color:var(--wb-text);border:1px solid var(--wb-border-strong);border-radius:14px;box-shadow:0 20px 60px #0005}
.wb-review::backdrop{background:#090c1660;backdrop-filter:blur(2px)}
.wb-review>div{display:flex;flex-direction:column;max-height:calc(100vh - 36px)}
.wb-review header,.wb-review footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:14px 18px}
.wb-review header{border-bottom:1px solid var(--wb-border)}
.wb-review h2{font-size:16px;margin:0}
.wb-review footer{justify-content:flex-end;border-top:1px solid var(--wb-border)}
.wb-review small{font-size:12px;color:var(--wb-muted);line-height:1.5}
.wb-review main{overflow:auto;display:grid;gap:12px;padding:12px 18px;overscroll-behavior:contain}
.wb-review section{padding:12px;border-radius:10px;background:var(--wb-bg);border:1px solid var(--wb-border);display:grid;gap:8px;min-width:0;overflow-wrap:anywhere}
.wb-review section.needs{border-color:var(--wb-warn-border)}
.wb-review b{font-size:13px}
.wb-review .wb-choices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.wb-review .wb-choices>button{height:auto;padding:10px;text-align:left;white-space:normal;display:grid;gap:6px;align-content:start;border-radius:9px}
.wb-review .wb-choices>button[aria-pressed=true]{border-color:var(--wb-accent);background:color-mix(in srgb,var(--wb-accent) 12%,var(--wb-bg))}
.wb-review pre{white-space:pre-wrap;word-break:break-word;max-height:148px;overflow:auto}
.wb-review summary{cursor:pointer;color:var(--wb-muted)}
.wb-review [role=alert]{width:100%;color:var(--wb-danger);overflow-wrap:anywhere}
.wb-review footer small{margin-right:auto}
@media(max-width:510px){.wb-review .wb-choices{grid-template-columns:1fr}.wb-review main{padding:10px}}
`
const titles = { durationInFrames: '总帧数', fps: '帧率', width: '宽度', height: '高度', style: '风格', creative: '创作设置' }
function rowName(row, shots) {
  if (row.kind === 'settings') return tr(titles[row.id]) || row.id
  const value = row.mine || row.latest || row.before
  const data = value?.item || value
  return data?.name || data?.text || data?.file || shots.get(data?.shotId) || row.id
}
function description(value, shots) {
  if (value == null) return tr('无此项')
  if (typeof value !== 'object') return String(value)
  if (Array.isArray(value)) return value.length + tr(' 项')
  const v = value.item ?? value
  const start = v.startFrame ?? v.from, duration = v.durationFrames ?? v.durationInFrames
  return [v.name || v.text || v.title || v.file || shots.get(v.shotId) || v.shotId || v.mode, Number.isFinite(start) && tr('第 {frame} 帧', { frame: start }),
    duration && tr('时长 ') + duration + tr(' 帧'), v.opacity !== undefined && tr('透明度 ') + Math.round(v.opacity * 100) + '%',
    v.keyframes?.length && v.keyframes.length + tr(' 个关键帧'), v.gainDb !== undefined && v.gainDb + ' dB']
    .filter(Boolean).join(' · ') || tr('查看详细数据')
}
function details(item) {
  const raw = JSON.stringify(item, null, 2) ?? tr('无此项')
  return raw.length <= 4200 ? raw : raw.slice(0, 4200) + tr('…（已截断）')
}
function Detail({ row }) {
  const [expanded, setExpanded] = React.useState(false)
  return <details onToggle={(e) => setExpanded(e.currentTarget.open)}><summary>{tr('查看三方数据')}</summary>
    {expanded && [[tr('共同版本'), row.before], [tr('本地草稿'), row.mine], [tr('最新保存'), row.latest]].map(([name, value]) =>
      <React.Fragment key={name}><b>{name}</b><pre>{details(value)}</pre></React.Fragment>)}
  </details>
}

export function TimelineReview({ review, readOnly, onCancel, onConfirm }) {
  const dialog = React.useRef(null)
  const [choices, setChoices] = React.useState({})
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [size, setSize] = React.useState(30)
  const [discard, setDiscard] = React.useState(false)
  React.useEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  const result = React.useMemo(() => compareTimelines(review.base, review.draft, review.disk.timeline, choices), [review, choices])
  const shots = React.useMemo(() => new Map([review.base, review.disk.timeline, review.draft].flatMap((v) =>
    v.shots.map((s) => [s.id, s.name || s.graphic?.title || s.file || s.id]))), [review])
  const rows = [...result.conflicts, ...result.changes.filter((v) => !v.conflict)]
  async function submit(drop) {
    if (busy) return
    if (drop && !discard) { setDiscard(true); return }
    setBusy(true)
    try { await onConfirm(review, drop ? null : result.timeline) }
    catch (err) { setError(err.message || String(err)); setBusy(false) }
  }
  return <dialog className="wb-review" ref={dialog} aria-label={tr('比较时间线修改')}
    onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); if (!busy) onCancel() }}>
    <style>{css}</style>
    <div><header><h2>{tr('比较时间线修改')}</h2>
      <small>{rows.length} {tr('项变化 ·')} {result.unresolved.length} {tr('项待选择')}</small>
      <small>{tr('保留双方独立修改。保存前会再次检查工程版本。')}</small></header>
    <main>
      {review.notice && <span role="alert">{review.notice}</span>}
      {rows.slice(0, size).map((row) => <section key={row.key} className={row.conflict && !row.resolution ? 'needs' : ''}>
        <b title={row.id}>{row.label} · {rowName(row, shots)}</b>
        {row.conflict ? <>
          <small>{tr('共同版本 ·')} {description(row.before, shots)}</small>
          <div className="wb-choices">{[['mine', tr('本地草稿')], ['latest', tr('最新保存')]].map(([id, name]) =>
            <button className="wb-btn" type="button" disabled={busy} key={id} aria-pressed={row.resolution === id}
              onClick={() => { setDiscard(false); setError(''); setChoices({ ...choices, [row.key]: id }) }}>
              <span>{name}</span><small>{description(row[id], shots)}</small></button>)}</div>
        </> : <span>{row.changedHere && row.changedThere ? tr('两边一致') : row.changedHere ? tr('保留本地') : tr('保留最新')} · {description(row.changedHere ? row.mine : row.latest, shots)}</span>}
        <Detail row={row} />
      </section>)}
      {rows.length > size && <button type="button" className="wb-btn" onClick={() => setSize(size + 30)}>{tr('继续查看')}</button>}
      {!rows.length && !result.errors.length && <span>{tr('两个版本内容一致')}</span>}
    </main>
    <footer>
      {(error || result.errors.length > 0) && <div role="alert">{error || result.errors.join('，')}</div>}
      {discard && <small>{tr('放弃后会清空本地撤销记录。')}</small>}
      <button type="button" className="wb-btn" disabled={busy} onClick={() => submit(true)}>{discard ? tr('确认放弃草稿') : tr('只载入最新')}</button>
      <button type="button" className="wb-btn" disabled={busy} onClick={onCancel}>{tr('返回草稿')}</button>
      <button type="button" className="wb-btn primary" disabled={busy || readOnly || !result.timeline} onClick={() => submit(false)}>{tr('合并并保存')}</button>
    </footer></div>
  </dialog>
}
