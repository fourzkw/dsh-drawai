// 工程模板：把"一条视频"落成磁盘上的小文件工程。
//
// 目录约定（作用域 = 一份 .drawai 画布文档的唯一剪辑工程）：
//   timeline.json      总谱：尺寸、帧率、时长、每段的起止帧与文件
//   scene-<n>.tsx      默认导出 React 组件
//   components/        本工程可复用的组件
//   assets/            旁白、配乐、截图（渲染时作为 public 目录）
//   BRIEF.md           写给模型的一次性规格摘要
//
// 这里不启动任何 LLM：模板只是文件，写代码的是主对话 agent。

import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { join, dirname } from 'node:path'
import { parse } from '@babel/parser'
import { prepareMotionProject } from '../motion-project.js'
import { DEFAULT_SPEC, readSpec, validateSpec } from './spec.js'
import { timelineFromCards } from './cards.js'
import { describeTrack, readTrack } from './audio.js'
import { readTheme, resolveTheme, writeTheme } from './theme.js'
import { ENGINE_GUIDANCE, ENGINE_LABEL } from './style-engine.js'
import { writeSceneKit } from './scene-kit.js'
import { writeDelivery } from './delivery.js'
import { writeBuiltinAssets } from './builtin-assets.js'
import { writeBundledFonts, hasBundledFonts, availableBundledFontFaces } from './fonts.js'
import { timelineRevision, compileTimeline, recipeOfSource } from './timeline.js'
import { writeStyleBlock } from './creative-notes.js'
import { prepareStyleGuide, writeProjectGuide } from './project-context.js'
import { commitTimeline } from './timeline-commit.js'
import { TIMELINE_FILE, readTimeline } from './timeline-store.js'
import { timelineStyleFontFamilies } from './style-resolver.js'

export { readTimeline, writeTimeline } from './timeline-store.js'

function sceneFile(index) {
  return 'scene-' + index + '.tsx'
}

function sceneStub(shot, spec, theme) {
  const lines = [
    "import React from 'react'",
    "import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion'",
    ...(theme ? ["import { PAPER, INK, SERIF } from './theme'"] : []),
    '',
    '// ' + shot.id + ': ' + shot.startFrame + '–' + (shot.startFrame + shot.durationFrames - 1) + ' 帧',
    '// 占位：换成这一镜真正的版面。颜色/字体从 theme.ts 取，不要手写十六进制。',
    '// 时长一律用 useVideoConfig()：旁白重排或改时间轴之后，收尾动作会自动跟着挪；',
    '// 写死一个 DUR 常量的话，镜头一变长，最后那段就是静止的（旁白接上就会踩到）。',
    '// anchors.<动作名> 是音乐绑定后的本镜局部帧，用作动效关键帧。',
    'export default function Scene({ anchors = {}, style }) {',
    '  const frame = useCurrentFrame()',
    '  const { durationInFrames } = useVideoConfig()',
    '  const opacity = interpolate(frame, [0, 12], [0, 1], { extrapolateRight: \'clamp\' })',
    '  const settle = interpolate(frame, [durationInFrames - 10, durationInFrames], [1, 0.97], { extrapolateLeft: \'clamp\' })',
    '  return (',
    '    <AbsoluteFill style={{ background: style?.palette?.page ?? ' + (theme ? 'PAPER' : "'#111'") + ', opacity: opacity * settle }}>',
    '      <AbsoluteFill style={{ alignItems: \'center\', justifyContent: \'center\' }}>',
    '        <div style={{ color: style?.palette?.text ?? ' + (theme ? 'INK' : "'#eee'") + ', fontSize: ' + (theme ? 40 : 64) + ', fontFamily: style?.fonts?.display ?? ' + (theme ? 'SERIF' : "'sans-serif'") + ' }}>' + shot.id + '</div>',
    '      </AbsoluteFill>',
    '    </AbsoluteFill>',
    '  )',
    '}',
    '',
  ]
  return lines.join('\n')
}

