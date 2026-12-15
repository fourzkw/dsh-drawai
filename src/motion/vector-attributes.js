// An SVG attribute is data on a specific element. Keep it distinct from a
// CSS transform with the same name (e.g. attr.x versus x). No href, style,
// events, paint references or executable strings can become tween targets.
import { vectorAttributeAllowed } from './web-vector.js'

const reject = (message) => { throw Error('HTML 动画的 SVG 属性' + message) }
const paint = new Set(['fill', 'stroke', 'stop-color'])
const nonnegative = new Set(['width', 'height', 'rx', 'ry', 'r', 'fr', 'textLength', 'font-size', 'stroke-width'])
const unit = new Set(['opacity', 'offset', 'stop-opacity', 'fill-opacity', 'stroke-opacity'])
const arity = { M: 2, L: 2, Q: 4, C: 6, S: 4, T: 2, H: 1, V: 1, Z: 0 }
const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const programs = new WeakMap()

export function attributeLiteral(name, value) {
  if (paint.has(name) || name === 'd' || name === 'points') return value
  if (typeof value === 'string' && number.test(value)) return Number(value)
  return value
}

function color(value) {
  if (typeof value !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value))
    reject('颜色只接受 #RGB 或 #RRGGBB')
  const hex = value.length === 4 ? value.slice(1).split('').map((c) => c + c).join('') : value.slice(1)
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
}

// Each command group must match before blending coordinates. Arcs have
// discontinuous boolean flags; they remain available for static paths.
export function vectorShape(name, value) {
  if (typeof value !== 'string' || !value.length || value.length > 8192) reject('路径或点列长度无效')
  const points = name === 'points'
  const token = /([mMlLcCqQtTsShHvVzZ])|([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/y
  const space = /\s+/y
  let at = 0, op, count = 0
  const layout = [], values = []
  function skip() {
    space.lastIndex = at
    if (space.test(value)) at = space.lastIndex
  }
  function finish() {
    if (points) {
      if (count < 4 || count % 2) reject('点列需要成对坐标')
      return
    }
    const n = arity[op]
    if (!op || (!n ? count !== 0 : !count || count % n)) reject('路径的命令参数数量不对')
  }
  skip()
  while (at < value.length) {
    const comma = value[at] === ','
    if (comma) { at++; skip() }
    token.lastIndex = at
    const match = token.exec(value)
    if (!match || (comma && (!count || match[1]))) reject('只支持同结构的直线、曲线或点列')
    at = token.lastIndex
    if (match[1]) {
      if (points) reject('点列不接受路径命令')
      if (op) finish()
      op = match[1].toUpperCase()
      if (!layout.length && op !== 'M') reject('路径应以 M 或 m 开始')
      count = 0
      layout.push(match[1])
    } else {
      if (!points && (!op || op === 'Z')) reject('路径需要有效命令')
      const v = Number(match[2])
      if (Math.abs(v) > 1e6 || values.length >= 512) reject('最多 512 个坐标，绝对值不超过 1000000')
      count++
      layout.push(values.length)
      values.push(v)
    }
    skip()
  }
  finish()
  return { layout, values }
}

function compile(name, from, to) {
  if (paint.has(name)) return { colors: true, a: color(from), b: color(to) }
  if (name === 'd' || name === 'points') {
    const a = vectorShape(name, from), b = vectorShape(name, to)
    if (a.layout.length !== b.layout.length || a.layout.some((v, i) => v !== b.layout[i]))
      reject('形变两端的命令、大小写与坐标数量必须相同')
    return { layout: a.layout, a: a.values, b: b.values }
  }
  const min = unit.has(name) || nonnegative.has(name) ? 0 : name === 'stroke-miterlimit' ? 1 : -1e6
  const max = unit.has(name) ? 1 : 1e6
  if (![from, to].every((v) => Number.isFinite(v) && v >= min && v <= max))
    reject(name + ' 需要 ' + min + ' 到 ' + max + ' 的无单位数值')
  return { min, max }
}

function program(track, key) {
  const from = track.from[key], to = track.to[key]
  let fields = programs.get(track)
  if (!fields) { fields = new Map(); programs.set(track, fields) }
  const cached = fields.get(key)
  if (cached && from === cached.from && to === cached.to) return cached
  const p = { from, to, ...compile(key.slice(5), from, to) }
  fields.set(key, p)
  return p
}

export function validateVectorTrack(track, key, tag) {
  const name = key.slice(5)
  if (!tag || !vectorAttributeAllowed(tag, name)) reject('不支持此图层的 ' + name.slice(0, 40))
  const p = program(track, key)
  if (!track.duration && p.from !== p.to) reject('初始 set 的两端应保持一致')
  return p.a?.length || 1
}

export function attributeAt(track, key, t) {
  const { a, b, min, max, colors, layout, from, to } = program(track, key)
  if (t === 0 || t === 1) return t ? to : from
  if (!a) return Math.min(max, Math.max(min, from + (to - from) * t))
  const value = (i) => a[i] + (b[i] - a[i]) * t
  if (colors) return '#' + a.map((_, i) =>
    Math.max(0, Math.min(255, Math.round(value(i)))).toString(16).padStart(2, '0')).join('')
  return layout.map((v) => typeof v === 'string' ? v :
    Math.round(Math.max(-1e6, Math.min(1e6, value(v))) * 10000) / 10000).join(' ')
}
