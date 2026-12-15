import React from 'react'
import { ShapeControls } from './workbench-shape.jsx'
import { graphicOptions } from './graphics.js'
import { tweenFrames, tweenSpan, webEaseAt, webEaseNames, webEaseOptions } from './web-tweens.js'

const labels = { x: '水平位移', y: '垂直位移', opacity: '透明度', rotation: '旋转', scaleX: '水平缩放', scaleY: '垂直缩放',
  xPercent: '水平位移 %', yPercent: '垂直位移 %', rotationX: '绕 X 轴旋转', rotationY: '绕 Y 轴旋转',
  skewX: '水平倾斜', skewY: '垂直倾斜', strokeDashoffset: '描边偏移', strokeWidth: '描边宽度',
  fillOpacity: '填充透明度', strokeOpacity: '描边透明度' }

const vectorTitles = {
  cx: '中心 X', cy: '中心 Y', r: '半径', rx: '水平半径', ry: '垂直半径', x: '位置 X', y: '位置 Y',
  x1: '第一点 X', y1: '第一点 Y', x2: '第二点 X', y2: '第二点 Y', width: '宽度', height: '高度',
  dx: '偏移 X', dy: '偏移 Y', textLength: '文字长度', fill: '填色', stroke: '描边色', opacity: '不透明度',
  fx: '焦点 X', fy: '焦点 Y', fr: '焦点半径', offset: '色标位置', 'stop-color': '色标颜色',
  'stop-opacity': '色标透明度', 'stroke-width': '线宽', 'font-size': '字号', 'letter-spacing': '字距',
  'stroke-opacity': '描边透明度', 'fill-opacity': '填充透明度', 'stroke-dashoffset': '虚线偏移',
  'stroke-miterlimit': '斜接限制', d: '路径', points: '点列',
}

function Endpoints({ track, field, numeric, element }) {
  const name = field.slice(5)
  const label = labels[field] || vectorTitles[name] || name
  const shape = field === 'attr.d' || field === 'attr.points'
  return <div className={shape ? 'wb-tween-shapes' : 'wb-tween-pair'}>
    {shape && <ShapeControls field={field} element={element}/>}
    {['from', 'to'].map((side, index) => {
      const title = label + (index ? '终点' : '起点')
      const id = side + '-' + field, value = track[side][field]
      if (typeof value === 'number') return <React.Fragment key={id}>{numeric(id, title, value)}</React.Fragment>
      const props = { name: id, 'aria-label': '动画段' + title, defaultValue: value, required: true }
      return <label className="wb-field" key={id}>{title}
        {shape ? <textarea {...props} rows={3} maxLength={8192} spellCheck={false}/> :
          <input {...props} type="text" maxLength={7} pattern="#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})"
            style={{ borderBottom: '3px solid ' + value }}/>}
      </label>
    })}
  </div>
}

function easeLabel(value) {
  if (value === 'steps') return '阶梯 · steps'
  const [family, direction = 'out'] = value.split('.')
  const curve = { power1: '二次', power2: '三次', power3: '四次', power4: '五次', sine: '正弦',
    back: '回弹', elastic: '弹性', bounce: '弹跳', circ: '圆形', expo: '指数' }[family]
  const label = curve ? curve + { in: '缓入', out: '缓出', inOut: '缓入缓出' }[direction] : '线性'
  return label + ' · ' + value
}

function easeInputs(base) {
  if (base === 'steps') return [['阶梯数', 6, 1, 120]]
  if (base.startsWith('back')) return [['回弹幅度', 1.70158, 0, 8]]
  if (base.startsWith('elastic')) return [
    ['振幅', 1, .05, 4], ['周期', base.endsWith('inOut') ? .45 : .3, .05, 4],
  ]
  return []
}

