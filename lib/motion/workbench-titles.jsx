import { drawaiT as tr } from '../i18n.js'
import React from 'react'

const corner = { 'top-left': '左上', 'bottom-left': '左下', 'top-right': '右上', 'bottom-right': '右下' }
const css = `
.wb-titles{background:var(--wb-bg-elev);color:var(--wb-text);padding:0;max-width:calc(100vw - 24px);width:836px;border:1px solid var(--wb-border-strong);border-radius:16px;box-shadow:0 24px 80px #0007;overflow:hidden;font-size:13px}
.wb-titles::backdrop{background:#0b091878;backdrop-filter:blur(3px)}
.wb-titles form{display:flex;flex-direction:column;max-height:calc(100dvh - 42px)}
.wb-titles header{padding:20px 20px 0;display:flex;align-items:baseline;gap:8px;justify-content:space-between}
.wb-titles h2{font-size:17px;margin:0}
.wb-titles main{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.48fr);gap:18px;padding:18px 20px;overflow:auto;min-height:0;overscroll-behavior:contain}
.wb-titles fieldset{border:0;padding:0;min-width:0;margin:0}
.wb-titles textarea{display:block;resize:vertical;font:inherit;line-height:1.75;color:var(--wb-text);background:var(--wb-bg-input);border-radius:8px;border:1px solid var(--wb-border-input);padding:8px 10px;width:100%;min-height:82px;margin:8px 0 5px;box-sizing:border-box}
.wb-titles small,.wb-titles .wt-sub{display:block;color:var(--wb-muted);font-size:12px;line-height:1.6}
.wb-titles .wt-note{font-size:12px;line-height:1.6;color:var(--wb-warn);margin-top:6px;overflow-wrap:anywhere}
.wb-titles .wt-range,.wb-titles .wt-pair,.wb-titles footer,.wb-titles .wt-check{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.wb-titles .wt-check{cursor:pointer;line-height:1.5;margin:10px 0}
.wb-titles .wt-check input{margin:0;accent-color:var(--wb-accent)}
.wb-titles .wt-range{margin:17px 0 10px}
.wb-titles .wt-range button{font-size:12px;padding:5px 8px}
.wb-titles .wt-pair label{flex:1;min-width:80px;margin-bottom:3px}
.wb-titles .wt-pair input{width:100%;box-sizing:border-box;font-variant-numeric:tabular-nums}
.wb-titles .wt-paper{background:var(--wb-bg);border:1px solid var(--wb-border);border-radius:10px;overflow:hidden;min-width:0;padding:12px;display:flex;flex-direction:column;gap:10px}
.wb-titles .wt-paper img{width:100%;display:block;height:auto;max-height:310px;object-fit:contain;background:#0e1015;border-radius:7px}
.wb-titles .wt-empty{display:grid;align-content:center;justify-items:center;text-align:center;gap:10px;flex:1;min-height:160px;padding:16px}
.wb-titles .wt-empty svg{width:100px;color:var(--wb-muted)}
.wb-titles .wt-paper ol{display:grid;gap:7px;list-style:none;margin:0;padding:0}
.wb-titles .wt-paper li button{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;align-items:center;width:100%;text-align:left}
.wb-titles .wt-paper li button[aria-pressed=true]{border-color:var(--wb-accent);background:color-mix(in srgb,var(--wb-accent) 15%,var(--wb-bg))}
.wb-titles .wt-paper li span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.wb-titles footer{border-top:1px solid var(--wb-border);justify-content:flex-end;padding:12px 20px;gap:8px}
.wb-titles [role=alert]{color:var(--wb-danger);font-size:12px;overflow-wrap:anywhere;max-height:66px;overflow:auto;flex:auto;margin-right:auto}
.wb-titles :focus-visible{outline:2px solid var(--wb-accent);outline-offset:1px}
@media(max-width:700px){.wb-titles main{grid-template-columns:minmax(0,1fr);padding:14px}.wb-titles footer{padding:11px 14px}.wb-titles [role=alert]{width:100%}.wb-titles header{padding:14px 14px 0}}
`

