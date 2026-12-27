// Strict mode retains the legacy engine checks. In guide mode the upstream
// renderer is context for the artist. Required outputs are checked separately.
import { creativePolicyOf } from './creative-policy.js'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { parse } from '@babel/parser'
import { checkFonts, fontEvidenceReader, sourceText } from './pixelqa.js'
import { builtinFontForPreview, fontFaces } from './fonts.js'
import { resolveTimelineStyles, styleFontFamilies } from './style-resolver.js'
import { clipRangeOf } from './timeline-time.js'
import { readTheme } from './theme.js'

export const ENGINE_LABEL = {
  three: 'three.js（WebGL）',
  webgl2: '原生 WebGL2',
  webgl: '原生 WebGL',
  canvas2d: 'Canvas 2D',
  dom: 'DOM / CSS',
}

export const ENGINE_GUIDANCE = {
  three: '在 <canvas> 里用 three 或 @remotion/three 真渲染：自建 WebGLRenderer、场景与相机，按 useCurrentFrame() 驱动 renderAt，后处理用 three/addons（UnrealBloomPass 等）。',
  webgl2: '起 canvas.getContext("webgl2")，把上游 GLSL（如 js/shaders.js）原样编译，按帧传 uniform；不要用 Canvas2D 渐变/模糊替代。',
  webgl: '起 canvas.getContext("webgl")，把上游 shader 原样编译，按帧传 uniform；不要用 Canvas2D 替代。',
  canvas2d: '起 canvas.getContext("2d") 逐帧重画（路径 / 贴图 / 像素读写），与上游同一套引擎；SVG `<path>` / DOM 拼贴不算逐帧绘制，也不支持沿路径变宽。',
  dom: '用真实 DOM/CSS 合成（如多层 backdrop-filter 景深），不要用画布贴图或纯色块替代。',
}

/** 只在渲染前硬拦这三类：它们是「一眼能假、一动就露」的重引擎。 */
export const GATED_ENGINES = new Set(['three', 'webgl2', 'webgl'])

/**
 * 软引擎：缺了不拒渲，但要喊一声。canvas2d 的活都能用 SVG `<path>` / DOM 拼出来，
 * 观感接近，代价是沿路径变宽做不出来、也不是「每帧重画」；这类替代不该悄悄通过。
 */
export const SOFT_ENGINES = new Set(['canvas2d'])