function EaseField({ value }) {
  const original = value.split('(')[0]
  const [{ base, args }, set] = React.useState(() => ({ base: original, args: webEaseOptions(value).args.map(String) }))
  const fields = easeInputs(base)
  const numbers = fields.map(([, fallback], i) => Number(args[i] ?? fallback))
  const initial = base === original && numbers.every((v, i) => v === (webEaseOptions(value).args[i] ?? fields[i][1]))
  const simple = base !== 'steps' && numbers.every((v, i) => v === fields[i][1])
  const name = initial ? value : simple ? base : base + '(' + numbers.join(',') + ')'
  const valid = !!webEaseOptions(name)
  const count = base === 'steps' && valid ? numbers[0] + 1 : 100
  const points = Array.from({ length: count + 1 }, (_, i) => webEaseAt(valid ? name : 'none', i / count))
  const low = Math.min(...points), high = Math.max(...points)
  const y = (p) => +(52 - 46 * (p - low) / (high - low)).toFixed(2)
  const path = points.map((p, i) => {
    const x = +(6 + 208 * i / count).toFixed(2)
    if (!i) return 'M' + x + ' ' + y(p)
    return base === 'steps' && valid ? 'H' + x + 'V' + y(Math.min(i, count - 1) / (count - 1)) : 'L' + x + ' ' + y(p)
  }).join('')
  return <>
    <label className="wb-field">缓动
      <select name="ease" aria-label="动画段缓动" value={base}
        onChange={(event) => set({ base: event.target.value, args: [] })}>
        {[...webEaseNames, 'steps'].map((ease) => <option key={ease} value={ease}>{easeLabel(ease)}</option>)}
      </select>
    </label>
    <input type="hidden" name="easeSpec" value={name}/>
    <svg aria-label={'缓动曲线 ' + name} role="img" viewBox="0 0 220 58" preserveAspectRatio="none"
      style={{ width: '100%', height: 58, background: 'rgba(128,128,128,.09)', borderRadius: 6, marginBottom: 6 }}>
      <path d={'M6 ' + y(0) + 'H214M6 ' + y(1) + 'H214'} stroke="currentColor" opacity=".28" strokeDasharray="3 3" />
      <path d={path} vectorEffect="non-scaling-stroke" stroke="var(--accent, currentColor)" strokeWidth="2" fill="none" />
    </svg>
    {fields.length > 0 && <div className={fields.length > 1 ? 'wb-tween-pair' : undefined}>
      {fields.map(([title, fallback, min, max], i) => <label className="wb-field" key={title}>{title}
        <input name={'curve-' + i} type="number" aria-label={'缓动' + title} min={min} max={max} required
          step={base === 'steps' ? 1 : 'any'} value={args[i] ?? fallback} onChange={(event) => {
            const next = args.slice()
            next[i] = event.target.value
            set({ base, args: next })
          }}/>
      </label>)}
    </div>}
  </>
}

// Changes to a converted segment form one undoable operation. Incomplete
// numeric input never reaches the renderer and can be corrected in place.
export function TweenInspector({ source, clip, graphic, elements, begin, update, disabled, fps, onSeek }) {
  const [selection, select] = React.useState()
  const [warning, message] = React.useState('')
  const tracks = graphic.scene.motion
  const first = tracks.findIndex((track) => track.duration > 0)
  if (first < 0) return null
  const index = tracks[selection]?.duration ? selection : first
  const track = tracks[index]
  const positions = onSeek && tweenFrames(track, graphic, clip, fps)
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
    const values = { start: Number(data.get('start')), duration: Number(data.get('duration')), ease: data.get('easeSpec'),
      repeat: Number(data.get('repeat')), yoyo: data.has('yoyo') }
    const pause = Number(data.get('repeatDelay'))
    if (pause || base.repeatDelay) values.repeatDelay = pause
    const patch = {}
    for (const [key, value] of Object.entries(values)) if (base[key] !== value) patch[key] = value
    for (const field of ['from', 'to']) for (const [key, value] of Object.entries(base[field])) {
      const raw = data.get(field + '-' + key)
      const next = typeof value === 'string' ? String(raw).trim().replace(/[\r\n]+/g, ' ') : Number(raw)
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
    {onSeek && (positions ? <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
      {['开头', '中间', '结尾'].map((name, i) => <button type="button" className="wb-btn" key={name}
        style={{ flex: 1 }} aria-label={'定位动画段' + name} title={'定位到第 ' + positions[i] + ' 帧'}
        onClick={() => onSeek(positions[i])}>{name}</button>)}
    </div> : <p className="wb-mini">这段动画在当前片段的可见时间以外</p>)}
    <form key={index + ':' + JSON.stringify(track)} onSubmit={submit} onInput={() => message('')}>
      <fieldset disabled={disabled}>
        <div className="wb-tween-pair">
          {numeric('start', '开始（秒）', track.start, { min: 0, max: 600 })}
          {numeric('duration', '时长（秒）', track.duration, { min: .000001, max: 600 })}
        </div>
        <EaseField value={track.ease}/>
        {track.groupGap && track.repeat > 0 && <p className="wb-mini">组内每轮前后各停留 {track.groupGap.map((v) => +v.toFixed(3)).join(' / ')} 秒</p>}
        {Object.keys(track.from).map((key) => <Endpoints key={key} field={key} track={track}
          element={elements.find((v) => v.id === track.layer)} numeric={numeric}/>)}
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
