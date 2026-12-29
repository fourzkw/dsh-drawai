import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { graphicOptions, graphicPresets, labelPlacements } from './graphics.js'
import { codeFiles, defaultCodeGraphic, editProgram, isCodeImage } from './code-scene.js'
import { typographyOptions } from './type-layout.js'
import { EasingSelect, CurveEditor } from './workbench-curve.jsx'
import { CAMERA_FIELDS, LIGHT_FIELDS, MATERIAL_FIELDS } from './keyframes.js'
import { importGlb, glbSummary, MAX_GLB_BYTES } from './glb.js'
import { graphicTag, mountGraphic } from './adapters/graphic.js'
import { graphicEngine } from './source-adapters.js'
import { readDotLottie, MAX_DOTLOTTIE_BYTES } from './lottie-import.js'
import { validateLottie, MAX_LOTTIE_BYTES, lottieSummary } from './lottie.js'
import { compileWebScene, MAX_HTML_BYTES, webSceneContents } from './web-scene.js'
import { TweenInspector } from './workbench-tweens.jsx'

export function GraphicThumbnail({ source, fps }) {
  const canvas = React.useRef(null)
  const { graphic, sourceDurationFrames } = source
  const engine = graphicEngine(graphic)
  const Surface = graphicTag(engine)
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    // A bin may contain hundreds of programs. Allocate workers only for
    // visible timeline instances, never for dormant library thumbnails.
    if (engine === 'code' || graphic.assets) return
    const node = canvas.current
    let cancelled = false
    const image = mountGraphic(node, engine)
    image.paintStill(() => !cancelled, { graphic, sourceDurationFrames }, Math.round(sourceDurationFrames * .68),
      { width: 320, height: 200, fps }).then((painted) => {
      if (cancelled || !painted) return
      image.present()
      setFailed(false)
    }).catch(() => { if (!cancelled) setFailed(true) }).finally(() => { if (Surface === 'canvas') image.dispose() })
    return () => { cancelled = true; image.dispose() }
  }, [fps, graphic, sourceDurationFrames, engine, Surface])
  if (graphic.assets) return <span className="placeholder">HTML · {Object.keys(graphic.assets).length} {tr('张图片')}</span>
  if (engine === 'code') return <span className="placeholder">{graphic.program.runtime} · JS</span>
  return <>
    <Surface ref={canvas} aria-hidden style={{ display: 'block', position: 'relative', width: '100%', height: '100%', background: '#0e1731' }} />
    {failed && <span className="placeholder">{tr('缩略图不可用')}</span>}
  </>
}

export function GraphicPicker({ disabled, onSelect, message }) {
  const input = React.useRef(null)
  const html = React.useRef(null)
  const model = React.useRef(null)
  async function importModel(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || disabled) return
    try {
      if (file.size > MAX_GLB_BYTES) throw new Error(tr('GLB 模型不能超过 1 MiB'))
      const graphic = importGlb(new Uint8Array(await file.arrayBuffer()))
      onSelect('three', graphic, file.name.replace(/\.glb$/i, '').slice(0, 100))
    } catch (error) { message(error.message) }
  }
  async function importHtml(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || disabled) return
    try {
      if (file.size > MAX_HTML_BYTES) throw new Error(tr('HTML 动画不能超过 192 KiB'))
      // Template content is inert. Only the validated tree is used by the
      // renderer. Never insert the template or its nodes into a live page.
      const template = document.createElement('template')
      template.innerHTML = (await file.text()).replace(/^\uFEFF/, '')
      onSelect('html', compileWebScene(template.content), file.name.replace(/\.html?$/i, '').slice(0, 100))
    } catch (error) { message(error.message) }
  }
  async function importLottie(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || disabled) return
    try {
      if (/\.lottie$/i.test(file.name)) {
        if (file.size > MAX_DOTLOTTIE_BYTES) throw new Error(tr('dotLottie 文件不能超过 2 MiB'))
        const pack = await readDotLottie(new Uint8Array(await file.arrayBuffer()))
        onSelect('lottie', { animation: pack.animation }, pack.selected)
        if (pack.ids.length > 1 || pack.omitted.length)
          message(tr('已读取动画 ') + pack.selected + tr('，共 ') + pack.ids.length + tr(' 段。可用 import_lottie 指定其他动画，未导入主题与状态机。'))
        return
      }
      if (file.size > MAX_LOTTIE_BYTES) throw new Error(tr('Lottie JSON 不能超过 512 KiB'))
      const data = validateLottie(JSON.parse((await file.text()).replace(/^\uFEFF/, '')))
      onSelect('lottie', { animation: data }, file.name.replace(/\.json$/i, '').slice(0, 100))
    } catch (error) {
      message(error instanceof SyntaxError ? tr('无法读取 Lottie，请选择 JSON 动画文件。') : error.message)
    }
  }
  return <>
    <input type="file" ref={model} accept=".glb,model/gltf-binary" aria-label={tr('导入 GLB 模型')} hidden
      disabled={disabled} onChange={importModel} />
    <input type="file" ref={html} accept=".html,.htm,text/html" aria-label={tr('导入 HTML 动画')} hidden
      disabled={disabled} onChange={importHtml} />
    <input type="file" ref={input} accept=".json,.lottie,application/json,application/zip+dotlottie" aria-label={tr('导入 Lottie JSON')} hidden
      disabled={disabled} onChange={importLottie} />
    <select aria-label={tr('添加动态图形')} title={tr('在播放头添加可编辑的动态图形')} className="wb-btn"
      value="" disabled={disabled} onChange={(event) => {
        if (event.target.value === 'lottie') input.current.click()
        else if (event.target.value === 'glb') model.current.click()
        else if (event.target.value === 'code') onSelect('code', defaultCodeGraphic())
        else if (event.target.value === 'html') html.current.click()
        else onSelect(event.target.value)
      }}>
      <option value="" disabled>{tr('＋ 动效')}</option>
      {Object.entries(graphicPresets).map(([value, preset]) =>
        <option key={value} value={value}>{value === 'lottie' ? tr('导入 Lottie JSON / .lottie…') : value === 'html' ? tr('导入 HTML 动画…') : tr(preset.label)}</option>)}
      <option value="glb">{tr('导入 GLB 模型…')}</option>
    </select>
  </>
}

