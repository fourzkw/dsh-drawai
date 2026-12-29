import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { withScenePack } from './scene-pack.js'
import * as OPS from './timeline-ops.js'
import { globalSequenceFrame, localSequenceFrame, sequenceInstances, sequenceTrail } from './sequence-instances.js'
import { sequenceTimeline } from './sequences.js'
import { StageOverlay } from './workbench-stage.jsx'
import { useWorkbenchPreview } from './workbench-preview-frame.js'
import { clipMarkerFrames } from './workbench-graphics.jsx'

const label = (source) => source?.name || source?.label || source?.id || tr('未命名素材')
const cutPoints = { cuts: new Set() }

const css = `
.wb-seq{width:min(1440px,96vw);height:min(920px,94vh);max-height:96vh;padding:0;border:1px solid var(--wb-border-strong);border-radius:14px;color:var(--wb-text);background:var(--wb-bg);box-shadow:var(--wb-shadow);overflow:hidden;font-size:12px}
.wb-seq::backdrop{background:#05060ab8}
.wb-seq[open]{display:flex;flex-direction:column}
.wb-seq header,.wb-seq-controls,.wb-seq-add,.wb-seq-path{display:flex;align-items:center;gap:7px}
.wb-seq header{padding:12px 16px;background:var(--wb-bg-panel);border-bottom:1px solid var(--wb-border);flex-wrap:wrap}
.wb-seq-path{overflow-x:auto;min-width:150px;flex:1;white-space:nowrap}
.wb-seq-path strong{font-size:14px}
.wb-seq-path .wb-btn{border-color:transparent;background:none;color:var(--wb-accent-soft);padding-inline:4px}
.wb-seq-body{display:grid;grid-template-columns:minmax(0,1fr) clamp(270px,25vw,344px);flex:1;min-height:0}
.wb-seq-left{min-width:0;min-height:0;display:flex;flex-direction:column;padding:14px;gap:12px;overflow:auto}
.wb-seq-right{overflow:auto;padding:16px;background:var(--wb-bg-panel);border-left:1px solid var(--wb-border);min-height:0}
.wb-seq-right h3{font-size:13px;margin:0 0 12px}
.wb-seq .wb-stage{min-height:150px}
.wb-seq-controls{flex-wrap:wrap;font-variant-numeric:tabular-nums}
.wb-seq-controls input[type=range]{flex:1;min-width:60px;accent-color:var(--wb-accent)}
.wb-seq-add{flex-wrap:wrap}
.wb-seq-add select{min-width:100px;flex:1;text-overflow:ellipsis}
.wb-seq-tracks{min-height:52px;max-height:25vh;overflow:auto;background:var(--wb-bg-panel);border:1px solid var(--wb-border);border-radius:10px}
.wb-seq-row{height:46px;display:grid;grid-template-columns:76px minmax(0,1fr);align-items:center}
.wb-seq-row+.wb-seq-row{border-top:1px solid var(--wb-border)}
.wb-seq-row>span{padding:0 12px;color:var(--wb-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-seq-lane{position:relative;height:100%;background:var(--wb-bg-timeline);margin-right:6px}
.wb-seq-lane button{position:absolute;top:5px;bottom:5px;min-width:3px;white-space:nowrap;overflow:hidden;text-align:left;text-overflow:ellipsis;background:color-mix(in srgb,var(--wb-accent) 16%,var(--wb-bg-control));border:1px solid var(--wb-border-input);border-radius:6px;color:var(--wb-text);padding:0 6px;cursor:pointer;font:inherit}
.wb-seq-lane button[aria-pressed=true]{background:var(--wb-accent-bg);color:#fff;border-color:var(--wb-accent-soft)}
.wb-seq-head{position:absolute;top:0;bottom:0;width:2px;background:var(--wb-playhead);pointer-events:none}
.wb-seq-error{color:var(--wb-warn);overflow-wrap:anywhere}
.wb-seq-scope{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.wb-seq-scope select{max-width:min(280px,90%);text-overflow:ellipsis}
.wb-seq-scope .wb-btn[aria-pressed=true]{color:var(--wb-accent-soft);border-color:var(--wb-accent);background:var(--wb-accent-bg)}
.wb-seq-note{color:var(--wb-muted);line-height:1.55}
.wb-seq-right fieldset{margin:0;padding:0;min-width:0;border:none}
@media(max-width:760px){.wb-seq-body{display:flex;flex-direction:column;overflow:auto}.wb-seq-left{flex:none;overflow:visible}.wb-seq .wb-stage{height:36vh;flex:none}.wb-seq-right{overflow:visible;min-height:auto}.wb-seq-path{flex-basis:100%}}
`

