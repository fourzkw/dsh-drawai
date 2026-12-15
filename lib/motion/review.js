import { compileTimeline } from './timeline-ops.js'
import { resolveExportBackend } from './render.js'
import { frameImage, graphicEngine, structuredDrawing } from './source-adapters.js'
import { pictureNeedsFonts } from './sequences.js'

// A single background can span many independent overlays. Collect concise
// review landmarks from intervals, never by iterating through every frame.
function sceneEvents(plan) {
  const clips = [], transitions = [], captions = [], poses = new Map()
  const engines = new Set()
  let nesting = 0
  function visit(scene, origin, left, right, scope) {
    nesting = Math.max(nesting, scope.length)
    function event(row, start, end, kind) {
      const a = Math.max(start + origin, left), b = Math.min(end + origin, right)
      if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) return null
      const frame = Math.floor(a + (b - a) * (kind === 'clip' ? .56 : .5))
      return { frame, kind, id: row.id, ...(scope.length && { path: scope }) }
    }
    for (const clip of scene.shots) {
      const start = clip.startFrame, end = start + clip.durationFrames
      const mark = event(clip, start, end, 'clip')
      if (!mark) continue
      const engine = clip.recipeId === 'graphic' ? graphicEngine(clip.graphic)
        : frameImage(clip) ? 'image-sequence'
        : structuredDrawing(clip) ? 'svg' : clip.recipeId === 'scene' ? 'remotion' : clip.recipeId
      engines.add(engine)
      if (clip.childPlan) {
        visit(clip.childPlan, origin + start - (clip.inOffset || 0),
          Math.max(left, origin + start), Math.min(right, origin + end), [...scope, clip.id])
      } else {
        clips.push({ ...mark, engine, role: clip.trackRole })
      }
      // Include a pose inside a shot, without treating out-points or
      // animation endpoints that are completely transparent as hero images.
      for (const keys of [clip.keyframes, ...Object.values(clip.elementKeyframes || {})]) {
        for (const key of keys || []) {
          if (key.frame <= 0 || key.frame >= clip.durationFrames - 1 || (key.property === 'opacity' && key.value === 0)) continue
          const at = start + key.frame
          const pose = event(clip, at, at + 1, 'keyframe')
          if (pose && !poses.has(pose.frame)) poses.set(pose.frame, pose)
        }
      }
    }
    for (const cut of scene.transitions || []) {
      const mark = event(cut, cut.startFrame, cut.startFrame + cut.durationFrames, 'transition')
      if (mark) transitions.push({ ...mark, type: cut.type })
    }
    for (const caption of scene.subtitles || []) {
      const mark = event(caption, caption.startFrame, caption.endFrame, 'caption')
      if (mark) captions.push(mark)
    }
  }
  visit(plan, 0, 0, plan.durationFrames, [])
  return { clips, transitions, captions, poses: [...poses.values()], engines: [...engines].sort(), nesting }
}

function selectFrames(plan, events, sampling) {
  const { clips, transitions, captions, poses, nesting } = events
  const main = plan.shots.filter((clip) => clip.trackRole === 'main')
  const simple = main.length && main.length <= 6 && main.length === plan.shots.length &&
    !nesting && !transitions.length && !captions.length && !poses.length
  if (sampling === 'main' || (sampling === 'auto' && simple)) {
    const frames = main.slice(0, 6).map((clip) => ({
      frame: clip.startFrame + Math.floor(clip.durationFrames * .6), kind: 'clip', id: clip.id,
    }))
    return frames.length ? frames : [{ frame: 0, kind: 'start' }]
  }
  const chosen = []
  const separation = Math.max(1, Math.round(plan.fps * .25))
  const distance = (frame) => chosen.reduce((d, mark) => Math.min(d, Math.abs(mark.frame - frame)), Infinity)
  function addSome(values, count, spacing = separation) {
    // Spread the samples over the entire edit. Avoid spending every slot on
    // different layers of a single title card or a single long transition.
    const candidates = values.slice().sort((a, b) => a.frame - b.frame)
    for (let i = 0; i < count && chosen.length < 9; i++) {
      let best, gap = -1
      for (const row of candidates) {
        const d = distance(row.frame)
        if (d >= spacing && d > gap) { best = row; gap = d }
      }
      if (!best) break
      chosen.push(best)
    }
  }
  const leads = main.length === 1 && clips.some((row) => row.role === 'overlay')
    ? clips.filter((row) => row.role !== 'main' || row.path) : clips
  addSome(leads, 6)
  addSome(transitions, 2, 1)
  addSome(captions, 1)
  addSome(clips, 9)
  addSome(transitions, 9, 1)
  addSome(poses, 3, Math.max(1, Math.round(plan.fps * .45)))
  addSome(captions, 3)
  if (!chosen.length) chosen.push({ frame: 0, kind: 'start' })
  return chosen.sort((a, b) => a.frame - b.frame)
}

export function previewSamples(timeline, sampling = 'auto') {
  if (!['main', 'timeline', 'auto'].includes(sampling)) throw new Error('无效的预览采样方式')
  const plan = compileTimeline(timeline)
  return selectFrames(plan, sceneEvents(plan), sampling)
}

// A read-only, structural check. Does not open a browser, execute project
// code, load media, download a runtime, or claim a codec is locally usable.
export function inspectComposition(timeline, runtimeReady, { isolatedScenes = false } = {}) {
  const plan = compileTimeline(timeline)
  const events = sceneEvents(plan)
  const choose = (operation) => {
    if (!plan.shots.length) return { backend: null, reason: '未找到可合成的画面' }
    const result = resolveExportBackend(timeline, { operation, isolatedScenes, composition: plan, backend: 'auto' })
    return { backend: result.backend, requiresRuntime: result.backend === 'remotion',
      ...(result.warning && { reason: result.warning }) }
  }
  return {
    width: plan.width, height: plan.height, fps: plan.fps, durationFrames: plan.durationFrames,
    strategy: 'auto', engines: events.engines.map((name) => isolatedScenes && name === 'remotion' ? 'tsx' : name), depth: events.nesting, visibleClipInstances: events.clips.length,
    transitions: events.transitions.length, captions: events.captions.length, cues: plan.audio?.length || 0,
    needsFonts: pictureNeedsFonts(plan), runtimeReady, preview: choose('still'), film: choose('full'),
    samples: plan.shots.length ? selectFrames(plan, events, 'auto') : [],
  }
}
