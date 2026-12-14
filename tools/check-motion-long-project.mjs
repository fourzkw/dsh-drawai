// This is a CPU timeline benchmark, not a browser or decode throughput test.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { indexIntervals } from '../src/motion/core/interval-index.js'
import { buildRenderGraph, evaluateFrame } from '../src/motion/render-graph.js'
import { indexCaptions, pictureFrame } from '../src/motion/compositor/composition-planner.js'
import { cueGain, duckWindows, createGainEvaluator, indexCues } from '../src/motion/audio-plan.js'

const fps = 30
const length = 2 * 60 * 60 * fps
const arrayOf = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
// Interleaved input order, irregular overlaps, gaps, duplicates and one
// persistent overlay ensure the index cannot simply pick the previous cut.
const shots = arrayOf(length / 30, (i) => ({
  id: 'c' + i, recipeId: 'video', startFrame: i * 30, durationFrames: 30, inOffset: i % 7, speed: [1, 0.5, 2][i % 3],
}))
shots.push({ id: 'watermark', recipeId: 'image', trackRole: 'overlay', startFrame: 0, durationFrames: length })
const subtitles = arrayOf(length / 20, (i) => ({
  id: 's' + i, startFrame: i * 20, endFrame: Math.min(length, i * 20 + [1, 19, 20, 31, 65][i % 5]), text: '片段' + i,
})).reverse()
const audio = arrayOf(length / 24, (i) => ({
  id: 'a' + i, role: i % 3 ? 'sfx' : 'voice', from: i * 24, durationInFrames: Math.min(length - i * 24, [21, 6, 43, 32][i % 4]),
})).reverse()
const music = { id: 'music', role: 'bgm', from: 0, durationInFrames: length, duck: true, fadeIn: 10, fadeOut: 13, gainDb: -4 }
audio.push(music)
const previewSegments = arrayOf(length / 90, (i) => ({ file: i + '.mp4', start: i * 90, end: i * 90 + (i % 2 ? 34 : 120) })).reverse()
const plan = { shots, subtitles, audio, previewSegments, fps, durationFrames: length }
const buildStart = performance.now()
const graph = buildRenderGraph(plan, true)
const captionsAt = indexCaptions(subtitles)
const cuesAt = indexCues(audio)
const gainAt = createGainEvaluator(audio)
const buildTime = performance.now() - buildStart

let state = 42
function randomFrame() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0
  return state % length
}
const probes = [0, 1, 19, 20, 21, 23, 24, 29, 30, 89, 90, 119, 120, length - 1, 0, ...arrayOf(256, randomFrame)]
const windows = duckWindows(audio)
for (const frame of probes) {
  const target = shots[Math.floor(frame / 30)]
  const { layers } = evaluateFrame(graph, frame)
  assert.deepEqual(layers.map((layer) => layer.clip.id), [target.id, 'watermark'])
  assert.equal(layers[0].state.sourceFrame, target.inOffset + (frame - target.startFrame) * target.speed)
  assert.deepEqual(captionsAt(frame), subtitles.filter((s) => s.startFrame <= frame && frame < s.endFrame)
    .map((row) => ({ row, local: frame - row.startFrame })))
  assert.deepEqual(cuesAt(frame), audio.filter((cue) => cue.from <= frame && frame < cue.from + cue.durationInFrames))
  assert.equal(gainAt(music, frame), cueGain(music, frame, windows))
  assert.equal(pictureFrame(graph, frame, true).segment, previewSegments.find((s) => s.start <= frame && frame < s.end))
  assert.equal(pictureFrame(graph, frame, false).segment, undefined)
}
assert.deepEqual(cuesAt(length), [])
assert.deepEqual(indexCaptions()(-1), [])
assert.equal(indexCaptions([{ startFrame: -1, endFrame: 0 }])(0)[0].local, 0)
const narrator = [{ role: 'voice', from: 50, durationInFrames: 10 }, { role: 'voice', from: 80, durationInFrames: 9 }]
const duck = createGainEvaluator(narrator)
const shifted = { ...music, from: 26 }
for (let i = 0; i < 100; i += .5) assert.equal(duck(shifted, i), cueGain(shifted, i, duckWindows(narrator)))
const duplicate = { from: 5, to: 7 }
const times = indexIntervals([duplicate, duplicate], (r) => r.from, (r) => r.to)
assert.deepEqual(times(5), [duplicate, duplicate])
assert.deepEqual(times(7), [])
console.log('PASS two-hour timeline, 7,201 clips, 10,800 captions, 9,001 cues and 2,400 cached ranges')

if (process.argv.includes('--benchmark')) {
  const samples = arrayOf(4096, randomFrame)
  // Use the same data and query set. Exclude startup, checks, clip lookup
  // (already indexed before this change), media I/O, decoding and painting.
  function scan(frame) {
    let count = 0
    for (const row of subtitles) if (frame >= row.startFrame && frame < row.endFrame) count++
    for (const cue of audio) if (frame >= cue.from && frame < cue.from + cue.durationInFrames) count++
    const segment = previewSegments.find((s) => s.start <= frame && frame < s.end)
    return count + (segment?.start || 0) + cueGain(music, frame, windows)
  }
  function indexed(frame) {
    return captionsAt(frame).length + cuesAt(frame).length + (graph.cachedAt(frame)[0]?.start || 0) + gainAt(music, frame)
  }
  function time(fn) {
    for (const frame of probes) fn(frame)
    const start = performance.now()
    let sum = 0
    for (const frame of samples) sum += fn(frame)
    return { ms: +(performance.now() - start).toFixed(2), sum }
  }
  const old = time(scan)
  const current = time(indexed)
  assert.equal(current.sum, old.sum)
  console.log(JSON.stringify({ samples: samples.length, buildMs: +buildTime.toFixed(2), scanMs: old.ms, indexedMs: current.ms }))
}