// Keep an unfinished list (e.g. a trailing comma) out of the timeline and
// commit it as one edit when the user leaves the field.
function GraphicValues({ values, onCommit, disabled }) {
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState('')
  function commit() {
    if (draft === null) return
    const tokens = draft.split(/[,，]/).map((item) => item.trim())
    const numbers = tokens.map(Number)
    if (tokens.some((item) => !item) || numbers.length > 24 || numbers.some((n) => !Number.isFinite(n) || n < 0 || n > 1e9)) {
      setError(tr('请填写 1 到 24 个非负数字，用逗号分隔，单个数字最大为十亿。'))
      return
    }
    if (numbers.join() !== values.join()) onCommit(numbers)
    setError('')
    setDraft(null)
  }
  return <label className="wb-field">{tr('数据（逗号分隔）')}
    <input aria-label={tr('柱状图数据')} value={draft ?? values.join(', ')} disabled={disabled} aria-invalid={!!error}
      onChange={(event) => { setDraft(event.target.value); setError('') }}
      onBlur={commit} onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') { setDraft(null); setError('') }
      }} />
    {error && <span role="alert" style={{ color: 'var(--wb-danger)' }}>{error}</span>}
  </label>
}

export function clipMarkerFrames(clip) {
  const rows = [...(clip.keyframes || []), ...Object.values(clip.elementKeyframes || {}).flat()]
  return [...new Set(rows.map((item) => Number(item.frame)).filter(Number.isFinite))]
}

function TypographyInspector({ value, disabled, begin, apply }) {
  const settings = typographyOptions(value || {})
  function patch(values) { apply({ ...settings, ...values }) }
  function choice(key, title, options) {
    return <label className="wb-field">{title}
      <select aria-label={title} disabled={disabled} value={key === 'unit' && !value ? 'default' : settings[key]}
        onChange={(e) => { begin(); if (e.target.value === 'default') apply(null); else patch({ [key]: e.target.value }) }}>
        {options.map(([id, text]) => <option value={id} key={id}>{text}</option>)}
      </select>
    </label>
  }
  const timing = (name, label, min, max) => <label className="wb-field">{label} {settings[name]} {tr('帧')}
    <input type="range" aria-label={label} min={min} max={Math.max(max, settings[name])} value={settings[name]}
      disabled={disabled} onPointerDown={begin} onKeyDown={begin} onChange={(e) => patch({ [name]: +e.target.value })} />
  </label>
  return <details className="wb-field" aria-label={tr('文字编排')}>
    <summary>{tr('文字编排')}{value ? tr(' · 自定义') : ''}</summary>
    {choice('unit', tr('入场分组'), [['default', tr('原有动效')], ['glyph', tr('逐字')], ['word', tr('逐词')], ['line', tr('逐行')], ['all', tr('整段')]])}
    {value && <>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {choice('motion', tr('文字动作'), [['rise', tr('上移')], ['slide', tr('横移')], ['scale', tr('缩放')], ['fade', tr('淡入')], ['still', tr('静止')]])}
        {choice('align', tr('文字对齐'), [['auto', tr('自动')], ['left', tr('靠左')], ['center', tr('居中')], ['right', tr('靠右')]])}
      </div>
      {settings.motion !== 'still' && <>
        {settings.unit !== 'all' && <>
          {choice('order', tr('入场顺序'), [['forward', tr('从前到后')], ['center', tr('从中间展开')], ['reverse', tr('从后到前')]])}
          {timing('staggerFrames', tr('错峰间隔'), 0, 24)}
        </>}
        {timing('durationFrames', tr('单组时长'), 1, 90)}
        <label className="wb-field">{tr('文字缓动')}
          <EasingSelect label={tr('文字缓动')} disabled={disabled} value={settings.easing} change={(easing) => { begin(); patch({ easing }) }} />
        </label>
        <CurveEditor value={settings.easing} disabled={disabled} change={(easing) => { begin(); patch({ easing }) }} />
        <p className="wb-mini">{tr('入场过长时等比加快，留出末尾的完整阅读时间。')}</p>
      </>}
      <label style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 8 }}>
        <input type="checkbox" checked={settings.rule} disabled={disabled}
          onChange={(e) => { begin(); patch({ rule: e.target.checked }) }} />{tr('装饰线')}
      </label>
    </>}
  </details>
}