const SIGNALS = [
  ['three', /(?:from\s*|require\(\s*)['"]three(?:\/addons[^'"]*)?['"]|@remotion\/three/],
  ['webgl2', /getContext\(\s*['"]webgl2['"]|WebGL2RenderingContext/],
  ['webgl', /getContext\(\s*['"]webgl['"]/],
  ['canvas2d', /getContext\(\s*['"]2d['"]/],
  ['dom', /backdrop-filter|filter:\s*blur\(/],
]
const PRIORITY = SIGNALS.map(([engine]) => engine)
const TEXT_EXT = new Set(['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.css', '.html', '.glsl', '.vert', '.frag', '.wgsl'])
const SKIP_DIR = new Set(['.out', 'node_modules', '.git'])

/** 单个文件文本里出现的引擎（按优先级）。 */
export function enginesOfText(text) {
  return PRIORITY.filter((engine) => SIGNALS.find(([name]) => name === engine)[1].test(text))
}

/** 扫整个工程（不含 .out / node_modules），返回用到的引擎与证据文件。 */
export function scanProjectEngines(dir) {
  const files = new Map()
  const walk = (base, prefix) => {
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (SKIP_DIR.has(entry.name)) continue
      const rel = prefix ? prefix + '/' + entry.name : entry.name
      const full = join(base, entry.name)
      if (entry.isDirectory()) { walk(full, rel); continue }
      if (!TEXT_EXT.has(extname(entry.name).toLowerCase())) continue
      if (statSync(full).size > 512 * 1024) continue
      const found = enginesOfText(readFileSync(full, 'utf8'))
      for (const engine of found) {
        if (!files.has(engine)) files.set(engine, [])
        if (!files.get(engine).includes(rel)) files.get(engine).push(rel)
      }
    }
  }
  walk(dir, '')
  return { engines: PRIORITY.filter((engine) => files.has(engine)), files }
}

/** STYLE.md 里显式记录的偏离行（playbook 的「偏离：X 改为 Y，因为 Z」同一套写法）。 */
export function engineDeviation(dir) {
  return deviationLine(dir, /偏离：引擎/)
}

function deviationLine(dir, pattern, scope) {
  const file = join(dir, 'STYLE.md')
  if (!existsSync(file)) return null
  const line = readFileSync(file, 'utf8').split('\n').find((text) => pattern.test(text)
    && (scope ? text.includes('[' + scope + ']') : !/\[(?:scene|clip):[^\]]+\]/.test(text)))
  return line ? line.trim().replace(/^[-*\s]+/, '') : null
}

// 「有没有真的做」而不是「有没有写」：字体没注册、three 风格没有后处理链，
// 这两件事在源码里是有证据的，所以这里可以直接查，而不是再写一遍散文要求。
const POST_EVIDENCE = /SSAOPass|UnrealBloomPass|EffectComposer|@react-three\/postprocessing|BloomPass|GTAOPass|N8AO/
const ACCUM_EVIDENCE = /samples|shutter|jitter\(|halton\(|HalfFloatType/

/**
 * 渲染前的质量门禁：能拦的拦（字体），该喊的喊（后处理/累积缺席）。
 * 返回 {fonts, warnings}；字体缺失且没有偏离行 → 抛错。
 */
export function assertQualityEvidence(dir, style, options = {}) {
  const warnings = []
  const details = { warnings }
  const fonts = options.fontEvidence || checkFonts(dir)
  details.fonts = { families: fonts.families, missing: fonts.missing, files: fonts.fontFiles }
  if (fonts.missing.length && options.fonts !== false) {
    const deviation = deviationLine(dir, /偏离：字体/, options.scope)
    const preview = fonts.missing.slice(0, 6).map((item) => '  - ' + item.family + '（' + item.file + '）').join('\n')
    if (!deviation) {
      throw new Error('字体没注册，拒绝渲染：工程里声明了 ' + fonts.missing.length + ' 个字体，但没有对应的 @font-face / loadFont / 字体文件，\n'
        + '浏览器会悄悄退回系统字体，排版和字宽全变（这是最贵的降级，且不报错）。\n' + preview + '\n'
        + '修：把 OFL 字体放进 assets/ 并在场景里 loadFont()，或用 theme.ts 里已经注册的字体。\n'
        + '确实要用系统字体：在 STYLE.md 写一行「偏离：字体 …，因为 …」。')
    }
    warnings.push('字体未注册：' + fonts.missing.map((item) => item.family).join('、') + '；STYLE.md 已记录偏离：' + deviation.replace(/^偏离：/, ''))
  }
  const required = style && (Array.isArray(style.engines) && style.engines.length ? style.engines : [style.engine]).filter(Boolean)
  if (required && required.includes('three') && options.evidence !== false) {
    const text = options.sources ? options.sources.map((source) => source.text).join('\n') : sourceText(dir)
    if (!POST_EVIDENCE.test(text)) {
      const deviation = deviationLine(dir, /偏离：后处理/, options.scope)
      if (deviation) warnings.push('three 风格没有后处理链；STYLE.md 已记录偏离：' + deviation.replace(/^偏离：/, ''))
      else warnings.push('three 风格里没检测到后处理（EffectComposer / SSAOPass / UnrealBloomPass）：斜边与接触阴影只能靠几何自带的明暗，'
        + '上游的 SSAO 与 bloom 溢出会缺席。要么接上，要么在 STYLE.md 写「偏离：后处理 …」')
    }
    if (!ACCUM_EVIDENCE.test(text)) {
      warnings.push('场景里没读到 samples / shutter / jitter：等轴斜边在 1× 下必然有阶梯，先按 render.samples 做同帧累积（scene-kit/look.tsx 里已有 SSAA）')
    }
  }
  return details
}

/**
 * 渲染前调用。返回 {gated, required, detected, missing, deviation, warning}；
 * 重引擎缺失且没有偏离记录 → 直接抛错（不渲染）；软引擎（canvas2d）缺失 → 只带 warning。
 */
export function assertEngineFidelity(dir, style, options = {}) {
  const required = style && (Array.isArray(style.engines) && style.engines.length ? style.engines : [style.engine]).filter(Boolean)
  if (!required || !required.length) return { gated: false, required: [], detected: [], missing: [], deviation: null, warning: '' }
  const checked = required.filter((engine) => GATED_ENGINES.has(engine) || SOFT_ENGINES.has(engine))
  const heavy = checked.filter((engine) => GATED_ENGINES.has(engine))
  if (!checked.length) return { gated: false, required, detected: [], missing: [], deviation: null, warning: '' }
  const detected = options.sources ? [...new Set(options.sources.flatMap((source) => enginesOfText(source.text)))] : scanProjectEngines(dir).engines
  const missing = checked.filter((engine) => !detected.includes(engine))
  const label = (engine) => ENGINE_LABEL[engine] || engine
  if (!missing.length) return { gated: !options.advisory && heavy.length > 0, required, detected, missing, deviation: null, warning: '' }
  if (options.advisory) return { gated: false, required, detected, missing, deviation: null,
    warning: '未检测到参考风格使用的 ' + missing.map(label).join('、') + '，请按实际画面判断。' }
  const deviation = deviationLine(dir, /偏离：引擎/, options.scope)
  const warnings = []
  if (deviation) {
    warnings.push('这个风格上游用 ' + checked.map(label).join(' + ') + '，工程里没检测到 ' + missing.map(label).join(' + ')
      + '；STYLE.md 已记录偏离：' + deviation.replace(/^偏离：/, ''))
  } else {
    const heavyMissing = missing.filter((engine) => GATED_ENGINES.has(engine))
    if (heavyMissing.length) {
      const evidence = (style.engineFiles || []).slice(0, 5).map((path) => '  - ' + path).join('\n')
      throw new Error('引擎不符合风格要求，拒绝渲染：' + (style.name || style.slug || '') + '（' + (style.slug || '?') + '）上游用 '
        + heavy.map(label).join(' + ') + '，但工程源码里没检测到 ' + heavyMissing.map(label).join(' + ') + '。\n'
        + '不要用 CSS 3D / div 层叠 / Canvas2D 渐变「简化」重引擎 —— 那正是这个风格的判据。\n'
        + heavy.map((engine) => '- ' + label(engine) + '：' + ENGINE_GUIDANCE[engine]).join('\n') + '\n'
        + (evidence ? '上游实现（用 mg_style action:"source" 读正文）：\n' + evidence + '\n' : '')
        + '确实要换实现：先在 STYLE.md 写一行「偏离：引擎 ' + heavy[0] + ' 改为 …，因为 …」，再渲染（会带 warning 通过）。')
    }
    const softMissing = missing.filter((engine) => SOFT_ENGINES.has(engine))
    if (softMissing.length) {
      const evidence = (style.engineFiles || []).slice(0, 3).join('、')
      warnings.push('这个风格上游用 Canvas2D 逐帧重画' + (evidence ? '（' + evidence + '）' : '')
        + '，但工程源码里没检测到 canvas 2D 上下文：多半是拿 SVG `<path>` / DOM 拼贴替代了逐帧绘制。'
        + 'hold 段不会抖，但可变宽墨线与「每帧重画」的笔压会丢（这是这个风格的判据之一）。'
        + '改用 `<canvas>` + `getContext("2d")`，或在 STYLE.md 写一行「偏离：引擎 canvas2d 改为 …，因为 …」。')
    }
  }
  return { gated: heavy.length > 0, required, detected, missing, deviation, warning: warnings.join('；') }
}

const MODULE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.css']

function scopedSources(dir, entry) {
  const root = realpathSync(dir)
  const files = new Map()
  const visit = (stem) => {
    const choices = [stem, ...MODULE_EXTENSIONS.map((extension) => stem + extension),
      ...MODULE_EXTENSIONS.map((extension) => join(stem, 'index' + extension))]
    const candidate = choices.find((file) => existsSync(file) && statSync(file).isFile())
    if (!candidate) return
    const file = realpathSync(candidate)
    const rel = relative(root, file)
    if (isAbsolute(rel) || /^\.\.(?:[\\/]|$)/.test(rel) || files.has(file) || statSync(file).size > 512 * 1024) return
    const text = readFileSync(file, 'utf8')
    files.set(file, { file, text })
    if (!/\.[cm]?[jt]sx?$/i.test(file)) return
    let body
    try { body = parse(text, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'] }).program.body }
    catch { return } // The actual scene compiler reports syntax errors.
    for (const node of body) {
      if (node.importKind === 'type' || node.exportKind === 'type') continue
      const specifier = node.source?.value
      if (specifier?.startsWith('.')) visit(resolve(dirname(file), specifier))
    }
  }
  visit(resolve(root, entry))
  return [...files.values()]
}

/** Run the existing engine and quality checks against each effective scene source in mixed-style projects. */
export function inspectTimelineStyleQuality(dir, timeline) {
  const guide = creativePolicyOf(timeline).reference === 'guide'
  const styles = resolveTimelineStyles(timeline, readTheme(dir))
  const sources = new Map(timeline.shots.map((source) => [source.id, source]))
  const procedural = timeline.tracks.flatMap((track) => track.clips.map((clip) => ({
    track, clip, source: sources.get(clip.shotId), ...styles.clip(clip),
  }))).filter((row) => row.source?.recipeId === 'scene')
  const mixed = procedural.some((row) => row.styleScope !== 'project')
  const projectFonts = fontEvidenceReader(dir)
  const availableFamilies = new Set(fontFaces().filter((face) => builtinFontForPreview(face.file)).map((face) => face.family.toLowerCase()))
  const issues = []
  const scopes = []
  const byFile = new Map()
  const run = (style, options, location) => {
    const report = { engine: null, quality: null }
    const add = (severity, code, message) => issues.push({
      severity: guide ? 'warning' : severity, code,
      message: (location.label ? location.label + ' · ' : '') + message, detector: 'style',
      objectType: location.objectType, objectId: location.objectId, sceneId: location.sceneId, clipId: location.clipId,
      trackId: location.trackId, range: location.range,
      evidence: { styleSlug: style?.slug || '', file: location.file || '', scope: options.scope || 'project' },
      recommendation: guide ? '对照实际样片核对创作意图和文字表现，保留合适的实现。' : options.scope
        ? '检查该场景的实现或风格选择。需要偏离时在 STYLE.md 用 [' + options.scope + '] 标记。'
        : '检查 STYLE.md 的风格契约与字体配置。',
      confidence: !guide && severity === 'error' ? 1 : 0.85,
    })
    try {
      report.engine = guide && timeline.creative ? { gated: false, required: [], reference: style?.engines || (style?.engine ? [style.engine] : []),
        detected: [], missing: [], deviation: null, warning: '' } : assertEngineFidelity(dir, style, { ...options, advisory: guide })
      if (report.engine.warning) add('warning', 'style_engine_evidence', report.engine.warning)
    } catch (error) { add('error', 'style_engine_evidence', error.message) }
    try {
      report.quality = assertQualityEvidence(dir, style, {
        ...options, evidence: !guide, fonts: !guide, fontEvidence: projectFonts({ sources: options.sources,
          extraFamilies: procedural.length && !guide ? styleFontFamilies([style]) : [], availableFamilies }),
      })
      if (guide && report.quality.fonts?.missing?.length) report.quality.warnings.push(
        '未确认字体 ' + report.quality.fonts.missing.map((v) => v.family).join('、') + '，请查看样片的断行与字形。')
      for (const warning of report.quality.warnings) add('warning', 'style_quality_evidence', warning)
    } catch (error) { add('error', 'style_quality_evidence', error.message) }
    return report
  }
  const project = mixed ? { engine: null, quality: null }
    : run(styles.project, {}, { objectType: 'timeline' })
  if (mixed) {
    for (const { clip, track, source, resolvedStyle, styleScope } of procedural) {
      if (!byFile.has(source.file)) byFile.set(source.file, scopedSources(dir, source.file))
      const scope = styleScope === 'scene' ? 'scene:' + clip.sceneId : styleScope === 'clip' ? 'clip:' + clip.id : ''
      const label = (clip.sceneId ? '场景 ' + clip.sceneId + ' / ' : '') + '片段 ' + clip.id
      const location = {
        label, objectType: 'clip', objectId: clip.id, clipId: clip.id, sceneId: clip.sceneId,
        trackId: track.id, range: clipRangeOf(clip), file: source.file,
      }
      scopes.push({ clipId: clip.id, sceneId: clip.sceneId, styleSlug: resolvedStyle?.slug || '',
        ...run(resolvedStyle, { sources: byFile.get(source.file), scope }, location) })
    }
  }
  return { ...project, scopes, issues, warnings: issues.filter((issue) => issue.severity === 'warning').map((issue) => issue.message) }
}

export function assertTimelineStyleQuality(dir, timeline) {
  const report = inspectTimelineStyleQuality(dir, timeline)
  const errors = report.issues.filter((issue) => issue.severity === 'error')
  if (errors.length) throw new Error(errors.map((issue) => issue.message).join('\n\n'))
  return report
}
