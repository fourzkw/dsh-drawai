import { sourceFrameAt } from './timeline-time.js'
import { frameImage } from './source-adapters.js'
import { indexIntervals } from './core/interval-index.js'
import { clipKeyframeValue, easeProgress } from './keyframes.js'

export function pictureAt(clip, frame) {
  const duration = Math.max(1, Number(clip.durationFrames) || 1)
  const local = Math.max(0, Math.min(duration - 1, frame - clip.startFrame))
  const raw = clip.transform || {}
  const number = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback
  const transform = {
    x: clipKeyframeValue(clip, 'transform.x', local, number(raw.x, 0)),
    y: clipKeyframeValue(clip, 'transform.y', local, number(raw.y, 0)),
    scale: Math.max(0.01, clipKeyframeValue(clip, 'transform.scale', local, number(raw.scale, 1))),
    rotation: clipKeyframeValue(clip, 'transform.rotation', local, number(raw.rotation, 0)),
    fit: ['contain', 'cover', 'fill'].includes(raw.fit) ? raw.fit : 'contain',
  }
  return {
    frame: local, sourceFrame: sourceFrameAt(clip, clip.startFrame + local,
      { subframe: true, staticSource: clip.recipeId === 'image' && !frameImage(clip) }),
    projectFrame: clip.startFrame + local, transform,
    opacity: Math.max(0, Math.min(1, clipKeyframeValue(clip, 'opacity', local, number(clip.opacity, 1)))),
  }
}

// Insets in project coordinates. Both render paths consume the same edge.
export function wipeInsets(direction, incoming, progress) {
  const visible = progress, remaining = 1 - progress
  const slices = {
    left: [0, incoming ? remaining : 0, 0, incoming ? 0 : visible],
    right: [0, incoming ? 0 : visible, 0, incoming ? remaining : 0],
    up: [incoming ? remaining : 0, 0, incoming ? 0 : visible, 0],
    down: [incoming ? 0 : visible, 0, incoming ? remaining : 0, 0],
  }
  return slices[direction]
}

export function transitionEffect(transition, incoming, progress) {
  if (transition.type !== 'wipe') return { opacity: incoming ? progress : 1 - progress, mixBlendMode: 'plus-lighter' }
  const insets = wipeInsets(transition.direction, incoming, progress)
  return { clipPath: 'inset(' + insets.map((v) => v ? v * 100 + '%' : 0).join(' ') + ')' }
}

// Paused previews warm one video. During playback allow one additional
// decoder for simultaneous cuts, plus a separate 3D snapshot.
// A transition can expose the incoming clip before its nominal cut.
function previewSchedule(plan) {
  const incoming = new Map((plan.transitions || []).map((row) =>
    [row.toClipId, row.easing === 'step' ? row.endFrame - 1 : row.startFrame + 1]))
  const upcoming = [], models = []
  for (const clip of plan.shots) {
    // The workbench attaches preview URLs to file sources. Native
    // graphic clips carry options only, with no preview flag.
    const schedule = clip.recipeId === 'video' && clip.preview === true ? upcoming :
      clip.recipeId === 'graphic' && clip.graphic?.preset === 'three' ? models : null
    schedule?.push({ clip, first: incoming.get(clip.id) ?? clip.startFrame })
  }
  const byTime = (a, b) => a.first - b.first || Number(a.clip.trackRole === 'overlay') - Number(b.clip.trackRole === 'overlay')
  upcoming.sort(byTime)
  for (let i = 1; i < upcoming.length; i++) {
    const previous = upcoming[i - 1]
    if (previous.first === upcoming[i].first) previous.companion = upcoming[i].clip
  }
  return { upcoming, models: models.sort(byTime) }
}

function pictureIntervals(rows) {
  return indexIntervals(rows, (row) => row.startFrame, (row, start) => start + Math.max(1, row.durationFrames || 1))
}

export function buildRenderGraph(plan, preview = false) {
  return {
    plan,
    order: new Map(plan.shots.map((clip, i) => [clip, i])),
    clips: new Map(plan.shots.map((clip) => [clip.id, clip])),
    active: pictureIntervals(plan.shots),
    transitions: pictureIntervals(plan.transitions),
    cachedAt: indexIntervals(plan.previewSegments, (row) => row.start, (row) => row.end),
    ...(preview ? previewSchedule(plan) : { upcoming: [], models: [] }),
  }
}

function nextWithin(upcoming, frame, ahead) {
  let lo = 0, hi = upcoming.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (upcoming[mid].first <= frame) lo = mid + 1
    else hi = mid
  }
  const next = upcoming[lo]
  return next && next.first - frame <= ahead ? next : null
}

export function evaluateFrame(graph, frame, playingPreview = false) {
  const { upcoming, plan, clips, order } = graph
  const prewarm = nextWithin(upcoming, frame, plan.fps)
  const model = playingPreview && nextWithin(graph.models, frame, plan.fps)
  const [transition] = graph.transitions(frame)
  const from = transition && clips.get(transition.fromClipId)
  const to = transition && clips.get(transition.toClipId)
  const progress = from && to ? Math.max(0, Math.min(1, easeProgress((frame - transition.startFrame) / (transition.durationFrames - 1), transition.easing))) : null
  const blending = progress > 0 && progress < 1
  const shared = blending && transition.type === 'shared_element'
  const active = new Set(graph.active(frame))
  if (from && to) { active.add(from); active.add(to) }
  // Both video tracks must have their first frame ready at the same
  // instant. Never spend this extra slot on another, later cut.
  let companion = null
  if (playingPreview && prewarm?.companion) {
    let videos = 0
    for (const clip of active) if (clip.recipeId === 'video') videos++
    if (videos <= 2) {
      companion = prewarm.companion
      active.add(companion)
    }
  }
  if (prewarm) active.add(prewarm.clip)
  if (model) active.add(model.clip)
  const layers = []
  for (const clip of [...active].sort((a, b) => order.get(a) - order.get(b))) {
    const incoming = clip === to
    const part = progress !== null && (incoming || clip === from)
    const prewarmFrame = (prewarm?.clip === clip || companion === clip) ? prewarm.first : model?.clip === clip ? model.first : null
    if (prewarmFrame === null && part && (incoming ? progress === 0 : progress === 1)) continue
    layers.push({
      clip, state: pictureAt(clip, prewarmFrame ?? frame), part, prewarmFrame,
      effect: part ? transitionEffect(transition, incoming, progress) : undefined,
      wipe: part && transition.type === 'wipe' ? wipeInsets(transition.direction, incoming, progress) : undefined,
      hiddenElements: part && shared ? transition.elements.map((pair) => incoming ? pair.toElementId : pair.fromElementId) : [],
    })
  }
  return { layers, transition, from, to, progress, blending, shared }
}