function LottieInspector({ graphic, disabled, begin, change }) {
  const report = React.useMemo(() => lottieSummary(graphic.animation), [graphic.animation])
  const [id, choose] = React.useState('')
  const row = report.layers.find((item) => item.id === id) || report.layers[0]
  const edits = graphic.layerEdits || {}
  const values = edits[row.id] || {}
  const set = (field, value) => change('layerEdits', { ...edits, [row.id]: { ...values, [field]: value } })
  return <details>
    <summary>{tr('图层 ·')} {report.layers.length} {tr('层 ·')} {report.precomps} {tr('个预合成 ·')} {report.images} {tr('张图片 ·')} {report.masks} {tr('个遮罩')}</summary>
    <label className="wb-field">{tr('选择内部图层')}
      <select aria-label={tr('Lottie 内部图层')} value={row.id} disabled={disabled} onChange={(event) => choose(event.target.value)}>
        {report.layers.map((v) => <option key={v.id} value={v.id}>
          {v.parent && v.parent + ' / '}{v.label} · {v.kind}
        </option>)}
      </select>
    </label>
    <p className="wb-mini">{tr('只改本片段。')}{row.parent ? tr('修改预合成会影响片段中该预合成的全部引用。') : ''}{tr('偏移使用原动画像素。')}</p>
    <label className="wb-field">{tr('隐藏这一层')}
      <input type="checkbox" checked={values.hidden ?? row.hidden} disabled={disabled}
        onChange={(event) => { begin(); set('hidden', event.target.checked) }} />
    </label>
    {row.fields.includes('color') && <label className="wb-field">{tr('统一纯色填充和描边')}
      <input type="color" disabled={disabled} value={values.color ?? row.color} onFocus={begin}
        onChange={(event) => set('color', event.target.value)} />
    </label>}
    {['opacity', 'x', 'y'].filter((key) => row.fields.includes(key)).map((key) => {
      const opacity = key === 'opacity'
      const min = opacity ? 0 : -16384, max = opacity ? 100 : 16384
      return <label key={key} className="wb-field">{opacity ? tr('保留原透明度 (%)') : tr('偏移 ') + key.toUpperCase()}
        <input type="number" min={min} max={max} disabled={disabled} value={values[key] ?? (opacity ? 100 : 0)}
          onFocus={begin} onChange={(e) => set(key, Math.max(min, Math.min(max, Number(e.target.value))))} />
      </label>
    })}
    <button type="button" className="wb-btn" disabled={disabled || !edits[row.id]} onClick={() => {
      begin()
      const next = { ...edits }
      delete next[row.id]
      change('layerEdits', next)
    }}>{tr('重置此层')}</button>
  </details>
}

function SceneImages({ bindings, defaults, clip, sources, disabled, begin, update }) {
  const images = React.useMemo(() => sources.filter(isCodeImage), [sources])
  function replaceImage(alias, id) {
    const assets = { ...clip.parameters?.assets }
    if (id === defaults[alias]) delete assets[alias]
    else assets[alias] = id
    begin()
    update({ parameters: { ...clip.parameters, assets } })
  }
  return <>
    {Object.entries(bindings).map(([alias, id]) => <label key={alias} className="wb-field">
      {tr('图片')} {alias} {tr('· 仅当前片段')}
      <select aria-label={tr('场景图片 ') + alias} disabled={disabled} value={id}
        onChange={(event) => replaceImage(alias, event.target.value)}>
        {images.map((item) => <option key={item.id} value={item.id}>
          {item.id === defaults[alias] ? tr('默认 · ') : ''}{item.name || item.file} · {item.id}
        </option>)}
      </select>
    </label>)}
  </>
}

