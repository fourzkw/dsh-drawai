export const SCENE_PACK_BYTES = 8 * 1024 * 1024

// 仅供工作台。保留服务器返回的 revision，修回原文时也能收到下一次更新。
// 只复用同名场景上次可编译的代码。缺失文件、路径和依赖限制仍由隔离渲染器报告。
export function previewScenePack(previous, next) {
  const failed = Object.values(next.modules).filter((m) => m.syntax && previous?.modules[m.entry]?.body)
  if (!failed.length) return next
  const modules = { ...next.modules }
  for (const { entry } of failed) modules[entry] = previous.modules[entry]
  const encoder = new TextEncoder()
  let bytes = 0
  for (const mod of Object.values(modules)) {
    if (mod.body) bytes += encoder.encode(mod.body).length
    if (bytes > SCENE_PACK_BYTES) return next
  }
  const label = failed.length === 1 ? failed[0].entry : failed.length + ' 个场景'
  return { ...next, modules, previewIssue: label + ' 暂用上次画面 · ' + failed[0].error }
}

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
