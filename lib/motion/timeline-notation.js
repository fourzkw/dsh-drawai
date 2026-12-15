// Read a deliberately small, declarative subset of GSAP timeline notation.
// The workbench and the host share this reader. Nothing in the source is
// evaluated, resolved as a module, fetched or placed in a live document.
import { attributeLiteral } from './vector-attributes.js'
import { tweenSpan, webChannels, webEaseAt, webEaseOptions } from './web-tweens.js'

const refuse = (reason) => { throw new Error('HTML 动画不支持此脚本。时间线' + reason + '。脚本工程可先用 HyperFrames 渲染') }
const name = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const literal = /^['"]/
const number = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/
const channels = new Set([...webChannels, 'scale'])
const relative = /^([+-])=(\d+(?:\.\d+)?|\.\d+)$/
const labelName = /^[\p{L}_][\p{L}\p{N}_-]{0,63}$/u
const rounded = (value) => Math.round(value * 1e7) / 1e7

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
  function object(mode = 'values') {
    const fields = Object.create(null)
    expect('{')
    while (!accept('}')) {
      const field = key()
      if (Object.hasOwn(fields, field)) error()
      expect(':')
      if (mode === 'timeline' && field === 'defaults') fields[field] = object('defaults')
      else if (mode === 'values' && field === 'attr' && next === '{') fields[field] = object('attributes')
      else if (mode === 'values' && field === 'stagger' && next === '{') fields[field] = object('stagger')
      else if (accept('true')) fields[field] = true
      else if (accept('false')) fields[field] = false
      else fields[field] = literal.test(next) ? text() : numeric()
      if (!accept(',')) { expect('}'); break }
    }
    return fields
  }
  return { accept, expect, text, word, key, object, position: () => literal.test(next) ? text() : numeric(),
    done: () => !next }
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
  function assign(node, suggestion) {
    const attrs = node.attrs
    const existing = attrs['data-layer'] || attrs['data-editable']
    if (existing) return existing
    let layer = suggestion
    if (used.has(layer) || ['constructor', 'prototype', '__proto__'].includes(layer)) {
      let index = 1
      while (used.has('layer-' + index)) index++
      layer = 'layer-' + index
    }
    attrs['data-layer'] = layer
    used.add(layer)
    return layer
  }
  return (selector) => {
    if (!/^[#.]?[a-zA-Z_][a-zA-Z0-9_-]{0,60}$/.test(selector)) refuse('只接受单个标签、类或 ID')
    const target = selector.slice(1)
    const matches = all.filter((node) => selector[0] === '#' ? node.attrs.id === target
      : selector[0] === '.' ? node.attrs.class?.split(/\s+/).includes(target) : node.tag === selector.toLowerCase())
    if (!matches.length || matches.length > 128) refuse(selector + ' 需要匹配 1 到 128 个元素')
    if (matches.length > 1 && selector[0] === '#') refuse('要求 ' + selector + ' 对应唯一元素，分组请用类名')
    const base = selector.replace(/^[.#]/, '')
    return matches.map((node, i) => ({
      layer: assign(node, matches.length === 1 ? base : base.slice(0, 59) + '-' + (i + 1)), attrs: node.attrs,
    }))
  }
}

function properties(values, origin, attrs) {
  const pose = {}
  function assign(key, value) {
    const delta = typeof value === 'string' && relative.exec(value)
    if (delta && origin && Object.hasOwn(origin, key) && typeof origin[key] === 'number') {
      value = origin[key] + (delta[1] === '-' ? -1 : 1) * Number(delta[2])
    }
    if (!Number.isFinite(value) && !(key.startsWith('attr.') && typeof value === 'string'))
      refuse('不支持数值或缺少初始值 ' + key)
    pose[key] = value
  }
  for (const [key, value] of Object.entries(values)) {
    if (key === 'attr') {
      if (!value || typeof value !== 'object' || !Object.keys(value).length) refuse('attr 需要 SVG 属性对象')
      for (const [name, input] of Object.entries(value)) {
        const field = 'attr.' + name
        if (attrs && Object.hasOwn(attrs, name) && !Object.hasOwn(origin, field))
          origin[field] = attributeLiteral(name, attrs[name])
        assign(field, attributeLiteral(name, input))
      }
      continue
    }
    if (!channels.has(key)) refuse('不支持属性 ' + key.slice(0, 32))
    if (key === 'scale') {
      if ('scaleX' in values || 'scaleY' in values) refuse('缩放属性冲突')
      assign('scaleX', value)
      assign('scaleY', value)
    } else assign(key, value)
  }
  return pose
}

// Record simple symbolic positions at import time. This stays independent of
// frame rate and avoids dependencies between later per-instance track edits.
function positionAt(value, cursor, recent, labels) {
  let result
  if (typeof value === 'number' || number.test(value)) result = Number(value)
  else if (/^[<>](?:[+-]=?)?(?:\d+(?:\.\d+)?|\.\d+)?$/.test(value)) {
    const offset = value.slice(1).replace('=', '')
    if (!recent || (offset && !number.test(offset.replace(/^\+/, '')))) refuse('相对位置需要上一段动画与有效偏移')
    result = (value[0] === '<' ? recent.start : recent.end) + Number(offset)
  } else {
    const delta = /([+-])=(\d+(?:\.\d+)?|\.\d+)$/.exec(value)
    const label = delta ? value.slice(0, delta.index) : value
    if (label ? !labels.has(label) : !delta) refuse('需要已声明的时间标签或有效偏移')
    result = (label ? labels.get(label) : cursor) + (delta ? Number(delta[1] + delta[2]) : 0)
  }
  if (!Number.isFinite(result) || result < -1e-8 || result > 600) refuse('位置超出 0 到 600 秒范围')
  return rounded(result)
}

function offsets(stagger, count) {
  if (stagger === undefined) return Array(count).fill(0)
  const config = typeof stagger === 'number' ? { each: stagger } : stagger
  if (!config || typeof config !== 'object' ||
    Object.keys(config).some((key) => !['each', 'amount', 'from', 'ease'].includes(key)) ||
    Object.hasOwn(config, 'each') === Object.hasOwn(config, 'amount')) refuse('stagger 请指定 each 或 amount')
  const { each, amount, from = 'start', ease = 'none' } = config
  const span = amount ?? each * (count - 1)
  if (!Number.isFinite(amount ?? each) || Math.abs(span) > 600 ||
      !['start', 'center', 'end', 'edges'].includes(from) || !webEaseOptions(ease))
    refuse('stagger 的间隔、方向或缓动无效')
  const middle = (count - 1) / 2
  const origin = from === 'start' ? 0 : from === 'end' ? count - 1 : middle
  const distances = Array.from({ length: count }, (_, i) => Math.abs(i - origin))
  const min = Math.min(...distances)
  const size = Math.max(...distances) - min
  const reverse = (from === 'edges') !== (span < 0)
  return distances.map((value) => {
    const fraction = size ? (value - min) / size : 0
    const offset = Math.abs(span) * webEaseAt(ease, reverse ? 1 - fraction : fraction)
    if (offset < 0 || offset > 600) refuse('错峰缓动超出可用时间，请改用单调曲线')
    return rounded(offset)
  })
}

export function readTimelineNotation(source, root) {
  if (!source || source.length > 65536) refuse('需要一个 64 Ki 字符以内的时间线声明')
  const { accept, expect, text, word, key, position, object, done } = reader(source)
  if (!accept('const') && !accept('let') && !accept('var')) refuse('需要声明一个时间线变量')
  const variable = word()
  if (['window', 'gsap', 'true', 'false'].includes(variable)) refuse('时间线变量名无效')
  expect('=')
  expect('gsap')
  expect('.')
  expect('timeline')
  expect('(')
  let options = {}
  if (!accept(')')) { options = object('timeline'); expect(')') }
  if (Object.keys(options).some((k) => k !== 'paused' && k !== 'defaults') ||
    (options.paused !== undefined && options.paused !== true)) refuse('只支持暂停的时间线与默认参数')
  const defaults = options.defaults ?? {}
  if (typeof defaults !== 'object') refuse('默认参数需要对象')
  if (Object.keys(defaults).some((k) => !['duration', 'ease', 'force3D'].includes(k))) refuse('默认参数不受支持')
  const layerOf = targets(root)
  const tracks = []
  const previous = new Map()
  const labels = new Map()
  let recent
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
    if (op === 'addLabel') {
      expect('(')
      const label = text()
      if (!labelName.test(label) || labels.has(label) || labels.size >= 128) refuse('时间标签需要唯一名称，最多 128 个')
      labels.set(label, accept(',') ? positionAt(position(), cursor, recent, labels) : cursor)
      expect(')')
      continue
    }
    if (!['fromTo', 'to', 'set'].includes(op) || tracks.length >= 256) refuse('仅支持最多 256 段 fromTo、set 或 to')
    expect('(')
    const selector = text()
    expect(',')
    const initial = op === 'fromTo' ? properties(object()) : null
    if (initial) expect(',')
    const { duration = .5, ease = 'power1.out', repeat = 0, repeatDelay = 0, delay = 0, stagger,
      yoyo = false, force3D = false, ...values } =
      { ...defaults, ...object() }
    if (force3D !== false) refuse('不支持 force3D')
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isInteger(repeat) ||
        !Number.isFinite(delay) || delay < 0 || !Number.isFinite(repeatDelay) || repeatDelay < 0)
      refuse('需要有效的时长、延时和重复次数')
    const base = rounded((accept(',') ? positionAt(position(), cursor, recent, labels) : cursor) + delay)
    expect(')')
    const layers = layerOf(selector)
    if (tracks.length + layers.length > 256) refuse('错峰展开后最多支持 256 段动画')
    const starts = offsets(stagger, layers.length)
    // A stagger ease shapes the offsets and is inherited by the individual
    // tweens. Storing only the timeline default makes the group arrive early.
    if (!webEaseOptions(ease)) refuse('缓动名称或参数无效')
    const childEase = stagger?.ease ?? ease
    if (op === 'set' && (base || repeat || repeatDelay || yoyo || starts.some(Boolean))) refuse('只支持时间 0 的初始 set')
    const spread = Math.max(...starts)
    let end = base
    for (const [i, { layer, attrs }] of layers.entries()) {
      const start = rounded(base + starts[i])
      const saved = previous.get(layer) || {}
      const from = initial ? { ...initial } : {}
      const to = properties(values, op === 'to' ? saved : initial, op === 'to' ? attrs : null)
      for (const prop of Object.keys(to)) {
        if (op === 'to' && !Object.hasOwn(saved, prop)) refuse('需要用 set 或 fromTo 明确指定 ' + prop + ' 的初始值')
        if (op !== 'fromTo') from[prop] = op === 'set' ? to[prop] : saved[prop]
        saved[prop] = yoyo && repeat % 2 ? from[prop] : to[prop]
      }
      previous.set(layer, saved)
      const track = { layer, from, to, start, duration: op === 'set' ? 0 : duration, ease: childEase, repeat, yoyo,
        ...(repeatDelay && { repeatDelay }),
        ...(spread && repeat && { groupGap: [starts[i], rounded(spread - starts[i])] }) }
      tracks.push(track)
      end = Math.max(end, rounded(start + tweenSpan(track)))
    }
    recent = { start: base, end }
    cursor = Math.max(cursor, end)
  }
  return tracks
}