let previewSerial = 0
function CodeInspector({ graphic, clip, source, update, begin, disabled, updateSource, uses, sources, codePreview }) {
  const { program, props } = graphic
  const editor = React.useRef(null)
  const files = codeFiles(program)
  const [selected, select] = React.useState('source')
  const current = files.find((v) => v.file === selected) || files[0]
  const [draft, setDraft] = React.useState(null)
  const [review, showReview] = React.useState(null)
  const stale = !!draft && (draft.file !== current.file || draft.base !== current.source)
  const typed = draft?.source ?? current.source
  const status = review?.draft === draft ? review : null
  const errorLine = Number(/第 (\d+) 行/.exec(status?.error)?.[1] || /ERROR:\s*\d+:(\d+)/.exec(status?.error)?.[1])
  React.useEffect(() => {
    if (draft && draft.file === current.file && current.source === draft.source) setDraft(null)
  }, [current.file, current.source, draft])
  React.useEffect(() => {
    if (!codePreview || !draft || disabled || stale || !typed.trim()) return
    const token = ++previewSerial
    let poll, shown = false, reported = false
    const delay = setTimeout(() => {
      try {
        const edited = editProgram(program, { file: draft.file, source: typed })
        codePreview.show({ token, id: clip.id, program: edited, start: clip.startFrame, end: clip.startFrame + clip.durationFrames })
        shown = true
        const start = performance.now()
        poll = setInterval(() => {
          const result = codePreview.status()
          if (result?.token === token) {
            reported = true
            showReview((previous) => previous?.token === token && previous.error === result.error && previous.frame === result.frame
              ? previous : { draft, ...result })
          } else if (!reported && performance.now() - start > 15000) {
            reported = true
            showReview({ draft, error: tr('暂未收到画面，请将播放头移至该片段并检查预览环境。') })
          }
        }, 150)
      } catch (error) { showReview({ draft, error: error.message }) }
    }, 350)
    return () => {
      clearTimeout(delay)
      clearInterval(poll)
      if (shown) codePreview.show(null)
    }
  }, [codePreview, draft, disabled, stale, typed, program, clip.id, clip.startFrame, clip.durationFrames])
  const lines = typed.split('\n')
  const original = current.source.split('\n')
  const index = lines.findIndex((line, i) => line !== original[i])
  const changed = index < 0 && lines.length !== original.length ? lines.length : index
  const reset = () => { begin(); update({ parameters: null }) }
  const set = (name, value) => update({ parameters: { props: { ...clip.parameters?.props, [name]: value } } })
  return <section aria-label={tr('代码场景属性')} style={{ marginBlock: 12 }}>
    <strong>{({ canvas: 'Canvas 2D', gsap: 'GSAP', three: 'Three.js', pixi: 'PixiJS', shader: 'GLSL' })[program.runtime]} {tr('· 代码场景')}</strong>
    <p>{tr('实例参数只影响当前片段。◆ 可在关键帧面板记录。')}</p>
    {program.controls.map((spec) => {
      const { type, name, label, min, max, step } = spec
      const value = props[name]
      return <label className="wb-field" key={name}>{label}{spec.animatable ? ' ◆' : ''}
        <input type={type === 'boolean' ? 'checkbox' : type} aria-label={tr('代码参数 ') + label}
          min={min} max={max} step={step} maxLength={type === 'text' ? 2000 : undefined}
          style={type === 'color' ? { padding: 2, height: 32 } : undefined}
          disabled={disabled} onFocus={begin}
          {...(type === 'boolean' ? { checked: value } : { value })}
          onChange={({ target }) => {
            if (type === 'number' && !Number.isFinite(target.valueAsNumber)) return
            set(name, type === 'boolean' ? target.checked : type === 'number' ?
              Math.min(max, Math.max(min, target.valueAsNumber)) : target.value)
          }} />
      </label>
    })}
    <SceneImages bindings={program.assets} defaults={source.graphic.program.assets} {...{ clip, sources, disabled, begin, update }} />
    {(program.controls.length > 0 || Object.keys(program.assets).length > 0) &&
      <button type="button" className="wb-btn" disabled={disabled || !clip.parameters}
        onClick={reset}>{tr('恢复素材默认值')}</button>}
    <details style={{ marginTop: 10 }}>
      <summary>{tr('场景源码 ·')} {lines.length} {tr('行')}</summary>
      <p>{tr('母版')} {source.id} · {uses} {tr('处直接引用。修改源码会更新所有引用。')}</p>
      {program.libraries?.length && <p>{tr('附加库 ·')} {program.libraries.join(' / ')}</p>}
      {program.inputs && <p>{tr('画面输入 ·')} {Object.entries(program.inputs).map(([key, spec]) =>
        key + ' ← ' + spec.type + (spec.clipId ? ' ' + spec.clipId : '')).join('，')}</p>}
      {files.length > 1 && <label className="wb-field">{tr('编辑文件')}
        <select aria-label={tr('场景代码文件')} value={current.file} disabled={!!draft} onChange={(e) => select(e.target.value)}>
          {files.map(({ file, label }) => <option key={file} value={file}>{label}</option>)}
        </select>
      </label>}
      <textarea ref={editor} rows={12} spellCheck={false} aria-label={tr('代码场景源码')} readOnly={disabled || !updateSource}
        style={{ width: '100%', resize: 'vertical', font: '12px/1.6 monospace', tabSize: 2,
          color: 'inherit', background: 'transparent', border: '1px solid currentColor', borderRadius: 5, padding: 6 }}
        value={typed} onChange={(e) => setDraft({ base: draft?.base ?? current.source, file: draft?.file ?? current.file, source: e.target.value })} />
      {!updateSource && <p>{tr('返回主时间线后可修改母版。')}</p>}
      {draft && stale && <p role="alert">{tr('源码已更新，已保留输入。请先复制更改，再载入新版本。')}</p>}
      {draft && codePreview && !stale && !disabled && <div data-code-review={status?.error ? 'error' : status ? 'passed' : 'pending'}
        style={{ overflowWrap: 'anywhere' }}>
        {status?.error ? <p role="alert">{status.error}</p> :
          <p role="status">{!typed.trim() ? tr('请输入源码') : status ? tr('第 {frame} 帧试绘通过，仅预览当前片段', { frame: status.frame }) : tr('正在试绘，尚未应用…')}</p>}
        {errorLine > 0 && errorLine <= lines.length && <button className="wb-btn" onClick={() => {
          const start = lines.slice(0, errorLine - 1).reduce((sum, line) => sum + line.length + 1, 0)
          editor.current.focus()
          editor.current.setSelectionRange(start, start + lines[errorLine - 1].length)
        }}>{tr('定位第')} {errorLine} {tr('行')}</button>}
      </div>}
      {draft && changed >= 0 && !stale && <p>{tr('首次变化在第')} {changed + 1} {tr('行。原来是')} {original[changed]?.slice(0, 90) || tr('空行')}。</p>}
      {updateSource && <div style={{ display: 'flex', gap: 6 }}>
        <button className="wb-btn" disabled={disabled || stale || !typed.trim() || typed === current.source || (codePreview && (!status || !!status.error))}
          onClick={() => updateSource({ op: 'update_code_scene', sourceId: source.id, file: current.file, source: typed })}>{tr('应用源码')}</button>
        <button className="wb-btn" disabled={!draft} onClick={() => setDraft(null)}>{stale ? tr('载入新版本') : tr('放弃输入')}</button>
      </div>}
    </details>
  </section>
}

