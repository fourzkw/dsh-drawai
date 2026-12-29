import React from 'react'
import { drawaiT as tr } from '../i18n.js'
import { createFrameRef, serializeFrameRef } from './frame-ref.js'
import { animationElements } from './graphics.js'

const matchesShot = (cue, clip) => !(cue.shot || cue.shotId) || (cue.shot || cue.shotId) === clip.shotId

// Use the exact playhead captured at pause, not the throttled inspector clock.
// Opening this dialog never edits or saves a draft, including in read-only sessions.
export function FrameRefDialog({ target, timeline, projectId, revision, pending, conflict, readOnly, request, close }) {
  const dialog = React.useRef(null)
  const field = React.useRef(null)
  const { frame } = target
  const captions = (timeline.subtitles || []).filter(c => c.startFrame <= frame && frame < c.endFrame)
  const selectedCaption = captions.find(c => c.id === target.cueId)
  const clips = timeline.tracks.flatMap(track => track.clips.filter(clip =>
    clip.startFrame <= frame && frame < clip.startFrame + clip.durationFrames &&
    (!selectedCaption || matchesShot(selectedCaption, clip))).map(clip => ({ clip, track })))
  const [clipId, selectClip] = React.useState(target.clipId || (!target.requireChoice && clips.length === 1 ? clips[0].clip.id : ''))
  const [elementId, selectElement] = React.useState(target.elementId || '')
  const [cueId, selectCue] = React.useState(target.cueId || '')
  const [copyState, setCopyState] = React.useState(null)
  const [verified, verify] = React.useState(null)
  const clip = clips.find(row => row.clip.id === clipId)?.clip
  const elements = clip ? animationElements(timeline.shots.find(source => source.id === clip.shotId)) : []
  const cues = clip ? captions.filter(cue => matchesShot(cue, clip)) : []
  React.useLayoutEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  const checkRevision = React.useCallback(signal => request('preview-status', { bundleKey: '' }, signal)
    .then(status => status.revision === revision, () => false), [request, revision])
  React.useEffect(() => {
    if (pending || conflict || revision !== target.revision) return
    const controller = new AbortController()
    checkRevision(controller.signal).then(valid => { if (!controller.signal.aborted) verify(valid) })
    return () => controller.abort()
  }, [pending, conflict, revision, target.revision, checkRevision])

  let notice = '', json = '', ref
  if (!projectId || !revision) notice = tr('请从已保存的工程重新打开工作台。')
  else if (conflict || revision !== target.revision || verified === false) notice = tr('无法确认当前工程版本，请刷新工程并重新选择。')
  else if (pending) notice = readOnly ? tr('只读试编不能生成锚点，请重新打开工程。') : tr('请先保存修改，再复制帧锚点。')
  else if (verified === null) notice = tr('正在核对工程版本…')
  else if (target.cueId && !selectedCaption) notice = tr('请将播放头移到所选字幕内。')
  else if (target.clipId && !clip) notice = tr('请将播放头移到所选片段内。')
  else if (!clips.length) notice = tr('此帧没有可定位的画面片段。')
  else if (clip) {
    try {
      ref = createFrameRef({ clipId, globalFrame: frame, elementId: elementId || undefined, cueId: cueId || undefined },
        { timeline, projectId, currentRevision: revision })
      json = serializeFrameRef(ref)
    } catch { notice = tr('无法定位此目标，请重新选择片段、元素或字幕。') }
  }

  const copy = async () => {
    // Read-only sessions may have missed another editor's save while the dialog was open.
    const valid = await checkRevision()
    if (field.current?.value !== json) return
    if (!valid) return verify(false)
    try {
      await navigator.clipboard.writeText(json)
      setCopyState({ json, copied: true })
    } catch {
      if (field.current?.value === json) {
        field.current.focus()
        field.current.select()
        setCopyState({ json, copied: false })
      }
    }
  }

  return <dialog ref={dialog} className="wb-picker wb-frame-ref" aria-label={tr('复制帧锚点')} onCancel={close}
    onKeyDown={event => event.stopPropagation()}>
    <div className="wb-picker-head">
      <h3>{tr('复制帧锚点')}</h3>
      <span className="wb-spacer" />
      <button type="button" className="wb-btn" onClick={close}>{tr('关闭')}</button>
    </div>
    <div className="wb-picker-body">
      <p><strong>{tr('第 {frame} 帧', { frame })}</strong>{ref && ' · ' + tr('片段内第 {frame} 帧', { frame: ref.localFrame })}</p>
      {notice ? <p role="status">{notice}</p> : <>
        <label className="wb-field">{tr('片段')}
          <select value={clipId} onChange={e => {
            selectClip(e.target.value)
            selectElement('')
            selectCue(target.cueId || '')
            setCopyState(null)
          }}>
            {!clipId && <option value="" disabled>{tr('选择要定位的片段')}</option>}
            {clips.map(({ clip: item, track }) => <option key={item.id} value={item.id}>
              {track.role === 'main' ? tr('主轨') : tr('叠加轨')} · {item.id} · {timeline.shots.find(s => s.id === item.shotId)?.name || item.shotId}
            </option>)}
          </select>
        </label>
        {elements.length > 0 && <label className="wb-field">{tr('元素')}
          <select value={elementId} onChange={e => { selectElement(e.target.value); setCopyState(null) }}>
            <option value="">{tr('整个片段')}</option>
            {elements.map(el => <option key={el.id} value={el.id}>{el.label && el.label !== el.id ? el.label + ' · ' : ''}{el.id}</option>)}
          </select>
        </label>}
        {cues.length > 0 && <label className="wb-field">{tr('字幕')}
          <select value={cueId} onChange={e => { selectCue(e.target.value); setCopyState(null) }}>
            <option value="">{tr('不关联字幕')}</option>
            {cues.map(row => <option key={row.id} value={row.id}>{row.id} · {row.text}</option>)}
          </select>
        </label>}
        <p>{tr('把 frameRef 粘贴到对话中，告诉 AI 要查看或修改什么。工程修改后请重新复制。')}</p>
        {json && <label className="wb-field">frameRef
          <textarea ref={field} rows={5} readOnly value={json} onFocus={e => e.target.select()} />
        </label>}
      </>}
    </div>
    {json && <div className="wb-picker-foot">
      <span role="status">{copyState?.json === json && (copyState.copied ? tr('已复制') : tr('无法访问剪贴板，请手动复制选中的文本。'))}</span>
      <button type="button" className="wb-btn primary" onClick={copy}>{tr('复制')}</button>
    </div>}
  </dialog>
}
