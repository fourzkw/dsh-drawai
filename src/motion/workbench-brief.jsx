import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { isPlayableSource } from './timeline-ops.js'

const titles = { visual: '视觉', elements: '元素', assets: '素材', motion: '动态' }
const status = { pass: '已核对', pending: '待复核', fail: '有偏差', pinned: '已绑定', changed: '内容变化', missing: '缺失' }

export function ReferencePicker({ timeline, disabled, initial, patch, update }) {
  const refs = (initial?.references || []).filter((v) => !patch.removeReferences.includes(v.sourceId))
  const sources = timeline.shots.filter((s) => isPlayableSource(s) && !refs.some((r) => r.sourceId === s.id))
  const ref = patch.references[0] || {}
  const set = (k, v) => update({ ...patch, [k]: v })
  if (!refs.length && !sources.length) return null
  return <>
    <label className="wb-cr-label">{tr('参考素材（可选）')}
      <select aria-label={tr('参考素材')} disabled={disabled || !sources.length} value={ref.sourceId || ''} onChange={(e) =>
        set('references', e.target.value ? [{ sourceId: e.target.value, confirmed: true }] : [])}>
        <option value="">{refs.length ? tr('已选 ') + refs.length + tr(' 项，可在视觉规范中管理') : tr('从工程素材中选择')}</option>
        {sources.map((s) => <option key={s.id} value={s.id}>{s.name || s.file || s.id}</option>)}</select></label>
    {ref.sourceId && <textarea disabled={disabled} rows={2} maxLength={800} placeholder={tr('例如，保留纸面印刷色和揭开时的错位停顿')}
      aria-label={tr('要保留的参考特征')} value={ref.use || ''} onChange={(e) => set('references', [{ ...ref, use: e.target.value }])} />}
  </>
}

export function BriefPanel({ timeline, clipId, report, disabled, initial, patch, update }) {
  const refs = (initial?.references || []).filter((v) => !patch.removeReferences.includes(v.sourceId))
  const rules = (initial?.rules || []).filter((v) => !patch.remove.includes(v.id))
  const set = (k, v) => update({ ...patch, [k]: v })
  const remove = (rule) => set('remove', [...patch.remove, rule.id])
  const details = report?.review
  const draft = patch.rules[0] || { check: 'review', dimension: 'visual', origin: 'user', level: 'guide', description: '' }
  const edit = (change) => set('rules', [{ ...draft, id: draft.id || 'review-' + Date.now(), ...change }])
  const summary = (s) => <strong style={{ color: s === 'fail' || s === 'missing' ? 'var(--wb-warn)' : 'var(--wb-muted)' }}>{tr(status[s]) || tr('待核对')}</strong>
  return <>
    <small>{tr('参考只用于观察。原件、可替换部分和时间锚点分别核对。保存后更新检查结果和 STYLE.md。')}</small>
    {details?.conflicts.map((v, i) => <div role="alert" key={i}>{tr('要求有冲突 ·')} {v.join('、')}</div>)}
    {refs.map((item) => <div key={item.sourceId} className="wb-cr-box">
      <div className="wb-cr-line">{summary(details?.references.find((v) => v.sourceId === item.sourceId)?.status)}
        {item.sourceId} · {item.hash.slice(0, 12)}
        <button type="button" className="wb-btn" disabled={disabled}
          onClick={() => set('removeReferences', [...patch.removeReferences, item.sourceId])}>{tr('移除参考')}</button>
      </div>
      <small>{item.use || tr('整体风格')}{item.ignore && tr(' · 忽略') + item.ignore}</small>
    </div>)}
    <section className="wb-cr-box"><strong>{tr('新增复核重点')}</strong>
      <div className="wb-cr-grid">
        <select aria-label={tr('复核维度')} disabled={disabled} value={draft.dimension} onChange={(e) => edit({ dimension: e.target.value })}>
          {Object.entries(titles).map(([k, title]) => <option key={k} value={k}>{tr(title)}</option>)}</select>
        <select aria-label={tr('复核范围')} disabled={disabled || !clipId} value={draft.clipId || ''}
          onChange={(e) => edit({ clipId: e.target.value || undefined })}>
          <option value="">{tr('整片')}</option>{clipId && <option value={clipId}>{tr('当前片段')}</option>}
        </select>
      </div>
      <textarea rows={2} maxLength={800} aria-label={tr('复核内容')} disabled={disabled} value={draft.description}
        placeholder={tr('例如，检查旋钮转到峰值时，指示刻度是否被手指遮住')} onChange={(e) => edit({ description: e.target.value })} />
    </section>
    {rules.map((item) => {
      const r = details?.results.find((v) => v.id === item.id)
      return <div key={item.id} className="wb-cr-box">
        <div className="wb-cr-line">{summary(r?.status)}
          {tr(titles[r?.dimension])} · {item.level === 'required' ? tr('必须') : tr('建议')} · {item.clipId || tr('整片')}
          {item.frame !== undefined && ' · ' + tr('第 {frame} 帧', { frame: item.frame })}
          <button type="button" className="wb-btn" disabled={disabled} onClick={() => remove(item)}>{tr('移除要求')}</button>
        </div>
        {item.description}
        <small>{r?.reason || r?.scope}{r?.actual != null && tr(' · 实际 ') + JSON.stringify(r.actual)}</small>
        <details><summary>{tr('依据与阈值')}</summary><small>{JSON.stringify(item)}</small></details>
      </div>
    })}
  </>
}
