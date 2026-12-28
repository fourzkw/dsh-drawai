import { builtinMotionStyles, resolveTimelineStyles } from './style-resolver.js'
import { creativePolicyOf, clipInterval, overlaps } from './creative-policy.js'
import { checkDimensions } from './creative-brief.js'

// Examples are selected by subject, never used as an allow-list of styles.
const examples = [
  [/人物志|人物传记|人物纪传|biography/i, {
    visual: '对照不同年龄的眉眼和侧影。保留角色特征，用发际、面部明暗和衣着交代时间变化。',
    elements: '把生平转折、地点和引文逐项对照 PROJECT.md 中的资料。复核姓名卡、字幕和地图标注是否遮挡人物动作。',
    assets: '比对本期人物参考和工程组件。标出档案、演绎与示意图，核对原始出处和素材使用范围。',
    motion: '先让视线引出下一镜，再跟随人物或路线移动。复看跨年龄切点、乐句落点和引文完整停留时间。',
    query: '路径',
  }],
  [/假如系列|what if/i, {
    visual: '给人物保留辨识特征，用生活场景的前后景和光线交代时间与地点。',
    elements: '对照 PROJECT.md 中观众和主角分别知道的内容。检查气泡归属、对白来由和设定变化。',
    assets: '从工程 components/ 读取可复用的人物与动作。选择符合本期故事的场景与声音。',
    motion: '先做发现变化和作出选择的关键动作。连看相邻镜头，复核视线、手部接触和反应停顿。',
    query: '人物',
  }],
  [/剪纸|拼贴|纸雕|collage|paper[ -]?cut/i, {
    visual: '从参考挑纸底、主印色、套印色，按原比例分配。放大复核纸纤维和套色错位，避免只换米黄色背景。',
    elements: '前景用带缺口的纸边遮住部分主体，背纸与剪影错开，阴影方向一致。保留辨认产品所需的细节。',
    assets: '比对前后两张透明纸边及纸纹的原件摘要，复核透明处，原件标识不要重绘。',
    motion: '先做遮挡、揭开、停住的三个姿态。试用每 3 帧一格的错位定格，在撕口峰值取帧，检查纸层先后。',
    query: '定格',
  }],
  [/杂志|极简排版|editorial|瑞士平面/i, {
    visual: '以成片安全边界划 12 栏试排，正文和大标题有明确级差。保留完整负空间，检查换行、字距和末行。',
    elements: '让照片与大字共享基线，允许局部穿插。复核裁切后主体和标点，下一镜换构图，避免重复标题卡。',
    assets: '使用指定图像和登记字体。对照原始宽高与裁切，避免拉伸图像。',
    motion: '先让图像进入，再错开文字的起点，末尾留出完整阅读时间。抽取最大遮挡和停留区间的首末帧。',
    query: '排版',
  }],
  [/三维|3d|产品片|产品广告|glb/i, {
    visual: '区分侧逆光、主光与环境反射。比较高光宽度和表面粗糙度，在焦点转移后核对材质纹理。',
    elements: '核对主体轮廓、标识、可动节点与遮挡关系。产品局部运动独立于相机。',
    assets: '确认 GLB 与贴图原件，标注可动节点。需要可编辑三维时，保留模型、相机与灯光的独立参数。',
    motion: '从建立视角推到功能特写，取前中后三个姿态。检查跨镜速度与焦点，保留局部动作和声音锚点。',
    query: '环绕',
  }],
]
const general = {
  visual: '从参考或文字中列出主色、强调色、字号层级与留白。给确定的色彩角色标出取样范围。',
  elements: '先确定主体、辅助元素、前后次序与禁用处理，抽查遮挡最多的时刻。',
  assets: '按来源 ID 核对原件、字体、裁切和可用范围。参考只供观察，另行确认可使用的素材。',
  motion: '标出起止、峰值、停顿和切点，复看切点两侧的速度、方向与声音。',
}
export function creativeGuidance(timeline, suggestion, clipId, report) {
  const policy = creativePolicyOf(timeline)
  const relevant = (r) => !clipId || !r.clipId || r.clipId === clipId
  const rules = (policy.brief?.rules || []).filter(relevant)
  const refs = (policy.brief?.references || []).filter(relevant)
  const scope = timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)
  const styles = resolveTimelineStyles(timeline)
  const style = (scope ? styles.clip(scope).resolvedStyle : styles.project) || {}
  const query = [suggestion.direction, ...refs.map((r) => r.use), style.name].filter(Boolean).join(' ')
  const sample = examples.find(([pattern]) => pattern.test(query))?.[1]
  const tasks = Object.entries(general).map(([dimension, base]) => {
    const items = rules.filter((r) => (r.dimension || checkDimensions[r.check]) === dimension)
    const trouble = report.results.filter((v) => v.dimension === dimension && relevant(v) && v.status === 'fail')
    const mode = suggestion.byDimension?.[dimension]?.mode || suggestion.mode
    return { dimension, mode, ids: items.map((r) => r.id), repair: trouble.map((r) => r.id),
      ...(mode !== 'free' && { guidance: mode === 'stable' && sample ? sample[dimension] : base }) }
  })
  const reference = {
    sources: refs.map((r) => r.sourceId), ...(style.slug && { slug: style.slug }),
    ...(suggestion.fidelity !== 'open' && { palette: style.palette, fonts: style.fonts,
      traits: style.signature?.slice(0, 6), rhythm: style.rhythm }),
    ...(suggestion.mode !== 'free' && {
      ...(builtinMotionStyles.some((s) => s.slug === style.slug && s.projectTemplate) ? { mg_style: { action: 'read', slug: style.slug },
        motion_project: { action: 'context' } } : style.slug ? { mg_style: { action: 'frames', slug: style.slug } } :
        query && { mg_style: { action: 'search', query: query.slice(0, 60) } }),
      ...(sample && { shotcraft_search: { query: sample.query, limit: 3 } }),
    }),
  }
  const total = timeline.durationInFrames
  const limit = Math.min(total, Math.max(1, Math.round(timeline.fps * 3)))
  const focus = report.results.find((v) => relevant(v) && v.status === 'fail' && v.frame != null)?.frame ??
    rules.find((r) => r.frame != null)?.frame ?? (scope ? scope.startFrame + Math.floor(scope.durationFrames / 2) :
      timeline.tracks.find((t) => t.role === 'main')?.clips[1]?.startFrame ?? Math.floor(limit / 2))
  const startFrame = Math.max(0, Math.min(total - limit, focus - Math.floor(limit / 2)))
  const range = { startFrame, endFrame: startFrame + limit }
  const frames = new Set([startFrame, range.endFrame - 1, startFrame + Math.floor(limit / 2)])
  const add = (f) => { if (f >= startFrame && f < range.endFrame && frames.size < 9) frames.add(f) }
  for (const r of rules) add(r.frame)
  for (const row of timeline.tracks) for (const c of row.clips) {
    if (!overlaps(clipInterval(c), range)) continue
    for (const f of [c.startFrame - 1, c.startFrame, c.startFrame + c.durationFrames - 1]) add(f)
    for (const key of [...(c.keyframes || []), ...Object.values(c.elementKeyframes || {}).flat()]) add(c.startFrame + key.frame)
  }
  return { reference, tasks, pilot: { ...range, frames: [...frames].filter((v) => v >= 0 && v < total).sort((a, b) => a - b) },
    ...(['match', 'replica'].includes(suggestion.fidelity) && !refs.length && !style.slug &&
      { missing: '未绑定参考，先列出已知依据和无法确认的部分，避免声称已精确还原。' }) }
}
