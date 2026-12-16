// Data contract shared by the host, timeline and editor. Kept separate
// from the worker. Reading or normalizing a project never evaluates code.
export const CODE_RUNTIMES = Object.freeze(['canvas', 'gsap', 'pixi', 'three', 'shader'])
export const CODE_LIBRARIES = Object.freeze(['gsap', 'pixi', 'three', 'd3', 'simplex-noise'])
export const MAX_CODE_BYTES = 128 * 1024
export const CODE_FIELDS = Object.freeze(['runtime', 'source', 'seed', 'controls', 'assets', 'inputs', 'output', 'passes', 'modules', 'libraries'])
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
// Keep the v1 representation byte-for-byte stable for scenes without extensions.
function extensions({ source, runtime = 'canvas', inputs = {}, output = 'overlay', passes = [], modules = {}, libraries = [] }) {
  if (!object(inputs) || Object.keys(inputs).length > 4) throw Error('最多声明 4 个画面输入')
  const result = {}
  for (const [name, input] of Object.entries(inputs)) {
    only(input, input?.type === 'composite' ? ['type'] : ['type', 'clipId'], '画面输入 ' + name)
    if (!goodName(name) || !['texture', 'layer', 'depth', 'composite'].includes(input.type) ||
        (input.type !== 'composite' && (typeof input.clipId !== 'string' || !/^[\p{L}\p{N}_-]{1,160}$/u.test(input.clipId))))
      throw Error('画面输入需要合法名称、类型及下层片段 clipId ' + name)
    result.inputs ||= {}
    result.inputs[name] = { ...input }
  }
  if (!['overlay', 'replace'].includes(output) ||
      (output === 'replace' && !Object.values(inputs).some((v) => v.type === 'composite')))
    throw Error('output 只允许 overlay 或带 composite 输入的 replace')
  if (output === 'replace') result.output = output
  if (!Array.isArray(passes) || passes.length > 4 || (passes.length && runtime !== 'shader'))
    throw Error('只有 shader 可设置最多 4 个前置通道 passes')
  let bytes = new TextEncoder().encode(source).length
  function count(code, name) {
    if (typeof code !== 'string' || !code.trim() || code.length > MAX_CODE_BYTES ||
        (bytes += new TextEncoder().encode(code).length) > MAX_CODE_BYTES)
      throw Error(name + ' 需要非空源码，场景源码合计最多 128 KiB')
    return code
  }
  const seen = new Set()
  if (passes.length) result.passes = Array.from(passes, (pass) => {
    only(pass, ['name', 'source', 'scale'], 'Shader 通道')
    const { name, scale = 1 } = pass
    if (!goodName(name) || seen.has(name) || ![1, .5, .25].includes(scale))
      throw Error('Shader 通道需唯一名称，scale 允许 1、0.5 或 0.25')
    seen.add(name)
    return { name, scale, source: count(pass.source, name) }
  })
  if (!Array.isArray(libraries) || libraries.length > CODE_LIBRARIES.length || new Set(libraries).size !== libraries.length ||
      Array.from(libraries).some((name) => !CODE_LIBRARIES.includes(name)) || (runtime === 'shader' && libraries.length))
    throw Error('JS 场景仅可加载内置库 ' + CODE_LIBRARIES.join('、') + '，每项一次')
  if (libraries.length) result.libraries = [...libraries]
  if (!object(modules) || Object.keys(modules).length > 8 || (runtime === 'shader' && Object.keys(modules).length))
    throw Error('JS 场景最多 8 个本地模块')
  for (const [name, code] of Object.entries(modules)) {
    if (!goodName(name)) throw Error('本地模块名称无效 ' + name)
    result.modules ||= {}
    result.modules[name] = count(code, name)
  }
  return result
}

export function validateProgram(program) {
  only(program, ['version', ...CODE_FIELDS], '代码场景')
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
  return { version, runtime, source, seed, controls: specs, assets: { ...assets }, ...extensions(program) }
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

export function codeFiles(program) {
  return [
    { file: 'source', label: program.runtime === 'shader' ? '主输出' : '主程序', source: program.source },
    ...(program.passes || []).map((p) => ({ file: 'pass.' + p.name, label: '通道 ' + p.name, source: p.source })),
    ...Object.entries(program.modules || {}).map(([name, source]) => ({ file: 'module.' + name, label: '模块 ' + name, source })),
  ]
}

export function editProgram(base, changes) {
  const { file = 'source', ...patch } = changes
  if (file === 'source') return validateProgram({ ...base, ...patch })
  if (Object.keys(patch).length !== 1 || !Object.hasOwn(patch, 'source') || !codeFiles(base).some((f) => f.file === file))
    throw Error('局部修改需要已声明的 file 和 source，不能同时替换其他字段')
  const [type, name] = file.split('.')
  return validateProgram(type === 'module'
    ? { ...base, modules: { ...base.modules, [name]: patch.source } }
    : { ...base, passes: base.passes.map((p) => p.name === name ? { ...p, source: patch.source } : p) })
}

export function updateCodeScene(timeline, edit) {
  only(edit, ['op', 'sourceId', 'file', ...CODE_FIELDS], '更新代码场景')
  const original = timeline.shots.find((shot) => shot.id === edit.sourceId)
  if (original?.graphic?.preset !== 'code') throw new Error('找不到代码场景 ' + edit.sourceId)
  const { op, sourceId, ...patch } = edit
  const program = editProgram(original.graphic.program, patch)
  if ([...timeline.tracks, ...timeline.shots.flatMap((s) => s.sequence?.tracks || [])]
      .some((track) => track.locked && track.clips.some((clip) => clip.shotId === sourceId)))
    throw new Error('代码场景存在锁定的引用，请先解锁或改用新来源')
  const graphic = codeGraphic({ preset: 'code', program, ...(!patch.controls && { props: original.graphic.props }) })
  // Validate the entire resulting timeline in the command dispatcher. A
  // removed control still used by a clip or keyframe must be reported.
  return { ...timeline, shots: timeline.shots.map((s) => s === original ? { ...s, graphic } : s) }
}

export function codeSummary(graphic) {
  const { source, passes, modules, ...description } = graphic.program
  const size = (code) => new TextEncoder().encode(code).length
  if (passes) description.passes = passes.map(({ name, scale, source }) => ({ name, scale, sourceBytes: size(source) }))
  if (modules) description.modules = Object.entries(modules).map(([name, code]) => ({ name, sourceBytes: size(code) }))
  return { preset: 'code', ...description, props: graphic.props, sourceBytes: new TextEncoder().encode(source).length,
    editable: [...codeFiles(graphic.program).map(({ file }) => file), 'props',
      ...Object.keys(description.assets).map((key) => 'assets.' + key), ...Object.keys(codeParameters(graphic))], isolated: true }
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
