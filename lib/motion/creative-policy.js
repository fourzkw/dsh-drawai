// Shared by the model tools, the editor and project creation. Capabilities are
// observations for one attempt. They never become a model ranking or user taste.
export const creativeModes = Object.freeze({
  auto: '自动选择', free: '自由创作', assisted: '组件辅助', stable: '稳定制作',
})
export const referenceModes = Object.freeze({ guide: '创意参考', strict: '沿用原风格检查' })

// Fidelity belongs to the work, independent of how much assistance to offer.
export const fidelityModes = Object.freeze({
  open: '自由发挥', style: '风格参考', match: '高度还原', replica: '严格复刻',
})
export const fidelityNotes = Object.freeze({
  open: '保留明确要求，构图、风格与实现可独立设计。',
  style: '提取参考中指定的色彩、元素或节奏，允许重组画面。',
  match: '按参考核对构图、材质、颜色角色、关键动作与切点，标出偏差和允许的调整。',
  replica: '优先沿用可编辑模板与原件，只改约定的替换槽。逐个对齐姿态与时序，未能复核的部分单列。',
})
export function resolvedFidelity(timeline, clipId) {
  const policy = creativePolicyOf(timeline)
  const local = clipId && policy.clips.find((v) => v.clipId === clipId)
  return local?.fidelity || policy.fidelity || (policy.brief?.references?.length || timeline.style?.slug ? 'style' : 'open')
}

export function newCreativePolicy() {
  return { version: 1, mode: 'auto', reference: 'guide', direction: '', avoid: '',
    clips: [], requirements: {}, locks: [] }
}

export function creativePolicyOf(timeline) {
  if (!timeline.creative) return { ...newCreativePolicy(), reference: 'strict' }
  const data = timeline.creative
  if (!(data.version === 1 || (data.version === 2 && data.brief?.version === 1 &&
        Array.isArray(data.brief.rules) && Array.isArray(data.brief.references))) ||
      (data.fidelity && !Object.hasOwn(fidelityModes, data.fidelity)) || !Object.hasOwn(creativeModes, data.mode) || !Object.hasOwn(referenceModes, data.reference) ||
      !Array.isArray(data.locks) || !Array.isArray(data.clips) || !data.requirements || typeof data.requirements !== 'object') {
    throw new Error('当前创作设置版本或格式不受支持，已保留原工程')
  }
  return data
}

const playbook = {
  free: ['先选最能验证构图和动作的短段，分镜、材质、节奏与实现方式自行设计。', '可组合原生图层、HTML、GLB 或自定义程序化场景，保留源码和可调参数。'],
  assisted: ['按需取用文字、遮罩、相机和动画组件，也可局部编写场景。', '先组合主要视觉关系，再用关键帧和曲线调整动作。'],
  stable: ['先列元素、原件与姿态，按指定关系布置可编辑层，检查遮挡、字体、光照与节奏。', '按题材选用代码、着色器、三维或现成组件。遇到排期或断行问题可试用 motion_edit assist。'],
}
export function recommendCreative(timeline, capabilities = {}, clipId = '') {
  const policy = creativePolicyOf(timeline)
  const target = policy.clips.find((v) => v.clipId === clipId)
  const preference = target?.mode || policy.mode
  const context = capabilities && typeof capabilities === 'object' ? capabilities : {}
  const failed = Math.max(0, Math.floor(Number(context.failedPilots) || 0))
  const reasons = []
  let mode = preference
  if (preference === 'auto') {
    if (failed >= 2 || context.tools === false || (context.vision === false && context.code === false) ||
      (context.budget === 'compact' && context.vision !== true && context.pilot !== 'passed')) {
      mode = 'stable'
      reasons.push(failed >= 2 ? '本镜头已连续两次试制未通过' : '当前可用工具、视觉反馈或试制预算有限')
    } else if (failed || context.pilot === 'failed' || context.code === false || context.budget === 'compact') {
      mode = 'assisted'
      reasons.push('优先局部修正，保留未受影响的镜头')
    } else if (context.pilot === 'passed' || (context.code === true && context.vision === true && context.tools !== false)) {
      mode = 'free'
      reasons.push(context.pilot === 'passed' ? '当前方向已有可用样片' : '可以编写场景并核对实际画面')
    } else {
      mode = 'assisted'
      reasons.push('尚未提供样片或能力信息，组件可按需使用')
    }
  } else reasons.push(target ? '使用指定的镜头偏好' : '使用工程偏好')
  if (mode === 'free' && (failed || context.code === false || context.pilot === 'failed')) {
    reasons.push('保持自由创作。先修复局部问题，替代实现作为候选等待选择')
  }
  const fidelity = resolvedFidelity(timeline, clipId)
  return { fidelity, fidelityLabel: fidelityModes[fidelity], preserve: fidelityNotes[fidelity],
    mode, preference, label: creativeModes[mode], reasons, steps: playbook[mode],
    direction: target?.direction || policy.direction, reference: policy.reference, changeAllowed: preference === 'auto' }
}

