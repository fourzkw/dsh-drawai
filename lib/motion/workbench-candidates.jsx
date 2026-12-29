import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { workbenchPlanOf } from './timeline-ops.js'
import { useWorkbenchPreview } from './workbench-preview-frame.js'
import { AssignmentPanel } from './workbench-assignments.jsx'

const css = `
.wb-candidates{background:var(--wb-bg-panel);color:var(--wb-text);width:min(1120px,calc(100vw - 28px));max-height:calc(100vh - 26px);border:1px solid var(--wb-border);border-radius:15px;padding:0;overflow:hidden;box-shadow:0 24px 80px #0004}
.wb-candidates::backdrop{background:#090d18a0;backdrop-filter:blur(3px)}
.wb-candidates>div{display:flex;flex-direction:column;max-height:calc(100vh - 30px)}
.wb-candidates header,.wb-candidates footer,.wb-compare-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.wb-candidates header,.wb-candidates footer{padding:12px 17px}
.wb-candidates header{border-bottom:1px solid var(--wb-border)}
.wb-candidates footer{border-top:1px solid var(--wb-border);justify-content:flex-end}
.wb-candidates footer small{margin-right:auto;max-width:68ch}
.wb-candidates h2,.wb-candidates h3,.wb-candidates p,.wb-candidates figure{margin:0}
.wb-candidates h2{font-size:16px}
.wb-candidates h3{font-size:14px;overflow-wrap:anywhere;line-height:1.55}
.wb-candidates small,.wb-candidates summary,.wb-candidates time{color:var(--wb-muted);font-size:12px;line-height:1.6}
.wb-candidates main{min-height:0;display:grid;grid-template-columns:210px minmax(0,1fr);overflow:auto;overscroll-behavior:contain}
.wb-candidates nav{display:flex;flex-direction:column;gap:7px;overflow:auto;border-right:1px solid var(--wb-border);background:var(--wb-bg);padding:12px;max-height:65vh}
.wb-candidates nav button{display:grid;text-align:left;gap:4px;overflow-wrap:anywhere;white-space:normal;height:auto;line-height:1.45;padding:10px;border-radius:9px}
.wb-candidates nav button[aria-pressed=true]{border-color:var(--wb-accent);background:color-mix(in srgb,var(--wb-accent) 10%,var(--wb-bg-panel))}
.wb-candidates nav b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.wb-candidates article{min-width:0;overflow:auto;display:grid;align-content:start;gap:10px;padding:16px}
.wb-candidates section{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.wb-candidates figcaption{display:flex;gap:8px;align-items:center;justify-content:space-between;font-size:12px;margin-bottom:7px;color:var(--wb-muted)}
.wb-candidates .wb-reference{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0;font-size:12px;color:var(--wb-muted)}
.wb-reference select{min-width:100px;flex:1;width:100%;max-width:100%;font:inherit;color:var(--wb-text);background:var(--wb-bg-control);border:1px solid var(--wb-border-strong);padding:6px 8px;border-radius:7px;text-overflow:ellipsis}
.wb-candidates figure{min-width:0}
.wb-candidates figcaption b{color:var(--wb-text);min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wb-candidates figcaption span{flex-shrink:0}
.wb-candidates .wb-stage{min-height:0;max-height:43vh}
.wb-candidates [role=alert]{color:var(--wb-danger);line-height:1.6;overflow-wrap:anywhere}
.wb-candidates summary{cursor:pointer}
.wb-candidates pre{background:var(--wb-bg);white-space:pre-wrap;word-break:break-word;padding:9px 12px;font-size:12px;line-height:1.55}
.wb-compare-controls{font-size:12px;font-variant-numeric:tabular-nums}
.wb-compare-controls input{min-width:80px;width:auto;flex:1;accent-color:var(--wb-accent)}
@media(max-width:830px){
.wb-candidates main{display:block}
.wb-candidates nav{flex-direction:row;border-right:0;max-height:none;border-bottom:1px solid var(--wb-border);padding:8px}
.wb-candidates nav button{min-width:154px}
.wb-candidates article{padding:10px}
.wb-candidates footer small{width:100%}
.wb-candidates .wb-compare-controls input{order:4;flex-basis:100%}
}
@media(max-width:520px){.wb-candidates section{grid-template-columns:minmax(0,1fr)}.wb-candidates .wb-stage{max-height:24vh}}
`

const actionNames = { set_motion_path: '调整空间路径', shift_keyframes: '调整关键帧时间', apply_animation_preset: '调整动作', set_keyframes: '调整关键帧',
  transform_clip: '调整构图', update_clip: '修改片段参数', set_element_keyframes: '调整元素动画' }
const label = (v) => v.description || v.actions?.map((key) => tr(actionNames[key]) || key).join('、') || v.clipId
const pending = (v) => v.status === 'pending' || v.status === 'applying'
const asTime = (n) => new Date(n).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const noop = () => {}