// 风格只把"片子需要记住的那点"写进时间轴：slug/名/版本 + 色板/字体/节奏/判据。
// brief 全文进 STYLE.md，不进 timeline.json —— 时间轴是给程序读的，不是给人读的。
function withStyle(timeline, style) {
  if (!style) return timeline
  return { ...timeline, theme: null, style: { slug: style.slug, name: style.name, commit: style.commit,
    palette: style.palette, fonts: style.fonts, rhythm: style.rhythm, signature: style.signature,
    engine: style.engine || null, engines: style.engines || [], engineNote: style.engineNote || '', engineFiles: style.engineFiles || [],
    motion: style.motion || null } }
}

/** 效果配方：概括风格动作，参考帧可选且只用于理解视觉语言。 */
function motionMarkdown(style) {
  const motion = style.motion
  if (!motion) return []
  const rows = [
    ['转场', motion.transitions === 'wipe' ? '色块擦除 field wipe' : '跟随节拍硬切',
      motion.transitions === 'wipe' ? '沿运动方向移动遮罩，柔化轮廓。' : '让切镜落在动作完成或声音重音处。'],
    ['接触', motion.impact ? '挤压、波纹和轻微震动' : '主体形变', '根据力度控制形变和回弹时间。'],
    ['相机', motion.camera ? '漂移、推近、甩镜' : '固定机位', '以主体位置和视线变化决定是否移动机位。'],
  ]
  if (motion.motionBlur) rows.push(['运动模糊', 'motionBlur samples ' + motion.motionBlur.samples + ' / shutter ' + motion.motionBlur.shutter,
    '快速运动时可增加采样，检查字幕是否清晰。'])
  if (motion.grain) rows.push(['颗粒', '逐像素颗粒' + (motion.grain.size ? ' ' + motion.grain.size + '²' : ''), '逐帧微调，保留细节。'])
  if (motion.secondary?.length) rows.push(['次要动作', motion.secondary.join(' / '), '选择与动作或场景有关的细节。'])
  if (motion.feather) rows.push(['边缘', 'FEATHER 软边', '可用距离场或遮罩控制边缘。'])
  return [
    '## 效果配方（按本片需要运用）', '',
    '| 项目 | 参考做法 | 制作建议 |', '| --- | --- | --- |',
    ...rows.map((row) => '| ' + row.join(' | ') + ' |'), '',
    '可选用 `mg_style {action:"frames", slug:"' + style.slug + '"}` 查看参考帧。未安装时可直接依据本指南制作。', '',
  ]
}

