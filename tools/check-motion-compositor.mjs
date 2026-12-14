import assert from 'node:assert/strict'
import { buildRenderGraph } from '../src/motion/render-graph.js'
import { createEngineRegistry, createFrameSources } from '../src/motion/core/engine-registry.js'
import { indexCaptions, pictureFrame, frameRequests, groupSurfaces } from '../src/motion/compositor/composition-planner.js'
import { layerStyles, mixedPalette } from '../src/motion/compositor/layer-style.js'
import { supportsMediaPlan } from '../src/motion/media-engine.js'

const video = { recipeId: 'video', startFrame: 0, durationFrames: 45, preview: true, file: 'same.mp4', trackRole: 'main' }
const a = { ...video, id: 'a', previewVideo: 'a-proxy.mp4' }
const b = { ...video, id: 'b', startFrame: 45, inOffset: 8 }
const overlay = { ...video, id: 'foreground', trackRole: 'overlay', durationFrames: 90 }
const scene = { ...overlay, id: 'scene', recipeId: 'scene', file: 'scene.tsx' }
const transition = { id: 'x', fromClipId: 'a', toClipId: 'b', startFrame: 40, endFrame: 50, durationFrames: 10, type: 'crossfade' }
const subtitles = [{ id: 'line', startFrame: 18, endFrame: 41, text: 'Hello' }]
const plan = { fps: 30, durationFrames: 90, shots: [a, b, scene, overlay], subtitles, transitions: [transition],
  previewSegments: [{ file: 'cached.mp4', start: 8, end: 16 }] }
const graph = buildRenderGraph(plan, true)
const requests = (at, g = graph) => frameRequests(pictureFrame(g, at, true))
const surfaces = (rows) => rows.filter((r) => r.prewarmFrame == null)
  .map((row) => ({ row, output: row.engine === 'remotion' ? 'dom' : 'media' }))
const groups = (rows, cap = 4) => groupSurfaces(surfaces(rows), cap).map((g) => [g.kind, g.layers.map((s) => s.row.id)])
assert.equal(supportsMediaPlan(plan), true)
const captionsAt = indexCaptions(subtitles)
assert.deepEqual(captionsAt(17), [])
assert.equal(captionsAt(40)[0].local, 22)
assert.deepEqual(captionsAt(41), [])
assert.equal(requests(8).length, 1)
assert.equal(requests(8)[0].resource, 'cached.mp4')
assert.equal(requests(15)[0].state.sourceFrame, 7)
assert.equal(pictureFrame(graph, 9, false).segment, undefined)
assert.equal(requests(16)[0].resource, 'a-proxy.mp4')
assert.deepEqual(groups(requests(22)), [
  ['gpu', ['clip:a']], ['dom', ['clip:scene']], ['gpu', ['clip:foreground']],
])
assert.deepEqual(groups(requests(22), 1).map(([kind]) => kind), ['gpu', 'dom', 'dom'])
assert.deepEqual(groups(requests(22), 0).map(([kind]) => kind), ['dom', 'dom', 'dom'])
assert.deepEqual(requests(22).filter((r) => r.prewarmFrame != null).map((r) => r.id), ['clip:b'])
const mesh = { id: 'model', recipeId: 'graphic', trackRole: 'overlay', startFrame: 44, durationFrames: 30, graphic: { preset: 'three' } }
const threePlan = { ...plan, shots: [a, b, mesh, { ...mesh, id: 'later', startFrame: 50 }] }
const threeGraph = buildRenderGraph(threePlan, true)
const live = (at) => frameRequests(pictureFrame(threeGraph, at, true, true))
const loading = (rows) => rows.filter((r) => r.prewarmFrame != null).map((r) => r.id)
assert.deepEqual(loading(live(22)), ['clip:b', 'clip:model'])
assert.deepEqual(loading(requests(22, threeGraph)), ['clip:b'], '暂停时不提前装载三维场景')
assert.deepEqual(loading(frameRequests(pictureFrame(buildRenderGraph(threePlan), 22, false, true))), [])
assert.deepEqual(groups(live(22)), [['gpu', ['clip:a']]], '预热不改变切点前的画面')
assert.equal(live(43).find((row) => row.engine === 'three').state.frame, 0)
assert.deepEqual(loading(live(44)), ['clip:later'])
assert.equal(live(44).find((row) => row.id === 'clip:model').prewarmFrame, null)
console.log('PASS independent video and 3D prewarming during playback, invisible until the cut')
const midway = requests(45)
const timed = buildRenderGraph({ ...plan, transitions: [{ ...transition, easing: 'cubic-bezier(0.5,0,0.5,1)' }] })
const blend = pictureFrame(timed, 43, false)
assert.ok(blend.progress > .2 && blend.progress < .21, '转场应沿贝塞尔曲线运动')
assert.equal(blend.layers.find((layer) => layer.clip === b).effect.opacity, blend.progress)
assert.deepEqual(groups(midway).map(([kind]) => kind), ['gpu', 'dom', 'gpu'])
assert.deepEqual(groups(midway)[0][1], ['clip:a', 'clip:b'])
assert.deepEqual(groups(midway.map((row, i) => i ? row : { ...row, engine: 'remotion' })).map(([kind]) => kind),
  ['dom', 'dom', 'dom', 'gpu'], '仅一端可上传时，叠化两端一起切回 DOM')
