// Read a deliberately small, declarative subset of GSAP timeline notation.
// The workbench and the host share this reader. Nothing in the source is
// evaluated, resolved as a module, fetched or placed in a live document.
const refuse = (reason) => { throw new Error('HTML 动画不支持此脚本。时间线' + reason + '。脚本工程可先用 HyperFrames 渲染') }
const name = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const literal = /^['"]/
const number = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/
const channels = new Set(['x', 'y', 'rotation', 'scale', 'scaleX', 'scaleY', 'opacity'])

function reader(source) {
  // No interpolation, escapes, calls, expression values, computed keys or
  // property access. The cursor must consume the entire inline script.
  const token = /(?:\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)|[A-Za-z_$][\w$]*|-?(?:\d+(?:\.\d+)?|\.\d+)|"[^"\\\r\n]*"|'[^'\\\r\n]*'|[{}.,=:;()[\]]|\|\|/y
  let at = 0, next = ''
  const error = () => refuse('仅支持静态声明，无法读取第 ' + (at - next.length + 1) + ' 个字符附近的内容')
  function advance() {
    const value = next
    next = ''
    while (at < source.length) {
      token.lastIndex = at
      const match = token.exec(source)
      if (!match) error()
      at = token.lastIndex
      if (match[0][0] === '/' || /^\s/.test(match[0])) continue
      next = match[0]
      break
    }
    return value
  }
  advance()
  function accept(value) { return value === next && !!advance() }
  function expect(value) { if (!accept(value)) error() }
  function text() { if (!literal.test(next)) error(); return advance().slice(1, -1) }
  function word() { if (!name.test(next)) error(); return advance() }
  function key() { return literal.test(next) ? text() : word() }
  function numeric() { if (!number.test(next)) error(); return Number(advance()) }
  function object(outer = false) {
    const fields = Object.create(null)
    expect('{')
    while (!accept('}')) {
      const field = key()
      if (Object.hasOwn(fields, field)) error()
      expect(':')
      if (outer && field === 'defaults') fields[field] = object()
      else if (accept('true')) fields[field] = true
      else if (accept('false')) fields[field] = false
      else fields[field] = literal.test(next) ? text() : numeric()
      if (!accept(',')) { expect('}'); break }
    }
    return fields
  }
  return { accept, expect, text, word, key, numeric, object, done: () => !next }
}