export function clipInterval(clip) {
  return { startFrame: clip.startFrame, endFrame: clip.startFrame + clip.durationFrames }
}

export function overlaps(a, b) {
  return a.startFrame < b.endFrame && b.startFrame < a.endFrame
}

export function audibleInterval(cue, total) {
  const startFrame = Math.round(Number(cue.from) || 0)
  return { startFrame, endFrame: Math.min(total, startFrame + (Number(cue.durationInFrames) || total)) }
}

// Opacity keys replace the clip default, including before the first and after
// the last key. Keep half-open positive spans so a stepped fade in a trimmed
// sequence does not count as an extra layer during its fully hidden part.
function visibleSpans(clip, origin, range) {
  const keys = (clip.keyframes || []).filter((v) => v.property === 'opacity').sort((a, b) => a.frame - b.frame)
  if (!keys.length) return (clip.opacity ?? 1) > 0 ? [range] : []
  const spans = []
  const add = (from, to) => {
    const startFrame = Math.max(origin + from, range.startFrame)
    const endFrame = Math.min(origin + to, range.endFrame)
    if (startFrame >= endFrame) return
    const last = spans.at(-1)
    if (last && last.endFrame === startFrame) last.endFrame = endFrame
    else spans.push({ startFrame, endFrame })
  }
  if (keys[0].value > 0) add(0, keys[0].frame)
  for (const [index, key] of keys.entries()) {
    const next = keys[index + 1]
    if (key.value > 0) add(key.frame, next?.frame ?? clip.durationFrames)
    else if (next?.value > 0 && key.easing !== 'step') add(key.frame + 1, next.frame)
  }
  return spans
}

// This bounds the whole stage, not the actual painted pixels. Leave animated
// positions, internal masks and occlusion for visual inspection.
function outsideStage(clip, { width, height }) {
  if (!clip.transform || clip.motionPath || clip.keyframes?.some((k) => k.property.startsWith('transform.'))) return false
  const { x = 0, y = 0, scale = 1, rotation = 0 } = clip.transform
  const angle = rotation * Math.PI / 180
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle))
  return Math.abs(x) * 2 >= width + scale * (width * c + height * s) ||
    Math.abs(y) * 2 >= height + scale * (height * c + width * s)
}

// Return only actually scheduled sources. A cropped-out child inside a nested
// sequence cannot satisfy a delivery requirement by sitting in the media bin.
export function scheduledVisuals(timeline) {
  const sources = new Map(timeline.shots.map((s) => [s.id, s]))
  const rows = []
  let seen = 0
  function visit(tracks, offset, span, parent, depth) {
    if (depth > 12) throw new Error('子序列嵌套过深')
    for (const track of tracks) {
      if (track.kind === 'audio') continue
      for (const clip of track.clips) {
        if (++seen > 100000) throw new Error('子序列展开数量过多')
        const source = sources.get(clip.shotId)
        if (!source || outsideStage(clip, timeline)) continue
        const origin = offset + clip.startFrame
        const range = { startFrame: Math.max(span.startFrame, origin), endFrame: Math.min(span.endFrame, origin + clip.durationFrames) }
        if (range.endFrame <= range.startFrame) continue
        const rootId = parent || clip.id
        for (const visible of visibleSpans(clip, origin, range)) {
          if (source.recipeId === 'sequence') visit(source.sequence.tracks, origin - clip.inOffset, visible, rootId, depth + 1)
          else rows.push({ clip, track, source, rootId, range: visible, origin })
        }
      }
    }
  }
  visit(timeline.tracks, 0, { startFrame: 0, endFrame: timeline.durationInFrames }, '', 0)
  return rows
}
