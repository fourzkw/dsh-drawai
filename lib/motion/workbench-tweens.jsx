import React from 'react'
import { graphicOptions } from './graphics.js'
import { tweenSpan, webEaseNames } from './web-tweens.js'

const labels = { x: '水平位移', y: '垂直位移', opacity: '透明度', rotation: '旋转', scaleX: '水平缩放', scaleY: '垂直缩放',
  xPercent: '水平位移 %', yPercent: '垂直位移 %', rotationX: '绕 X 轴旋转', rotationY: '绕 Y 轴旋转',
  skewX: '水平倾斜', skewY: '垂直倾斜', strokeDashoffset: '描边偏移', strokeWidth: '描边宽度',
  fillOpacity: '填充透明度', strokeOpacity: '描边透明度' }

function easeLabel(value) {
  const [family, direction = 'out'] = value.split('.')
  const curve = { power1: '二次', power2: '三次', power3: '四次', power4: '五次', sine: '正弦',
    back: '回弹', elastic: '弹性', bounce: '弹跳', circ: '圆形', expo: '指数' }[family]
  const label = curve ? curve + { in: '缓入', out: '缓出', inOut: '缓入缓出' }[direction] : '线性'
  return label + ' · ' + value
}

// Changes to a converted segment form one undoable operation. Incomplete
// numeric input never reaches the renderer and can be corrected in place.
export function TweenInspector({ source, clip, graphic, elements, begin, update, disabled }) {
  const [selection, select] = React.useState()
  const [warning, message] = React.useState('')
  const tracks = graphic.scene.motion
  const first = tracks.findIndex((track) => track.duration > 0)
  if (first < 0) return null
  const index = tracks[selection]?.duration ? selection : first
  const track = tracks[index]
  const base = source.graphic.scene.motion[index]
  const local = clip.parameters?.tweens || {}
  function commit(patch) {
    const tweens = { ...local }
    if (Object.keys(patch).length) tweens[index] = patch
    else delete tweens[index]
    const parameters = { ...clip.parameters, tweens }
    if (!Object.keys(tweens).length) delete parameters.tweens
    try {
      graphicOptions(source.graphic, parameters)
    } catch (error) { message(error.message); return }
    message('')
    if (JSON.stringify(local) === JSON.stringify(tweens)) return
    begin()
    update({ parameters: Object.keys(parameters).length ? parameters : null })
  }
  function submit(event) {
    event.preventDefault()
    event.stopPropagation()
    const data = new FormData(event.currentTarget)
    const values = { start: Number(data.get('start')), duration: Number(data.get('duration')), ease: data.get('ease'),
      repeat: Number(data.get('repeat')), yoyo: data.has('yoyo') }
    const pause = Number(data.get('repeatDelay'))
    if (pause || base.repeatDelay) values.repeatDelay = pause
    const patch = {}
    for (const [key, value] of Object.entries(values)) if (base[key] !== value) patch[key] = value
    for (const field of ['from', 'to']) for (const [key, value] of Object.entries(base[field])) {
      const next = Number(data.get(field + '-' + key))
      if (next !== value) (patch[field] ??= {})[key] = next
    }
    commit(patch)
  }
  const numeric = (key, label, value, options = {}) => <label className="wb-field">{label}
    <input aria-label={'动画段' + label} name={key} type="number" defaultValue={value} step="any" required {...options} />
  </label>
  return <details className="wb-tween" aria-label="编辑动画段">
    <summary>编辑动画段</summary>
    <label className="wb-field">目标与时段
      <select value={index} aria-label="选择动画段" onChange={(e) => { select(Number(e.target.value)); message('') }}>
        {tracks.map((item, i) => item.duration > 0 && <option key={i} value={i}>
          {(elements.find((el) => el.id === item.layer)?.label || item.layer) + ' · ' +
            +item.start.toFixed(3) + '–' + +(item.start + tweenSpan(item)).toFixed(3) + ' 秒' +
            (local[i] ? ' ◆' : '')}
        </option>)}
      </select>
    </label>
    <form key={index + ':' + JSON.stringify(track)} onSubmit={submit} onInput={() => message('')}>
      <fieldset disabled={disabled}>
        <div className="wb-tween-pair">
          {numeric('start', '开始（秒）', track.start, { min: 0, max: 600 })}
          {numeric('duration', '时长（秒）', track.duration, { min: .000001, max: 600 })}
        </div>
        <label className="wb-field">缓动
          <select name="ease" aria-label="动画段缓动" defaultValue={track.ease}>
            {webEaseNames.map((ease) => <option key={ease} value={ease}>{easeLabel(ease)}</option>)}
          </select>
        </label>
        {Object.keys(track.from).map((key) => <div key={key} className="wb-tween-pair">
          {numeric('from-' + key, labels[key] + '起点', track.from[key])}
          {numeric('to-' + key, labels[key] + '终点', track.to[key])}
        </div>)}
        <div className="wb-tween-pair">
          {numeric('repeat', '重复次数', track.repeat, { min: 0, max: 100, step: 1 })}
          {numeric('repeatDelay', '重复间隔（秒）', track.repeatDelay || 0, { min: 0, max: 600 })}
        </div>
        <label className="wb-tween-option"><input type="checkbox" name="yoyo" defaultChecked={track.yoyo} />往返</label>
        {warning && <div role="alert">{warning}</div>}
        <div className="wb-tween-pair">
          <button type="submit" className="wb-btn primary">应用此段</button>
          <button type="button" className="wb-btn" disabled={!local[index]} onClick={() => commit({})}>恢复此段</button>
        </div>
      </fieldset>
    </form>
    <span className="wb-mini">时间从素材起点计算，只影响当前片段。</span>
  </details>
}