export function SequenceEditor(props) {
  const { timeline, sourceId, clipId, instancePath, projectFrame, close, history } = props
  const dialog = React.useRef(null)
  const [nav, navigate] = React.useState(() => instancePath || clipId ? { ids: instancePath || [clipId], projectFrame, focusClip: props.focusClip } : { sources: [sourceId] })
  const [single, onlyHere] = React.useState(!!(clipId || instancePath))
  const sources = React.useMemo(() => new Map(timeline.shots.map((source) => [source.id, source])), [timeline.shots])
  const uses = React.useMemo(() => sequenceInstances(timeline), [timeline])
  let trace
  try { trace = nav.ids ? sequenceTrail(timeline, nav.ids) : [] }
  catch { trace = [] }
  const entry = trace.at(-1)
  const path = nav.ids ? trace.map((row) => row.sourceId) : nav.sources
  const trail = path.map((id) => sources.get(id))
  const source = trail.at(-1)
  const valid = !!source && trail.every((item) => item?.recipeId === 'sequence')
  const positions = React.useRef(new Map())
  const positionKey = JSON.stringify(nav.ids ? ['instance', ...nav.ids] : ['master', ...path])
  const references = uses.filter((row) => row.sourceId === source?.id)
  const chooseUse = (row) => {
    if (!row) return
    onlyHere(true)
    navigate({ ids: row.instancePath, projectFrame: row.startFrame })
  }
  React.useLayoutEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  React.useEffect(() => { if (!valid) close() }, [valid, close])
  const [message, setMessage] = React.useState('')
  const save = async () => {
    const result = await history.save()
    setMessage(result ? tr('已保存整个工程') : tr('未能保存，请返回主合成查看原因'))
  }
  const key = (event) => {
    event.stopPropagation()
    if (event.isComposing) return
    if (event.ctrlKey || event.metaKey) {
      const name = event.key.toLowerCase()
      if (name === 's') {
        event.preventDefault()
        if (history.canSave) void save()
      }
      if (name === 'z' && !event.target.closest('input,textarea,select')) {
        event.preventDefault()
        if (event.shiftKey ? history.canRedo : history.canUndo) (event.shiftKey ? history.redo : history.undo)()
      }
    }
  }
  return <dialog ref={dialog} className="wb-seq" aria-label={tr('子序列编辑器')} onKeyDown={key}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <style>{css}</style>
    {valid && <>
      <header>
        <nav className="wb-seq-path" aria-label={tr('合成路径')}>
          <button className="wb-btn" onClick={close}>{tr('主合成')}</button>
          {trail.map((item, index) => <React.Fragment key={item.id}>
            <span aria-hidden="true">›</span>
            {index === trail.length - 1 ? <strong>{label(item)}</strong>
              : <button className="wb-btn" onClick={() => navigate(nav.ids ? { ids: nav.ids.slice(0, index + 1), projectFrame: nav.projectFrame } : { sources: path.slice(0, index + 1) })}>{label(item)}</button>}
          </React.Fragment>)}
        </nav>
        <button className="wb-btn" disabled={!history.canUndo} onClick={history.undo}>{tr('撤销')}</button>
        <button className="wb-btn" disabled={!history.canRedo} onClick={history.redo}>{tr('重做')}</button>
        <button className="wb-btn primary" disabled={!history.canSave} onClick={save}>{history.saving ? tr('保存中…') : tr('保存工程')}</button>
        <button className="wb-btn" onClick={close}>{tr('返回主合成')}</button>
      </header>
      <SequencePanel {...props} key={positionKey} positionKey={positionKey} source={source} sources={sources}
        path={path} focusClip={nav.focusClip} positions={positions.current} references={references} chooseUse={chooseUse}
        entry={entry} single={single && !!entry} onlyHere={onlyHere} initial={localSequenceFrame(entry, nav.projectFrame)}
        deeper={entry ? (next, focusClip, frame) => navigate({
          ids: [...nav.ids, ...next], focusClip, projectFrame: entry.origin + frame,
        }) : null}
        open={(item, clip, local) => navigate(entry ? { ids: [...nav.ids, clip.id], projectFrame: entry.origin + local }
          : { sources: [...path, item.id] })} message={message} setMessage={setMessage} />
    </>}
  </dialog>
}