function styleMarkdown(style, reference = 'guide') {
  const palette = Object.entries(style.palette || {}).map(([role, hex]) => '| ' + role + ' | `' + hex + '` |')
  // 风格不一定都来自 mg-styles-15：23-ink-wash 来自 huashu-art-motion。署名要跟着出处走，别张冠李戴。
  const origin = style.origin && style.origin.source
    ? style.origin.source.replace(/^https?:\/\/(github\.com\/)?/, '') + '（' + (style.origin.license || '见仓库') + (style.origin.commit ? '，commit ' + String(style.origin.commit).slice(0, 8) : '') + '）'
    : 'mg-styles-15（MIT，commit ' + String(style.commit || '').slice(0, 8) + '）'
  if (reference === 'guide') {
    return [
      '# 创意参考 · ' + style.name, '', style.oneLiner || '', '',
      '参考来源为 ' + origin + '。按需选用以下特征，也可以设计原创镜头。以当前工程的创作设置和用户指定的交付内容为准。',
      '', '## 可借鉴的特点', '', ...(style.signature || []).map((line) => '- ' + line),
      '', '## 色板', '', '| 用途 | 颜色 |', '| --- | --- |', ...palette, '',
      '参考字体 ' + Object.values(style.fonts || {}).filter(Boolean).join('、'),
      '参考实现 ' + (style.engines || []).join('、'),
      '', '根据主题设计节奏，先验证动作与切点。允许在不同镜头组合不同实现。', '',
    ].join('\n')
  }
  return [
    '# 整片风格：' + style.name + '（' + style.slug + '）',
    '',
    style.oneLiner || '',
    '',
    '来源：' + origin + '。根据风格说明设计原创场景，参考资料只用于理解视觉语言。',
    '动效、转场、冲击、相机与质感可参照下面的「效果配方」；有偏离时记录原因。',
    '',
    '## 风格要点',
    '',
    ...(style.signature || []).map((line) => '- ' + line),
    '',
    ...(style.engines?.length ? [
      '## 引擎契约',
      '',
      '- 参考实现使用 ' + style.engines.map((engine) => '`' + (ENGINE_LABEL[engine] || engine) + '`').join(' + '),
      style.engineNote ? '- ' + style.engineNote : '',
      '',
      ...(style.engineFiles?.length ? ['上游证据：', ...style.engineFiles.slice(0, 6).map((path) => '  - `' + path + '`'), ''] : []),
      ...style.engines.map((engine) => '- ' + (ENGINE_LABEL[engine] || engine) + '：' + (ENGINE_GUIDANCE[engine] || '')),
      '',
      '严格模式下，导出整片前会检查引擎。指定的 Three.js 或 WebGL 缺失时会阻止整片导出，缺少 Canvas2D 时给出提示。'
        + '经确认调整实现时，可在本文件中写明原因，格式为「偏离：引擎 ' + style.engines[0] + ' 改为 …，因为 …」。',
      '',
    ] : []),
    ...motionMarkdown(style),
    '## 色板',
    '',
    '| 角色 | 值 |',
    '| --- | --- |',
    ...palette,
    '',
    style.colors?.length ? '片子里还会用到：' + style.colors.map((hex) => '`' + hex + '`').join(' / ') + '（这些不是 theme 常量，场景里直接写）。' : '',
    '',
    '## 字体',
    '',
    style.fonts ? '- display：`' + style.fonts.display + '`\n- text：`' + style.fonts.text + '`\n- mono：`' + style.fonts.mono + '`' : '-（这个风格没记字体栈，用 theme.ts 的默认值）',
    '',
    style.rhythm ? '## 节奏\n\n' + Object.entries(style.rhythm).map(([key, value]) => '- ' + key + '：' + value).join('\n') + '\n' : '',
    '## 移植说明',
    '',
    style.brief || '（这个风格还没有移植 brief）',
    '',
    '## 上游源码',
    '',
    ...(style.demos || []).map((path) => '- `' + path + '`'),
    '',
    '## 版权',
    '',
    '示例来源及许可见上方出处。项目素材沿用各自的使用约定。',
    '',
  ].filter((line, index, all) => !(line === '' && all[index - 1] === '')).join('\n')
}

export function withTimelineStyle(timeline, style) {
  if (style === null) {
    const { style: previous, ...rest } = timeline
    return { ...rest, theme: null }
  }
  if (!style || typeof style !== 'object') throw new Error('缺少整片风格')
  return withStyle(timeline, style)
}

/** 风格的时间线字段与施工文件分开写：前者进统一提交，后者作为同锁副作用落盘。 */
export function writeTimelineStyleFiles(dir, style, { updateTheme = true } = {}) {
  if (style === null) return writeStyleBlock(dir, 'style', '')
  if (!style || typeof style !== 'object') throw new Error('缺少整片风格')
  const reference = existsSync(join(dir, TIMELINE_FILE)) ? readTimeline(dir).creative?.reference : undefined
  writeProjectGuide(dir, style, () => styleMarkdown(style, reference))
  if (updateTheme && style.palette) {
    const theme = resolveTheme({ ...style.palette, name: style.name || style.slug || 'style' })
    if (theme) writeTheme(dir, theme, style.fonts ? {
      serif: style.fonts.display || style.fonts.text,
      sans: style.fonts.text || style.fonts.display,
      mono: style.fonts.mono,
    } : undefined)
  }
}

export function defaultTimeline(spec, segmentCount = 4) {
  const frames = spec.totalFrames
  const per = Math.round(frames / segmentCount)
  let cursor = 0
  const shots = []
  for (let index = 0; index < segmentCount; index += 1) {
    const durationFrames = index === segmentCount - 1 ? frames - cursor : per
    shots.push({ id: 'shot-' + (index + 1), file: sceneFile(index), startFrame: cursor, durationFrames })
    cursor += durationFrames
  }
  return { version: 1, width: spec.width, height: spec.height, fps: spec.fps, durationInFrames: frames, shots }
}

