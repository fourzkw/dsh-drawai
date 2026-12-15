// Data contract shared by the host, timeline and editor. Kept separate
// from the worker. Reading or normalizing a project never evaluates code.
export const CODE_RUNTIMES = Object.freeze(['canvas', 'gsap', 'pixi', 'three', 'shader'])
export const MAX_CODE_BYTES = 128 * 1024
const reserved = new Set(['__proto__', 'prototype', 'constructor', 'toString', 'valueOf', 'hasOwnProperty'])
const goodName = (key) => typeof key === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(key) && !reserved.has(key)
const object = (value) => value && typeof value === 'object' && !Array.isArray(value)
const bounded = (v) => Number.isFinite(v) && Math.abs(v) <= 1e9
function only(input, fields, what) {
  if (!object(input)) throw new Error(what + '必须为对象')
  for (const key of Object.keys(input)) if (!fields.includes(key)) throw new Error(what + '未知字段 ' + key)
}
function checkValue(spec, value) {
  const ok = spec.type === 'number' ? bounded(value) && value >= spec.min && value <= spec.max :
    spec.type === 'color' ? typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value) :
    spec.type === 'boolean' ? typeof value === 'boolean' :
    spec.type === 'text' && typeof value === 'string' && value.length <= 2000
  if (!ok) throw new Error('代码参数 ' + spec.name + ' 需要 ' + spec.type +
    (spec.type === 'number' ? '，范围 ' + spec.min + ' 到 ' + spec.max : ''))
  return value
}
export function validateProgram(program) {
  only(program, ['version', 'runtime', 'source', 'seed', 'controls', 'assets'], '代码场景')
  const { version = 1, runtime = 'canvas', source, seed = 1, controls = [], assets = {} } = program
  if (version !== 1 || !CODE_RUNTIMES.includes(runtime)) throw new Error('不支持的代码场景版本或运行时')
  if (typeof source !== 'string' || !source.trim() || source.length > MAX_CODE_BYTES ||
      new TextEncoder().encode(source).length > MAX_CODE_BYTES)
    throw new Error('代码需要非空且不超过 128 KiB')
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 4294967295) throw new Error('种子需要 32 位非负整数')
  if (!Array.isArray(controls) || controls.length > 32) throw new Error('代码场景最多声明 32 个参数')
  const names = new Set()
  const specs = controls.map((input) => {
    only(input, ['name', 'label', 'type', 'default', 'min', 'max', 'step', 'animatable'], '代码参数')
    const { name, label = name, type, min, max, step = .01, animatable = type === 'number' } = input
    if (!goodName(name) || names.has(name)) throw new Error('代码参数名称无效或重复 ' + name)
    names.add(name)
    if (typeof label !== 'string' || !label.trim() || label.length > 64 ||
        !['number', 'color', 'text', 'boolean'].includes(type) || typeof animatable !== 'boolean' ||
        (type !== 'number' && animatable) || (runtime === 'shader' && type === 'text'))
      throw new Error('参数类型、名称或关键帧声明无效 ' + name)
    if (type === 'number' && (!bounded(min) || !bounded(max) || max <= min || !bounded(step) || step <= 0))
      throw new Error('数值参数需提供有效的 min 和 max，step 须为正数 ' + name)
    const spec = { name, label, type, animatable, ...(type === 'number' && { min, max, step }) }
    return { ...spec, default: checkValue(spec, input.default) }
  })
  if (!object(assets) || Object.keys(assets).length > 8) throw new Error('单场景最多绑定 8 张工程图片')
  for (const [name, id] of Object.entries(assets)) checkImageId(name, id)
  return { version, runtime, source, seed, controls: specs, assets: { ...assets } }
}