export function TitleLayout({ context, fps, total, request, onClose, onApply, blocked }) {
  const dialog = React.useRef(null)
  const abort = React.useRef(null)
  const [text, update] = React.useState('')
  const [place, auto] = React.useState(true)
  const [busy, wait] = React.useState('')
  const [error, warn] = React.useState('')
  const [review, show] = React.useState(null)
  const [focus, choose] = React.useState(0)
  const paper = React.useRef(null)
  const { at, revision, target } = context
  const [range, setRange] = React.useState(target || { start: 0, frames: total })
  const seconds = (v) => +(v / fps).toFixed(2)
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  const startFrame = Number(range.start), totalFrames = Number(range.frames)
  const disabled = !!busy || blocked
  React.useEffect(() => {
    const d = dialog.current
    d.showModal()
    return () => { abort.current?.abort(); d.close() }
  }, [])
  function reset() {
    warn('')
    show(null)
    choose(0)
  }
  function fill({ start, frames }) {
    setRange({ start, frames })
    reset()
  }
  function cancel() {
    abort.current?.abort()
    onClose()
  }
  async function run(event, applying) {
    event.preventDefault()
    if (disabled || abort.current || (applying && !review)) return
    const control = new AbortController()
    abort.current = control
    warn('')
    wait(applying ? tr('正在核对工程版本') : tr('正在合成抽检帧'))
    try {
      const reply = await request('title-layout', { baseRevision: revision, ...(applying
        ? { checkOnly: true } : { startFrame, totalFrames, lines, autoPlace: place }) }, control.signal)
      if (control.signal.aborted) return
      if (reply.revision !== revision) throw Error(tr('工程已变化，请刷新后重新试排'))
      if (applying) onApply(review)
      else {
        show(reply)
        if (window.innerWidth <= 700) requestAnimationFrame(() => paper.current?.scrollIntoView({ block: 'start' }))
      }
    } catch (err) {
      if (!control.signal.aborted) { show(null); warn(err.message || String(err)) }
    } finally {
      if (!control.signal.aborted) wait('')
      abort.current = null
    }
  }
  return <dialog className="wb-titles" ref={dialog} aria-label={tr('标题试排')}
    onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); cancel() }}>
    <style>{css}</style>
    <form onSubmit={(e) => run(e, false)}>
      <header><h2>{tr('标题试排')}</h2><small>{tr('本机合成 ·')} {fps} fps</small></header>
      <main>
        <fieldset disabled={disabled}>
          <label>{tr('每行一段标题')}
            <textarea rows={4} maxLength={3620} placeholder={tr('月台｜夜行列车\n听见铁轨的回声\n下一站，江南')}
              value={text} onChange={(e) => { update(e.target.value); reset() }}/>
          </label>
          <small>{tr('用竖线分隔主副标题，最多 9 行。已有画面上会添加信息条，空白处会创建标题画面。')}</small>
          <div className="wt-range">
            {target && <button type="button" className="wb-btn" onClick={() => fill(target)}>{target.label}</button>}
            <button type="button" className="wb-btn" onClick={() => fill({ start: at, frames: Math.max(1, total - at) })}>{tr('从播放头')}</button>
            <button type="button" className="wb-btn" onClick={() => fill({ start: 0, frames: total })}>{tr('整片')}</button>
          </div>
          <div className="wt-pair">
            <label className="wb-field">{tr('起点帧')}<input type="number" min="0" required step="1"
              value={range.start} onChange={(e) => fill({ ...range, start: e.target.value })}/></label>
            <label className="wb-field">{tr('总帧数')}<input type="number" min="1" required step="1"
              value={range.frames} onChange={(e) => fill({ ...range, frames: e.target.value })}/></label>
          </div>
          <small>{lines.length} {tr('段 · 共')} {seconds(totalFrames)} {tr('秒 · 按文字量分配时长')}</small>
          {startFrame + totalFrames > total && <div className="wt-note">{tr('超出当前片长，采用后将延长时间线。')}</div>}
          <label className="wt-check"><input type="checkbox" checked={place} onChange={(e) => { auto(e.target.checked); reset() }}/>{tr('参考字幕和底图选择位置')}</label>
          <small>{tr('抽查背景明暗和细节。请自行核对人物、标志和文字遮挡。')}</small>
        </fieldset>
        <section className="wt-paper" ref={paper} aria-label={tr('试排画面')} aria-live="polite">
          {review ? <>
            <small>{tr('第 {frame} 帧', { frame: review.frames[focus] })} · {review.measured ? tr('底图已抽检 ') + review.measured + tr(' 帧') : tr('未测量底图')} {tr('· 尚未写入')}</small>
            <img alt={review.ranges[focus].title + tr(' 的中间帧')} src={'data:image/png;base64,' + review.images[focus]}/>
            <ol aria-label={tr('逐段查看')}>{review.ranges.map((v, i) => <li key={i}>
              <button type="button" className="wb-btn" aria-pressed={i === focus} onClick={() => choose(i)}
                onKeyDown={(e) => {
                  const step = ['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 0
                  if (!step) return
                  e.preventDefault()
                  const next = (i + step + review.ranges.length) % review.ranges.length
                  choose(next)
                  paper.current.querySelectorAll('li button')[next].focus()
                }}>
              <small>{v.startFrame}–{v.endFrame - 1} {tr('帧')}</small><span title={v.title}>{v.title}</span>
              <small>{seconds(v.endFrame - v.startFrame)} {tr('秒 ·')} {tr(corner[v.placement]) || tr('标题')}</small>
              </button>
            </li>)}</ol>
            {[...new Set(review.notes.map((v) => v.message))].map((v) => <div className="wt-note" key={v}>{v}</div>)}
          </> : <div className="wt-empty">
            <svg viewBox="0 0 110 65" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="106" height="61" rx="6" stroke="currentColor" strokeWidth="2"/>
              <path d="M4 49L38 20L66 44L84 32L106 50" stroke="currentColor" opacity=".55" strokeWidth="2"/>
              <circle cx="71" cy="18" r="6" fill="currentColor" opacity=".6"/>
              <rect x="10" y="40" width="46" height="16" rx="3" fill="var(--wb-accent-bg)"/>
              <path d="M15 46H42M15 51H30" stroke="white" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            <strong>{busy || tr('输入文案，预览每段中间帧')}</strong>
            <small>{tr('采用后可以逐段调整，也可以整体撤销。')}</small>
          </div>}
        </section>
      </main>
      <footer>
        {(error || blocked) && <div role="alert">{blocked ? tr('请先保存当前剪辑或处理版本冲突，再试排标题。') : error}</div>}
        <button type="button" className="wb-btn" onClick={cancel}>{tr('取消')}</button>
        <button type="submit" className={'wb-btn' + (review ? '' : ' primary')} disabled={disabled || !lines.length}>{tr('预览试排')}</button>
        {review && <button type="button" className="wb-btn primary" disabled={disabled}
          onClick={(e) => run(e, true)}>{tr('加入时间线')}</button>}
      </footer>
    </form>
  </dialog>
}
