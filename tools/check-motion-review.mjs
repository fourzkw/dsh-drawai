import assert from 'node:assert/strict'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { inspectComposition, previewSamples } from '../src/motion/review.js'
import { resolveExportBackend } from '../src/motion/render.js'

const clip = (id, startFrame, durationFrames, shotId = 'bg', extra = {}) =>
  ({ id, startFrame, durationFrames, shotId, ...extra })
const main = (...clips) => ({ role: 'main', id: 'main', clips })
const track = (...clips) => ({ role: 'overlay', id: 'overlay', clips })
const base = {
  version: 2, width: 1280, height: 720, fps: 24, durationInFrames: 240,
  shots: [{ id: 'bg', recipeId: 'image', file: 'example.png', sourceDurationFrames: 240 }],
  tracks: [main(clip('back', 0, 240))],
}
const blank = normalizeTimeline({ ...base, tracks: [main()] })
assert.equal(inspectComposition(blank, false).preview.backend, null)
assert.deepEqual(inspectComposition(blank, false).samples, [])
assert.deepEqual(previewSamples(blank), [{ frame: 0, kind: 'start' }])
assert.deepEqual(previewSamples(normalizeTimeline(base)), [{ frame: 144, kind: 'clip', id: 'back' }])
assert.throws(() => previewSamples(normalizeTimeline(base), 'unknown'), /无效/)

const chapters = normalizeTimeline({
  ...base,
  tracks: [base.tracks[0], track(clip('opening', 0, 80), clip('middle', 80, 80), clip('end', 160, 80))],
  subtitles: [{ id: 'word', text: 'caption', startFrame: 12, endFrame: 24 }],
})
const marks = previewSamples(chapters)
assert.deepEqual(marks.filter((row) => row.role === 'overlay').map((row) => row.id), ['opening', 'middle', 'end'])
assert.equal(marks.find((row) => row.kind === 'caption').frame, 18)
assert.deepEqual(previewSamples(chapters, 'main'), [{ frame: 144, kind: 'clip', id: 'back' }])
const report = inspectComposition(chapters, false)
assert.equal(report.needsFonts, true)
assert.equal(report.visibleClipInstances, 4)
assert.equal(report.runtimeReady, false)
assert.equal(report.preview.backend, 'drawai')
assert.equal(report.film.requiresRuntime, false)
assert.deepEqual(report.samples, marks)
assert.ok(!JSON.stringify(report).includes('example.png'))
console.log('PASS automatic and legacy main-only samples, overlays, subtitles and compact inspection')

const long = normalizeTimeline({ ...base,
  tracks: [main(...Array.from({ length: 40 }, (_, i) => clip('segment-' + i, i * 6, 6)))] })
const frames = previewSamples(long).map((row) => row.frame)
assert.equal(frames.length, 9)
assert.deepEqual([...new Set(frames)].sort((a, b) => a - b), frames)
assert.equal(previewSamples(long, 'main').length, 6)
assert.ok(frames[0] < 6 && frames.at(-1) >= 234)
assert.deepEqual(previewSamples(long), previewSamples(long, 'timeline'))

const nested = normalizeTimeline({
  ...base,
  shots: [...base.shots, { id: 'child', recipeId: 'sequence', sourceDurationFrames: 240, file: '',
    sequence: { tracks: [main(clip('hidden', 0, 60), clip('in', 60, 60), clip('out', 120, 90), clip('trimmed', 210, 30))],
      transitions: [{ id: 'cut', type: 'crossfade', fromClipId: 'in', toClipId: 'out', durationFrames: 10 }] } }],
  tracks: [main(clip('group', 48, 96, 'child', { inOffset: 72 }))],
})
const child = inspectComposition(nested, false)
assert.equal(child.depth, 1)
assert.equal(child.transitions, 1)
assert.equal(child.visibleClipInstances, 2)
assert.equal(child.samples.find((s) => s.kind === 'transition').frame, 96)
assert.deepEqual(child.samples.map((s) => s.id), ['in', 'cut', 'out'])
assert.ok(child.samples.every((s) => s.path.join('/') === 'group' && s.frame >= 48 && s.frame < 144))
const posed = normalizeTimeline({ ...base,
  tracks: [main(clip('pose', 18, 162, 'bg', { keyframes: [
    { property: 'opacity', frame: 0, value: 0 },
    { property: 'opacity', frame: 24, value: 1 },
    { property: 'transform.scale', frame: 24, value: 1.2 },
    { property: 'opacity', frame: 150, value: 0 },
  ] }))] })
assert.deepEqual(previewSamples(posed).filter((s) => s.kind === 'keyframe').map((s) => s.frame), [42])
console.log('PASS bounded whole-film coverage, nested crop mapping, transitions and keyframe deduplication')

function withSource(recipeId, file) {
  return normalizeTimeline({ ...base, shots: [{ ...base.shots[0], recipeId, file }] })
}
const tsx = inspectComposition(withSource('scene', 'scene-0.tsx'), true)
assert.equal(tsx.preview.backend, 'remotion')
assert.equal(tsx.film.requiresRuntime, true)
assert.match(tsx.film.reason, /back.*scene/)
const mov = withSource('video', 'camera.mov')
assert.equal(inspectComposition(mov, false).film.backend, 'ffmpeg')
assert.equal(inspectComposition(mov, false).preview.backend, 'remotion')
assert.equal(resolveExportBackend(mov, { backend: 'auto', operation: 'full', frameRange: [12, 47] }).backend, 'remotion')
assert.equal(resolveExportBackend(mov, { backend: 'drawai', operation: 'full' }).backend, 'remotion')
assert.equal(resolveExportBackend(chapters).backend, 'remotion')
assert.equal(resolveExportBackend(chapters, { backend: 'auto', operation: 'still' }).backend, 'drawai')
console.log('PASS automatic backend resolution, explicit selection, full-only direct path, preserved compatibility default')
