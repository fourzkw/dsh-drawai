import { drawaiT as tr } from '../i18n.js'
import React from 'react'

// Retain only the last requested still. A source change, closed dialog or
// a new setting aborts the previous Chromium render at the host boundary.
export function SamplingDialog({ initial, frame, revision, sceneRevision, request, pending, save, apply, close }) {
  const dialog = React.useRef(null)
  const [samples, choose] = React.useState(initial?.samples || 4)
  const [shutter, expose] = React.useState(initial?.shutter ?? .5)
  const [sampleCaptions, captions] = React.useState(initial?.sampleCaptions === true)
  const [reuseFrames, reuse] = React.useState(initial?.reuseFrames !== false)
  const [result, report] = React.useState(null)
  const [retry, repeat] = React.useState(0)
  React.useLayoutEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  React.useEffect(() => {
    report(null)
    if (pending) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void request('exposure-preview', { baseRevision: revision, frame, samples, shutter, sampleCaptions }, controller.signal)
        .then((value) => { if (!controller.signal.aborted && value.revision === revision && value.frame === frame) report(value) })
        .catch((error) => { if (!controller.signal.aborted) report({ error: error.message }) })
    }, 380)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [frame, samples, shutter, sampleCaptions, revision, sceneRevision, request, pending, retry])
  const effective = shutter ? samples : 1
  return <dialog ref={dialog} className="wb-picker wb-exposure" aria-label={tr('时间采样')} onCancel={close}
    onKeyDown={(event) => event.stopPropagation()}>
    <div className="wb-picker-head"><h3>{tr('时间采样')}</h3><span className="wb-mini">{tr('第 {frame} 帧', { frame })} · {tr('原尺寸合成')}</span>
      <span className="wb-spacer" /><button type="button" className="wb-btn" onClick={close}>{tr('关闭')}</button></div>
    <div className="wb-picker-body">
      <div className="wb-proof" role="status">{pending
        ? <button type="button" className="wb-btn" onClick={save}>{tr('保存草稿并检查当前帧')}</button>
        : result?.image ? <img alt={tr('第 {frame} 帧', { frame }) + ' · ' + result.exposure.count + tr(' 次时间采样')}
          src={'data:image/png;base64,' + result.image} />
        : result?.error ? <div>{result.error} <button className="wb-btn" onClick={() => repeat((v) => v+1)}>{tr('重试')}</button></div>
        : <span>{tr('正在合成第')} {frame} {tr('帧…')}</span>}</div>
      <div className="wb-sampling-row"><strong>{tr('每帧样本数')}</strong>
        {[...new Set([1,2,4,8,16,samples])].sort((a,b)=>a-b).map((n) =>
          <button key={n} className="wb-btn" aria-pressed={samples === n} onClick={() => choose(n)}>{n}</button>)}</div>
      <div className="wb-sampling-row">
        <label>{tr('快门角度')}　{Math.round(360 * shutter)}°　<input aria-label={tr('快门角度')} type="range" min="0" max="1" step="0.025"
          value={shutter} onChange={(event) => expose(Number(event.target.value))} /></label>
        <label><input type="checkbox" checked={sampleCaptions} onChange={(event) => captions(event.target.checked)} /> {tr('字幕参与采样')}</label>
        <label><input type="checkbox" checked={reuseFrames} onChange={(event) => reuse(event.target.checked)} /> {tr('导出复用未变动的无损帧')}</label>
      </div>
      <p className="wb-mini">{tr('实时播放保持单采样。精确抽帧和本次工作台的 DrawAI 导出使用相同快门。')}{effective > 1
        ? tr('每帧合成 ') + effective + tr(' 次，高速运动更平滑，导出时间更长。') : tr('当前无运动模糊。')}</p>
    </div>
    <div className="wb-picker-head"><button className="wb-btn" onClick={() => apply(null)}>{tr('使用工程设置')}</button>
      <span className="wb-spacer" /><button className="wb-btn primary" onClick={() => apply({ samples, shutter, sampleCaptions, ...(reuseFrames ? {} : { reuseFrames:false }) })}>
        {tr('采用')} {effective} {tr('次采样')}</button></div>
  </dialog>
}
