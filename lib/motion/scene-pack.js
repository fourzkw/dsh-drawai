// Bind to a disposable render plan, never to the persistent timeline or
// history. The compiled module is shared by all instances of one source.
export function withScenePack(plan, pack) {
  if (!pack) return plan
  return { ...plan, shots: plan.shots.map((clip) => {
    if (clip.childPlan) return { ...clip, childPlan: withScenePack(clip.childPlan, pack) }
    if (clip.recipeId !== 'scene') return clip
    const file = clip.sceneFile || clip.file
    const sceneModule = Object.hasOwn(pack.modules, file) ? pack.modules[file] :
      { entry: file, error: '场景尚未就绪 ' + file, revision: 'pending' }
    const { sceneSource, ...rest } = clip
    return { ...rest, sceneModule }
  }) }
}

// Intervals use absolute project coordinates with an exclusive end. Keep
// timing, order, transitions and frozen endpoints, including nested clips.
export function pictureSlice(plan, spans) {
  if (!spans?.length) return plan
  const intersects = (start, end) => spans.some(([a,b]) => a < end && b > start)
  const transitions = (plan.transitions || []).filter((t) => intersects(t.startFrame, t.endFrame ?? t.startFrame + t.durationFrames))
  const partners = new Map()
  for (const t of transitions) for (const id of [t.fromClipId, t.toClipId]) {
    if (!partners.has(id)) partners.set(id, [])
    partners.get(id).push(t)
  }
  const shots = []
  for (const clip of plan.shots) {
    const start = clip.startFrame, end = start + clip.durationFrames
    if (!partners.has(clip.id) && !intersects(start, end)) continue
    if (!clip.childPlan) { shots.push(clip); continue }
    const local = []
    const source = (n) => (clip.inOffset || 0) + Math.max(0, Math.min(end - start - 1, n-start)) * (clip.speed || 1)
    for (const [a, b] of spans) {
      if (a >= end || b <= start) {
        if (!partners.get(clip.id)?.some((t) => a < (t.endFrame ?? t.startFrame + t.durationFrames) && b > t.startFrame)) continue
      }
      local.push([Math.floor(source(a)), Math.ceil(source(b-1)) + 1])
    }
    shots.push({ ...clip, childPlan: pictureSlice(clip.childPlan, local) })
  }
  return { ...plan, transitions, shots }
}