/**
 * 每行都写时长时，按表中帧数开段。其余情况按工程总帧数分配。
 */
export function timelineFromStoryboard(spec, rows) {
  const durations = rows.map((row) => Math.max(0, Math.round(Number(row.durationFrames) || 0)))
  const specified = durations.every((value) => value > 0)
  const total = durations.reduce((acc, value) => acc + value, 0)
  const count = Math.max(1, rows.length)
  // 表里每行都写了时长就照表走（表是真相源），没写才退回节点时长按行数均分。
  const frames = specified ? total : (Number(spec.totalFrames) || 0)
  const per = Math.round(frames / count)
  let cursor = 0
  const shots = []
  for (let index = 0; index < count; index += 1) {
    const durationFrames = specified ? durations[index] : (index === count - 1 ? frames - cursor : per)
    shots.push({ id: 'shot-' + (index + 1), file: sceneFile(index), startFrame: cursor, durationFrames })
    cursor += durationFrames
  }
  return { version: 1, width: spec.width, height: spec.height, fps: spec.fps, durationInFrames: frames, shots }
}

export async function createProject(dir, options = {}) {
  const spec = readSpec({ ...DEFAULT_SPEC, ...options.spec })
  const errors = validateSpec(spec)
  if (errors.length) throw new Error('视频规格不合法：' + errors.join('；'))
  mkdirSync(dir, { recursive: true })
  mkdirSync(join(dir, 'assets'), { recursive: true })
  mkdirSync(join(dir, 'components'), { recursive: true })
  writeBuiltinAssets(dir)
  writeBundledFonts(dir)
  // 场景层脚手架：确定性随机 / 生长曲线 / 画面质感。拷进工程而不是 import 插件包，
  // 因为 Remotion 的 bundle 只解析工程目录里的相对路径。只在文件缺失时写。
  writeSceneKit(dir)
  // 交付级派生脚本（dist/ 下的母版与平台版）：平台规则会变，所以放在工程里。
  writeDelivery(dir)
  // 整片风格（mg-styles）：一是带上它的色板/字体当主题，二是把施工说明书落成 STYLE.md。
  // 显式给的主题优先于风格自带色板 —— 用户说"就要这个色"时不该被风格覆盖。
  const style = options.style && typeof options.style === 'object' ? options.style : null
  if (style) prepareStyleGuide(dir, style.slug)
  const theme = options.theme ? resolveTheme(options.theme) : style?.palette ? resolveTheme({ ...style.palette, name: style.name }) : null
  const fonts = { ...(style?.fonts ? { serif: style.fonts.display || style.fonts.text, sans: style.fonts.text || style.fonts.display, mono: style.fonts.mono } : {}), ...(options.fonts || {}) }
  const runtimeFonts = Object.fromEntries([['display', options.fonts?.serif], ['text', options.fonts?.sans], ['mono', options.fonts?.mono]]
    .filter(([, value]) => typeof value === 'string' && value))
  const runtimeTheme = { ...(options.theme && theme), ...(Object.keys(runtimeFonts).length ? { fonts: runtimeFonts } : {}) }
  const themePatch = Object.keys(runtimeTheme).length ? { theme: runtimeTheme } : {}
  if (theme) {
    writeTheme(dir, theme, fonts)
    options.themeName = theme.name
  }
  const cards = Array.isArray(options.cards) ? options.cards : []
  const storyRows = Array.isArray(options.storyboard) ? options.storyboard : []
  const warnings = []
  // 旧工程沿用已排好的时间轴。新工程有镜头卡时按卡开段，否则按分镜表或默认段数排布。
  const planned = cards.length
    ? timelineFromCards(spec, cards, { fitFrames: Number(options.fitFrames) || 0 })
    : storyRows.length >= 2
      ? timelineFromStoryboard(spec, storyRows)
      : defaultTimeline(spec, Number(options.segments) || 4)
  let timeline = existsSync(join(dir, TIMELINE_FILE))
    ? readTimeline(dir)
    : (await commitTimeline(dir, { createIfMissing: true,
      timeline: { ...withStyle(planned, style), ...themePatch } })).timeline
  if (style && (!timeline.style?.slug || style.slug === timeline.style.slug))
    writeProjectGuide(dir, style, () => styleMarkdown(style, timeline.creative?.reference))
  if (storyRows.length > 0 && timeline.shots.length !== storyRows.length) {
    warnings.push('分镜表 ' + storyRows.length + ' 行，当前时间轴有 ' + timeline.shots.length + ' 个镜头。'
      + '已有镜头顺序保持不变，可在工作台按需增减片段。')
  }
  if (storyRows.length >= 2 && !cards.length && timeline.durationInFrames !== spec.totalFrames) {
    warnings.push('分镜表共 ' + timeline.durationInFrames + ' 帧，工程规格是 ' + spec.totalFrames + ' 帧：时间轴按表走（'
      + (timeline.durationInFrames / spec.fps).toFixed(2) + ' 秒）。要按工程规格，就把表里的帧区间改到 ' + spec.totalFrames + ' 帧')
  }
  // 老工程后来才挂上风格节点：把风格补进时间轴，不改已排好的分镜。
  if (style && !timeline.style?.slug) {
    const committed = await commitTimeline(dir, {
      baseRevision: timelineRevision(timeline),
      timeline: { ...withStyle(timeline, style), ...themePatch },
    })
    timeline = committed.timeline
  }
  for (const shot of timeline.shots) {
    const file = join(dir, shot.file)
    if (!existsSync(file)) writeFileSync(file, sceneStub(shot, spec, theme), 'utf8')
  }
  // 只有实际提供分镜内容时才生成分镜表。
  const storyboard = normalizeStoryboard(options.storyboard, timeline)
  if (storyboard.length) writeFileSync(join(dir, 'storyboard.md'), storyboardMarkdown(timeline, storyboard), 'utf8')
  writeFileSync(join(dir, 'BRIEF.md'), brief(timeline, options, storyboard), 'utf8')
  // 主题与场景已经写出后，再按其中实际引用的字体补齐项目资源。
  writeBundledFonts(dir, timelineStyleFontFamilies(timeline))
  return { dir, timeline, storyboard, theme: theme ? theme.name : null, files: listFiles(dir), warnings }
}

