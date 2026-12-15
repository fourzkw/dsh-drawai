import { codeGraphic } from './code-scene.js'
import { validateLottie, lottieOverrides } from './lottie.js'
import { typographyOptions } from './type-layout.js'
import { CAMERA_FIELDS, LIGHT_FIELDS, MATERIAL_FIELDS } from './keyframes.js'
import { glbSummary, glbElements } from './glb.js'
import { validateWebScene, webSceneContents } from './web-scene.js'
import { applyTweenEdits } from './web-tweens.js'

export function graphicImages(graphic) {
  if (graphic?.preset === 'code') return graphic.program.assets
  if (graphic?.preset === 'html') return graphic.assets
}

// Built-in graphics are time-based assets stored as data in timeline.json.
// A source supplies defaults. A clip carries only its local overrides.
export const graphicPresets = Object.freeze({
  title: { label: '动态标题', title: '输入标题', subtitle: '在属性面板编辑文字' },
  lowerThird: { label: '信息条', title: '姓名 / 名称', subtitle: '补充说明' },
  counter: { label: '数字计数', title: '完成进度', subtitle: '' },
  bars: { label: '柱状图', title: '每月趋势', subtitle: '1 月,2 月,3 月,4 月,5 月,6 月' },
  orbit: { label: '环形动效', title: 'DrawAI', subtitle: '' },
  particles: { label: '粒子曲面', title: '', subtitle: '' },
  three: { label: 'Three.js 三维模型', title: '', subtitle: '' },
  lottie: { label: 'Lottie 动画', title: '', subtitle: '' },
  code: { label: 'JS 代码场景', title: '', subtitle: '' },
  html: { label: 'HTML 动画', title: '', subtitle: '' },
})
const base = { color: '#ffffff', accent: '#68e1ce', background: 'transparent', value: 96, suffix: '%', values: [32, 45, 39, 63, 69, 92] }
const fields = new Set(['title', 'subtitle', 'color', 'accent', 'background', 'value', 'suffix', 'values', 'form'])
const threeNumbers = { ...CAMERA_FIELDS, ...LIGHT_FIELDS, ...MATERIAL_FIELDS }
const threeFields = new Set(['model', 'surface', 'turns', 'tilt'])
const bounded = (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e9

export function animationElements(source) {
  if (source?.recipeId === 'graphic') {
    if (source.graphic?.preset === 'html') return webSceneContents(source.graphic.scene).elements
    if (source.graphic?.model === 'glb') return glbElements(source.graphic.glb)
  }
  return Array.isArray(source?.elements) ? source.elements : []
}

export const labelPlacements = Object.freeze({
  'bottom-left': '左下', 'bottom-right': '右下', 'top-left': '左上', 'top-right': '右上',
})

export function graphicOptions(input, overrides) {
  if (!input || typeof input.preset !== 'string' || !Object.hasOwn(graphicPresets, input.preset)) throw new Error('动态图形需要有效的 preset')
  if (input.preset === 'code') return codeGraphic(input, overrides)
  const preset = graphicPresets[input.preset]
  const defaults = { ...base, values: [...base.values], title: preset.title, subtitle: preset.subtitle }
  if (input.preset === 'particles') defaults.form = 'cycle'
  if (input.preset === 'three') {
    Object.assign(defaults, { model: 'knot', surface: 'satin', turns: 1, tilt: 22 })
    // Legacy snapshots and locked ranges hash these properties. New lens
    // controls are optional and get their defaults at evaluation time only.
    for (const field of ['zoom', 'centerX', 'centerY']) defaults[field] = CAMERA_FIELDS[field].initial
  }
  const glb = input.preset === 'three' && input.model === 'glb'
  const takes = glb && glbSummary(input.glb).animations
  if (glb) {
    Object.assign(defaults, { surface: 'original', turns: takes ? 0 : .5, tilt: 0, yaw: 0, roll: 0 })
    if (takes) Object.assign(defaults, { glbTake: 0, rate: 1, loop: false, reverse: false })
  }
  if (input.preset === 'lottie') {
    validateLottie(input.animation)
    Object.assign(defaults, { loop: true, reverse: false, tint: false, rate: 1 })
  }
  if (input.preset === 'html') {
    validateWebScene(input.scene)
    Object.assign(defaults, webSceneContents(input.scene).fields, { loop: false, reverse: false, rate: 1 })
  }
  for (const config of [input, overrides]) {
    if (config == null) continue
    if (typeof config !== 'object' || Array.isArray(config)) throw new Error('动态图形参数必须是对象')
    for (const [key, value] of Object.entries(config)) {
      if (key === 'preset' && config === input) continue
      if (glb) {
        if (key === 'glb' && config === input) continue
        if (key === 'morphWeights') {
          const morphs = glbSummary(input.glb).morphs || []
          if (!morphs.length || !value || typeof value !== 'object' || Array.isArray(value)) throw Error('模型没有可用的形变目标')
          for (const [id, weights] of Object.entries(value)) {
            const node = morphs.find((row) => row.id === id)
            if (!node || !Array.isArray(weights) || weights.length !== node.weights.length ||
                !weights.every((v) => v === null || Number.isFinite(v) && Math.abs(v) <= 32))
              throw Error('形变权重需要按节点逐项提供有限值或 null ' + id)
          }
          continue
        }
        if (takes && key === 'blend') {
          if (!Number.isFinite(value) || value < 0 || value > 100) throw Error('动作混合比例应在 0 到 100 之间')
          continue
        }
        if (takes && (key === 'glbTake' || key === 'blendTake')) {
          if (!Number.isInteger(value) || value < -1 || value >= takes.length) throw Error('GLB 动作编号超出范围')
          continue
        }
        if (key === 'model') {
          if (value !== 'glb') throw new Error('GLB 模型不能替换为内置模型')
          continue
        }
        if (key === 'surface' && value === 'original') continue
        if (key === 'yaw' || key === 'roll') {
          if (!bounded(value) || Math.abs(value) > 180) throw new Error('GLB 朝向应在 -180 到 180 度之间')
          continue
        }
      }
      if (input.preset === 'lottie' && key === 'layerEdits') {
        lottieOverrides(input.animation, value)
        continue
      }
      if (input.preset === 'html' && config === overrides && key === 'tweens') continue
      if (input.preset === 'html' && key === 'assets') {
        if (!defaults.assets || !value || typeof value !== 'object' || Array.isArray(value)) throw Error('HTML 图片需要已声明的名称和工程内来源 ID')
        for (const [slot, id] of Object.entries(value)) {
          if (!Object.hasOwn(defaults.assets, slot) || typeof id !== 'string' ||
              !/^[\p{L}\p{N}_.-]{1,160}$/u.test(id) || /^\.\.?$/.test(id))
            throw Error('HTML 图片未声明或来源 ID 无效 ' + slot)
          defaults.assets[slot] = id
        }
        continue
      }
      if (input.preset === 'html' && key === 'texts') {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('HTML 文字字段必须是对象')
        for (const [field, text] of Object.entries(value)) {
          if (!Object.hasOwn(defaults.texts || {}, field)) throw new Error('未登记 HTML 文字字段 ' + field)
          if (typeof text !== 'string' || text.length > 200) throw new Error('HTML 文字字段无效或过长 ' + field)
          defaults.texts[field] = text
        }
        continue
      }
      if (input.preset === 'lottie' || input.preset === 'html' || takes) {
        if (!takes && key === (input.preset === 'html' ? 'scene' : 'animation') && config === input) continue
        if (key === 'loop' || key === 'reverse' || (key === 'tint' && input.preset === 'lottie')) {
          if (typeof value !== 'boolean') throw new Error('动画开关需要布尔值')
          continue
        }
        if (key === 'rate') {
          if (!bounded(value) || value < .1 || value > 8) throw new Error('动画倍速应在 0.1 到 8 之间')
          continue
        }
      }
      if (input.preset === 'three' && Object.hasOwn(threeNumbers, key)) {
        const spec = threeNumbers[key]
        if (!bounded(value) || value < spec.min || value > spec.max) throw new Error(spec.label + '应在 ' + spec.min + ' 到 ' + spec.max + ' 之间')
        continue
      }
      if (input.preset === 'three' && threeFields.has(key)) {
        if (key === 'model' && !['cube', 'rings', 'knot', 'crystal'].includes(value)) throw new Error('三维模型类型无效')
        if (key === 'surface' && !['satin', 'metal', 'wire'].includes(value)) throw new Error('三维材质无效')
        if (key === 'turns' && (!bounded(value) || Math.abs(value) > 8)) throw new Error('旋转圈数应在 -8 到 8 之间')
        if (key === 'tilt' && (!bounded(value) || Math.abs(value) > 90)) throw new Error('俯仰角应在 -90 到 90 度之间')
        continue
      }
      if (key === 'typography' && ['title', 'lowerThird'].includes(input.preset)) {
        if (value !== null) typographyOptions(value)
        continue
      }
      if (key === 'placement' && input.preset === 'lowerThird') {
        if (typeof value !== 'string' || !Object.hasOwn(labelPlacements, value)) throw new Error('信息条位置无效')
        continue
      }
      if (key === 'fit' && ['title', 'lowerThird'].includes(input.preset) && typeof value === 'boolean') continue
      if (!fields.has(key)) throw new Error('未知动态图形参数 ' + key)
      if (['title', 'subtitle', 'suffix'].includes(key)) {
        if (typeof value !== 'string' || value.length > (key === 'suffix' ? 12 : 200)) throw new Error('动态图形文字无效或过长 ' + key)
      } else if (key === 'form') {
        if (input.preset !== 'particles' || !['cycle', 'sphere', 'wave', 'torus'].includes(value))
          throw new Error('粒子曲面只支持自动变形、球面、波浪或圆环')
      } else if (key === 'value') {
        if (!bounded(value)) throw new Error('计数值须为有限数字，绝对值不超过十亿')
      } else if (key === 'values') {
        if (!Array.isArray(value) || !value.length || value.length > 24 || !value.every((n) => bounded(n) && n >= 0))
          throw new Error('柱状图需要 1 到 24 个非负数字')
      } else if (!(key === 'background' && value === 'transparent') && (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))) {
        throw new Error('颜色必须使用六位十六进制 ' + key)
      }
    }
  }
  const result = { ...defaults, ...input, ...overrides, ...(defaults.texts && { texts: defaults.texts }) }
  if (defaults.assets) result.assets = defaults.assets
  if (Object.hasOwn(result, 'tweens')) {
    const motion = applyTweenEdits(input.scene.motion, result.tweens)
    result.scene = validateWebScene({ ...input.scene, motion })
    delete result.tweens
  }
  return result
}

export function createGraphic(timeline, { sourceId, name, durationFrames, graphic }) {
  if (!sourceId || timeline.shots.some((item) => item.id === sourceId)) throw new Error('动态图形需要唯一 sourceId')
  const options = graphicOptions(graphic)
  const data = options.animation
  const take = options.glb && glbSummary(options.glb).animations?.[options.glbTake]
  const seconds = take ? take.duration / options.rate : data ? (data.op - data.ip) / data.fr : options.scene?.duration
  const sourceDurationFrames = durationFrames ?? (seconds
    ? Math.max(2, Math.ceil(seconds * timeline.fps - (take ? seconds * timeline.fps * 6e-8 : 0))) : Math.round(3 * timeline.fps))
  if (!Number.isInteger(sourceDurationFrames) || sourceDurationFrames < 2) throw new Error('动态图形长度至少为两帧')
  const source = {
    id: sourceId, recipeId: 'graphic', file: '', sourceDurationFrames,
    name: name || graphicPresets[options.preset].label, graphic: options,
  }
  return { ...timeline, shots: [...timeline.shots, source] }
}
