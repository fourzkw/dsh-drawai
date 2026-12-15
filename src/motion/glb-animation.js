// glTF 2.0, animations and Appendix C. All times are in source seconds.
// https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#animations
// Sampling is absolute. Seeking backwards or jumping over the end of a
// non-looping take must produce the same values as a fresh import.
const fail = (message) => { throw Error('GLB 模型动画' + message) }
const ref = (array, index) => {
  if (!Number.isSafeInteger(index) || index < 0 || !array[index]) fail('引用无效')
  return array[index]
}
function list(value, max) {
  if (!Array.isArray(value) || !value.length || value.length > max) fail('数量无效或超限')
  return value
}
const length4 = (v, at) => Math.hypot(v[at], v[at + 1], v[at + 2], v[at + 3])
const bezierBound = (v, at, step, span) => Math.abs(v[at]) + Math.abs(v[at + step]) * span / 3

function validateTrack({ rotation, mode, times, output, width, path }, precision) {
  const cubic = mode === 'CUBICSPLINE'
  const stride = width * (cubic ? 3 : 1)
  if ((times.length < 2 && cubic) || output.length !== stride * times.length) fail('关键帧与采样值数量不符')
  let bound = 0
  for (let i = 0; i < times.length; i++) {
    if (times[i] < 0 || times[i] > 7200 || (i && times[i] <= times[i - 1])) fail('时间必须严格递增，且不超过 2 小时')
    const at = stride * i + (cubic ? width : 0)
    if (rotation) {
      if (Math.abs(length4(output, at) - 1) > precision) fail('旋转四元数无效')
      continue
    }
    for (let axis = 0; axis < width; axis++) {
      bound = Math.max(bound, Math.abs(output[at + axis]))
      // The equivalent Bezier control hull bounds all intermediate samples,
      // not just the keys. Account for glTF's per-second tangent convention.
      if (cubic && i > 0) bound = Math.max(bound, bezierBound(output, at + axis, -width, times[i] - times[i - 1]))
      if (cubic && i + 1 < times.length) bound = Math.max(bound, bezierBound(output, at + axis, width, times[i + 1] - times[i]))
    }
  }
  if (path === 'weights' && bound > 32) fail('形变权重超限')
  if (bound > 1e6) fail('位移或缩放超限')
  return path === 'scale' ? bound : 0
}

export function decodeGlbAnimations(doc, read, visited, roots) {
  if (doc.animations === undefined || (Array.isArray(doc.animations) && !doc.animations.length)) return []
  let channels = 0, samples = 0
  const animations = list(doc.animations, 32).map((entry, index) => {
    const samplers = list(entry?.samplers, 512)
    const used = new Set(), scales = new Map()
    const tracks = []
    let duration = 0
    for (const channel of list(entry.channels, 512)) {
      if (++channels > 1024) fail('超过 1024 条通道')
      const target = channel?.target
      if (!target || channel.extensions || target.extensions) fail('目标缺失或使用不支持的扩展')
      const { path, node } = target
      if (!['translation', 'rotation', 'scale', 'weights'].includes(path)) fail('只支持节点变换和形变权重')
      if (node === undefined) continue
      const source = ref(doc.nodes, node)
      const morph = path === 'weights'
      if (!morph && source.matrix !== undefined) fail('不能改变矩阵节点，请在导出前转换为位移、旋转和缩放')
      const key = node + '/' + path
      if (used.has(key)) fail('同一节点属性重复')
      used.add(key)
      if (!visited.has(node)) continue
      const sampler = ref(samplers, channel.sampler)
      const mode = sampler.interpolation === undefined ? 'LINEAR' : sampler.interpolation
      if (!['STEP', 'LINEAR', 'CUBICSPLINE'].includes(mode) || sampler.extensions) fail('插值方式无效')
      const times = read(sampler.input, 'TIME').values
      const input = doc.accessors[sampler.input]
      if (!Array.isArray(input.min) || !Array.isArray(input.max) || input.min.length !== 1 || input.max.length !== 1 ||
          !Number.isFinite(input.min[0]) || !Number.isFinite(input.max[0]) ||
          Math.fround(input.min[0]) !== times[0] || Math.fround(input.max[0]) !== times[times.length - 1]) fail('时间范围不匹配')
      samples += times.length
      if (samples > 200000) fail('超过 20 万个关键帧')
      const rotation = path === 'rotation'
      const { values: output, lanes } = read(sampler.output, morph ? 'WEIGHTS' : rotation ? 'QUATERNION' : 'VECTOR')
      const width = morph ? ref(doc.meshes, source.mesh).primitives[0].targets?.length : lanes
      if (!width || width > 8) fail('形变通道需要对应网格目标')
      const track = { id: 'node-' + node, path, mode, times, output, width, rotation }
      const bound = validateTrack(track, doc.accessors[sampler.output].componentType <= 5121 ? .02 : .002)
      if (path === 'scale') scales.set(track.id, bound)
      duration = Math.max(duration, times[times.length - 1])
      tracks.push(track)
    }
    if (!tracks.length) fail('在所选场景中没有可播放的节点')
    function check(node, parent) {
      const scale = scales.get(node.id) ?? Math.max(...(node.matrix ? node.matrix.slice(0, 12) : node.scale).map(Math.abs))
      const extent = parent * scale
      if (extent > 1e12) fail('累积缩放超限')
      for (const child of node.children) check(child, extent)
    }
    if (scales.size) for (const root of roots) check(root, 1)
    const name = typeof entry.name === 'string' && entry.name.trim().slice(0, 80)
    return { name: name || '动作 ' + (index + 1), duration, tracks }
  })
  return animations
}