// 接受 [{card,intent,onScreen,copy}]，也接受 ["一句话"] 这种简写。
export function normalizeStoryboard(input, timeline) {
  if (!Array.isArray(input) || !input.length) return []
  return input.slice(0, timeline.shots.length).map((item, index) => {
    if (typeof item === 'string') return { shot: timeline.shots[index].id, intent: item.trim() }
    const pick = (key) => (item && typeof item[key] === 'string' ? item[key].trim() : '')
    return {
      shot: timeline.shots[index].id,
      card: pick('card') || timeline.shots[index].card || '',
      intent: pick('intent') || pick('beats') || pick('what'),
      onScreen: pick('onScreen') || pick('screen'),
      copy: pick('copy'),
    }
  }).filter((row) => row.intent || row.onScreen || row.copy)
}

// 分镜表只在提供实际分镜内容时保存。
function storyboardMarkdown(timeline, storyboard) {
  const lines = [
    '# 分镜表',
    '',
    '| 镜头 | 帧区间 | 镜头卡 | 这一镜要做什么 | 屏幕上出现 | 文案 |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const [index, shot] of timeline.shots.entries()) {
    const row = storyboard.find((item) => item.shot === shot.id) || {}
    lines.push('| ' + shot.id + ' | ' + shot.startFrame + '–' + (shot.startFrame + shot.durationFrames - 1) + ' | '
      + (row.card || shot.card || '—') + ' | ' + (row.intent || '—') + ' | ' + (row.onScreen || '—') + ' | ' + (row.copy || '—') + ' |')
  }
  return lines.join('\n') + '\n'
}