assert.equal(midway[0].state.sourceFrame, 44)
assert.equal(midway[1].state.sourceFrame, 8)
assert.equal(midway[1].effect.mixBlendMode, 'plus-lighter')
const colors = buildRenderGraph({ ...plan, transitions: [{ ...transition, type: 'color_morph' }] })
const pair = requests(45, colors)
assert.deepEqual(pair.map((row) => row.engine), ['video', 'video', 'remotion', 'video'])
assert.deepEqual(pair[0].palette, {})
assert.equal(pair[1].palette, pair[0].palette)
assert.equal(pair[2].palette, undefined)
assert.deepEqual(groups(pair).map(([kind]) => kind), ['dom', 'dom', 'dom', 'gpu'])
const tsx = requests(45, buildRenderGraph({ ...plan, transitions: [{ ...transition, type: 'color_morph' }],
  shots: [{ ...a, recipeId: 'scene' }, b, scene, overlay] }))
assert.deepEqual(tsx[0].clips.map((s) => s.id), ['a', 'b'])
assert.deepEqual(tsx.map((row) => row.engine), ['remotion', 'remotion', 'video'])
const colorClip = (palette) => ({ resolvedStyle: { palette } })
assert.deepEqual(mixedPalette(colorClip({ accent: '#f00', text: '#fa06', other: '#fff' }),
  colorClip({ accent: '#0000ff', text: '#00ccff88', tag: '#000' }), .5),
{ accent: 'rgba(128, 0, 128, 1)', text: 'rgba(128, 187, 128, 0.467)' })
assert.deepEqual(groups(requests(49)).at(-1), ['gpu', ['clip:foreground']])
const grouped = buildRenderGraph({ ...plan, shots: [a, overlay, { ...overlay, id: 'another' }] })
assert.deepEqual(groups(requests(22, grouped)).at(-1), ['gpu', ['clip:foreground', 'clip:another']])
const matte = { ...a, appearance: { crop: [1, 2, 3, 4], mask: 'circle', effect: 'blur', blendMode: 'screen' } }
const styles = layerStyles(matte, midway[0].state)
assert.equal(styles.transform.filter, 'blur(6px)')
assert.equal(styles.crop.clipPath, 'inset(1% 2% 3% 4%)')
assert.equal(styles.outer.mixBlendMode, 'screen')
assert.equal(styles.transform.clipPath, 'circle(closest-side)')

const engines = createEngineRegistry()
const opened = [], closed = [], paused = [], errors = []
let waiting = true
engines.register('video', { output: 'media', create(row, hooks) {
  opened.push({ id: row.id, ...hooks })
  return { renderFrame: () => waiting && row.id === 'B' ? null : { id: row.id },
    suspend: () => paused.push(row.id), dispose: () => closed.push(row.id) }
} })
assert.throws(() => engines.register('video', { output: 'dom', create() {} }), /重复/)
assert.throws(() => engines.get('toString'), /未注册/)
const pool = createFrameSources(engines, { fail: (message) => errors.push(message) })
const first = { engine: 'video', resource: 'same.mp4', id: 'A' }
const second = { ...first, id: 'B' }
assert.equal(pool.prepare([first, { ...second, prewarmFrame: 0 }]).length, 1)
assert.equal(pool.prepare([first, second]), null)
waiting = false
assert.equal(pool.prepare([first, second]).length, 2)
assert.equal(opened.length, 2, '同一素材在两条轨道独立解码，预热复用原实例')
pool.pause()
assert.deepEqual(paused, ['A', 'B'])
assert.equal(pool.prepare([{ ...first, resource: 'proxy.mp4' }]).length, 1)
assert.deepEqual(closed, ['A', 'B'])
assert.ok(opened[0].signal.aborted)
opened[0].fail('stale')
opened[2].fail('current')
assert.deepEqual(errors, ['current'])
pool.dispose()
pool.dispose()
assert.deepEqual(closed, ['A', 'B', 'A'])
assert.throws(() => pool.prepare([first]), /关闭/)
console.log('PASS frame sources, layer groups, transitions, captions, cache, resource release and stale errors')