export function glbAnimationTime(graphic, duration, seconds) {
  if (!(duration > 0)) return 0
  const t = Math.max(0, seconds * (graphic.rate ?? 1))
  const phase = graphic.loop ? t % duration : Math.min(duration, t)
  // Float32 input timestamps can be just above an exact frame boundary.
  const edge = Math.min(duration * 1e-5, Math.max(1e-8, duration * 6e-8))
  const time = duration - phase <= edge ? (graphic.loop ? 0 : duration) : phase < edge ? 0 : phase
  return graphic.reverse ? duration - time : time
}

export function sampleGlbTrack(track, seconds, out = new Float64Array(track.width)) {
  const { times, output: v, mode, width, rotation } = track
  const cubic = mode === 'CUBICSPLINE'
  const stride = width * (cubic ? 3 : 1)
  // Match a float32 timestamp exactly at a key, including in STEP mode.
  const time = Math.fround(seconds)
  let a = 0, b = times.length - 1
  while (b - a > 1) {
    const mid = (a + b) >>> 1
    if (times[mid] <= time) a = mid
    else b = mid
  }
  if (time >= times[b]) a = b
  if (time <= times[a] || mode === 'STEP') b = a
  const first = a * stride + (cubic ? width : 0)
  const last = b * stride + (cubic ? width : 0)
  if (a === b) {
    for (let k = 0; k < width; k++) out[k] = v[first + k]
  } else {
    const span = times[b] - times[a], u = (time - times[a]) / span
    if (cubic) {
      const u2 = u * u, u3 = u2 * u
      const start = 2 * u3 - 3 * u2 + 1, end = 1 - start
      const leave = span * (u3 - 2 * u2 + u), enter = span * (u3 - u2)
      for (let k = 0; k < width; k++) {
        out[k] = start * v[first + k] + leave * v[first + width + k] +
          end * v[last + k] + enter * v[last - width + k]
      }
    } else if (rotation) {
      const from = length4(v, first), to = length4(v, last)
      let dot = 0
      for (let k = 0; k < 4; k++) dot += v[first + k] * v[last + k]
      const sign = dot < 0 ? -1 : 1
      const cosine = Math.min(1, Math.abs(dot) / (from * to))
      const angle = Math.acos(cosine), denom = Math.sin(angle)
      const s = (cosine > .999999 ? 1 - u : Math.sin((1 - u) * angle) / denom) / from
      const t = sign * (cosine > .999999 ? u : Math.sin(u * angle) / denom) / to
      for (let k = 0; k < 4; k++) out[k] = s * v[first + k] + t * v[last + k]
    } else {
      for (let k = 0; k < width; k++) out[k] = v[first + k] + u * (v[last + k] - v[first + k])
    }
  }
  if (rotation) {
    const length = length4(out, 0)
    if (length < 1e-10) {
      // A degenerate cubic can pass through an all-zero quaternion.
      const source = length4(v, first)
      for (let k = 0; k < 4; k++) out[k] = v[first + k] / source
    } else for (let k = 0; k < 4; k++) out[k] /= length
  }
  return out
}