function brief(timeline, options, storyboard = []) {
  const lines = [
    '# 视频工程',
    '',
    '规格：' + timeline.width + '×' + timeline.height + ' / ' + timeline.fps + 'fps / ' + timeline.durationInFrames + ' 帧（' + (timeline.durationInFrames / timeline.fps).toFixed(2) + ' 秒）',
    '',
    '## 分镜',
    '',
    ...timeline.shots.map((shot) => '- ' + shot.id + '：第 ' + shot.startFrame + '–' + (shot.startFrame + shot.durationFrames - 1) + ' 帧，文件 ' + shot.file
      + (shot.card ? '（镜头卡 ' + shot.card + (shot.style && shot.style !== shot.card ? ' · ' + shot.style : '') + '）' : '')),
    '',
    ...(storyboard.length ? ['## 分镜表', '', ...storyboard.map((row) => '- ' + row.shot + '：' + [row.intent, row.onScreen && '画面 ' + row.onScreen, row.copy && '文案 ' + row.copy].filter(Boolean).join('；')), ''] : []),
    '## 音频',
    '',
    describeTrack(readTrack(timeline), timeline.fps),
    '',
    '## 编辑提示',
    '',
    '- 用工作台或 motion_edit 调整片段。shots 列出素材，tracks 中的 clips 决定画面顺序与时长。',
    '- 场景默认导出 React 组件。useCurrentFrame() 从本段起点计时。共享组件放在本工程的 components/，动画工具见 scene-kit/。',
    '- motion_assets list 查看工程素材，library 搜索内置素材，use 按返回的 ID 导入。声音用 motion_audio add 加入音轨。',
    '- 看画面可用工作台或 motion_preview。需要成片时用 motion_render，检查结果可用 motion_qa。',
    options.themeName ? '- 配色与字体见 theme.ts（' + options.themeName + '）。' : '',
    timeline.style ? '- 整片风格为 ' + timeline.style.name + '（' + timeline.style.slug + '），创作参考见 STYLE.md。' : '',
    '',
    options.prompt ? '## 描述\n\n' + String(options.prompt).slice(0, 4000) + '\n' : '',
    options.refs?.length ? '## 参考\n\n' + options.refs.map((ref) => '- ' + ref.role + '：' + (ref.assetId || ref.cardId || ref.id)).join('\n') + '\n' : '',
  ]
  return lines.filter((line, index, all) => !(line === '' && all[index - 1] === '')).join('\n')
}

export function listFiles(dir) {
  const out = []
  const walk = (base, prefix) => {
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (entry.name === '.out' || entry.name === 'node_modules') continue
      const rel = prefix ? prefix + '/' + entry.name : entry.name
      if (entry.isDirectory()) walk(join(base, entry.name), rel)
      else out.push(rel)
    }
  }
  walk(dir, '')
  return out.sort()
}

