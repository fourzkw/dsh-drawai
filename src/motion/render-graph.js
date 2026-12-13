import { sourceFrameAt } from './timeline-time.js'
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
    frame: local, sourceFrame: sourceFrameAt(clip, clip.startFrame + local, { staticSource: clip.recipeId === 'image' }), projectFrame: clip.startFrame + local, transform,
    opacity: Math.max(0, Math.min(1, clipKeyframeValue(clip, 'opacity', local, number(clip.opacity, 1)))),
  }
}

export function transitionEffect(transition, incoming, progress) {
  if (transition.type !== 'wipe') return { opacity: incoming ? progress : 1 - progress, mixBlendMode: 'plus-lighter' }
  const visible = progress * 100 + '%'
  const remaining = (1 - progress) * 100 + '%'
  const slices = {
    left: [0, incoming ? remaining : 0, 0, incoming ? 0 : visible],
    right: [0, incoming ? 0 : visible, 0, incoming ? remaining : 0],
    up: [incoming ? remaining : 0, 0, incoming ? 0 : visible, 0],
    down: [incoming ? 0 : visible, 0, incoming ? remaining : 0, 0],
  }
  return { clipPath: 'inset(' + slices[transition.direction].join(' ') + ')' }
}

// Only the next workbench video gets an extra decoder. A transition can expose
// the incoming clip before its cut; at progress 0 it must still be hidden.
function previewVideoSchedule(plan) {
  const incoming = new Map((plan.transitions || []).map((row) =>
    [row.toClipId, row.easing === 'step' ? row.endFrame - 1 : row.startFrame + 1]))
  return plan.shots.filter((clip) => clip.preview === true && clip.recipeId === 'video')
    .map((clip) => ({ clip, first: incoming.get(clip.id) ?? clip.startFrame }))
    .sort((a, b) => a.first - b.first || Number(a.clip.trackRole === 'overlay') - Number(b.clip.trackRole === 'overlay'))
}


// Stable layer order is independent of start time. The max-end tree prunes
// completed intervals, including a long overlay spanning many short cuts.
function indexIntervals(rows) {
  const sorted = rows.slice().sort((a, b) => a.startFrame - b.startFrame)
  const tree = (lo, hi) => {
    if (lo >= hi) return null
    const mid = (lo + hi) >> 1
    const item = sorted[mid], left = tree(lo, mid), right = tree(mid + 1, hi)
    const end = item.startFrame + Math.max(1, item.durationFrames || 1)
    return { item, end, left, right, until: Math.max(end, left?.until || 0, right?.until || 0) }
  }
  const root = tree(0, sorted.length)
  return (frame) => {
    const found = []
    const visit = (node) => {
      if (!node || node.until <= frame) return
      visit(node.left)
      if (node.item.startFrame > frame) return
      if (node.end > frame) found.push(node.item)
      visit(node.right)
    }
    visit(root)
    return found
  }
}

export function buildRenderGraph(plan, preview = false) {
  return {
    plan,
    order: new Map(plan.shots.map((clip, i) => [clip, i])),
    clips: new Map(plan.shots.map((clip) => [clip.id, clip])),
    active: indexIntervals(plan.shots),
    transitions: indexIntervals(plan.transitions || []),
    upcoming: preview ? previewVideoSchedule(plan) : [],
  }
}

export function evaluateFrame(graph, frame) {
  const { upcoming, plan, clips, order } = graph
  let lo = 0, hi = upcoming.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (upcoming[mid].first <= frame) lo = mid + 1
    else hi = mid
  }
  const next = upcoming[lo]
  const prewarm = next && next.first - frame <= plan.fps ? next : null
  const [transition] = graph.transitions(frame)
  const from = transition && clips.get(transition.fromClipId)
  const to = transition && clips.get(transition.toClipId)
  const progress = from && to ? easeProgress((frame - transition.startFrame) / (transition.durationFrames - 1), transition.easing) : null
  const blending = progress > 0 && progress < 1
  const shared = blending && transition.type === 'shared_element'
  const active = new Set(graph.active(frame))
  if (from && to) { active.add(from); active.add(to) }
  if (prewarm) active.add(prewarm.clip)
  const layers = []
  for (const clip of [...active].sort((a, b) => order.get(a) - order.get(b))) {
    const incoming = clip === to
    const part = progress !== null && (incoming || clip === from)
    const prewarmFrame = prewarm?.clip === clip ? prewarm.first : null
    if (prewarmFrame === null && part && (incoming ? progress === 0 : progress === 1)) continue
    layers.push({
      clip, state: pictureAt(clip, prewarmFrame ?? frame), part, prewarmFrame,
      effect: part ? transitionEffect(transition, incoming, progress) : undefined,
      hiddenElements: part && shared ? transition.elements.map((pair) => incoming ? pair.toElementId : pair.fromElementId) : [],
    })
  }
  return { layers, transition, from, to, progress, blending, shared }
}