function CompareStage({ preview, plan, frame, name, onReady, onFailure }) {
  const [engine, setEngine] = React.useState('')
  const inputs = React.useMemo(() => ({
    backend: preview.backend, proxyMode: preview.proxyMode, resourceProfile: preview.resourceProfile,
    inputProps: { plan }, total: plan.durationInFrames, width: plan.width, height: plan.height, fps: plan.fps, loop: false,
  }), [plan, preview.backend, preview.proxyMode, preview.resourceProfile])
  const { stageRef, playerRef, loadPreview } = useWorkbenchPreview(inputs, {
    playhead: frame, mediaBase: String(preview.mediaBase || '').replace(/\/$/, ''),
    previewMediaBase: String(preview.previewMediaBase || '').replace(/\/$/, ''),
    onFrame: noop, onPlaying: noop, onBackend: setEngine, onError: onFailure,
  })
  React.useEffect(() => {
    let live = true
    if (preview.url) loadPreview(preview.url).then(() => {
      if (live) onReady()
    }).catch((error) => { if (live) onFailure(error) })
    return () => { live = false }
  }, [preview.url, loadPreview])
  React.useLayoutEffect(() => { playerRef.current?.seekTo(frame) }, [frame])
  return <figure>
    <figcaption><b title={name}>{name}</b><span>{engine || tr('加载中…')}</span></figcaption>
    <div className="wb-stage" style={{ aspectRatio: plan.width + ' / ' + plan.height }}>
      <div className="wb-stage-frames" ref={stageRef} />
    </div>
  </figure>
}

function comparePlans(review, preview, reference) {
  try {
    return [reference?.timeline || review.current, review.timeline].map((t) => ({
      ...workbenchPlanOf(t, preview.fontFaces, preview.theme), durationInFrames: t.durationInFrames,
    }))
  } catch (err) { return { error: err.message } }
}

function CompareMotion({ review, preview, reference, position, setReady }) {
  const { startFrame: start, endFrame } = review.candidate.range
  const end = endFrame - 1
  const fps = review.timeline.fps
  const [frame, seek] = React.useState(() => position.current?.clipId === review.candidate.clipId
    ? Math.max(start, Math.min(end, position.current.frame)) : Math.round((start + end) / 2))
  React.useLayoutEffect(() => { position.current = { clipId: review.candidate.clipId, frame } }, [frame])
  const [playing, play] = React.useState(false)
  const [readyCount, ready] = React.useState(0)
  const [error, fail] = React.useState('')
  const plans = React.useMemo(() => comparePlans(review, preview, reference), [review, reference, preview.fontFaces, preview.theme])
  const problem = error || plans.error || ((review.bundleStale || reference?.bundleStale) && tr('场景代码已变化，请返回工作台更新预览并重新比较'))
  const loaded = !problem && !!preview.url && readyCount === 2
  React.useEffect(() => { setReady(loaded); return () => setReady(false) }, [loaded])
  // One clock seeks both paused previews. Audio is intentionally silent, so
  // the two copies cannot drift or play a voiceover twice.
  React.useEffect(() => {
    if (!playing || !loaded) return
    let handle
    const origin = performance.now()
    const initial = frame - start
    const tick = (now) => {
      seek(start + (initial + Math.floor(Math.max(0, now - origin) * fps / 1000)) % (endFrame - start))
      handle = requestAnimationFrame(tick)
    }
    handle = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(handle)
  }, [playing, loaded, start, endFrame, fps])
  const step = (n) => { play(false); seek(n) }
  if (problem) return <p role="alert">{problem}</p>
  if (!preview.url) return <p role="status">{tr('等待工作台预览就绪…')}</p>
  return <>
    <section>
      {plans.map((plan, i) => <CompareStage key={i} preview={preview} plan={plan}
        name={reference ? (i ? 'B · ' + review.candidate.author + ' · ' + label(review.candidate) :
          'A · ' + reference.candidate.author + ' · ' + label(reference.candidate)) :
          i ? tr('候选画面') : tr('当前保存版本')}
        frame={frame} onReady={() => ready((n) => n + 1)} onFailure={(e) => fail(tr('预览失败 · ') + (e.message || String(e)))} />)}
    </section>
    <div className="wb-compare-controls">
      <button className="wb-btn" disabled={!loaded} onClick={() => play(!playing)}>{playing ? tr('暂停对比') : tr('循环对比')}</button>
      <button className="wb-btn" aria-label={tr('对比上一帧')} onClick={() => step(frame - 1)} disabled={frame <= start}>−1</button>
      <button className="wb-btn" aria-label={tr('对比下一帧')} onClick={() => step(frame + 1)} disabled={frame >= end}>+1</button>
      <input type="range" aria-label={tr('对比播放头')} min={start} max={end} step={1} value={frame} onChange={(e) => step(Number(e.target.value))} />
      <span>{tr('第 {frame} 帧', { frame })}</span><small>{fps} {tr('fps · 静音')}</small>
    </div>
    {(reference ? [reference, review] : [review]).map((r, i) => <details key={r.candidate.id}>
      <summary>{reference && (i ? 'B · ' : 'A · ')}{tr('查看')} {r.operations.length} {tr('项编辑指令')}</summary>
      <pre>{JSON.stringify(r.operations, null, 2).slice(0, 16000)}</pre>
    </details>)}
  </>
}

