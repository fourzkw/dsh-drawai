// Sources declare what they can supply. Offline engines publish a video
// with provenance, so opening a project never executes an external script.
const adapters = {
  video: { type: 'video', timed: true, bounded: true, realtime: true, preview: (s) => !s.generator?.transparent && s.previewVideo },
  image: { type: 'image', timed: false, bounded: false, realtime: true, preview: (s) => s.previewFile },
  graphic: { type: 'graphic', timed: true, bounded: false, realtime: true },
  scene: { type: 'scene', timed: true, bounded: false, realtime: false },
  sequence: { type: 'sequence', timed: true, bounded: true, realtime: false },
}

// These containers can carry variable-duration animation. A single-frame
// file still takes the fast path after its first decode. The static preview
// thumbnail cannot stand in for the animation during playback or a seek.
const imageSequence = { type: 'image', timed: true, bounded: false, realtime: true }
export function frameImage(clip) {
  return clip?.recipeId === 'image' && /\.(gif|webp|avif)$/i.test(clip.file)
}

export function sourceAdapter(clip) {
  if (frameImage(clip)) return imageSequence
  if (!Object.hasOwn(adapters, clip.recipeId)) throw new Error('不支持的画面来源 ' + clip.recipeId)
  return adapters[clip.recipeId]
}

// All dimensions and transforms stay in project pixels. Only the backing
// stores of the compositor and vector renderers change with quality.
export function pictureDensity(plan) {
  if (plan.rasterScale === 2) return 2
  return plan.previewQuality === 'low' ? .5 : 1
}

export function graphicEngine(graphic) {
  return ['three', 'lottie', 'html', 'code'].includes(graphic?.preset) ? graphic.preset : 'graphic'
}

export function structuredDrawing(clip) {
  return clip.recipeId === 'image' && /\.svg$/i.test(clip.file) && Array.isArray(clip.elements) && clip.elements.length > 0
}

export function mediaFile(clip) {
  const adapter = sourceAdapter(clip)
  return (clip.preview === true && adapter.preview?.(clip)) || clip.file
}

const allowed = {
  mask: ['none', 'circle', 'ellipse', 'rounded'],
  blendMode: ['normal', 'multiply', 'screen', 'overlay', 'lighten', 'darken', 'difference'],
  effect: ['none', 'grayscale', 'sepia', 'blur', 'contrast', 'saturate'],
}

// Percentages except for hue, which is in degrees. A sparse document keeps
// neutral values out of the saved clip so a reset is an exact round trip.
export const gradeControls = Object.freeze({
  brightness: { name: '亮度', min: 0, max: 200, neutral: 100, unit: '%' },
  contrast: { name: '对比度', min: 0, max: 200, neutral: 100, unit: '%' },
  saturation: { name: '饱和度', min: 0, max: 300, neutral: 100, unit: '%' },
  hue: { name: '色相', min: -180, max: 180, neutral: 0, unit: '°' },
})

function normalizeGrade(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('调色参数需要对象')
  const grade = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(gradeControls, key)) throw new Error('未知调色参数 ' + key)
    const { name, min, max, neutral } = gradeControls[key]
    if (!Number.isFinite(value) || value < min || value > max) throw new Error(name + '须在 ' + min + ' 到 ' + max + ' 之间')
    if (value !== neutral) grade[key] = value
  }
  return grade
}

export function normalizeAppearance(input) {
  if (input == null) return {}
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('画面属性需要对象')
  const result = {}
  for (const [k, v] of Object.entries(input)) {
    if (k === 'grade') {
      const grade = normalizeGrade(v)
      if (Object.keys(grade).length) result.grade = grade
      continue
    }
    if (k === 'crop') {
      if (!Array.isArray(v) || v.length !== 4 || v.some((n) => !Number.isFinite(n) || n < 0) ||
          v[0] + v[2] >= 100 || v[1] + v[3] >= 100) throw new Error('裁剪需按上右下左提供四个百分比，并保留可见区域')
      if (v.some(Boolean)) result.crop = [...v]
      continue
    }
    if (!Object.hasOwn(allowed, k) || !allowed[k].includes(v)) throw new Error('不支持的画面属性 ' + k)
    if (v !== allowed[k][0]) result[k] = v
  }
  return Object.keys(result).length ? { appearance: result } : {}
}

export function presentation(clip) {
  const { effect, mask, crop, grade, blendMode } = clip.appearance || {}
  const clipPath = { circle: 'circle(closest-side)', ellipse: 'ellipse(50% 50%)', rounded: 'inset(0 round 8%)' }[mask]
  const preset = { grayscale: 'grayscale(1)', sepia: 'sepia(1)', blur: 'blur(6px)', contrast: 'contrast(1.3)', saturate: 'saturate(1.6)' }[effect]
  const filter = !grade ? preset : [preset,
    grade.brightness != null && 'brightness(' + grade.brightness + '%)',
    grade.contrast != null && 'contrast(' + grade.contrast + '%)',
    grade.saturation != null && 'saturate(' + grade.saturation + '%)',
    grade.hue != null && 'hue-rotate(' + grade.hue + 'deg)',
  ].filter(Boolean).join(' ') || undefined
  const inset = crop && 'inset(' + crop.map((n) => n + '%').join(' ') + ')'
  return { clipPath, filter, inset, blendMode }
}
