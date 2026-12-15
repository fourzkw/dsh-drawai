// This runtime is bundled as inert text and runs only in a private worker.
// Recreate the module scope on each sample so seeking does not replay prior
// React state. No player, DOM, Node API, media URL or global clock is exposed.
import React from 'react'
import * as jsx from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server.browser'

const create = React.createElement
const Clock = React.createContext(null)
const useCurrentFrame = () => React.useContext(Clock).frame
const useVideoConfig = () => React.useContext(Clock).config
function AbsoluteFill({ style, ...props }) {
  return create('div', { ...props, style: { position: 'absolute', inset: 0, width: '100%', height: '100%',
    display: 'flex', flexDirection: 'column', ...style } })
}
function Sequence({ from = 0, durationInFrames, layout, children, style }) {
  const { frame, config } = React.useContext(Clock)
  const duration = durationInFrames ?? config.durationInFrames - from
  if (frame < from || frame >= from + duration) return null
  const value = { frame: frame - from, config: { ...config, durationInFrames: duration } }
  return create(Clock.Provider, { value }, layout === 'none' ? children : create(AbsoluteFill, { style }, children))
}
function Freeze({ frame, active = true, children }) {
  const clock = React.useContext(Clock)
  return create(Clock.Provider, { value: active ? { ...clock, frame } : clock }, children)
}
const out = (fn) => (x) => 1 - fn(1 - x)
const Easing = {
  linear: (x) => x, quad: (x) => x * x, cubic: (x) => x ** 3, poly: (n) => (x) => x ** n,
  sin: (x) => 1 - Math.cos(x * Math.PI / 2), circle: (x) => 1 - Math.sqrt(1 - x * x),
  exp: (x) => 2 ** (10 * (x - 1)), back: (n = 1.70158) => (x) => x * x * ((n + 1) * x - n),
  in: (fn) => fn, out, inOut: (fn) => (x) => x < .5 ? fn(2 * x) / 2 : 1 - fn(2 - 2 * x) / 2,
  bezier: (a,b,c,d) => (x) => {
    if (x === 0 || x === 1) return x
    const point = (t, p, q) => 3 * t * (1 - t) * ((1 - t) * p + t * q) + t ** 3
    let lo = 0, hi = 1
    for (let i = 0; i < 20; ++i) {
      const mid = (lo + hi) / 2
      if (point(mid, a, c) < x) lo = mid
      else hi = mid
    }
    return point((lo + hi) / 2, b, d)
  },
}
Easing.ease = Easing.bezier(.42, 0, 1, 1)
function interpolate(x, input, output, options = {}) {
  if (input.length !== output.length || input.length < 2 || !Number.isFinite(x) ||
    input.some((v, i) => !Number.isFinite(v) || (i && v <= input[i-1]))) throw new Error('interpolate 输入区间无效')
  const start = input[0], end = input.at(-1)
  const mode = x < start ? options.extrapolateLeft : x > end ? options.extrapolateRight : null
  if (mode === 'identity') return x
  if (mode === 'clamp') x = Math.max(start, Math.min(end, x))
  if (mode === 'wrap') x = start + ((x - start) % (end - start) + end - start) % (end - start)
  let i = 0
  while (i < input.length - 2 && x > input[i+1]) i++
  const progress = (options.easing || Easing.linear)((x-input[i]) / (input[i+1]-input[i]))
  return output[i] + (output[i+1]-output[i]) * progress
}
function interpolateColors(x, input, output) {
  const t = interpolate(x, input, input.map((_, i) => i), { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const i = Math.min(output.length - 2, Math.floor(t))
  return 'color-mix(in srgb,' + output[i] + ',' + output[i + 1] + ' ' + (t-i)*100 + '%)'
}
function spring({ frame, fps, config = {}, from = 0, to = 1, delay = 0, durationInFrames, reverse, durationRestThreshold = .005 }) {
  const { mass = 1, stiffness = 100, damping = 10, overshootClamping } = config
  if (!(mass > 0 && stiffness > 0 && damping > 0 && fps > 0)) throw new Error('spring 参数无效')
  const w = Math.sqrt(stiffness / mass), a = damping / (2 * mass)
  const b = Math.sqrt(Math.max(0, w*w - a*a))
  const at = (n) => {
    const t = n / fps
    return 1 - (b === 0 ? (1 + w*t) * Math.exp(-w*t) :
      Math.exp(-a*t) * (Math.cos(b*t) + a / b * Math.sin(b*t)))
  }
  let n = Math.max(0, frame - delay)
  if (durationInFrames || reverse) {
    let end = 0, rest = 0
    while (end < 6000 && rest < 21) rest = Math.abs(1 - at(end++)) <= durationRestThreshold ? rest+1 : 0
    end -= rest
    const length = durationInFrames ?? end
    if (n > length) return reverse ? from : to
    n = (reverse ? length - n : n) * end / Math.max(1, length)
  }
  const v = at(n)
  return from + (to - from) * (overshootClamping ? Math.min(1, v) : v)
}
function random(key) {
  if (key === null) return Math.random()
  let seed = 2166136261
  for (const c of String(key)) seed = Math.imul(16777619, seed ^ c.charCodeAt(0))
  return (seed >>> 0) / 4294967296
}
function layout(modules, { entry, frame, config, props }) {
  const provided = new Map([['react', React], ['react/jsx-runtime', jsx], ['remotion', {
    AbsoluteFill, Sequence, Freeze, Easing, interpolate, interpolateColors, useCurrentFrame, useVideoConfig, spring, random,
    getInputProps: () => props.parameters, Img: (p) => create('img', p), staticFile: (key) => key,
  }]])
  function load(name) {
    if (provided.has(name)) return provided.get(name)
    if (!Object.hasOwn(modules, name)) throw new Error('未登记的场景模块 ' + name)
    const [imports, evaluate] = modules[name]
    const exports = {}
    provided.set(name, exports)
    evaluate((key) => load(Object.hasOwn(imports, key) ? imports[key] : key), exports)
    return exports
  }
  const component = load(entry).default
  if (!component) throw new Error('缺少默认导出组件')
  const html = renderToStaticMarkup(create(Clock.Provider, { value: { frame, config } }, create(component, props)))
  if (html.length > 2097152) throw new Error('单层 DOM 结果超过 2 MiB')
  return html
}
globalThis.__drawaiRuntime = { layout }
