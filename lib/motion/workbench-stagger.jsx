import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { scheduleElements } from './native-production.js'
import { EasingSelect, CurveEditor } from './workbench-curve.jsx'

const presets = [
  ['rise_in', '向上浮现'], ['fade_in', '淡入'], ['pop_in', '弹出'], ['pulse', '脉冲'],
  ['slide_in_left', '从左滑入'], ['slide_in_right', '从右滑入'], ['highlight', '强调'],
]

export function ElementStagger({ clip, targets, frame, fps, disabled, submit }) {
  const [open, show] = React.useState(false)
  const [selected, select] = React.useState([])
  const [query, filter] = React.useState('')
  const [count, more] = React.useState(32)
  const [preset, choose] = React.useState('rise_in')
  const [delay, interval] = React.useState(3)
  const [duration, length] = React.useState(Math.max(2, Math.round(fps * .5)))
  const [easing, ease] = React.useState('easeOut')
  const enabled = !disabled && frame >= 0 && clip.durationFrames - frame >= 3
  const label = (row) => row.label && row.label !== row.id ? row.label + ' · ' + row.id : row.id
  const available = open ? targets.filter((v) => label(v).toLowerCase().includes(query.trim().toLowerCase())) : []
  const chosen = selected.filter((id) => targets.some((v) => v.id === id))
  const replacing = chosen.filter((id) => clip.elementKeyframes?.[id]?.length).length
  const options = { durationFrames: duration, staggerFrames: delay, delayFrames: frame }
  const schedule = enabled && chosen.length ? scheduleElements(chosen.length, clip.durationFrames, options) : []
  const last = schedule.at(-1)
  const message = !enabled ? tr('请将播放头移到片段内并至少留出三帧。') :
    !last ? tr('按勾选顺序依次入场。') : tr('第 {start}–{end} 帧，每个元素 {length} 帧。', { start: frame, end: last.delayFrames + last.durationFrames, length: last.durationFrames })
  function apply() {
    if (!last) return
    submit({ op: 'apply_animation_preset', clipId: clip.id, elementIds: chosen, preset, easing, ...options })
    select([])
  }
  return <details className="wb-stagger" aria-label={tr('元素错峰')} style={{ marginBlock: 9 }}
    onToggle={(e) => show(e.currentTarget.open)}>
    <summary style={{ cursor: 'pointer' }}>{tr('元素错峰')}{chosen.length ? tr(' · 已选 ') + chosen.length : ''}</summary>
    {open && <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
      <input type="search" aria-label={tr('搜索错峰元素')} placeholder={tr('搜索图层或部件')} value={query}
        onChange={(event) => { filter(event.target.value); more(32) }} />
      <div style={{ maxHeight: 160, overflow: 'auto', overscrollBehavior: 'contain' }}>
        {available.slice(0, count).map((v) => {
          const order = chosen.indexOf(v.id)
          return <label key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer', marginBlock: 6 }}>
            <input type="checkbox" checked={order >= 0} disabled={disabled || (order < 0 && chosen.length >= 200)}
              aria-label={label(v)} onChange={() => select(order < 0 ? [...chosen, v.id] : chosen.filter((id) => id !== v.id))} />
            <span style={{ overflowWrap: 'anywhere' }}>{order >= 0 ? order + 1 + '. ' : ''}{label(v)}</span>
          </label>
        })}
        {!available.length && <small>{tr('没有匹配的元素')}</small>}
        {available.length > count && <button type="button" className="wb-btn" onClick={() => more(count + 60)}>{tr('显示更多')}</button>}
      </div>
      <div className="row">
        <button type="button" className="wb-btn" disabled={!chosen.length} onClick={() => select(chosen.slice().reverse())}>{tr('倒序')}</button>
        <button type="button" className="wb-btn" disabled={!chosen.length} onClick={() => select([])}>{tr('取消选择')}</button>
      </div>
      <select aria-label={tr('错峰动作')} value={preset} onChange={(e) => choose(e.target.value)}>
        {presets.map(([value, name]) => <option key={value} value={value}>{tr(name)}</option>)}
      </select>
      <label>{tr('开始间隔 ·')} {delay} {tr('帧')}
        <input type="range" aria-label={tr('元素开始间隔')} min={1} max={60} value={delay} onChange={(e) => interval(+e.target.value)} />
      </label>
      <label>{tr('动作时长 ·')} {duration} {tr('帧')}
        <input type="range" aria-label={tr('元素动作时长')} min={2} max={Math.max(120, duration)} value={duration} onChange={(e) => length(+e.target.value)} />
      </label>
      <EasingSelect label={tr('错峰缓动')} value={easing} disabled={disabled} change={ease} />
      <CurveEditor value={easing} disabled={disabled} change={ease} />
      <div className="wb-mini">{message}</div>
      {last && (last.durationFrames !== duration || last.delayFrames !== frame + delay * (chosen.length - 1)) &&
        <div className="wb-mini">{tr('为适应剩余时长，已缩短动作或间隔。')}</div>}
      {replacing > 0 && <div className="wb-mini">{tr('会替换其中')} {replacing} {tr('个元素已有的动画。')}</div>}
      <button type="button" className="wb-btn" disabled={!last} onClick={apply}>
        {replacing ? tr('替换并应用') : tr('应用到')} {chosen.length} {tr('个元素')}
      </button>
    </div>}
  </details>
}
