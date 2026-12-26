import React from 'react'
import { EvidencePanel } from './workbench-evidence.jsx'
import { BriefPanel } from './workbench-brief.jsx'
import { creativeModes, creativePolicyOf, referenceModes, fidelityModes, fidelityNotes } from './creative-policy.js'

const help = {
  auto: '默认自由创作，遇到试制失败或工具限制时再建议辅助。',
  free: '由模型独立设计画面和节奏。试制失败后保留方向，优先修复原镜头。',
  assisted: '组合排版、相机与动画组件，局部使用自定义代码。',
  stable: '细化视觉规范、原件与关键姿态。按需用代码、三维或现成图层。',
}
const lockLabel = { clip: '画面段', audio: '音频', subtitle: '字幕' }
const lockKey = (v) => JSON.stringify([v.kind, v.id])
function itemName(timeline, { kind, id }) {
  if (kind === 'audio') return timeline.audio?.find((v) => v.id === id)?.file || id
  if (kind === 'subtitle') return timeline.subtitles?.find((v) => v.id === id)?.text || id
  const clip = timeline.tracks.flatMap((v) => v.clips).find((v) => v.id === id)
  const source = timeline.shots.find((v) => v.id === clip?.shotId)
  return source?.name || source?.graphic?.title || source?.file || id
}
const css = `
.wb-creative{padding:0;position:fixed;width:min(606px,calc(100vw - 24px));max-height:calc(100vh - 32px);overflow:hidden;color:var(--wb-text);background:var(--wb-bg-elev);border:1px solid var(--wb-border-strong);border-radius:16px;box-shadow:0 24px 80px #0006;font-size:13px}
.wb-creative::backdrop{background:#080c1366;backdrop-filter:blur(3px)}
.wb-creative form{display:flex;flex-direction:column;max-height:calc(100vh - 36px)}
.wb-creative h2{font-size:17px;margin:0 0 5px;letter-spacing:.3px}
.wb-creative header{padding:20px 22px 12px}
.wb-creative nav,.wb-creative footer,.wb-cr-line{display:flex;gap:8px;align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}
.wb-creative nav{gap:21px;padding:0 22px;border-bottom:1px solid var(--wb-border)}
.wb-creative nav button{font:inherit;color:var(--wb-muted);background:none;border:0;border-bottom:2px solid transparent;padding:10px 0;cursor:pointer}
.wb-creative nav button[aria-pressed=true]{color:var(--wb-accent);border-color:currentColor;font-weight:600}
.wb-creative main{padding:17px 22px;display:flex;flex-direction:column;gap:15px;overflow:auto;min-height:0;overscroll-behavior:contain}
.wb-creative main>*{flex-shrink:0}
.wb-creative footer{padding:14px 22px;border-top:1px solid var(--wb-border);justify-content:flex-end}
.wb-creative small{display:block;font-size:12px;line-height:1.6;color:var(--wb-muted)}
.wb-creative .wb-cr-label{display:flex;flex-direction:column;gap:7px;min-width:0}
.wb-creative textarea,.wb-creative select,.wb-creative input[type=number]{font:inherit;line-height:1.55;border:1px solid var(--wb-border-strong);color:inherit;background:var(--wb-bg-control);padding:7px 10px;border-radius:7px;width:100%;resize:vertical}
.wb-creative :focus-visible{outline:2px solid var(--wb-accent);outline-offset:1px}
.wb-creative :disabled{opacity:.6}
.wb-creative input[type=checkbox]{margin:0;accent-color:var(--wb-accent)}
.wb-creative .wb-cr-grid{display:grid;gap:10px;grid-template-columns:repeat(2,minmax(0,1fr))}
.wb-creative .wb-cr-mode{display:grid;gap:6px;grid-template-columns:repeat(4,1fr);margin:7px 0}
.wb-creative .wb-cr-mode button{min-width:0;padding:9px 0}
.wb-creative .wb-cr-mode [aria-pressed=true]{border-color:var(--wb-accent);color:var(--wb-accent);background:color-mix(in srgb,var(--wb-accent) 12%,var(--wb-bg))}
.wb-cr-box{padding:12px;display:flex;flex-direction:column;gap:10px;background:var(--wb-bg);border:1px solid var(--wb-border);border-radius:9px;overflow-wrap:anywhere}
.wb-creative [role=alert]{color:var(--wb-danger);font-size:12px;width:100%;overflow-wrap:anywhere}
.wb-cr-issues{max-height:110px;overflow:auto;color:var(--wb-warn)}
@media(max-width:480px){.wb-creative .wb-cr-mode{grid-template-columns:repeat(2,1fr)}.wb-creative nav{gap:10px;padding:0 12px;font-size:12px}.wb-creative main{padding:14px}}
`