export function GraphicInspector({ source, clip, disabled, begin, update, fps, onSeek, playhead, updateSource, uses, sources = [], codePreview }) {
  const graphic = React.useMemo(() => graphicOptions(source.graphic, clip.parameters), [source.graphic, clip.parameters])
  const model = React.useMemo(() => graphic.glb && glbSummary(graphic.glb), [graphic.glb])
  const timed = clip.keyframes?.some((k) => k.property === 'model.progress')
  const content = React.useMemo(() => graphic.scene && webSceneContents(graphic.scene), [graphic.scene])
  if (graphic.preset === 'code') return <CodeInspector graphic={graphic} clip={clip} source={source} update={update}
    begin={begin} disabled={disabled} updateSource={updateSource} uses={uses} sources={sources} codePreview={codePreview} />
  const change = (field, value) => update({ parameters: { ...clip.parameters, [field]: value } })
  const text = (field, label) => <label className="wb-field">{label}
    <input type="text" aria-label={tr('动效') + label} maxLength={field === 'suffix' ? 12 : 200}
      value={graphic[field]} disabled={disabled} onFocus={begin} onChange={(event) => change(field, event.target.value)} />
  </label>
  const color = (field, label) => <label className="wb-field">{label}
    <input type="color" style={{ padding: 2, height: 30, cursor: 'pointer' }} aria-label={tr('动效') + label}
      value={graphic[field]} disabled={disabled} onFocus={begin} onChange={(event) => change(field, event.target.value)} />
  </label>
  const transparent = graphic.background === 'transparent'
  const imported = graphic.preset === 'lottie' || graphic.preset === 'html'
  const kind = graphic.preset === 'html' ? 'HTML' : 'Lottie'
  return <section aria-label={tr('动态图形属性')} style={{ marginBlock: 12 }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
      <strong>{tr(graphicPresets[graphic.preset].label)}</strong>
      <button type="button" className="wb-btn" disabled={disabled || !clip.parameters} onClick={() => {
        begin()
        update({ parameters: null })
      }}>{tr('恢复素材默认值')}</button>
    </div>
    {graphic.preset === 'particles' && <label className="wb-field">{tr('三维形态')}
      <select aria-label={tr('粒子形态')} value={graphic.form} disabled={disabled}
        onChange={(event) => { begin(); change('form', event.target.value) }}>
        <option value="cycle">{tr('自动变形')}</option>
        <option value="sphere">{tr('球面')}</option>
        <option value="wave">{tr('波浪')}</option>
        <option value="torus">{tr('圆环')}</option>
      </select>
    </label>}
    {imported ? <>
      <div className="wb-mini" style={{ marginBottom: 8 }}>
        {graphic.scene
          ? <>{graphic.scene.width} × {graphic.scene.height} · {graphic.scene.duration} {tr('秒')}
            {graphic.scene.motion && <div aria-label={tr('静态时间线')}>{tr('已转换')} {graphic.scene.motion.length} {tr('段动画 ·')} {new Set(graphic.scene.motion.map((t) => t.layer)).size} {tr('个目标')}</div>}</>
          : <>{graphic.animation.w} × {graphic.animation.h} · {graphic.animation.fr} fps · {graphic.animation.layers.length} {tr('层')}</>}
      </div>
      {graphic.assets && <SceneImages bindings={graphic.assets} defaults={source.graphic.assets}
        {...{ clip, sources, disabled, begin, update }} />}
      {graphic.animation && <LottieInspector graphic={graphic} change={change} begin={begin} disabled={disabled} />}
      {content && Object.hasOwn(content.fields, 'title') && text('title', tr('标题'))}
      {graphic.scene?.motion && <TweenInspector source={source} clip={clip} graphic={graphic} elements={content.elements}
        begin={begin} update={update} disabled={disabled} fps={fps} onSeek={onSeek} playhead={playhead} />}
      {content && Object.hasOwn(content.fields, 'subtitle') && text('subtitle', tr('副标题'))}
      {Object.entries(graphic.texts || {}).map(([field, value]) =>
        <label key={field} className="wb-field">{content.elements.find((row) => row.field === field)?.label || field}
          <input type="text" aria-label={tr('HTML 文字 ') + field} maxLength={200} value={value} disabled={disabled}
            onFocus={begin} onChange={(event) => change('texts', { ...clip.parameters?.texts, [field]: event.target.value })} />
        </label>)}
      <label className="wb-field">{tr('动画速度')} {graphic.rate}×
        <input type="range" aria-label={kind + tr(' 倍速')} min="0.1" max="8" step="0.1" value={graphic.rate} disabled={disabled}
          onPointerDown={begin} onKeyDown={begin} onChange={(event) => change('rate', Number(event.target.value))} />
      </label>
      {[['loop', tr('循环播放')], ['reverse', tr('反向播放')], ['tint', tr('统一着色')]].filter(([field]) => field in graphic).map(([field, label]) =>
        <label key={field} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <input type="checkbox" aria-label={kind + ' ' + label} checked={graphic[field]} disabled={disabled}
            onChange={(event) => { begin(); change(field, event.target.checked) }} />
          {label}
        </label>)}
    </> : graphic.preset === 'three' ? <>
      {model ? <p className="wb-mini" aria-label={tr('GLB 信息')}>
        GLB · {model.meshes} {tr('组网格 ·')} {model.triangles.toLocaleString()} {tr('个三角形 ·')} {model.materials} {tr('种材质')}
        {model.skins && <span> · {model.skins} {tr('副骨架 ·')} {model.joints} {tr('个关节')}</span>}
        {model.textures ? ' · ' + model.textures + tr(' 张纹理') : ''}
      </p> : <label className="wb-field">{tr('三维模型')}
        <select aria-label={tr('三维模型')} value={graphic.model} disabled={disabled}
          onChange={(event) => { begin(); change('model', event.target.value) }}>
          <option value="knot">{tr('环面结')}</option><option value="rings">{tr('同心环')}</option>
          <option value="cube">{tr('魔方')}</option><option value="crystal">{tr('晶体')}</option>
        </select>
      </label>}
      {model?.morphs?.map((node) => <details key={node.id}>
        <summary>{node.label} · {node.names.length} {tr('个形变')}</summary>
        {node.names.map((label, i) => {
          const weights = graphic.morphWeights?.[node.id] || node.weights.map(() => null)
          const set = (value) => change('morphWeights', { ...graphic.morphWeights,
            [node.id]: weights.map((v, j) => i === j ? value : v) })
          return <div key={i}>
            <label className="wb-field">{label}
              <input type="number" min="-32" max="32" step=".01" disabled={disabled} aria-label={tr('形变 ') + label}
                value={weights[i] ?? ''} placeholder={tr('跟随动作 · 初值 ') + node.weights[i]}
                onFocus={begin} onChange={(e) => set(e.target.value === '' ? null : Math.max(-32, Math.min(32, Number(e.target.value))))} />
            </label>
            {weights[i] != null && <button type="button" className="wb-btn" disabled={disabled}
              onClick={() => { begin(); set(null) }}>{tr('跟随动作')}</button>}
          </div>
        })}
      </details>)}
      {model?.animations && <>
        <label className="wb-field">{tr('模型内置动作')}
          <select aria-label={tr('模型内置动作')} value={graphic.glbTake} disabled={disabled}
            onChange={(event) => { begin(); change('glbTake', Number(event.target.value)) }}>
            <option value={-1}>{tr('关闭 · 初始姿势')}</option>
            {model.animations.map((v) => <option key={v.index} value={v.index}>
              {v.name} · {Number(v.duration.toFixed(3))} {tr('秒')}
            </option>)}
          </select>
        </label>
        <details>
          <summary>{tr('动作混合 ·')} {graphic.blend || 0}%</summary>
          <label className="wb-field">{tr('第二动作')}
            <select aria-label={tr('第二动作')} value={graphic.blendTake ?? -1} disabled={disabled}
              onChange={(e) => { begin(); change('blendTake', Number(e.target.value)) }}>
              <option value={-1}>{tr('初始姿势')}</option>
              {model.animations.map((v) => <option key={v.index} value={v.index}>{v.name}</option>)}
            </select>
          </label>
          <label className="wb-field">{tr('混合比例')}
            <input type="range" min="0" max="100" step=".1" aria-label={tr('动作混合比例')}
              value={graphic.blend || 0} disabled={disabled} onFocus={begin}
              onChange={(e) => change('blend', Number(e.target.value))} />
          </label>
          <p>{tr('可用「动作混合」关键帧控制切换。0% 使用第一动作，100% 使用第二动作。')}</p>
        </details>
        {(graphic.glbTake >= 0 || graphic.blendTake >= 0) && <>
          <div className="wb-mini">{timed ? tr('动作时间由进度关键帧控制。移除这些点可恢复倍速播放。') :
            tr('可在片段关键帧中调节「动作进度」，实现暂停、回放和变速。')}</div>
          {!timed && <>
            <label className="wb-field">{tr('动作速度')} {graphic.rate}×
              <input type="range" aria-label={tr('GLB 动作速度')} min="0.1" max="8" step="0.1" disabled={disabled} value={graphic.rate}
                onPointerDown={begin} onKeyDown={begin} onChange={(event) => change('rate', Number(event.target.value))} />
            </label>
            {[['loop', tr('循环动作')], ['reverse', tr('反向动作')]].map(([field, label]) =>
              <label key={field} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, margin: '0 12px 10px 0' }}>
                <input type="checkbox" aria-label={'GLB ' + label} checked={graphic[field]} disabled={disabled}
                  onChange={(event) => { begin(); change(field, event.target.checked) }} />{label}
              </label>)}
          </>}
        </>}
      </>}
      <label className="wb-field">{tr('材质')}
        <select aria-label={tr('三维材质')} value={graphic.surface} disabled={disabled}
          onChange={(event) => { begin(); change('surface', event.target.value) }}>
          {model && <option value="original">{tr('模型原材质')}</option>}
          <option value="satin">{tr('缎面')}</option><option value="metal">{tr('金属')}</option><option value="wire">{tr('线框')}</option>
        </select>
      </label>
      <label className="wb-field">{tr('旋转')} {graphic.turns} {tr('圈')}
        <input type="range" aria-label={tr('旋转圈数')} min="-8" max="8" step=".01" value={graphic.turns} disabled={disabled}
          onPointerDown={begin} onKeyDown={begin} onChange={(event) => change('turns', Number(event.target.value))} />
      </label>
      <label className="wb-field">{tr('俯仰角')} {graphic.tilt}°
        <input type="range" aria-label={tr('俯仰角')} min="-90" max="90" value={graphic.tilt} disabled={disabled}
          onPointerDown={begin} onKeyDown={begin} onChange={(event) => change('tilt', Number(event.target.value))} />
      </label>
      {model && [['yaw', tr('起始朝向')], ['roll', tr('翻滚角')]].map(([field, label]) =>
        <label key={field} className="wb-field">{label} {graphic[field]}°
          <input type="range" aria-label={label} min="-180" max="180" value={graphic[field]} disabled={disabled}
            onPointerDown={begin} onKeyDown={begin} onChange={(event) => change(field, Number(event.target.value))} />
        </label>)}
      <details className="wb-field">
        <summary>{tr('三维取景 ·')} {graphic.zoom}×</summary>
        {Object.entries(CAMERA_FIELDS).map(([field, spec]) =>
          <label key={field} className="wb-field">{tr(spec.label)} {graphic[field] ?? spec.initial}{spec.unit}
            <input type="range" aria-label={tr(spec.label)} min={spec.min} max={spec.max} step={spec.step}
              value={graphic[field] ?? spec.initial} disabled={disabled} onPointerDown={begin} onKeyDown={begin}
              onChange={(event) => change(field, Number(event.target.value))} />
          </label>)}
        <div className="wb-mini">{tr('取景中心相对原画面中心偏移，向右和向下为正。对焦距离从相机量到物体，横屏模型中心约为 5.95。弥散半径按 1080 高度折算，0 关闭景深。')}</div>
      </details>
      <details className="wb-field">
        <summary>{tr('灯光与表面')}</summary>
        {[...Object.entries(LIGHT_FIELDS), ...Object.entries(MATERIAL_FIELDS)].map(([field, spec]) => {
          const value = graphic[field] ?? spec.initial
          return <label key={field} className="wb-field">{tr(spec.label)} {value}{spec.unit}
            <input type="range" aria-label={tr(spec.label)} min={spec.min} max={spec.max} step={spec.step}
              value={value} disabled={disabled} onPointerDown={begin} onKeyDown={begin}
              onChange={(event) => change(field, Number(event.target.value))} />
          </label>
        })}
        <div className="wb-mini">{tr('主光环绕模型，高光色控制主光颜色。表面偏移保留各材质的原始差异。可在片段关键帧中记录变化。')}</div>
        <button type="button" disabled={disabled} onClick={() => {
          begin()
          const parameters = { ...clip.parameters }
          for (const field of [...Object.keys(LIGHT_FIELDS), ...Object.keys(MATERIAL_FIELDS)]) delete parameters[field]
          update({ parameters })
        }}>{tr('还原素材灯光与表面')}</button>
      </details>
    </> : <>
      {text('title', tr('标题'))}
      {text('subtitle', graphic.preset === 'bars' ? tr('各列名称（逗号分隔）') : tr('副标题'))}
    </>}
    {graphic.preset === 'lowerThird' && <label className="wb-field">{tr('信息条位置')}
      <select aria-label={tr('信息条位置')} disabled={disabled} value={graphic.placement || 'bottom-left'}
        onChange={(event) => { begin(); change('placement', event.target.value) }}>
        {Object.entries(labelPlacements).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>}
    {['title', 'lowerThird'].includes(graphic.preset) && <TypographyInspector disabled={disabled} begin={begin}
      value={graphic.typography} apply={(v) => change('typography', v)} />}
    {graphic.preset === 'bars' && <GraphicValues values={graphic.values} disabled={disabled}
      onCommit={(values) => { begin(); change('values', values) }} />}
    {graphic.preset === 'counter' && <div style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: 8 }}>
      <label className="wb-field">{tr('目标数字')}
        <input aria-label={tr('动效目标数字')} type="number" step="any" min={-1e9} max={1e9}
          value={graphic.value} disabled={disabled} onFocus={begin}
          onChange={(event) => change('value', Number(event.target.value))} />
      </label>
      {text('suffix', tr('单位'))}
    </div>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(' + (transparent ? 2 : 3) + ', 1fr)', gap: 8 }}>
      {graphic.preset !== 'lottie' && color('color', ['particles', 'three'].includes(graphic.preset) ? tr('高光色') : tr('文字颜色'))}
      {graphic.surface !== 'original' && (graphic.preset !== 'lottie' || graphic.tint) && color('accent', tr('强调色'))}
      {!transparent && color('background', tr('背景色'))}
    </div>
    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <input type="checkbox" checked={transparent} disabled={disabled}
        onChange={() => { begin(); change('background', transparent ? '#0e1731' : 'transparent') }} />
      {tr('透明背景')}
    </label>
  </section>
}
