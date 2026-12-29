import { drawaiT as tr } from '../i18n.js'
import React from 'react'

const css = `
.wb-checks{padding:0;width:min(510px,calc(100vw - 24px));max-height:calc(100dvh - 32px);border:1px solid var(--wb-border-strong);border-radius:14px;box-shadow:var(--wb-shadow);background:var(--wb-bg-elev);color:var(--wb-text);font-size:13px;line-height:1.6;overscroll-behavior:contain}
.wb-checks::backdrop{background:#080c1366;backdrop-filter:blur(3px)}
.wb-checks header,.wb-checks footer,.wb-check-row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.wb-checks header,.wb-checks section,.wb-checks footer{padding:14px 20px}
.wb-checks h2,.wb-checks p{margin:0}
.wb-checks h2{font-size:17px}
.wb-checks section,.wb-checks footer{border-top:1px solid var(--wb-border)}
.wb-checks p,.wb-checks small,.wb-checks footer{font-size:12px;color:var(--wb-muted)}
.wb-checks ul{padding:0;list-style:none;margin:8px 0 0}
.wb-checks li{align-items:baseline;overflow-wrap:anywhere;padding:5px 0}
.wb-checks li b{font-weight:500;color:var(--wb-warn);margin-right:6px}
.wb-checks [role=alert],.wb-checks b[data-error=true]{color:var(--wb-danger)}
.wb-checks .wb-jump{font:inherit;font-size:12px;color:var(--wb-accent);font-variant-numeric:tabular-nums;border:none;background:none;white-space:nowrap;cursor:pointer;padding:3px}
.wb-checks footer{flex-wrap:wrap}
.wb-checks textarea{width:100%;background:var(--wb-bg-input);color:inherit;padding:8px;font:inherit}
`

const reviewPrompt = '请从观众视角审看当前 DrawAI 工程。结合实际画面和能听到的声音，按时间点列出影响理解的衔接、台词、动作、字幕或音画问题。涉及剧情时，分清观众和角色各自知道什么。只给简短修改建议，注明没能核实的部分，先不改工程、不导出。'

export function CheckDialog({ request, revision, timeline, dirty, readOnly, onClose, seek }) {
  const dialog = React.useRef(null)
  const task = React.useRef(null)
  const [report, setReport] = React.useState(null)
  const [pending, setPending] = React.useState(true)
  const [error, setError] = React.useState('')
  const [copy, setCopy] = React.useState('')
  async function inspect(filmId) {
    const controller = new AbortController()
    task.current = controller
    setPending(true)
    setError('')
    try {
      const data = await request('check', dirty ? { timeline } : { baseRevision: revision, filmId }, controller.signal)
      if (!controller.signal.aborted) setReport(data)
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message)
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }
  React.useEffect(() => {
    const el = dialog.current
    el.showModal()
    void inspect()
    return () => { task.current?.abort(); el.close() }
  }, [])
  async function copyPrompt() {
    try { await navigator.clipboard.writeText(tr(reviewPrompt)); setCopy('done') }
    catch { setCopy('manual') }
  }
  const issues = (rows) => {
    if (!rows.length) return null
    return <ul>{rows.map(({ issueId, severity, message, frame }) => <li className="wb-check-row" key={issueId}>
      <span><b data-error={severity === 'error'}>{severity === 'error' ? tr('问题') : tr('提示')}</b>{message}</span>
      {Number.isInteger(frame) && <button className="wb-jump" title={tr('定位到第 {frame} 帧', { frame })}
        onClick={() => { onClose(); seek(frame) }}>{(frame / timeline.fps).toFixed(2)} {tr('秒 ↗')}</button>}
    </li>)}</ul>
  }
  const projectIssues = report?.issues.filter((v) => !v.fromFilm) || []
  const filmIssues = report?.issues.filter((v) => v.fromFilm) || []
  const errors = projectIssues.filter((v) => v.severity === 'error').length
  const audio = report?.measured?.audio
  const audioText = !audio?.hasAudio ? tr('没有音轨') : [audio.integratedLufs != null && tr('响度 ') + audio.integratedLufs + ' LUFS',
    audio.truePeakDb != null && tr('真峰值 ') + audio.truePeakDb + ' dBFS'].filter(Boolean).join(' · ') || tr('未测得音量')
  return <dialog ref={dialog} className="wb-checks" aria-label={tr('检查')} onCancel={onClose}>
    <style>{css}</style>
    <header><h2>{tr('检查')}</h2><button className="wb-btn" onClick={onClose}>{pending && report ? tr('取消检查') : tr('关闭')}</button></header>
    {report && <>
      <section>
        <div className="wb-check-row"><strong>{dirty ? tr('草稿结构') : tr('工程')}</strong>
          <small>{errors} {tr('个问题 ·')} {projectIssues.length - errors} {tr('条提示')}</small></div>
        {dirty && <p>{tr('当前修改尚未保存，保存后可核对素材和交付要求。')}</p>}
        {issues(projectIssues) || <p>{dirty ? tr('时间线结构未发现问题。') : tr('时间线和素材引用未发现问题。')}</p>}
      </section>
      <section>
        <div className="wb-check-row">
          <div><strong>{tr('成片画面和声音')}</strong>
            <p>{readOnly ? tr('当前为只读模式。') : dirty ? tr('保存并导出后可检查当前版本。') :
              report.measured ? report.measured.frames + tr(' 帧 · ') + audioText :
              report.filmId ? tr('检测黑场、停顿、音量和峰值。') : report.stale ?
                tr('已有成片对应旧版本，请导出当前版本后再检查。') : tr('导出整片后可以检查。')}</p>
          </div>
          {report.filmId && <button className="wb-btn wb-check-film" disabled={pending} onClick={() => inspect(report.filmId)}>
            {pending ? tr('检测中…') : report.measured ? tr('重新检查') : tr('检查成片')}</button>}
        </div>
        {issues(filmIssues)}
      </section>
    </>}
    {pending && <section role="status">{report ? tr('正在分析成片，关闭即可取消。') : tr('正在检查时间线…')}</section>}
    {error && <section role="alert">{error}</section>}
    <footer>
      <span>{copy === 'done' ? tr('已复制，粘贴到对话里即可。') : tr('想让 AI 看看剧情和节奏？')}</span>
      <button className="wb-btn" onClick={copyPrompt}>{tr('复制审片要求')}</button>
      {copy === 'manual' && <textarea readOnly rows={4} aria-label={tr('审片要求')} onFocus={(e) => e.target.select()} value={tr(reviewPrompt)} />}
    </footer>
  </dialog>
}