export function codeGraphic(input, overrides) {
  only(input, ['preset', 'program', 'props'], '代码图形')
  const program = validateProgram(input.program)
  const specs = new Map(program.controls.map((spec) => [spec.name, spec]))
  const props = Object.fromEntries(program.controls.map((spec) => [spec.name, spec.default]))
  if (overrides != null) only(overrides, ['props', 'assets'], '代码实例')
  if (overrides?.assets !== undefined) {
    if (!object(overrides.assets)) throw new Error('实例图片需要名称与来源 ID 的映射')
    for (const [name, id] of Object.entries(overrides.assets)) {
      if (!Object.hasOwn(program.assets, name)) throw new Error('代码没有声明图片 ' + name)
      checkImageId(name, id)
      program.assets[name] = id
    }
  }
  for (const values of [input.props, overrides?.props]) {
    if (values === undefined) continue
    if (!object(values)) throw new Error('代码实例 props 必须为对象')
    for (const [key, value] of Object.entries(values)) {
      if (!specs.has(key)) throw new Error('代码没有声明参数 ' + key)
      props[key] = checkValue(specs.get(key), value)
    }
  }
  return { preset: 'code', program, props }
}

function checkImageId(name, id) {
  if (!goodName(name) || typeof id !== 'string' || !id || id.length > 160 || /[\\/:]|^\.\.?$/.test(id))
    throw new Error('图片需要名称和工程内的图片来源 ID ' + name)
}

export function isCodeImage(source) {
  const file = source?.file
  return source?.recipeId === 'image' && !!source.id && typeof file === 'string' && /\.(png|jpe?g|webp)$/i.test(file) &&
    !/[\\:?#%\u0000-\u001f]/.test(file) && !file.split('/').some((part) => !part || ['.', '..'].includes(part))
}

export function codeAssetFiles(program, sources) {
  return Object.fromEntries(Object.entries(program.assets).map(([name, id]) => {
    const source = sources.get(id)
    if (!isCodeImage(source)) throw new Error('代码场景只能引用已登记的 PNG、JPEG 或 WebP 图片 ' + id)
    return [name, source.file]
  }))
}

export function codeParameters(graphic) {
  if (graphic?.preset !== 'code') return {}
  return Object.fromEntries(graphic.program.controls.filter((p) => p.animatable).map((p) => ['param.' + p.name, p]))
}

export function checkCodeKeys(graphic, rows) {
  if (graphic?.preset !== 'code') return
  const properties = codeParameters(graphic)
  for (const row of rows) if (Object.hasOwn(properties, row.property)) checkValue(properties[row.property], row.value)
}

export function updateCodeScene(timeline, edit) {
  only(edit, ['op', 'sourceId', 'source', 'runtime', 'seed', 'controls', 'assets'], '更新代码场景')
  const original = timeline.shots.find((shot) => shot.id === edit.sourceId)
  if (original?.graphic?.preset !== 'code') throw new Error('找不到代码场景 ' + edit.sourceId)
  const { op, sourceId, ...patch } = edit
  const program = validateProgram({ ...original.graphic.program, ...patch })
  if ([...timeline.tracks, ...timeline.shots.flatMap((s) => s.sequence?.tracks || [])]
      .some((track) => track.locked && track.clips.some((clip) => clip.shotId === sourceId)))
    throw new Error('代码场景存在锁定的引用，请先解锁或改用新来源')
  const graphic = codeGraphic({ preset: 'code', program, ...(!patch.controls && { props: original.graphic.props }) })
  // Validate the entire resulting timeline in the command dispatcher. A
  // removed control still used by a clip or keyframe must be reported.
  return { ...timeline, shots: timeline.shots.map((s) => s === original ? { ...s, graphic } : s) }
}

export function codeSummary(graphic) {
  const { source, ...description } = graphic.program
  return { preset: 'code', ...description, props: graphic.props, sourceBytes: new TextEncoder().encode(source).length,
    editable: ['source', 'props', ...Object.keys(description.assets).map((key) => 'assets.' + key), ...Object.keys(codeParameters(graphic))], isolated: true }
}

export function defaultCodeGraphic() {
  return codeGraphic({ preset: 'code', program: {
    runtime: 'canvas',
    controls: [{ name: 'radius', label: '半径', type: 'number', min: 1, max: 400, default: 48, step: 1 },
      { name: 'ink', label: '颜色', type: 'color', default: '#70e1ca' }],
    source: [
      'const x = width * (0.2 + 0.6 * (1 - Math.cos(progress * Math.PI)) / 2)',
      'ctx.fillStyle = props.ink',
      'ctx.beginPath()',
      'ctx.arc(x, height / 2, props.radius, 0, Math.PI * 2)',
      'ctx.fill()',
    ].join('\n'),
  } })
}