function targets(root) {
  const all = []
  const used = new Set()
  function visit(node) {
    if (typeof node === 'string') return
    all.push(node)
    const layer = node.attrs['data-layer'] || node.attrs['data-editable']
    if (layer) used.add(layer)
    for (const child of node.children) visit(child)
  }
  visit(root)
  return (selector) => {
    if (!/^[#.]?[a-zA-Z_][a-zA-Z0-9_-]{0,60}$/.test(selector)) refuse('只接受单个标签、类或 ID')
    const target = selector.slice(1)
    const matches = all.filter((node) => selector[0] === '#' ? node.attrs.id === target
      : selector[0] === '.' ? node.attrs.class?.split(/\s+/).includes(target) : node.tag === selector.toLowerCase())
    if (matches.length !== 1) refuse('要求 ' + selector + ' 对应唯一元素')
    const attrs = matches[0].attrs
    const existing = attrs['data-layer'] || attrs['data-editable']
    if (existing) return existing
    let layer = selector.replace(/^[.#]/, '')
    if (used.has(layer) || ['constructor', 'prototype', '__proto__'].includes(layer)) {
      let index = 1
      while (used.has('layer-' + index)) index++
      layer = 'layer-' + index
    }
    attrs['data-layer'] = layer
    used.add(layer)
    return layer
  }
}

function properties(values) {
  const pose = {}
  for (const [key, value] of Object.entries(values)) {
    if (!channels.has(key) || !Number.isFinite(value)) refuse('不支持属性或数值 ' + key.slice(0, 32))
    if (key === 'scale') {
      if ('scaleX' in values || 'scaleY' in values) refuse('缩放属性冲突')
      pose.scaleX = pose.scaleY = value
    } else pose[key] = value
  }
  return pose
}

export function readTimelineNotation(source, root) {
  if (!source || source.length > 65536) refuse('需要一个 64 Ki 字符以内的时间线声明')
  const { accept, expect, text, word, key, numeric, object, done } = reader(source)
  if (!accept('const') && !accept('let') && !accept('var')) refuse('需要声明一个时间线变量')
  const variable = word()
  if (['window', 'gsap', 'true', 'false'].includes(variable)) refuse('时间线变量名无效')
  expect('=')
  expect('gsap')
  expect('.')
  expect('timeline')
  expect('(')
  let options = {}
  if (!accept(')')) { options = object(true); expect(')') }
  if (Object.keys(options).some((k) => k !== 'paused' && k !== 'defaults') ||
    (options.paused !== undefined && options.paused !== true)) refuse('只支持暂停的时间线与默认参数')
  const defaults = options.defaults ?? {}
  if (typeof defaults !== 'object') refuse('默认参数需要对象')
  if (Object.keys(defaults).some((k) => !['duration', 'ease', 'force3D'].includes(k))) refuse('默认参数不受支持')
  const layerOf = targets(root)
  const tracks = []
  const previous = new Map()
  let cursor = 0
  let chain = true
  while (!done()) {
    if (accept(';')) { chain = false; continue }
    if (accept('window')) {
      // A HyperFrames registration is metadata. Only accept a reference
      // to this timeline, never an expression or the contents of a module.
      expect('.')
      expect('__timelines')
      let id
      if (accept('[')) { id = text(); expect(']'); expect('='); expect(variable) }
      else {
        expect('=')
        if (accept('window')) {
          expect('.'); expect('__timelines'); expect('||'); expect('{'); expect('}')
          chain = false
          continue
        }
        expect('{'); id = key(); expect(':'); expect(variable); expect('}')
      }
      if (!id || id !== root.attrs['data-composition-id']) refuse('注册名称需要与 data-composition-id 一致')
      accept(';')
      if (!done()) refuse('注册声明之后不能有脚本')
      break
    }
    if (!chain || !accept('.')) { expect(variable); expect('.') }
    chain = true
    const op = word()
    if (!['fromTo', 'to', 'set'].includes(op) || tracks.length >= 256) refuse('仅支持最多 256 段 fromTo、set 或 to')
    expect('(')
    const layer = layerOf(text())
    expect(',')
    const initial = op === 'fromTo' ? properties(object()) : null
    if (initial) expect(',')
    const { duration = .5, ease = 'power1.out', repeat = 0, yoyo = false, force3D = false, ...values } =
      { ...defaults, ...object() }
    if (force3D !== false) refuse('不支持 force3D')
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isInteger(repeat)) refuse('需要有效的时长和重复次数')
    const to = properties(values)
    const start = accept(',') ? numeric() : cursor
    expect(')')
    if (op === 'set' && (start !== 0 || repeat !== 0 || yoyo)) refuse('只支持时间 0 的初始 set')
    const from = initial || {}
    const saved = previous.get(layer) || {}
    for (const prop of Object.keys(to)) {
      if (op === 'to' && !Object.hasOwn(saved, prop)) refuse('需要用 set 或 fromTo 明确指定 ' + prop + ' 的初始值')
      if (op !== 'fromTo') from[prop] = op === 'set' ? to[prop] : saved[prop]
      saved[prop] = yoyo && repeat % 2 ? from[prop] : to[prop]
    }
    previous.set(layer, saved)
    tracks.push({ layer, from, to, start, duration: op === 'set' ? 0 : duration, ease, repeat, yoyo })
    if (op !== 'set') cursor = Math.max(cursor, start + duration * (repeat + 1))
  }
  return tracks
}