/** 将工程内已有的 TSX 注册为可上轨的素材。用同一来源 ID 更新源码时保留片段实例。 */
export async function registerSceneSource(dir, { file, name, sourceId, durationFrames, referenceIds, lockKey, baseRevision }) {
  if (typeof file !== 'string' || !/^scene-[\p{L}\p{N}_-]+\.tsx$/u.test(file)) {
    throw new Error('场景文件应为工程根目录中的 scene-<名称>.tsx')
  }
  if (durationFrames !== undefined && (!Number.isSafeInteger(durationFrames) || durationFrames < 1)) {
    throw new Error('durationFrames 必须是正整数帧数')
  }
  let registered
  const committed = await commitTimeline(dir, {
    lockKey,
    baseRevision,
    mutate(timeline) {
      const absolute = join(dir, file)
      if (!existsSync(absolute) || !lstatSync(absolute).isFile()) throw new Error('找不到场景文件：' + file)
      const info = lstatSync(absolute)
      if (info.nlink > 1 || info.size > 256 * 1024) throw new Error('场景文件为硬链接或超过 256 KiB')
      if (referenceIds !== undefined && (!Array.isArray(referenceIds) || referenceIds.length > 32 ||
          !referenceIds.every((id) => timeline.shots.some((s) => s.id === id && s.recipeId === 'image' &&
            /\.(?:png|jpe?g|webp)$/i.test(s.file))))) throw new Error('场景只能引用已登记的图片，最多 32 张')
      const bytes = readFileSync(absolute)
      const { program } = parse(bytes.toString('utf8'), { sourceType: 'module', plugins: ['typescript', 'jsx'] })
      const hasDefault = program.body.some((node) => node.type === 'ExportDefaultDeclaration'
        || node.specifiers?.some((specifier) => (specifier.exported?.name ?? specifier.exported?.value) === 'default'))
      if (!hasDefault) throw new Error('场景文件必须默认导出 React 组件：' + file)

      const byFile = timeline.shots.find((source) => recipeOfSource(source) === 'scene'
        && source.file.toLowerCase() === file.toLowerCase())
      const existing = sourceId ? timeline.shots.find((source) => source.id === sourceId) : byFile
      if (sourceId && (!existing || recipeOfSource(existing) !== 'scene')) throw new Error('找不到场景来源：' + sourceId)
      if (byFile && byFile.id !== existing?.id) throw new Error('场景文件已被另一个来源登记：' + file)
      const label = typeof name === 'string' && name.trim() ? name.trim() : existing?.name || file.slice(6, -4)
      registered = {
        ...existing,
        ...(referenceIds !== undefined && { referenceIds: [...new Set(referenceIds)] }),
        id: existing?.id || 'scene-source-' + randomUUID(),
        recipeId: 'scene',
        kind: 'scene',
        name: label,
        label,
        file,
        sourceDurationFrames: durationFrames ?? existing?.sourceDurationFrames ?? Math.round(timeline.fps * 5),
        sha256: createHash('sha256').update(bytes).digest('hex'),
      }
      return { ...timeline, shots: existing
        ? timeline.shots.map((source) => source.id === existing.id ? registered : source)
        : [...timeline.shots, registered] }
    },
  })
  return { ...committed, source: registered }
}

// 把磁盘上的工程读成 Remotion 需要的 composition：
// sceneSource 现读现取，所以 agent 改完文件后不用重新登记。
//
// shots 是**片段实例**（不是场景来源）：同一场景分割/重复使用会得到多个实例，
// 每个实例有自己的 id（clipId）、startFrame、durationFrames、inOffset、opacity。
// 场景组件按 sourceId 定位，prepareMotionProject 也按场景文件去重 import —— 重排不会导错文件。
export function buildComposition(dir, timeline = readTimeline(dir), { deferInputs = false } = {}) {
  const plan = compileTimeline(timeline, {
    legacyTheme: readTheme(dir), fontFaces: availableBundledFontFaces(dir),
    decorate(source, recipeId) {
      if (deferInputs) return {}
      const scene = recipeId === 'scene'
      const file = scene ? join(dir, source.file) : join(dir, 'assets', source.file)
      if (!existsSync(file)) throw new Error((scene ? '缺少场景文件：' : '缺少工程素材：') + source.file)
      return scene ? { sceneSource: readFileSync(file, 'utf8') } : {}
    },
  })
  return {
    ...plan,
    bundledFonts: hasBundledFonts(dir),
    sync: timeline.sync,
    revision: timelineRevision(timeline),
    // 渲染规格随 composition 走：worker 拿它设编码参数，场景通过 props.render 拿采样数与快门。
    // 这里只透传时间轴上的值，默认值与夹取由 render-settings.js 统一决定。
    ...(timeline.render ? { render: timeline.render } : {}),
    // 风格跟着工程走：design.json 里能查到这条片子按哪份配方做的、色板与节奏是什么。
    ...(timeline.style ? { production: { mgStyle: timeline.style } } : {}),
  }
}

// 让 Remotion 认这个工程：入口 index.jsx + shotcraft 别名。
export function registerProject(dir) {
  const timeline = readTimeline(dir)
  writeBundledFonts(dir, timelineStyleFontFamilies(timeline))
  const composition = buildComposition(dir, timeline)
  return prepareMotionProject(composition, dir, { preserveSources: true, refreshEntry: true })
}