function SequencePanel({ timeline, source, sources, path, open, positions, makeStore, PlayheadContext, Inspector,
  preview, history, commit, readOnly, message, setMessage, entry, references, chooseUse, single, onlyHere, locate, positionKey, initial, focusClip, deeper }) {
  const local = React.useMemo(() => OPS.normalizeTimeline(sequenceTimeline(timeline, source)), [timeline, source])
  const total = local.durationInFrames
  const [store] = React.useState(() => makeStore(Math.min(total - 1, positions.get(positionKey) ?? initial)))
  const frame = React.useSyncExternalStore(store.subscribeUi, store.getUiFrame)
  React.useEffect(() => () => {
    positions.set(positionKey, store.getFrame())
    store.dispose()
  }, [positions, positionKey, store])
  const [playing, setPlaying] = React.useState(false)
  const [ready, setReady] = React.useState(false)
  const [error, setError] = React.useState('')
  const [backend, setBackend] = React.useState('')
  const [pose, setPose] = React.useState(null)
  const [editing, setEditing] = React.useState(false)
  const [selected, select] = React.useState(focusClip || '')
  const [insertId, choose] = React.useState('')
  const protectedUse = single ? entry?.locked : references.some((row) => row.locked)
  const locked = readOnly || history.saving || protectedUse
  const globalFrame = globalSequenceFrame(entry, frame)
  const occurrence = references.findIndex((row) => entry && JSON.stringify(row.instancePath) === JSON.stringify(entry.instancePath))
  const alternatives = references.slice(0, 160)
  if (occurrence >= alternatives.length) alternatives.push(references[occurrence])
  const assets = local.shots.filter((shot) => OPS.isPlayableSource(shot) && !path.includes(shot.id))
  const assetId = assets.some((shot) => shot.id === insertId) ? insertId : assets[0]?.id
  const hit = local.tracks.flatMap((track) => track.clips.map((clip) => ({ track, clip })))
  const active = hit.find(({ clip }) => clip.id === selected) || hit[0]
  const plan = React.useMemo(() => {
    const plan = withScenePack(OPS.workbenchPlanOf(local, preview.fontFaces, preview.theme), preview.scenePack)
    if (!pose) return plan
    return { ...plan, shots: plan.shots.map((shot) => shot.id === pose.id ? {
      ...shot, transform: pose.transform, keyframes: pose.keyframes,
    } : shot) }
  }, [local, preview.fontFaces, preview.theme, preview.scenePack, pose])
  const inputs = React.useMemo(() => ({
    backend: preview.backend, proxyMode: preview.proxyMode, resourceProfile: preview.resourceProfile,
    inputProps: { plan }, total, width: plan.width, height: plan.height, fps: plan.fps, loop: true,
  }), [plan, total, preview.backend, preview.proxyMode, preview.resourceProfile])
  const { stageRef, playerRef, loadPreview } = useWorkbenchPreview(inputs, {
    getPlayhead: store.getFrame, mediaBase: String(preview.mediaBase || '').replace(/\/$/, ''),
    previewMediaBase: String(preview.previewMediaBase || '').replace(/\/$/, ''),
    onFrame: (n) => store.setFrame(n), onBackend: setBackend,
    onPlaying(flag) { setPlaying(flag); if (!flag) store.flush() },
    onError(reason) { setError(reason.message || String(reason)) },
  })
  React.useEffect(() => {
    let live = true
    if (preview.url) loadPreview(preview.url).then(() => {
      if (live) { setReady(true); setError('') }
    }).catch((reason) => { if (live) setError(reason.message) })
    return () => { live = false }
  }, [preview.url, loadPreview])
  React.useEffect(() => {
    if (store.getFrame() >= total) store.setFrame(total - 1, { immediate: true })
  }, [total, store])
  const pause = () => playerRef.current?.pause()
  const seek = (n) => {
    pause()
    const at = Math.max(0, Math.min(total - 1, n))
    store.setFrame(at, { immediate: true })
    playerRef.current?.seekTo(at)
  }
  const dispatch = (operation, record = true) => {
    if (locked) return
    pause()
    try {
      const prepared = commit(source.id, local, operation, record, single ? entry.instancePath : undefined)
      if (prepared.op === 'insert_clip') select(prepared.clipId)
      if (prepared.op === 'split_clip') select(prepared.rightClipId)
      setMessage('')
    } catch (reason) { setMessage(reason.message) }
  }
  const chooseClip = (clip) => { select(clip.id); seek(clip.startFrame) }
  const add = (role) => dispatch({ op: 'insert_clip', role, shotId: assetId, startFrame: store.getFrame() })
  return <PlayheadContext.Provider value={store}>
    <div className="wb-seq-body">
      <section className="wb-seq-left" aria-label={tr('子序列画面和轨道')}>
        <div className="wb-seq-scope">
          <button type="button" className="wb-btn" aria-pressed={!single} onClick={() => onlyHere(false)}>{tr('母版 ·')} {references.length} {tr('处引用')}</button>
          {entry && <button type="button" className="wb-btn" aria-pressed={single} onClick={() => onlyHere(true)}>{tr('仅改此处')}</button>}
          {references.length > 0 && <select className="wb-btn" aria-label={tr('定位子序列实例')} value={occurrence}
            onChange={(event) => chooseUse(references[Number(event.target.value)])}>
            {!entry && <option value={-1} disabled>{tr('选择一处引用')}</option>}
            {alternatives.map((row, index) => <option key={JSON.stringify(row.instancePath)} value={index < 160 ? index : occurrence}>
              {row.visible ? tr('主合成 ') + row.startFrame + '–' + (row.endFrame-1) + tr(' 帧') : tr('裁切范围外')} · {row.instancePath.join(' / ')}{row.locked ? tr(' · 已锁定') : ''}
            </option>)}
          </select>}
          {entry && <button type="button" className="wb-btn" aria-label={tr('定位到主合成对应帧')} disabled={globalFrame == null}
            onClick={() => { pause(); locate(globalFrame, entry.instancePath[0]) }}>
            {globalFrame == null ? tr('当前帧已裁掉') : tr('主合成 ') + globalFrame + tr(' 帧 ↗')}</button>}
        </div>
        <div className="wb-seq-note" role="status">{protectedUse
          ? tr('该范围有锁定轨道。请切换到未锁定的引用或先解锁。')
          : single ? tr('只修改当前引用的片段与关键帧，素材仍在同一工程中。')
            : tr('母版修改同步到全部引用。独立音轨和字幕保留在主合成。')}</div>
        <div className="wb-stage">
          <div className="wb-stage-frames" ref={stageRef} />
          {editing && !locked && !playing && ready && <StageOverlay
            plan={plan} store={store} selected={active?.clip.id} select={select} pause={pause}
            locked={new Set(local.tracks.filter((track) => track.locked).map((track) => track.id))}
            enter={deeper ? (next, id) => deeper(next, id, store.getFrame()) : null} preview={setPose} commit={dispatch} />}
          {!ready && <div className="wb-stage-empty">{error || tr('正在加载子序列…')}</div>}
        </div>
        <div className="wb-seq-controls">
          <button className="wb-btn" disabled={!ready} onClick={(event) => playing ? pause() : playerRef.current?.play(event)}>
            {playing ? tr('暂停') : tr('播放')}</button>
          <button className="wb-btn" onClick={() => seek(frame - 1)} disabled={frame <= 0} aria-label={tr('上一帧')}>−1</button>
          <button className="wb-btn" onClick={() => seek(frame + 1)} disabled={frame >= total - 1} aria-label={tr('下一帧')}>+1</button>
          <span>{frame} / {total - 1} {tr('帧')}</span>
          <input type="range" min={0} max={total - 1} step={1} value={frame} aria-label={tr('子序列播放头')} onChange={(e) => seek(Number(e.target.value))} />
          <span className="wb-mini">{backend}</span>
          <button className="wb-btn" disabled={!ready || playing || locked} aria-pressed={editing}
            onClick={() => setEditing(!editing)}>{tr('画面编辑')}</button>
        </div>
        <div className="wb-seq-add">
          <select className="wb-btn" aria-label={tr('子序列素材')} disabled={locked || !assetId} value={assetId || ''} onChange={(e) => choose(e.target.value)}>
            {assets.map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}
          </select>
          <button className="wb-btn" disabled={locked || !assetId} onClick={() => add('main')}>{tr('插入主轨')}</button>
          <button className="wb-btn" disabled={locked || !assetId} onClick={() => add('overlay')}>{tr('添加叠加')}</button>
        </div>
        <div className="wb-seq-tracks">
          {local.tracks.map((track, i) => <div className="wb-seq-row" key={track.id}>
            <span title={track.name}>{i ? tr('叠加 ') + i : tr('主轨')}</span>
            <div className="wb-seq-lane" onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              seek(Math.floor((event.clientX - rect.left) * total / rect.width))
            }}>
              {track.clips.map((clip) => {
                const item = sources.get(clip.shotId)
                return <button key={clip.id} aria-pressed={active?.clip.id === clip.id}
                  style={{ left: 100 * clip.startFrame / total + '%', width: 100 * clip.durationFrames / total + '%' }}
                  title={label(item) + ' · ' + clip.startFrame + '–' + (clip.startFrame + clip.durationFrames - 1) + tr(' 帧')}
                  onClick={(event) => { event.stopPropagation(); chooseClip(clip) }}
                  onDoubleClick={() => { if (item.recipeId === 'sequence') open(item, clip, store.getFrame()) }}>
                  {label(item)} · {clip.durationFrames} {tr('帧')}
                  {clipMarkerFrames(clip).map((at) => <span key={at} className="wb-keyframe-marker"
                    style={{ left: 100 * at / clip.durationFrames + '%' }} />)}
                </button>
              })}
              <i className="wb-seq-head" style={{ left: 100 * frame / total + '%' }} />
            </div>
          </div>)}
        </div>
        {(message || error) && <div role="status" className={error ? 'wb-seq-error' : 'wb-seq-note'}>{error || message}</div>}
      </section>
      <aside className="wb-seq-right" aria-label={tr('子序列片段属性')}>
        <h3>{tr('片段属性')}</h3>
        {active ? <>
          {sources.get(active.clip.shotId)?.recipeId === 'sequence' &&
            <button className="wb-btn" onClick={() => open(sources.get(active.clip.shotId), active.clip, store.getFrame())}>{tr('进入下一级')}</button>}
          <fieldset disabled={locked}>
            <Inspector key={active.clip.id} timeline={local} track={active.track} clip={active.clip}
              source={sources.get(active.clip.shotId)} sources={assets} readOnly={locked}
              resolution={cutPoints} onSeek={seek} pathPreview={{ ...preview, pause }} onBegin={history.snapshot} onScopedEdit={(operation) => dispatch(operation, false)}
              onCommand={dispatch} onMessage={setMessage}
              onSplit={() => dispatch({ op: 'split_clip', clipId: active.clip.id, frame: store.getFrame() })}
              onRemove={() => dispatch({ op: 'delete_clip', clipId: active.clip.id })}
              onReplace={(clipId, shotId) => dispatch({ op: 'replace_clip_asset', clipId, shotId })} />
          </fieldset>
        </> : <p className="wb-seq-note">{tr('可从素材列表添加片段。')}</p>}
      </aside>
    </div>
  </PlayheadContext.Provider>
}