export function CandidateDialog({ request, preview, revision, dirty, readOnly, onDecide, onClose, onCount, timeline, selectedClips }) {
  const dialog = React.useRef(null)
  const [data, setData] = React.useState(null)
  const [selected, select] = React.useState('')
  const [review, setReview] = React.useState(null)
  const [ready, setReady] = React.useState('')
  const [left, chooseLeft] = React.useState('')
  const [reference, setReference] = React.useState(null)
  const [comparisonError, setComparisonError] = React.useState('')
  const position = React.useRef(null)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [refresh, reload] = React.useReducer((v) => v + 1, 0)
  const [confirmReject, setReject] = React.useState(false)
  const [assignments, showAssignments] = React.useState(false)
  const [hasDraft, markDraft] = React.useState(false)
  const [confirmClose, askClose] = React.useState(false)
  const close = () => {
    if (!busy) hasDraft ? askClose(true) : onClose()
  }
  const showReview = (target = '') => {
    select(target); showAssignments(false); reload()
  }
  const queue = data?.filter(pending) || []
  const row = assignments ? null : selected ? queue.find((v) => v.id === selected) : queue[0]
  const id = row?.id
  const others = row ? queue.filter((v) => v.id !== id && v.clipId === row.clipId &&
    v.range.startFrame === row.range.startFrame && v.range.endFrame === row.range.endFrame) : []
  React.useEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  React.useEffect(() => {
    if (assignments) return
    let active = true
    setData(null); setError('')
    request('candidates').then((r) => {
      if (!active) return
      setData(r.candidates)
      onCount(r.candidates.filter(pending).length)
    }).catch((e) => { if (active) setError(e.message) })
    return () => { active = false }
  }, [refresh, assignments])
  React.useEffect(() => {
    setReview(null); setReady(''); setReject(false); chooseLeft('')
    if (!id) return
    let active = true
    setError('')
    request('review-candidate', { id }).then((result) => {
      if (active) setReview(result)
    }).catch((e) => { if (active) setError(e.message) })
    return () => { active = false }
  }, [id, refresh])
  React.useEffect(() => {
    setReference(null); setComparisonError('')
    if (!left || review?.candidate.id !== id || !id || left === id) return
    let live = true
    request('review-candidate', { id: left }).then((other) => {
      if (!live) return
      if (other.revision !== review.revision || other.candidate.id !== left ||
        other.candidate.clipId !== review.candidate.clipId ||
        other.candidate.range.startFrame !== review.candidate.range.startFrame ||
        other.candidate.range.endFrame !== review.candidate.range.endFrame) throw Error(tr('两份候选的版本或镜头范围不一致，请重新比较'))
      setReference(other)
    }).catch((e) => { if (live) setComparisonError(e.message) })
    return () => { live = false }
  }, [id, left, review, refresh])
  const matched = review?.candidate.id === id && !!id && (!left || reference?.candidate.id === left)
  const comparison = matched ? [review.reviewKey, left ? reference.reviewKey : '', preview.url].join('|') : ''
  const stale = review && review.revision !== revision
  const locked = busy || readOnly || dirty || stale || !comparison || ready !== comparison || !!comparisonError || !!error || confirmReject
  const decide = async (decision, useA = false) => {
    if (busy || readOnly || !row) return
    if (decision === 'accept' && (locked || (useA && !left))) return
    if (decision === 'reject' && !confirmReject) { setReject(true); return }
    setBusy(true); setError('')
    try {
      await onDecide(decision, useA ? left : id, useA ? reference : review)
      if (decision === 'reject') { select(''); reload() }
      else if (hasDraft) showAssignments(true)
      else onClose()
    } catch (e) { setError(e.message) }
    finally { setBusy(false); setReject(false) }
  }
  return <dialog ref={dialog} className="wb-candidates" aria-label={tr('镜头候选')}
    onCancel={(e) => { e.preventDefault(); if (confirmClose) askClose(false); else close() }}>
    <style>{css}</style>
    <div>
      <header>
        <button className="wb-btn" aria-pressed={!assignments} disabled={busy} onClick={() => showReview()}>{tr('候选对比')}</button>
        <button className="wb-btn" aria-pressed={assignments} disabled={busy} onClick={() => showAssignments(true)}>{tr('镜头任务')}</button>
        {!assignments && <small>{queue.length} {tr('份待审')}</small>}<div className="wb-spacer" />
        <button className="wb-btn" disabled={busy} onClick={reload}>{assignments ? tr('刷新') : tr('重新比较')}</button>
        <button className="wb-btn" disabled={busy} onClick={close}>{tr('关闭')}</button>
      </header>
      {confirmClose && <footer role="alert"><small>{tr('还有未派发的镜头要求。关闭后将丢弃草稿。')}</small>
        <button className="wb-btn" onClick={() => askClose(false)}>{tr('保留草稿')}</button>
        <button className="wb-btn" disabled={busy} onClick={onClose}>{tr('丢弃并关闭')}</button></footer>}
      {(assignments || hasDraft) && <AssignmentPanel open={assignments} request={request} timeline={timeline}
        selected={selectedClips} revision={revision} readOnly={readOnly} dirty={dirty} busy={busy} setBusy={setBusy}
        compare={showReview} refresh={refresh} onChanged={(value) => { markDraft(value); if (!value) askClose(false) }} />}
      {!assignments && <>
      <main>
        <nav aria-label={tr('待审方案')}>
          {queue.map((item) => <button key={item.id} className="wb-btn" aria-pressed={id === item.id}
            disabled={busy} onClick={() => select(item.id)}>
            <small>{item.author}</small>
            <b>{label(item)}</b>
            <time>{asTime(item.createdAt)}</time>
          </button>)}
          {!queue.length && <small>{tr('暂无待审候选')}</small>}
        </nav>
        <article>
          {row && <>
            <h3>{label(row)}</h3>
            <small>{row.clipId} {tr('· 第')} {row.range.startFrame}–{row.range.endFrame - 1} {tr('帧 ·')} {row.author}
              {review?.rebased ? tr(' · 其他位置已有新修改，已按最新版本比较') : ''}</small>
          </>}
          {!!others.length && <label className="wb-reference">{tr('左侧对照')}
            <select value={left} aria-label={tr('左侧对照')} disabled={busy || confirmReject}
              onChange={(e) => { chooseLeft(e.target.value); setReady(''); setReference(null); setComparisonError('') }}>
              <option value="">{tr('当前保存版本')}</option>
              {others.map((v) => <option key={v.id} value={v.id}>{v.author} · {label(v)} · {asTime(v.createdAt)}</option>)}
            </select>
          </label>}
          {comparisonError && <p role="alert">{comparisonError}</p>}
          {matched && <CompareMotion key={comparison} reference={left ? reference : null} position={position}
            review={review} preview={preview} setReady={(v) => setReady(v ? comparison : '')} />}
          {!error && !comparisonError && (!data || (row && !matched)) && <small>{tr('读取方案中…')}</small>}
          {!row && data && <>
            <h3>{selected ? tr('此候选已处理或不再可用') : tr('当前没有待审方案')}</h3>
            <small>{tr('在工程中心为 Agent 选择「只提交候选」，或让 DSH 使用 motion_edit 的 propose 提交镜头调整。原工程会保持不变。')}</small>
            {data.length > 0 && <b>{tr('最近处理')}</b>}
            {data.slice(0, 8).map((entry) => <small key={entry.id}>
              {entry.status === 'accepted' ? tr('已采用') : tr('已拒绝')} · {entry.author} · {label(entry)} · {asTime(entry.decidedAt)}
            </small>)}
          </>}
          {error && <p role="alert">{error}</p>}
        </article>
      </main>
      {row && <footer>
        <small role="status">{readOnly ? tr('当前为只读') : confirmReject ? (left ? tr('确认拒绝右侧 B？A 与原片均保留。') : tr('确认归档这份候选？不会改变时间线。')) :
          dirty ? tr('正在比较磁盘版本。请先保存或处理本地草稿再采用。') :
            stale ? tr('工程已变化，请重新比较。') : left ? tr('仅写入选中的一版。另一版继续保留，采用前需重新核对。') :
              tr('采用会保存到同一工程，可在时间轴撤销。')}</small>
        {confirmReject && <button className="wb-btn" disabled={busy} onClick={() => setReject(false)}>{tr('取消')}</button>}
        <button className="wb-btn" disabled={busy || readOnly}
          onClick={() => decide('reject')}>{confirmReject ? tr('确认拒绝') : left ? tr('拒绝 B') : tr('拒绝')}</button>
        {left && <button className="wb-btn" disabled={locked} onClick={() => decide('accept', true)}>{tr('采用 A')}</button>}
        <button className="wb-btn primary" disabled={locked}
          onClick={() => decide('accept')}>{left ? tr('采用 B') : tr('采用候选')}</button>
      </footer>}
      </>}
    </div>
  </dialog>
}