export function CreativeDialog({ timeline, selected, readOnly, dirty, revision, request, onSave, onClose }) {
  const dialog = React.useRef(null)
  const initial = React.useRef(creativePolicyOf(timeline)).current
  const startingRevision = React.useRef(revision).current
  const [value, setValue] = React.useState(initial)
  const [tab, setTab] = React.useState('创作方向')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [report, setReport] = React.useState(null)
  const [discarding, setDiscarding] = React.useState(false)
  const [text, setText] = React.useState((initial.requirements.texts || []).join('\n'))
  const [assets, setAssets] = React.useState(() => (initial.requirements.assets || []).map((v) => v.id))
  const [locks, setLocks] = React.useState(initial.locks)
  const clipId = selected?.kind === 'clip' ? selected.id : ''
  const choice = initial.clips.find((v) => v.clipId === clipId)
  const [brief, setBrief] = React.useState({ references: [], rules: [], remove: [], removeReferences: [] })
  const [local, setLocal] = React.useState({ clipId, fidelity: choice?.fidelity || 'inherit', mode: choice?.mode || 'inherit', direction: choice?.direction || '' })
  const selectedKind = selected?.kind === 'caption' ? 'subtitle' : selected?.kind
  const target = Object.hasOwn(lockLabel, selectedKind) && selected.id ? { kind: selectedKind, id: selected.id } : null
  const req = value.requirements
  const disabled = readOnly || busy
  const set = (key, v) => { setDiscarding(false); setValue((old) => ({ ...old, [key]: v })) }
  const requirement = (key, v) => set('requirements', { ...req, [key]: v })
  const isLocked = (item) => locks.some((v) => lockKey(v) === lockKey(item))
  const removeLock = (item) => setLocks(locks.filter((v) => lockKey(v) !== lockKey(item)))
  const assetList = timeline.shots.filter((s) => ['image', 'video', 'scene', 'graphic'].includes(s.recipeId))
  const briefChanged = Object.values(brief).some((v) => v.length > 0)
  const changed = initial !== value || briefChanged || local.fidelity !== (choice?.fidelity || 'inherit') || text !== (initial.requirements.texts || []).join('\n') ||
    assets.join('\n') !== (initial.requirements.assets || []).map((v) => v.id).join('\n') ||
    JSON.stringify(locks) !== JSON.stringify(initial.locks) || local.mode !== (choice?.mode || 'inherit') || local.direction !== (choice?.direction || '')

  React.useEffect(() => {
    const el = dialog.current
    el.showModal()
    let live = true
    request('creative', clipId && !dirty ? { clipId } : {}).then((r) => { if (live) setReport(r) }).catch((err) => { if (live) setError(err.message) })
    return () => { live = false; el.close() }
  }, [])
  function close() {
    if (busy) return
    if (changed && !discarding) return setDiscarding(true)
    onClose()
  }
  async function submit(event) {
    event.preventDefault()
    if (disabled) return
    setBusy(true)
    setError('')
    try {
      if (startingRevision !== revision) throw new Error('编辑期间工程版本已变化，请重新打开创作设置。')
      const { assets: omitted, ...requirements } = req
      const patch = { direction: value.direction, avoid: value.avoid, mode: value.mode, reference: value.reference,
        ...(value.fidelity && { fidelity: value.fidelity }),
        ...(value.evidence !== undefined && { evidence: value.evidence }),
        ...(briefChanged && { brief: { ...brief, rules: brief.rules.filter((v) => v.description.trim()) } }),
        requirements: { ...requirements, texts: text.split('\n').map((s) => s.trim()).filter(Boolean), assetIds: assets },
        lock: locks.filter((v) => !initial.locks.some((old) => lockKey(v) === lockKey(old))),
        unlock: initial.locks.filter((v) => !isLocked(v)).map(({ kind, id }) => ({ kind, id })),
        clips: clipId ? [local] : [] }
      await onSave(patch)
    } catch (e) { setError(e.message || String(e)); setBusy(false) }
  }
  const check = (label, checked, change) => <label className="wb-cr-line">
    <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} disabled={disabled} />{label}</label>
  const options = (map) => Object.entries(map).map(([key, name]) => <option key={key} value={key}>{name}</option>)
  return <dialog className="wb-creative" aria-label="创作设置" ref={dialog}
    onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); close() }}>
    <style>{css}</style>
    <form onSubmit={submit} onChangeCapture={() => setDiscarding(false)}>
      <header><h2>创作设置</h2><small>创作方向、交付要求和锁定内容会随工程保存。</small></header>
      <nav>{['创作方向', '视觉规范', '交付要求', '锁定内容'].map((name) => <button key={name} type="button" aria-pressed={name === tab}
        onClick={() => { setTab(name); setDiscarding(false) }}>{name}{name === '锁定内容' ? ' · ' + locks.length : ''}</button>)}</nav>
      <main>
        {tab === '创作方向' ? <>
          <label className="wb-cr-label">希望呈现的画面和节奏
            <textarea rows={3} value={value.direction} disabled={disabled} maxLength={4000} placeholder="例如，冷灰色晨雾，调频时暖色刻度依次亮起"
              onChange={(e) => set('direction', e.target.value)} /></label>
          <label className="wb-cr-label">希望避开的处理
            <textarea rows={2} value={value.avoid} disabled={disabled} maxLength={4000} placeholder="可选，例如，避免快速闪切"
              onChange={(e) => set('avoid', e.target.value)} /></label>
          <details className="wb-cr-box">
            <summary>高级设置 · {creativeModes[value.mode]} · {referenceModes[value.reference]}</summary>
          <section>整片创作方式
            <div className="wb-cr-mode">{Object.entries(creativeModes).map(([key, name]) =>
              <button type="button" key={key} className="wb-btn" disabled={disabled} aria-pressed={value.mode === key}
                onClick={() => set('mode', key)}>{name}</button>)}</div><small>{help[value.mode]}</small>
          </section>
          <label className="wb-cr-label">参考遵循
            <select aria-label="整片参考遵循" value={value.fidelity || 'inherit'} disabled={disabled} onChange={(e) => set('fidelity', e.target.value)}>
              {options({ inherit: '自动 · 有参考时借鉴风格', ...fidelityModes })}</select>
            <small>{fidelityNotes[value.fidelity] || '可在视觉规范中指定参考和复核重点。'}</small></label>
          <label className="wb-cr-label">引擎与字体校验
            <select value={value.reference} disabled={disabled} onChange={(e) => set('reference', e.target.value)}>{options(referenceModes)}</select>
            <small>{value.reference === 'guide' ? '可取用色板、材质或节奏，自由选择实现方式。' : '沿用旧工程的风格、引擎和字体校验。'}</small></label>
          {clipId ? <section className="wb-cr-box"><strong data-clip-id={clipId} title={clipId}>当前片段 · {itemName(timeline, target)}</strong>
            <select aria-label="当前片段创作方式" value={local.mode} disabled={disabled}
              onChange={(e) => setLocal({ ...local, mode: e.target.value })}>{options({ inherit: '跟随整片', ...creativeModes })}</select>
            <select aria-label="当前片段参考遵循" value={local.fidelity} disabled={disabled}
              onChange={(e) => setLocal({ ...local, fidelity: e.target.value })}>{options({ inherit: '参考遵循 · 跟随整片', ...fidelityModes })}</select>
            {(local.mode !== 'inherit' || local.fidelity !== 'inherit') && <textarea rows={2} disabled={disabled} maxLength={1000} value={local.direction}
              aria-label="当前片段方向" placeholder="仅用于这个片段" onChange={(e) => setLocal({ ...local, direction: e.target.value })} />}
          </section> : <small>在时间线上选中片段后，可单独设置这个镜头的创作方式。</small>}
          </details>
        </> : tab === '视觉规范' ? <>
          {check('在本工程保留试制拼图和反馈', value.evidence !== false, (v) => set('evidence', v))}
          {value.evidence !== false && report?.evidence?.enabled !== false && <EvidencePanel report={report} request={request}
            disabled={disabled || dirty} revision={startingRevision} onUpdate={setReport} />}
          {value.evidence === false && <small>保存后停止新增与使用试制记录，已有记录仍保留在工程输出目录。</small>}
          <BriefPanel timeline={timeline} clipId={clipId} disabled={disabled} initial={initial.brief}
            patch={brief} update={setBrief} report={report} />
        </> : tab === '交付要求' ? <>
          <small>只填写必须满足的项目。未达到时仍可试制，完整导出前须满足要求。</small>
          <label className="wb-cr-label">必须保留的完整文案，每行一条
            <textarea rows={3} value={text} disabled={disabled} maxLength={12000} placeholder="从画面文字和字幕中检查"
              onChange={(e) => setText(e.target.value)} /></label>
          <section className="wb-cr-grid">{[['durationFrames', '成片帧数'], ['minLayers', '最少同步画面层']].map(([key, label]) =>
            <label className="wb-cr-label" key={key}>{label}
              <input type="number" min={1} max={key === 'minLayers' ? 32 : undefined} value={req[key] ?? ''} disabled={disabled}
                placeholder="不限" onChange={(e) => requirement(key, e.target.value ? Number(e.target.value) : null)} /></label>)}</section>
          {check('需要可验证的三维层（Three.js 或 GLB）', !!req.threeD, (v) => requirement('threeD', v))}
          <section className="wb-cr-line">必需音轨 {Object.entries({ voice: '旁白', bgm: '音乐', sfx: '音效' }).map(([key, label]) =>
            <React.Fragment key={key}>{check(label, (req.audioRoles || []).includes(key),
              (v) => requirement('audioRoles', v ? [...(req.audioRoles || []), key] : req.audioRoles.filter((s) => s !== key)))}</React.Fragment>)}</section>
          <details><summary>指定原件 · {assets.length}</summary>
            <section className="wb-cr-box">
              {assetList.length === 0 && <small>请先添加工程素材。</small>}
              {Array.from(new Set([...assets, ...assetList.map((v) => v.id)])).map((id) => {
                const source = assetList.find((v) => v.id === id)
                return <React.Fragment key={id}>{check(source?.name || source?.file || id, assets.includes(id),
                  (v) => setAssets(v ? [...assets, id] : assets.filter((item) => item !== id)))}</React.Fragment>
              })}
            </section></details>
          {report?.issues?.length > 0 && <section className="wb-cr-box wb-cr-issues">已保存版本需要核对
            {report.issues.map((v, i) => <span key={i}>{v.message}</span>)}</section>}
          <small>这里检查工程数据。请在预览中复核遮挡、可读性、实际声音与构图。</small>
        </> : <>
          <small>锁定画面段会同时保护该时段的画面、相关转场、字幕与音轨。也可单独锁定音频或字幕。</small>
          {target ? check('锁定当前' + lockLabel[target.kind] + ' · ' + itemName(timeline, target), isLocked(target),
            (v) => v ? setLocks([...locks, target]) : removeLock(target)) : <small>在时间线上选中一个片段、音频或字幕后再打开此页。</small>}
          {locks.map((v) => <div className="wb-cr-line wb-cr-box" key={lockKey(v)}>
            <span title={v.id}>{lockLabel[v.kind]} · {itemName(timeline, v)}</span>
            {v.range && <small>第 {v.range.startFrame} 至 {v.range.endFrame - 1} 帧</small>}
            <button className="wb-btn" disabled={disabled} type="button" onClick={() => removeLock(v)}>解除锁定</button></div>)}
          {!locks.length && <small>没有锁定内容。</small>}
        </>}
      </main>
      <footer>
        {error && <div role="alert">{error}</div>}
        {discarding && <small>尚未保存这些设置。</small>}
        <button className="wb-btn" type="button" disabled={busy} onClick={close}>{discarding ? '确认放弃设置' : '关闭'}</button>
        {!readOnly && <button className="wb-btn primary" disabled={busy} type="submit">{busy ? '正在保存…' : dirty ? '保存时间轴与设置' : '保存设置'}</button>}
      </footer>
    </form>
  </dialog>
}
