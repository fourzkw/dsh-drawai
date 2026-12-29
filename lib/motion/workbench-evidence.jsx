import { drawaiT as tr } from '../i18n.js'
import React from 'react'

const titles = { visual: '视觉', elements: '元素', assets: '素材', motion: '动态' }
const states = { pass: '通过', fail: '有偏差', blocked: '环境受阻', unrated: '未评' }

export function EvidencePanel({ report, request, disabled, revision, onUpdate }) {
  const [picture, setPicture] = React.useState(null)
  const [entry, setEntry] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const gallery = report?.evidence?.gallery || report?.evidence?.recent || []
  async function open(row) {
    setBusy(true)
    setNotice('')
    try {
      const result = await request('creative', { evidenceId: row.evidenceId })
      const { proof } = result
      setPicture(result)
      setEntry({ dimension: 'visual', frame: proof.frames.find((v) => v.inScope !== false)?.frame,
        status: 'unrated', detail: '' })
    } catch (err) { setNotice(err.message) }
    finally { setBusy(false) }
  }
  async function save() {
    setBusy(true)
    setNotice('')
    try {
      const result = await request('creative', { evidenceId: picture.proof.evidenceId, baseRevision: revision,
        results: [{ ...entry, observed: true }] })
      setPicture({ ...picture, proof: { ...result.proof, current: true } })
      onUpdate(result)
      setNotice(tr('复核已记录。时间线保持不变。'))
    } catch (err) { setNotice(err.message) }
    finally { setBusy(false) }
  }
  const proof = picture?.proof
  return <section className="wb-cr-box">
    <strong>{tr('试制画面 ·')} {report?.evidence?.entries || 0}</strong>
    <small>{report?.evidence?.warning || tr('复核记录仅保存在本工程。每次只修正有证据的维度，手动选择的创作方式始终保留。')}</small>
    <div className="wb-cr-line">
      {gallery.map((v) => <button className="wb-btn" type="button" key={v.evidenceId} onClick={() => open(v)} disabled={disabled || busy}
        title={v.at + ' · ' + v.evidenceId.slice(0, 10)}>{v.clipId || tr('整片')} · {v.draftRevision ? tr('草稿') : tr('预览')} · {v.frames.length} {tr('帧')}</button>)}
    </div>
    {proof && <>
      <img style={{ width: '100%', maxHeight: '38vh', objectFit: 'contain', background: '#10131a', borderRadius: 6 }}
        alt={tr('试制画面')} src={'data:image/png;base64,' + picture.image} />
      <small>{proof.comparison ? tr('左侧为原稿，右侧为候选。') : ''}{tr('帧号')} {proof.frames.map((v) => v.frame).join('、')} · {proof.at}</small>
      {proof.checks?.filter((v) => ['overlap', 'visibility', 'contrast'].includes(v.check)).map((v) =>
        <small key={v.id}>{tr('第 {frame} 帧', { frame: v.frame })} · {v.id} · {v.check === 'overlap' ? tr('重叠') : v.check === 'contrast' ? tr('亮度对比达到 ') + v.ratio + tr(' 倍的像素') : tr('可见')}
          {v.coverage != null && ' ' + (v.coverage * 100).toFixed(2) + '%'}
          {v.bounds && tr(' · 像素范围 ') + v.bounds.join('，')}
          {v.reason && ' · ' + v.reason}</small>)}
      {proof.results.map((v, i) => <small key={i}>{v.basis === 'measured' ? tr('实测') : v.reviewer === 'workbench' ? tr('人工') : 'DSH'} · {tr('第 {frame} 帧', { frame: v.frame })} · {tr(titles[v.dimension])} · {tr(states[v.status])} · {v.detail}</small>)}
      {proof.current ? <>
        <div className="wb-cr-grid">
          <select aria-label={tr('试制复核维度')} disabled={disabled || busy} value={entry.dimension}
            onChange={(e) => setEntry({ ...entry, dimension: e.target.value })}>
            {Object.entries(titles).map(([k,v]) => <option key={k} value={k}>{tr(v)}</option>)}</select>
          <select aria-label={tr('试制复核帧')} disabled={disabled || busy} value={entry.frame}
            onChange={(e) => setEntry({ ...entry, frame: Number(e.target.value) })}>
            {proof.frames.filter((v) => v.inScope !== false).map((v) => <option key={v.frame} value={v.frame}>{tr('第 {frame} 帧', { frame: v.frame })}</option>)}</select>
        </div>
        <textarea aria-label={tr('实帧反馈')} disabled={disabled || busy} value={entry.detail} rows={2} maxLength={320}
          placeholder={tr('描述这帧的具体差异')} onChange={(e) => setEntry({ ...entry, detail: e.target.value })} />
        <div className="wb-cr-line">
          <select aria-label={tr('复核结论')} style={{ width: '55%' }} disabled={disabled || busy} value={entry.status}
            onChange={(e) => setEntry({ ...entry, status: e.target.value })}>
            {Object.entries(states).map(([k,v]) => <option key={k} value={k}>{tr(v)}</option>)}</select>
          <button type="button" className="wb-btn" disabled={disabled || busy || !entry.detail.trim()} onClick={save}>{tr('记录复核')}</button>
        </div>
      </> : <small>{tr('该版本已经过期。请用最新版本取帧后再复核。')}</small>}
    </>}
    {notice && <small role="status">{notice}</small>}
  </section>
}
