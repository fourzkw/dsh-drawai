/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
import { parseFragment as parseHtmlFragment, serialize as serializeHtml } from 'parse5'
import postcss from 'postcss'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join as joinPath, basename as basenamePath } from 'node:path'
import { createDocumentCommands } from './document-commands.js'
import { motionNodeData, audioNodeData } from './motion-core.js'
import { frozenAudioFile } from './audio-media.js'
import { shotCardCatalog, mgStyleCatalog } from './motion-library.js'
import { resolveShotStyle, shotCardData } from './shotcard-core.js'
import { resolveMgStyle, mgStyleData } from './mgstyle-core.js'
import { decodeRaster } from './raster.js'
import { TRACE_DEFAULTS, resolveTraceOptions, summarizeTraceForAi } from './trace-image.js'
import {
  DEFAULT_MEDIA_FPS, DEFAULT_MEDIA_H, DEFAULT_MEDIA_W, MAX_FRAME_SVG_CHARS, allocateClipId,
  appendFrameSvgs, clipDirFor, ensureClipPack, findSourceFile, importSourceFile, listFrameEntries,
  listStillIndices, packSvgVideoZip, readFrameSvg, readManifest, readStillPng, sanitizeClipId,
  unpackSvgVideoZip, videoDataAttrs, videoMetaFromData, writeFrameSvg, writeManifest,
} from './media.js'
import {
  ARROW_KINDS, DASH_KINDS, DEFAULT_EDGE_STYLE, DEFAULT_FONT, DEFAULT_NODE_STYLE, DEFAULT_VIDEO_POSTER,
  NODE_SHAPES, NODE_SHAPE_STYLE, PALETTE, SIDES, SVG_IMAGE_VALUE_PREFIX_B64, arrowFromStyle,
  avoidFromStyle, routingModeOf, styleWithRoutingMode, colorNameFromStyle, dashFromStyle,
  edgeStyleValueFromStyle, formatStyle, imageValueFromStyle, isRasterDataUri, isSvgDataUri,
  isSvgMarkup, jettyFromStyle, nodeShapeFromStyle, parseStyle, sideFromStyle, styleWithArrow,
  styleWithAvoid, styleWithColorName, styleWithDash, styleWithJetty, styleWithLineKind,
  styleWithNodeShape, styleWithSide, styleWithSvgMarkup, styleWithTextColorName, styleWithoutSvgMarkup,
  svgMarkupFromStyle, textColorNameFromStyle, stylePatch, styleGet,
} from './style-kernel.js'
import { numberOr, DEFAULT_W, DEFAULT_H } from './diagram-layout.js'
import { messageOf } from './host-http.js'

/** `order` 的四种去向（与画布右键的顺序菜单同一套：后面的在上面）。 */
const ORDER_MODES = ['front', 'back', 'up', 'down']
/** `duplicate` 的默认位移：两格 —— 与画布上 Ctrl+V 同一套（不然复制出来的正好压在原图上）。 */
const DUPLICATE_OFFSET = 20

/**
 * 工具语言 vs 文档语言 —— 这是本次改造最容易被误读的一条界线。
 *
 * **文档里存的是 drawio 的 style 键**（`dashed=1`、`dashPattern=8 8`、`edgeStyle=orthogonalEdgeStyle`、
 * `jettySize=auto`、`libavoidRouting=1`、`exitX/exitY/entryX/entryY`、`endArrow/startArrow`、
 * `fillColor/strokeColor`、`shape=`/`rounded=`/`arcSize=`…），默认值一律省略，
 * 认不出的键原样保留（开放集合）。这一切由 ../src/style-kernel.js 负责，宿主与客户端共用。
 *
 * **下面这几个枚举只是工具语言**（给模型用的糖）：AI 说"改成虚线""双向箭头""黄色"
 * 不该被迫拼 style 串。它们**绝不落盘**——由本文件翻译成上面的键。
 * drawio 自己也是这个分工：面板上给的是名字，文档里只有 fillColor/strokeColor。
 *
 * 旧的立场（"存语义、渲染参数属于客户端"）已按需求废弃：现在渲染参数就是文档的一部分，
 * 换主题/调间距会改文档 —— 与 drawio 一致。
 */
const DASHES = DASH_KINDS
const ARROWS = ARROW_KINDS

/** 容忍模型的口语说法：只为降低"op 被拒"的概率，落盘前一律归一成上面那几个枚举值。 */
function normalizeDash(value) {
  const v = String(value).toLowerCase().trim()
  if (v === 'solid' || v === 'line' || v === 'normal' || v === '实线') return 'solid'
  if (v === 'dashed' || v === 'dash' || v === '虚线') return 'dashed'
  if (v === 'dotted' || v === 'dot' || v === '点线' || v === '点状') return 'dotted'
  return null
}

function normalizeArrow(value) {
  const v = String(value).toLowerCase().trim()
  if (v === 'end' || v === 'forward' || v === 'target' || v === '单向') return 'end'
  if (v === 'both' || v === 'bidirectional' || v === '双向' || v === 'double') return 'both'
  if (v === 'none' || v === 'false' || v === '无') return 'none'
  if (v === 'start' || v === 'backward' || v === 'source' || v === '反向') return 'start'
  return null
}

/**
 * 线型四选一：直线 / 直角折线 / 圆角折线 / 曲线。
 *
 * 模型可能说 "elbow"/"orthogonal"/"折线"（= 直角折线）或 "rounded"/"圆角"/"圆角折线"
 * （= 只在折点处倒角），都归一到内核的 `styleWithLineKind` 认得的那四个值上。
 */
function normalizeLineKind(value, where) {
  const v = String(value).toLowerCase().trim()
  if (v === 'straight' || v === 'line' || v === 'direct' || v === '直线') return 'straight'
  if (v === 'sharp' || v === 'orthogonal' || v === 'elbow' || v === '折线' || v === '正交' || v === '直角折线') return 'sharp'
  if (v === 'rounded' || v === 'round' || v === '圆角' || v === '圆角折线') return 'rounded'
  if (v === 'curved' || v === 'curve' || v === 'arc' || v === '曲线' || v === '弧线') return 'curved'
  throw new Error(where + ': unknown line "' + value + '"; use straight, sharp, rounded, curved')
}

function has(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key)
}

/** 单字符显示宽度：CJK / 全角按一倍字宽，其余按 0.55 倍（近似 Helvetica）。 */
function charWidth(ch, size) {
  const code = ch.codePointAt(0)
  const wide =
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  return wide ? size : size * 0.55
}

/**
 * 按标签估算节点宽度并夹在 [130, 300]，避免模型手算尺寸。
 *
 * 结果**向上取整到整格（10px）**：与画布的移动/缩放单位一致。宽度不是整格时，
 * 节点中心会落在半像素上，连线就会多出"差一像素"的台阶。
 */
function estimateWidth(label) {
  const chars = Array.from(String(label))
  let w = 34
  for (let i = 0; i < chars.length; i += 1) w += charWidth(chars[i], 12)
  if (w < 130) return 130
  if (w > 300) return 300
  return Math.ceil(w / 10) * 10
}

/** 读一个"绝对点"参数（addEdge 的自由端点）。缺省 null；给了但形状不对直接报错。 */
function edgePointFromOp(value, where) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(where + ' must be {x, y}')
  const x = Number(value.x)
  const y = Number(value.y)
  if (Number.isFinite(x) === false || Number.isFinite(y) === false) throw new Error(where + ' needs finite x and y')
  return { x: x, y: y }
}

/** 精确折点严格校验；不做取整、吸附或静默过滤。 */
function edgeWaypointsFromOp(value, where) {
  if (!Array.isArray(value) || value.length > 1000) throw new Error(where + ' points must be an array of at most 1000 {x, y} points')
  return value.map((point, index) => {
    if (!point || typeof point.x !== 'number' || typeof point.y !== 'number' ||
      !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error(where + ' points[' + index + '] needs finite numeric x and y')
    return { x: point.x, y: point.y }
  })
}

function setExplicitWaypoints(edge, value, where) {
  edge.points = edgeWaypointsFromOp(value, where)
  edge.style = stylePatch(styleWithRoutingMode(edge.style || DEFAULT_EDGE_STYLE, 'manual'), { drawaiRouteStatus: null })
}

/** 扫描 `<prefix><n>` 形式的 id，返回 max+1。 */
function nextId(list, prefix) {
  let max = 0
  const re = new RegExp('^' + prefix + '(\\d+)$')
  for (let i = 0; i < list.length; i += 1) {
    const m = re.exec(String(list[i].id))
    if (m !== null) {
      const n = parseInt(m[1], 10)
      if (n > max) max = n
    }
  }
  return prefix + (max + 1)
}

/** 调色板名清单（错误文案用）。 */
function paletteNames() {
  const names = []
  for (let i = 0; i < PALETTE.length; i += 1) names.push(PALETTE[i].name)
  return names
}

/** 工具语言的 `keys`：值给 null 表示**删键**（回到 drawio 缺省）。 */
function styleKeysFromOp(keys, where) {
  if (keys === null || typeof keys !== 'object' || Array.isArray(keys)) {
    throw new Error(where + ': "keys" must be an object like { fillColor: "#fff2cc", dashed: null }')
  }
  return keys
}

/**
 * 节点/边的 `style` 这个糖：既收调色板名（'yellow'），也收**一段 drawio style 串**
 * （`fillColor=#fff2cc;strokeColor=#d6b656`）。判据是"有没有 '=' 或 ';'"，
 * 两者都不像就报错 —— 绝不把垃圾写进文档。
 */
function styleValueFromOp(style, value, where) {
  if (value.indexOf('=') >= 0 || value.indexOf(';') >= 0) {
    return formatStyle(Object.assign(parseStyle(style), parseStyle(value)))
  }
  const named = styleWithColorName(style, value)
  if (named === style && colorNameFromStyle(style) !== value) {
    throw new Error(
      where + ': unknown style "' + value + '"; use a palette name (' + paletteNames().join(', ') +
        ') or a drawio style string like "fillColor=#fff2cc;strokeColor=#d6b656"',
    )
  }
  return named
}

/** 边上的 `style` 糖：调色板名 → `strokeColor`（drawio 里连线的颜色就是 strokeColor）。 */
function edgeStyleValueFromOp(style, value, where) {
  if (value.indexOf('=') >= 0 || value.indexOf(';') >= 0) {
    return formatStyle(Object.assign(parseStyle(style), parseStyle(value)))
  }
  for (let i = 0; i < PALETTE.length; i += 1) {
    if (PALETTE[i].name !== value) continue
    return stylePatch(style, { strokeColor: value === 'plain' ? null : PALETTE[i].stroke })
  }
  throw new Error(
    where + ': unknown style "' + value + '"; use a palette name (' + paletteNames().join(', ') +
      ') or a drawio style string like "dashed=1;dashPattern=8 8"',
  )
}

/** 进出侧：'n'/'e'/'s'/'w'（也容忍 north/east/… 与中文），空值 = 清掉约束。 */
function normalizeSide(value, where) {
  if (value === null || value === undefined || value === '') return null
  const v = String(value).toLowerCase().trim()
  if (v === 'n' || v === 'north' || v === 'top' || v === '上') return 'n'
  if (v === 'e' || v === 'east' || v === 'right' || v === '右') return 'e'
  if (v === 's' || v === 'south' || v === 'bottom' || v === '下') return 's'
  if (v === 'w' || v === 'west' || v === 'left' || v === '左') return 'w'
  throw new Error(where + ': unknown side "' + value + '"; use ' + SIDES.join(', '))
}

/**
 * `fontColor` 糖 → drawio 的 `fontColor` 键值。
 *
 * 三种写法都收（与画布上"文字换色"那一套对齐）：
 *   · 调色板名（plain/blue/red…）→ 取**文字色**那一支（`styleWithTextColorName`，与独立文字的
 *     配色落点是同一个值，否则同一个名字在菜单里和 AI 手里会是两种颜色）；
 *   · 任何别的非空字符串（`#b85450`、`rgb(...)`、CSS 名）→ 原样写（drawio 也是原样存）；
 *   · `null` / 空串 → 删键回缺省（drawio 缺省是黑字）。
 */
function fontColorValue(raw, where) {
  if (raw === null || raw === undefined) return null
  const text = String(raw).trim()
  if (text.length === 0) return null
  const names = paletteNames()
  if (names.indexOf(text) >= 0) {
    const probe = styleWithTextColorName(DEFAULT_NODE_STYLE, text)
    const hex = styleGet(probe, 'fontColor', null)
    // 'plain' 就是"回缺省字色" = 删键。
    return hex === null ? null : hex
  }
  if (where !== undefined && /^[a-z]+$/i.test(text)) {
    // 纯字母但不在调色板里：多半是把颜色名写错了（'gren'）。报错比静默写一个 drawio 不认的字面值好。
    throw new Error(where + ': unknown font color "' + text + '"; use a palette name (' + names.join(', ') + ') or a hex value like #b85450')
  }
  return text
}

/**
 * 派生给模型看的**字色**：命中调色板就给名字（AI 好读），认不出的十六进制给原值。
 * 缺省黑字（没写键、或写的就是缺省）返回 undefined —— 与派生 color 的规矩一致（缺省不报）。
 */
export function fontColorFieldOf(style) {
  const name = textColorNameFromStyle(style)
  if (name !== null && name !== 'plain') return name
  const raw = styleGet(style, 'fontColor', null)
  if (raw !== null && raw !== DEFAULT_FONT) return raw
  return undefined
}

/**
 * SVG 节点的缺省尺寸：**正方形**。
 *
 * 为什么不用 estimateWidth：那个是按标签文字估的，而 svg 节点的内容是图不是字
 * （标签通常是空的），照文字估出来会是 130×60 这种横长条，任何图标放进去都被压扁。
 */
const DEFAULT_SVG_W = 80
const DEFAULT_SVG_H = 80
const DEFAULT_VIDEO_W = DEFAULT_MEDIA_W
const DEFAULT_VIDEO_H = DEFAULT_MEDIA_H

/** 只碰旁路媒体、不改 .drawio 的 ops（单独出现时不写盘、不重排）。 */
export const MEDIA_SIDE_OPS = {
  listFrames: true,
  getFrame: true,
  setFrame: true,
  appendFrames: true,
  extractFrames: true,
  traceFrame: true,
  exportSvgVideo: true,
  exportMediaSource: true,
}

function resolveVideoNode(doc, id, where) {
  for (let i = 0; i < doc.nodes.length; i += 1) {
    if (String(doc.nodes[i].id) !== String(id)) continue
    const meta = videoMetaFromData(doc.nodes[i].data)
    if (meta === null || meta.clip === null) {
      throw new Error(where + ': node "' + id + '" is not a video node (missing drawaiMedia/mediaClip)')
    }
    return { node: doc.nodes[i], meta: meta, index: i }
  }
  throw new Error(where + ': unknown node "' + id + '"')
}

/**
 * 一段内嵌 SVG 标记的长度上限。超了直接拒：一个单元格几十万字符会把文件和上下文一起撑爆。
 *
 * 为什么是 250000：**这是整图矢量化精细度的直接瓶颈**。实测一张 1024×1536 的立绘，
 * grid 800 的原始产出就要 249630 字符 —— 卡在 60000 时管线只能压掉 5.4 倍（eps 抬到 3.2、
 * 小环大量丢弃，环保留从 10235 掉到 2049），于是"脸和细节糊"就成了必然。
 * 放到 250000：同一张图 grid 1000 只压 2 次、环保留 5455（翻 2.7 倍）。
 * 再往上（不压缩约 327000 字符）文件会到 440KB/节点、读回时上下文开销约 8~9 万 token，
 * 收益递减，所以停在 250000。要更细请用 cropX/cropY/cropW/cropH 做局部（那不受这个上限的边际影响）。
 */
const SVG_MARKUP_LIMIT = 250000
/** traceImage 能读的图片字节上限（够任何截图，又不至于让一次调用把宿主内存吃干）。 */
export const TRACE_IMAGE_MAX_BYTES = 32 * 1024 * 1024
/** diagram_read 里回显 svg 的长度上限（超了截断并注明总长）。 */
export const SVG_REPORT_LIMIT = 4000

/** 报告里"被省略的 image= 值"的标记。带这个标记的 style 写回来会被拦下。 */
const SVG_STYLE_ELISION = '«svg '
const IMAGE_STYLE_ELISION = '«image '

/**
 * 从 style 里取出内嵌的 SVG 标记（读取用）：百分号编码的直接解，
 * base64 形态的用 Buffer 解（内核不许碰环境全局，所以这一步只能在宿主这边做）。
 */
export function svgMarkupForReport(style) {
  const direct = svgMarkupFromStyle(style)
  if (direct !== null) return direct
  const value = imageValueFromStyle(style)
  if (value === null || value.indexOf(SVG_IMAGE_VALUE_PREFIX_B64) !== 0) return undefined
  try {
    return Buffer.from(value.slice(SVG_IMAGE_VALUE_PREFIX_B64.length), 'base64').toString('utf8')
  } catch (error) {
    return undefined
  }
}

/**
 * 报告里的 style 串：内嵌的 SVG / 位图 data URI **不重复回显**。
 *
 * 为什么要省：data URI 动辄几千到几百万字符，一张画布上几张图就能把一次 diagram_read
 * 撑爆；SVG 的内容在 svg 字段里，位图只报 shape:"image"（不把 base64 塞进上下文）。
 * 只做**字符串级替换**（不重新拼 style），其余键一个字节都不动。
 */
export function styleForReport(style) {
  const value = imageValueFromStyle(style)
  if (value === null) return style
  const literal = 'image=' + value
  if (style.indexOf(literal) < 0) return style
  if (isSvgDataUri(value)) {
    const markup = svgMarkupForReport(style)
    const size = markup === undefined ? value.length : markup.length
    return style.split(literal).join('image=' + SVG_STYLE_ELISION + size + ' 字符»')
  }
  if (isRasterDataUri(value)) {
    return style.split(literal).join('image=' + IMAGE_STYLE_ELISION + value.length + ' 字符»')
  }
  return style
}

/**
 * 护栏：报告里被省略过的 style 不许原样写回。
 *
 * 模型看到的是 `image=«svg 312 字符»` / `«image …»`，照抄回来就会把那个占位串写进文件 ——
 * 那一格从"有图"变成"什么都没有"，而且**不报任何错**。所以在入口就拦下来。
 */
function assertNoStyleElision(text, where) {
  if (typeof text === 'string' && (text.indexOf(SVG_STYLE_ELISION) >= 0 || text.indexOf(IMAGE_STYLE_ELISION) >= 0)) {
    throw new Error(
      where + ': 这段 style 里的 image= 是 diagram_read **省略过**的，不能原样写回。' +
        '改 SVG 内容用 "svg" 参数（整段标记）；位图请在画布里粘贴/拖入；改配色/字号用 style 的调色板名或 keys。',
    )
  }
}

/**
 * 节点样式：`shape` / `style` / `keys` 三种糖统一落成 drawio style 键。
 * rect 落成**空串** —— drawio 的 `defaultVertexStyle = {}`，普通矩形就是"没有 shape 键"。
 */
function nodeStyleFromOp(style, op, where) {
  let out = style === undefined || style === null ? DEFAULT_NODE_STYLE : String(style)
  assertNoStyleElision(op.style, where)
  assertNoStyleElision(op.keys === undefined || op.keys === null ? '' : JSON.stringify(op.keys), where)
  if (typeof op.shape === 'string') {
    if (!Object.prototype.hasOwnProperty.call(NODE_SHAPE_STYLE, op.shape)) {
      throw new Error(where + ': unknown shape "' + op.shape + '"; use ' + NODE_SHAPES.join(', '))
    }
    out = styleWithNodeShape(out, op.shape)
  }
  // 内嵌 SVG 内容（形状枚举里的 `svg`）：内容与形状一起落成 image 形态。
  // `svg: null` = 清掉内容、回到矩形（与"把图片删掉"同一件事）。
  if (has(op, 'svg')) {
    if (op.svg === null) out = styleWithoutSvgMarkup(out)
    else if (typeof op.svg !== 'string' || isSvgMarkup(op.svg) === false) {
      throw new Error(where + ': "svg" 要是一段 SVG 标记文本（必须含 <svg …>），例如 "<svg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\'><circle cx=\'12\' cy=\'12\' r=\'9\'/></svg>"')
    } else if (op.svg.length > SVG_MARKUP_LIMIT) {
      throw new Error(where + ': "svg" 太长了（' + op.svg.length + ' 字符 > ' + SVG_MARKUP_LIMIT + '）：请精简图形，或改用形状 + 标签拼')
    } else {
      // 已经显式设过 imageAspect 就尊重它（等比/拉伸是画法，不该被内容覆盖）。
      out = styleWithSvgMarkup(out, op.svg, styleGet(out, 'imageAspect', '0'))
    }
  }
  // 只给 shape:"svg" 却没有任何内容 —— 那会得到一个看不见的空框。直接说清楚要什么。
  if (op.shape === 'svg' && nodeShapeFromStyle(out) !== 'svg') {
    throw new Error(where + ': shape "svg" 还要一起给内容 —— "svg": "<svg …>…</svg>"（形状本身决定不了画什么）')
  }
  // video：style 层是海报 SVG；没给 svg 时塞缺省播放按钮海报。
  if (op.shape === 'video' && nodeShapeFromStyle(out) !== 'svg') {
    out = styleWithSvgMarkup(out, DEFAULT_VIDEO_POSTER, '0')
  }
  if (typeof op.style === 'string' && op.style.length > 0) {
    // 文字元素（独立文字）没有填充与描边：给它调色板名要落到 **fontColor** 上，
    // 否则 AI 说 style:"red"、屏幕上一个像素都不变（而且文件里还多两个没用的键）。
    if (nodeShapeFromStyle(out) === 'text' && op.style.indexOf('=') < 0 && op.style.indexOf(';') < 0) {
      const named = styleWithTextColorName(out, op.style)
      if (named === out && textColorNameFromStyle(out) !== op.style) {
        throw new Error(
          where + ': unknown style "' + op.style + '"; use a palette name (' + paletteNames().join(', ') + ') for the text color',
        )
      }
      out = named
    } else {
      out = styleValueFromOp(out, op.style, where)
    }
  }
  // 字号：`fontSize` 是 drawio 的键，节点标签与独立文字都吃它（null = 删键回缺省）。
  if (has(op, 'fontSize')) out = stylePatch(out, { fontSize: op.fontSize === null ? null : String(op.fontSize) })
  // 字色：`fontColor`（节点标签、独立文字都吃它）。调色板名按"文字换色"那一套取色。
  if (has(op, 'fontColor')) out = stylePatch(out, { fontColor: fontColorValue(op.fontColor, where + ' fontColor') })
  if (has(op, 'keys')) out = stylePatch(out, styleKeysFromOp(op.keys, where))
  return out
}

/** Remove only the inline properties overridden by a whole-node text change. */
export function clearRichTextOverrides(html, options = {}) {
  if (typeof html !== 'string' || (!options.color && !options.size)) return html
  const fragment = parseHtmlFragment(html)
  let changed = false
  const visit = node => {
    if (Array.isArray(node.attrs)) {
      if (node.tagName === 'font') {
        const before = node.attrs.length
        node.attrs = node.attrs.filter(attr => !(options.color && attr.name === 'color') && !(options.size && attr.name === 'size'))
        changed ||= node.attrs.length !== before
      }
      const attr = node.attrs.find(item => item.name === 'style')
      if (attr) {
        let rule
        try {
          const parsed = postcss.parse('x{' + attr.value + '}')
          if (parsed.nodes.length !== 1 || parsed.first.type !== 'rule' || parsed.first.nodes.some(item => item.type !== 'decl' && item.type !== 'comment')) throw new Error('unsupported style')
          rule = parsed.first
        } catch { throw new Error('无法安全修改富文本中的 CSS 样式，请先在画布中编辑文字') }
        // CSS font shorthand also controls family/weight and cannot be dropped
        // without changing unrelated formatting. Do not silently destroy it.
        if (options.size && rule.nodes.some(item => item.type === 'decl' && item.prop.toLowerCase() === 'font')) {
          throw new Error('无法安全统一含 font 简写的富文本字号，请先在画布中编辑文字')
        }
        let cssChanged = false
        rule.walkDecls(decl => {
          const name = decl.prop.toLowerCase()
          if ((options.color && name === 'color') || (options.size && name === 'font-size')) { decl.remove(); cssChanged = true }
        })
        if (cssChanged) {
          changed = true
          attr.value = rule.nodes.map(item => item.toString()).join(';')
          if (!attr.value.trim()) node.attrs = node.attrs.filter(item => item !== attr)
        }
      }
    }
    for (const child of node.childNodes || []) visit(child)
    if (node.content) visit(node.content)
  }
  visit(fragment)
  return changed ? serializeHtml(fragment) : html
}

/**
 * 连线的"曲线"要看得见，就得有一个中点。
 *
 * drawio 的曲线是把**现有走线**抹圆（mxPolyline.paintCurvedLine）；两点直连时控制点落在起点上，
 * 于是退化成直线 —— 屏幕上什么都看不出来。所以给这种边补一个**垂直弓形的中点**，
 * 与人在画布上手动拖一个中点出来是同一件事（文件里就是普通的折点，drawio 打开一样）。
 *
 * 取两端落点：连着节点用节点中心，悬空端用自由点。弓高 = 长度的 12%，至少 20px，吸附到半格。
 */
function arcWaypointFor(doc, edge) {
  const endOf = (which) => {
    const nodeId = which === 'source' ? edge.from : edge.to
    const free = which === 'source' ? edge.sourcePoint : edge.targetPoint
    if (typeof nodeId === 'string') {
      for (let i = 0; i < doc.nodes.length; i += 1) {
        const n = doc.nodes[i]
        if (String(n.id) !== nodeId) continue
        return { x: numberOr(n.x, 0) + numberOr(n.w, DEFAULT_W) / 2, y: numberOr(n.y, 0) + numberOr(n.h, DEFAULT_H) / 2 }
      }
    }
    if (free !== null && free !== undefined && Number.isFinite(Number(free.x)) && Number.isFinite(Number(free.y))) {
      return { x: Number(free.x), y: Number(free.y) }
    }
    return null
  }
  const a = endOf('source')
  const b = endOf('target')
  if (a === null || b === null) return null
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.sqrt(dx * dx + dy * dy)
  if (!(len > 1)) return null
  const unit = 5 // 与画布一致：折点的最小单位是半格
  const bow = Math.max(20, Math.round((len * 0.12) / unit) * unit)
  return {
    x: Math.round(((a.x + b.x) / 2 - (dy / len) * bow) / unit) * unit,
    y: Math.round(((a.y + b.y) / 2 + (dx / len) * bow) / unit) * unit,
  }
}

/**
 * 边的画法糖：线型 / 箭头 / 颜色 / 进出侧 / 桩点长度 / 路由方式 / 避让，
 * 全部翻成 drawio 的 style 键（`dashed`、`dashPattern`、`endArrow`、`strokeColor`、
 * `exitX/exitY/entryX/entryY`、`jettySize`、`edgeStyle`、`libavoidRouting`）。
 */
function updateRichLabelStyle(cell, op, nodeStyle) {
  if (typeof cell.labelHtml !== 'string') return
  const keys = op.keys && typeof op.keys === 'object' && !Array.isArray(op.keys) ? op.keys : {}
  const styleText = typeof op.style === 'string' ? op.style : ''
  const colorChanged = has(op, 'fontColor') || has(keys, 'fontColor') || /(?:^|;)\s*fontColor\s*=/.test(styleText) ||
    (nodeStyle && nodeShapeFromStyle(nodeStyle) === 'text' && styleText.length > 0 && !/[=;]/.test(styleText))
  const sizeChanged = has(op, 'fontSize') || has(keys, 'fontSize') || /(?:^|;)\s*fontSize\s*=/.test(styleText)
  if (colorChanged || sizeChanged) {
    cell.labelHtml = clearRichTextOverrides(cell.labelHtml, { color: colorChanged, size: sizeChanged })
  }
}

function edgeStyleFromOp(style, op, where) {
  let out = style === undefined || style === null ? DEFAULT_EDGE_STYLE : String(style)
  assertNoStyleElision(op.style, where)
  assertNoStyleElision(op.keys === undefined || op.keys === null ? '' : JSON.stringify(op.keys), where)
  if (typeof op.dash === 'string') {
    const dash = normalizeDash(op.dash)
    if (dash === null) throw new Error(where + ': unknown dash "' + op.dash + '"; use ' + DASHES.join(', '))
    out = styleWithDash(out, dash)
  }
  if (typeof op.arrow === 'string') {
    const arrow = normalizeArrow(op.arrow)
    if (arrow === null) throw new Error(where + ': unknown arrow "' + op.arrow + '"; use ' + ARROWS.join(', '))
    out = styleWithArrow(out, arrow)
  }
  if (typeof op.color === 'string') out = stylePatch(out, { strokeColor: op.color.length === 0 ? null : op.color })
  if (has(op, 'exit')) out = styleWithSide(out, 'source', normalizeSide(op.exit, where + ' exit'))
  if (has(op, 'entry')) out = styleWithSide(out, 'target', normalizeSide(op.entry, where + ' entry'))
  if (has(op, 'jettySize')) out = styleWithJetty(out, op.jettySize === null ? null : String(op.jettySize))
  // 线型糖：直线 / 折线 / 曲线（drawio 的 Straight / Orthogonal / Curved 三个键组合）。
  // `edgeStyle`（orthogonalEdgeStyle|none）仍然保留 —— 它是键级的写法，line 是它的语义写法。
  if (has(op, 'line')) out = styleWithLineKind(out, normalizeLineKind(op.line, where))
  if (typeof op.edgeStyle === 'string') out = stylePatch(out, { edgeStyle: op.edgeStyle })
  if (has(op, 'avoid')) out = styleWithAvoid(out, op.avoid === true)
  // 字号：连线的文字（边自己的 value 与挂在边上的标签单元）都是 `fontSize`。
  if (has(op, 'fontSize')) out = stylePatch(out, { fontSize: op.fontSize === null ? null : String(op.fontSize) })
  // 字色：连线上的文字（边自己的 value、以及挂在边上的标签单元）都吃 `fontColor`。
  if (has(op, 'fontColor')) out = stylePatch(out, { fontColor: fontColorValue(op.fontColor, where + ' fontColor') })
  if (typeof op.style === 'string' && op.style.length > 0) out = edgeStyleValueFromOp(out, op.style, where)
  if (has(op, 'keys')) out = stylePatch(out, styleKeysFromOp(op.keys, where))
  return out
}

/** 一行摘要：把 style 串翻成人话，给 notes / render 用（只报与缺省不同的部分）。 */
function styleNote(style) {
  const bits = []
  const dash = dashFromStyle(style)
  if (dash !== 'solid') bits.push(dash)
  const arrow = arrowFromStyle(style)
  if (arrow === 'both') bits.push('both arrows')
  else if (arrow === 'none') bits.push('no arrow')
  else if (arrow === 'start') bits.push('reverse arrow')
  const name = colorNameFromStyle(style)
  if (name !== null && name !== 'plain') bits.push(name)
  const exit = sideFromStyle(style, 'source')
  const entry = sideFromStyle(style, 'target')
  if (exit !== null || entry !== null) bits.push((exit === null ? '?' : exit) + '->' + (entry === null ? '?' : entry))
  const jetty = jettyFromStyle(style)
  if (jetty !== null) bits.push('jetty ' + jetty)
  if (edgeStyleValueFromStyle(style) === 'none') bits.push('straight')
  if (avoidFromStyle(style)) bits.push('avoid')
  return bits.length === 0 ? '' : ' [' + bits.join(', ') + ']'
}

/**
 * 解析 traceImage 的裁剪矩形（cropX / cropY / cropW / cropH，都相对原图像素坐标）。
 *
 * 为什么要裁剪：矢量化的工作分辨率上限由 grid（默认 499px 宽）决定 —— 整张图画进去时，
 * 一张 1024 宽的立绘里"脸"只有约 38px 宽、眼睛 3~4px，量化后五官必然消失。
 * 裁出局部再描，同一块区域就占满工作图宽度，脸能有 190px —— 这是唯一能真正改善
 * "面部特征缺失"的手段（调 colors / protectLuma 都无效：已经实测扫过参数）。
 *
 * 只写 cropW/cropH 时默认从左上角裁；一个字段都不给 = 整图（返回 null）。
 * 裁剪后的 SVG viewBox 会平移回原图像素系，所以节点位置仍与原图对齐。
 */
function traceCropRect(op, where) {
  const given = ['cropX', 'cropY', 'cropW', 'cropH'].filter((key) => has(op, key))
  if (given.length === 0) return null
  const box = {
    x: Math.round(numberOr(op.cropX, 0)),
    y: Math.round(numberOr(op.cropY, 0)),
    w: Math.round(numberOr(op.cropW, 0)),
    h: Math.round(numberOr(op.cropH, 0)),
  }
  if (box.w <= 0 || box.h <= 0) {
    throw new Error(
      where + ': 裁剪区域要给出正数 cropW / cropH（当前 ' + box.w + '×' + box.h +
        '）；cropX / cropY 缺省为 0（左上角）。只给 cropX/cropY 不是裁剪，给全 cropX/cropY/cropW/cropH。',
    )
  }
  if (box.x < 0 || box.y < 0) {
    throw new Error(where + ': cropX / cropY 不能是负数（当前 ' + box.x + ',' + box.y + '）')
  }
  return box
}

/** 裁出 raster 的 [x, x+w) × [y, y+h) 一块（RGBA8，逐行拷）。越界会报错，不静默补白。 */
function cropRaster(raster, box, where) {
  if (box.x + box.w > raster.width || box.y + box.h > raster.height) {
    throw new Error(
      where + ': 裁剪区域超出图片范围（图片 ' + raster.width + '×' + raster.height +
        '，要裁 x=' + box.x + ' y=' + box.y + ' ' + box.w + '×' + box.h + '）',
    )
  }
  const out = new Uint8Array(box.w * box.h * 4)
  for (let row = 0; row < box.h; row += 1) {
    const from = ((box.y + row) * raster.width + box.x) * 4
    out.set(raster.data.subarray(from, from + box.w * 4), row * box.w * 4)
  }
  return { width: box.w, height: box.h, data: out }
}

/**
 * 施加 ops。语义校验在这里：任何指向不存在节点的边、任何未知 id，都直接抛错并列出已知节点，
 * 于是失败发生在写盘之前 —— 不会画出半张烂图。
 */
const documentCommands = createDocumentCommands({ ops: (draft, command) => executeOps(draft, command.ops, command.out, command.opctx) })

export async function applyOps(doc, ops, out, opctx) {
  const transaction = await documentCommands.execute(doc, { type: 'ops', ops, out, opctx })
  for (const key of Object.keys(doc)) delete doc[key]
  Object.assign(doc, transaction.doc)
  return transaction.result
}

async function executeOps(doc, ops, out, opctx) {
  const notes = []
  /**
   * 本次调用里的**别名**（`addNode`/`addEdge` 的 `as`）。
   *
   * 为什么要有：id 省略时是自动分配的（n7、e3…），模型在**同一个 ops 数组**里没法引用
   * "刚建的那个" —— 只能猜下一个编号；画布上已经有 n1..n5 时就猜错，只能等报错再重试。
   * 有了别名，`{op:'addNode', label:'开始', as:'start'}` 之后就能直接 `{op:'addEdge', from:'start'}`。
   */
  const aliases = new Map()
  /**
   * 本次调用真的建了/改了/删了哪些 id。
   *
   * 以前只有 summary 文本（"+ node n7 ..."）—— 模型要用这个 id 就得去解析自然语言。
   * 现在结构化回给它（`diagram_apply` 的 output schema 里有 created/changed/removed）。
   */
  const created = []
  const changed = []
  const removed = []
  function recordCreated(id, type, label) {
    for (let i = 0; i < created.length; i += 1) if (created[i].id === id) return
    created.push(typeof label === 'string' && label.length > 0 ? { id: id, type: type, label: label } : { id: id, type: type })
  }
  function recordChanged(id) {
    if (changed.indexOf(id) < 0) changed.push(id)
  }
  function findNode(id) {
    for (let i = 0; i < doc.nodes.length; i += 1) if (doc.nodes[i].id === id) return i
    return -1
  }
  function findEdge(id) {
    for (let i = 0; i < doc.edges.length; i += 1) if (doc.edges[i].id === id) return i
    return -1
  }
  /** 别名先解析成真 id（别名指"这次调用里刚建的那个"，不指别的东西）。 */
  function resolveId(raw) {
    return typeof raw === 'string' && aliases.has(raw) ? aliases.get(raw) : raw
  }
  function known() {
    const ids = []
    for (let i = 0; i < doc.nodes.length; i += 1) ids.push(doc.nodes[i].id)
    const base = ids.length === 0 ? '(none)' : ids.join(', ')
    if (aliases.size === 0) return base
    const pairs = []
    aliases.forEach((id, name) => pairs.push(name + '→' + id))
    return base + '（本次调用里的别名：' + pairs.join(', ') + '）'
  }
  /** 只涉及连线的 op 报错时列边不列节点（拿节点 id 去重接边时，看节点列表没有帮助）。 */
  function knownEdges() {
    const ids = []
    for (let i = 0; i < doc.edges.length; i += 1) ids.push(doc.edges[i].id)
    return ids.length === 0 ? '(none)' : ids.join(', ')
  }
  // 在每个操作执行时读取图层状态，同一批中显式解锁后可以继续编辑。
  function assertLayerEditable(cell) {
    const layers = layerList()
    const id = cell.layer || layers[0]?.id
    if (layers.some((layer) => layer.id === id && layer.locked)) throw new Error('图层 ' + id + ' 已锁定，请先解锁')
  }
  function editableId(raw) {
    const id = resolveId(raw)
    if (layerList().some((layer) => layer.locked)) {
      const cell = doc.nodes.find((n) => n.id === id) || doc.edges.find((e) => e.id === id)
      if (cell) assertLayerEditable(cell)
    }
    return id
  }
  /**
   * `ids: [...]` 与 `id` 两种写法归一成一个数组（批量改样式/改标签/移动/删除都要）。
   *
   * 为什么值得有：用户说"把这几个换成绿色"时，AI 看到的是 12 个 id —— 逐个发 op 只是
   * 让模型多写 11 遍同样的参数，多一份写错的机会。
   */
  function idList(op, index, what) {
    if (Array.isArray(op.ids) && op.ids.length > 0) {
      const ids = []
      for (let k = 0; k < op.ids.length; k += 1) {
        const v = op.ids[k]
        if (typeof v !== 'string' || v.length === 0) throw new Error('ops[' + index + '] ' + what + ': "ids" must be non-empty strings')
        ids.push(editableId(v))
      }
      if (op.id !== undefined) throw new Error('ops[' + index + '] ' + what + ': give either "id" or "ids", not both')
      return ids
    }
    const one = typeof op.id === 'string' && op.id.length > 0 ? editableId(op.id) : undefined
    if (one === undefined) throw new Error('ops[' + index + '] ' + what + ' needs string "id" or string array "ids"')
    return [one]
  }

  function layerList() {
    return Array.isArray(doc.layers) ? doc.layers : []
  }
  /** 报错时把可选项列出来（层名可能为空，那就报 id）。 */
  function layerDescription() {
    const list = layerList()
    if (list.length === 0) return '(没有图层信息)'
    const parts = []
    for (let i = 0; i < list.length; i += 1) {
      const l = list[i]
      const name = typeof l.name === 'string' && l.name.length > 0 ? l.name : '(无名)'
      parts.push(name + '#' + String(l.id) + (l.visible === false ? ' 🚫' : ''))
    }
    return parts.join(', ')
  }
  /**
   * 把"层 id 或层名"解析成层 id。
   *
   * 为什么两种都收：`diagram_read` 回的是层表（名字 + id），用户说"放到'标注'层"时模型手里
   * 只有名字，而文件里挂单元用的是 id。别名（`addLayer … as:"x"`）也在这里解析。
   */
  function resolveLayerRef(raw, where) {
    const ref = typeof raw === 'string' && aliases.has(raw) ? aliases.get(raw) : raw
    const list = layerList()
    if (list.length === 0) throw new Error(where + ': 这份文档没有图层信息（layers 为空）')
    for (let i = 0; i < list.length; i += 1) if (String(list[i].id) === ref) return String(list[i].id)
    for (let i = 0; i < list.length; i += 1) {
      const name = typeof list[i].name === 'string' ? list[i].name : ''
      if (name.length > 0 && name === ref) return String(list[i].id)
    }
    throw new Error(where + ': unknown layer "' + ref + '". Layers: ' + layerDescription())
  }
  /** 别名注册（addNode/addEdge/addLayer/duplicate 共用）：撞已有 id、已有层名、已用别名都直接报错。 */
  function registerAlias(name, id, where) {
    if (typeof name !== 'string' || name.length === 0) return
    if (aliases.has(name)) throw new Error(where + ': alias "' + name + '" is already used by ' + aliases.get(name))
    if (findNode(name) >= 0 || findEdge(name) >= 0) throw new Error(where + ': alias "' + name + '" collides with an existing id')
    const list = layerList()
    for (let i = 0; i < list.length; i += 1) {
      const layerName = typeof list[i].name === 'string' ? list[i].name : ''
      if (String(list[i].id) === name || (layerName.length > 0 && layerName === name)) {
        throw new Error(where + ': alias "' + name + '" collides with a layer')
      }
    }
    aliases.set(name, id)
  }

  // Keep aliases, edit checks and change tracking local to this operation batch.
  function applyLayerOperation(kind, op, i) {
    if (kind === 'addLayer') {
      // 新建一层（加在最上面）。有了它 + setLayer，"把这一组放到新图层"才做得到 ——
      // 以前 AI 看得到层表却一层都加不了。
      const list = layerList()
      const used = {}
      for (let k = 0; k < list.length; k += 1) used[String(list[k].id)] = true
      let id = undefined
      if (typeof op.id === 'string' && op.id.length > 0) {
        if (used[op.id] === true) throw new Error('ops[' + i + '] addLayer: layer id "' + op.id + '" already exists')
        id = op.id
      } else {
        // 与 drawio 一致地挑一个数字串 id（最小的空缺），避开已用的。
        let n = 1
        while (used[String(n)] === true) n += 1
        id = String(n)
      }
      const name = typeof op.name === 'string' ? op.name : ''
      doc.layers = list.concat([{ id: id, name: name, visible: op.visible !== false, locked: op.locked === true }])
      registerAlias(op.as, id, 'ops[' + i + '] addLayer')
      recordCreated(id, 'layer', name)
      notes.push('+ layer ' + id + (name.length > 0 ? ' "' + name + '"' : '') + '（加在最上面；新单元要显式写 layer 才进这一层）')
      return
    }

    if (kind === 'setLayer') {
      // 把已有单元**移到**另一层（层 id 或层名）。客户端 v2 的"把选中移到别的层"，
      // AI 侧就是这一条 —— 隐藏/锁定别的层与它配合才能"只看一部分"。
      const ref = typeof op.layer === 'string' && op.layer.length > 0 ? op.layer : undefined
      if (ref === undefined) throw new Error('ops[' + i + '] setLayer needs string "layer"（层 id 或层名）')
      const layerId = resolveLayerRef(ref, 'ops[' + i + '] setLayer')
      assertLayerEditable({ layer: layerId })
      const ids = idList(op, i, 'setLayer')
      for (let k = 0; k < ids.length; k += 1) {
        const id = ids[k]
        const ni = findNode(id)
        if (ni >= 0) {
          doc.nodes[ni].layer = layerId
          recordChanged(id)
          continue
        }
        const ei = findEdge(id)
        if (ei >= 0) {
          doc.edges[ei].layer = layerId
          recordChanged(id)
          continue
        }
        throw new Error('ops[' + i + '] setLayer: unknown node or edge "' + id + '". Known nodes: ' + known())
      }
      notes.push('~ ' + ids.length + ' 个单元移到图层 ' + layerId)
      return
    }

    if (kind === 'setLayerProps') {
      // 层的名字 / 显示 / 锁定 —— 纯文档状态（隐藏是写进文件的显示状态，不是删除）。
      const ref = typeof op.layer === 'string' && op.layer.length > 0 ? op.layer : undefined
      if (ref === undefined) throw new Error('ops[' + i + '] setLayerProps needs string "layer"（层 id 或层名）')
      const layerId = resolveLayerRef(ref, 'ops[' + i + '] setLayerProps')
      const list = layerList()
      let target = null
      for (let k = 0; k < list.length; k += 1) if (String(list[k].id) === layerId) target = list[k]
      if (target === null) throw new Error('ops[' + i + '] setLayerProps: 找不到层 ' + layerId)
      const changedKeys = []
      if (has(op, 'name')) {
        target.name = typeof op.name === 'string' ? op.name : ''
        changedKeys.push('name="' + target.name + '"')
      }
      if (has(op, 'visible')) {
        target.visible = op.visible !== false
        changedKeys.push(target.visible === false ? '隐藏' : '显示')
      }
      if (has(op, 'locked')) {
        target.locked = op.locked === true
        changedKeys.push(target.locked === true ? '锁定' : '解锁')
      }
      if (changedKeys.length === 0) throw new Error('ops[' + i + '] setLayerProps needs at least one of "name"/"visible"/"locked"')
      notes.push('~ layer ' + layerId + ' ' + changedKeys.join(' '))
      return
    }
  }

  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]
    if (op === null || typeof op !== 'object' || Array.isArray(op)) {
      throw new Error('ops[' + i + '] must be an object like { op: "addNode", label: "..." }')
    }
    const kind = op.op

    if (kind === 'traceImage') {
      // 在画布上"照着一张位图描一张矢量图"：把工作区里的图片逐像素矢量化，建成 svg 内容节点。
      //
      // 这一步要读像素（I/O），所以整条 applyOps 是 async 的 —— 别把它当成同步 op 来加。
      const where = 'ops[' + i + '] traceImage'
      const traceCrop = traceCropRect(op, where)
      if (opctx === undefined || opctx === null) throw new Error(where + ': 这个上下文不支持读图片（内部错误）')
      const rawImage = typeof op.image === 'string' && op.image.length > 0 ? op.image : undefined
      if (rawImage === undefined) {
        throw new Error(where + ' needs a non-empty string "image"（工作区里那张位图的路径，png/jpg/webp/gif）')
      }
      const bytes = await opctx.readBytes(rawImage, where)
      let raster
      try {
        raster = await decodeRaster(bytes)
      } catch (error) {
        throw new Error(where + ': ' + messageOf(error))
      }
      // 裁剪：只把这一块交给矢量化，于是这块区域能占满整个工作分辨率（见 traceCropRect 的说明）。
      let tracedFrom = raster
      if (traceCrop !== null) {
        try {
          tracedFrom = cropRaster(raster, traceCrop, where)
        } catch (error) {
          throw new Error(where + ': ' + messageOf(error))
        }
      }
      // 显式字段覆盖预设：没写的键用 undefined，让 resolveTraceOptions / 默认值接手
      // 没给 maxBytes 时按上限走：细则由这个预算决定（预算越小，管线越要抬 epsilon、丢小环）
      const rawTraceBudget = has(op, 'maxBytes')
        ? numberOr(op.maxBytes, TRACE_DEFAULTS.maxBytes)
        : SVG_MARKUP_LIMIT - 2000
      const rawTrace = {
        preset: typeof op.preset === 'string' ? op.preset : TRACE_DEFAULTS.preset,
        colors: has(op, 'colors') ? op.colors : undefined,
        colorsDark: has(op, 'colorsDark') ? op.colorsDark : undefined,
        colorsFill: has(op, 'colorsFill') ? op.colorsFill : undefined,
        grid: has(op, 'grid') ? op.grid : undefined,
        gridH: has(op, 'gridH') ? op.gridH : undefined,
        scale: has(op, 'scale') ? op.scale : undefined,
        epsilon: has(op, 'epsilon') ? op.epsilon : undefined,
        precision: has(op, 'precision') ? op.precision : undefined,
        minArea: has(op, 'minArea') ? op.minArea : undefined,
        minRegionArea: has(op, 'minRegionArea') ? op.minRegionArea : undefined,
        protectLuma: has(op, 'protectLuma') ? op.protectLuma : undefined,
        majorityContrast: has(op, 'majorityContrast') ? op.majorityContrast : undefined,
        bgBright: has(op, 'bgBright') ? op.bgBright : undefined,
        bgTol: has(op, 'bgTol') ? op.bgTol : undefined,
        bgColor: has(op, 'bgColor') ? op.bgColor : undefined,
        removeBg: has(op, 'removeBg') ? op.removeBg : undefined,
        bgSolidTol: has(op, 'bgSolidTol') ? op.bgSolidTol : undefined,
        bgSolidBorderRatio: has(op, 'bgSolidBorderRatio') ? op.bgSolidBorderRatio : undefined,
        seeds: has(op, 'seeds') ? op.seeds : undefined,
        maxBytes: Math.min(rawTraceBudget, SVG_MARKUP_LIMIT - 2000),
      }
      // 清掉 undefined，避免 Object.assign 把预设盖成 undefined
      for (const key of Object.keys(rawTrace)) {
        if (rawTrace[key] === undefined) delete rawTrace[key]
      }
      let resolved
      try {
        resolved = resolveTraceOptions(rawTrace)
      } catch (error) {
        throw new Error(where + ': ' + messageOf(error))
      }
      const traced = await opctx.traceRaster(tracedFrom, resolved.options)
      const metrics = traced.metrics
      if (traced.svg.length > SVG_MARKUP_LIMIT) {
        throw new Error(
          where + ': 描出来的 SVG 太长（' + traced.svg.length + ' 字符，上限 ' + SVG_MARKUP_LIMIT +
            '）。调小 grid（当前 ' + metrics.work.width + '）、调大 epsilon、减少 colors，或 preset:"simple"。' +
            (metrics.tuneHint ? ' 建议：' + metrics.tuneHint : ''),
        )
      }
      // 尺寸：默认 1:1（画布坐标 = 原图像素坐标），w/h 显式给了就用给的。
      //
      // 裁剪块的 SVG 里路径坐标是**裁剪局部**的（viewBox = 0 0 cropW cropH）—— 别去平移 viewBox：
      // 路径不会跟着走，内容会整体跑出可视区。默认节点框使用裁剪块原始尺寸，
      // 与 cropX/cropY 配合按原图像素 1:1 放置；显式 w/h 表示裁剪块的目标尺寸。
      const w = numberOr(op.w, tracedFrom.width)
      const h = numberOr(op.h, tracedFrom.height)
      const synthetic = {
        op: 'addNode',
        svg: traced.svg,
        w: w,
        h: h,
        keys: { imageAspect: 0 }, // 拉伸铺满：局部 viewBox 按节点框等比铺开
      }
      if (typeof op.id === 'string') synthetic.id = op.id
      if (typeof op.as === 'string') synthetic.as = op.as
      if (typeof op.layer === 'string') synthetic.layer = op.layer
      if (typeof op.label === 'string') synthetic.label = op.label
      if (has(op, 'x')) synthetic.x = op.x
      if (has(op, 'y')) synthetic.y = op.y
      // 裁剪块没给坐标时，落在原图里它该在的位置（否则会堆到原点压住整图）
      if (traceCrop !== null && has(op, 'x') === false) synthetic.x = traceCrop.x
      if (traceCrop !== null && has(op, 'y') === false) synthetic.y = traceCrop.y
      // 就地插一条 addNode 紧随其后（读像素是 async 的，所以这条 op 不能在解析参数时先展开）。
      // 注意：这里改的必须是**我们自己那份** ops —— 调用方（execute）已经 slice 过，
      // 因为宿主给的 arguments 是深冻结的，直接 splice 会抛 "object is not extensible"。
      ops.splice(i + 1, 0, synthetic)
      // 节点 id：显式 id / as 别名会在下一条 addNode 里落地；这里先记 as 或 id 方便回执
      const nodeRef = typeof op.id === 'string' ? op.id : typeof op.as === 'string' ? op.as : undefined
      if (traceCrop !== null) metrics.crop = { x: traceCrop.x, y: traceCrop.y, w: traceCrop.w, h: traceCrop.h }
      if (out !== undefined && out !== null) {
        if (!Array.isArray(out.trace)) out.trace = []
        out.trace.push(summarizeTraceForAi(metrics, { image: rawImage, nodeId: nodeRef }))
      }
      notes.push(
        '🖼 ' + rawImage +
          (traceCrop === null ? '' : ' 裁剪 ' + traceCrop.w + '×' + traceCrop.h + '@' + traceCrop.x + ',' + traceCrop.y) +
          ' → 逐像素矢量化 preset=' + metrics.preset + '：' +
          metrics.palette.length + ' 色 / ' + metrics.paths + ' 条 path / ' +
          metrics.loopsKept + ' 个轮廓环 / ' + metrics.svgChars + ' 字符' +
          '（工作图 ' + metrics.work.width + '×' + metrics.work.height +
          ', scale ' + metrics.scaleApplied +
          (metrics.sizeNotes ? '; ' + metrics.sizeNotes : '') +
          '，量化图轮廓' +
          (metrics.exactPixelCoverage === true ? '无损' : '已简化/删减') +
          '，丢弃 ' + metrics.loopsDropped + ' 个环' +
          (metrics.attempts > 1 ? '，预算降级 epsilon=' + metrics.appliedEpsilon : '') +
          (metrics.budgetExceeded ? '，仍超请求预算' : '') +
          '）' +
          (metrics.tuneHint ? '\n   调参：' + metrics.tuneHint : ''),
      )
      continue
    }

    if (kind === 'addNode') {
      // 标签在 drawio 里是可选的（`value=""` = 没有文字的单元）。装饰面板 / 底框 /
      // 内嵌 SVG 都可以省 label 或给 ""；没给就当空串。给了就必须是 string。
      let label = ''
      if (has(op, 'label') && op.label !== null && op.label !== undefined) {
        if (typeof op.label !== 'string') {
          throw new Error('ops[' + i + '] addNode "label" must be a string（装饰面板可省或给 ""）')
        }
        label = op.label
      }
      let id = typeof op.id === 'string' && op.id.length > 0 ? op.id : undefined
      if (id !== undefined && findNode(id) >= 0) {
        throw new Error('ops[' + i + '] addNode: node "' + id + '" already exists. Use setLabel to change it, or omit "id" to auto-allocate one.')
      }
      if (id === undefined) id = nextId(doc.nodes, 'n')
      // 别名：给这个名字之后就能在同一个 ops 数组里引用它（见 applyOps 开头的注释）。
      registerAlias(op.as, id, 'ops[' + i + '] addNode')
      const shotSelection = op.shape === 'shotcard' ? resolveShotStyle(shotCardCatalog, op.cardId, op.styleKey) : null
      if (shotSelection && !label) label = '镜头参考\n' + shotSelection.label
      const mgSelection = op.shape === 'mgstyle' ? resolveMgStyle(mgStyleCatalog, op.slug) : null
      if (mgSelection && !label) label = '整片风格\n' + mgSelection.name
      const style = op.shape === 'audio' ? 'rounded=1;fillColor=#e1f3ee;strokeColor=#5a9e8a;whiteSpace=wrap;fontSize=14;' : shotSelection ? 'rounded=1;arcSize=12;fillColor=#eeeafa;strokeColor=#9482dc;fontColor=#44336b;whiteSpace=wrap;fontSize=14;' : mgSelection ? 'rounded=1;arcSize=10;fillColor=#fdf6e3;strokeColor=#c9a227;fontColor=#5a4a1a;whiteSpace=wrap;fontSize=14;' : nodeStyleFromOp(DEFAULT_NODE_STYLE, op, 'ops[' + i + '] addNode')
      const videoNode = op.shape === 'video'
      const svgNode = videoNode === false && nodeShapeFromStyle(style) === 'svg'
      const node = {
        id: id,
        label: label,
        // 形状/配色是糖，落盘只有 style 键；不给就是 drawio 缺省（空串 = 普通矩形 + 缺省配色）。
        style: style,
        // svg 节点缺省是**正方形**：按标签文字估宽（estimateWidth）对图没有意义。
        // 空 label 的装饰面板也请显式给 w/h，否则会落到最短标签估宽（130）。
        // video 缺省 320×180（16:9 播放器框）。
        w: numberOr(op.w, shotSelection ? 320 : mgSelection ? 300 : videoNode ? DEFAULT_VIDEO_W : svgNode ? DEFAULT_SVG_W : estimateWidth(label)),
        h: numberOr(op.h, shotSelection ? 210 : mgSelection ? 120 : videoNode ? DEFAULT_VIDEO_H : svgNode ? DEFAULT_SVG_H : DEFAULT_H),
      }
      if (shotSelection) node.data = shotCardData(shotCardCatalog, shotSelection.cardId, shotSelection.styleKey)
      if (mgSelection) node.data = mgStyleData(mgStyleCatalog, mgSelection.slug)
      if (op.shape === 'audio') {
        node.data = audioNodeData(op.audioRole || 'sfx')
        if (op.audioClip) {
          if (!opctx?.drawioPath) throw new Error('导入音频需要画布路径')
          const {manifest} = frozenAudioFile(opctx.drawioPath, op.audioClip)
          Object.assign(node.data, {audioClip:op.audioClip,audioName:manifest.name,audioDuration:String(manifest.duration),audioSha256:manifest.sha256})
        }
        if (!label) node.label = node.data.audioName || '音频'
        node.w = numberOr(op.w,280); node.h = numberOr(op.h,110)
      }
      if (videoNode && !op.mediaClip && !op.mediaKind) {
        node.data = motionNodeData()
      } else if (videoNode) {
        const existingClips = []
        for (let vi = 0; vi < doc.nodes.length; vi += 1) {
          const vm = videoMetaFromData(doc.nodes[vi].data)
          if (vm !== null && vm.clip !== null) existingClips.push(vm.clip)
        }
        const clip =
          sanitizeClipId(op.mediaClip) ||
          allocateClipId(existingClips)
        node.data = videoDataAttrs({
          clip: clip,
          kind: op.mediaKind === 'raster' ? 'raster' : 'svg',
          fps: numberOr(op.fps, numberOr(op.mediaFps, DEFAULT_MEDIA_FPS)),
          w: node.w,
          h: node.h,
          posterFrame: numberOr(op.posterFrame, 0),
        })
        if (opctx !== undefined && opctx !== null) {
          if (Array.isArray(opctx.ensureClips) === false) opctx.ensureClips = []
          opctx.ensureClips.push({
            clip: clip,
            kind: node.data.mediaKind,
            fps: Number(node.data.mediaFps),
            w: node.w,
            h: node.h,
          })
        }
      }
      // Additional canvas data must survive both native JSON and draw.io XML.
      // Reject invalid XML attribute names and never overwrite built-in metadata.
      if (has(op, 'data')) {
        if (!op.data || typeof op.data !== 'object' || Array.isArray(op.data)) throw new Error('ops[' + i + '] addNode data must be an object of string values')
        const additions = {}
        for (const [key, value] of Object.entries(op.data)) {
          if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key) || ['id', 'label', '__proto__', 'constructor', 'prototype'].includes(key) || typeof value !== 'string') {
            throw new Error('ops[' + i + '] addNode data requires valid, non-reserved names and string values')
          }
          if (node.data && has(node.data, key)) throw new Error('ops[' + i + '] addNode data cannot override built-in field "' + key + '"')
          additions[key] = value
        }
        node.data = Object.assign({}, node.data || {}, additions)
      }
      if (typeof op.layer === 'string' && op.layer.length > 0) node.layer = resolveLayerRef(op.layer, 'ops[' + i + '] addNode layer')
      // 位置：只有显式给了坐标才写入。缺省写 (0,0) 会让 placeMissing 以为"坐标齐全"而不补位，
      // 新节点就会堆在原点压住别人。
      if (has(op, 'x')) node.x = numberOr(op.x, 0)
      if (has(op, 'y')) node.y = numberOr(op.y, 0)
      assertLayerEditable(node)
      doc.nodes.push(node)
      recordCreated(id, 'node', label)
      notes.push(
        '+ node ' + id +
          (videoNode ? ' [video clip=' + node.data.mediaClip + ']' : svgNode ? ' [svg]' : label.length > 0 ? ' "' + label + '"' : ' (empty label)') +
          (has(op, 'x') || has(op, 'y') ? ' at explicit coords' : ' (position pending)'),
      )
      continue
    }

    if (kind === 'addEdge') {
      const from = typeof op.from === 'string' ? resolveId(op.from) : undefined
      const to = typeof op.to === 'string' ? resolveId(op.to) : undefined
      // **独立线**：drawio 允许一条边的两端都是自由点（几何里的 sourcePoint/targetPoint），
      // 于是"先画一条线、再决定接哪儿"是合法形态 —— 线可以完全独立于节点存在。
      // 糖名用 fromPoint/toPoint（跟 from/to 对齐），模型名 sourcePoint/targetPoint 也认。
      const fromPoint = edgePointFromOp(op.fromPoint !== undefined ? op.fromPoint : op.sourcePoint, 'ops[' + i + '] addEdge fromPoint')
      const toPoint = edgePointFromOp(op.toPoint !== undefined ? op.toPoint : op.targetPoint, 'ops[' + i + '] addEdge toPoint')
      if (from === undefined && fromPoint === null) throw new Error('ops[' + i + '] addEdge needs "from" (node id) or "fromPoint" (absolute point)')
      if (to === undefined && toPoint === null) throw new Error('ops[' + i + '] addEdge needs "to" (node id) or "toPoint" (absolute point)')
      if (from !== undefined && findNode(from) < 0) throw new Error('ops[' + i + '] addEdge: unknown "from" node "' + from + '". Known nodes: ' + known())
      if (to !== undefined && findNode(to) < 0) throw new Error('ops[' + i + '] addEdge: unknown "to" node "' + to + '". Known nodes: ' + known())
      let id = typeof op.id === 'string' && op.id.length > 0 ? op.id : undefined
      if (id !== undefined && findEdge(id) >= 0) throw new Error('ops[' + i + '] addEdge: edge "' + id + '" already exists')
      if (id === undefined) id = nextId(doc.edges, 'e')
      if (typeof op.as === 'string' && op.as.length > 0) {
        registerAlias(op.as, id, 'ops[' + i + '] addEdge')
      }
      const edge = { id: id }
      // 新单元进哪一层：不给就由写回按缺省层处理（宿主看不到客户端的"当前层"，
      // 所以 AI 想让它进某一层必须显式说 —— 层 id 或层名都收）。
      if (typeof op.layer === 'string' && op.layer.length > 0) edge.layer = resolveLayerRef(op.layer, 'ops[' + i + '] addEdge layer')
      if (from !== undefined) edge.from = from
      if (to !== undefined) edge.to = to
      // 自由点只在那一端**没有真实顶点**时生效（drawio 语义，与内核的 edgeFreePoint 一致）。
      if (from === undefined && fromPoint !== null) edge.sourcePoint = fromPoint
      if (to === undefined && toPoint !== null) edge.targetPoint = toPoint
      if (typeof op.label === 'string' && op.label.length > 0) edge.label = op.label
      // 建边时就能带上画法：AI 想表达"这是一条异步/可选依赖"时，
      // 不该被迫先 addEdge 再补一次 setStyle（两次写盘、两次往返）。
      // 工作流节点之间默认使用圆角正交线；调用方指定的线型仍有优先权。
      const defaultStyle = from !== undefined && to !== undefined ? styleWithLineKind(DEFAULT_EDGE_STYLE, 'rounded') : DEFAULT_EDGE_STYLE
      edge.style = edgeStyleFromOp(styleWithRoutingMode(defaultStyle, 'manual'), op, 'ops[' + i + '] addEdge')
      // 线型是"语义 + 几何"两件事：直线不带折点（新边本来就没有）；曲线要看得见就得有个中点
      // （见 arcWaypointFor —— 两点直连的曲线在 drawio 里会退化成一条直线）。
      if (has(op, 'line') && normalizeLineKind(op.line, 'ops[' + i + '] addEdge') === 'curved') {
        const bow = arcWaypointFor(doc, edge)
        if (bow !== null) edge.points = [bow]
        edge.style = styleWithRoutingMode(edge.style, 'manual')
      }
      if (has(op, 'points')) {
        if (op.avoid === true) throw new Error('addEdge: points and avoid:true conflict; use manual points or automatic routing')
        setExplicitWaypoints(edge, op.points, 'ops[' + i + '] addEdge')
      }
      assertLayerEditable(edge)
      doc.edges.push(edge)
      recordCreated(id, 'edge', typeof edge.label === 'string' ? edge.label : undefined)
      const head = from !== undefined ? from : '(free ' + fromPoint.x + ',' + fromPoint.y + ')'
      const tail = to !== undefined ? to : '(free ' + toPoint.x + ',' + toPoint.y + ')'
      notes.push('+ edge ' + id + ' ' + head + ' -> ' + tail + styleNote(edge.style))
      if (from !== undefined && to !== undefined && !has(op, 'points') && !Array.isArray(edge.points) && edgeStyleValueFromStyle(edge.style) !== 'none' && routingModeOf(edge) !== 'auto') {
        notes.push('~ 连线 ' + id + ' 尚未明确指定折点：读回节点坐标后自行规划通道，用 setEdge {id:"' + id + '",points:[...]} 写入；对齐且无需拐弯可传空数组。')
      }
      continue
    }

    if (kind === 'duplicate') {
      // 复制一组单元（Ctrl+C/V 的工具版）：**新 id、整体平移**，而折点、端点约束、标签位置、
      // 自定义数据全都照旧带过去。
      //
      // 以前 AI 想"再来一份"只能重新 addNode + addEdge —— 折点、端点约束、label 位置全丢，
      // 而且新边还得自己重连一遍。
      const ids = idList(op, i, 'duplicate')
      // 与画布上的 Ctrl+V 同一套位移：两格（2 × 10px），不然复制出来的会正好压在原图上。
      const dx = Number.isFinite(Number(op.dx)) ? Number(op.dx) : DUPLICATE_OFFSET
      const dy = Number.isFinite(Number(op.dy)) ? Number(op.dy) : DUPLICATE_OFFSET
      // 默认把"两端都在被复制节点之间"的边一起复制 —— 用户说"复制这个子图"时指的就是它；
      // withEdges:false 只要节点。
      const withEdges = op.withEdges !== false
      const layer = typeof op.layer === 'string' && op.layer.length > 0 ? resolveLayerRef(op.layer, 'ops[' + i + '] duplicate layer') : undefined
      const srcNodes = []
      const srcEdges = []
      for (let k = 0; k < ids.length; k += 1) {
        const id = ids[k]
        const ni = findNode(id)
        if (ni >= 0) {
          srcNodes.push(doc.nodes[ni])
          continue
        }
        const ei = findEdge(id)
        if (ei >= 0) {
          srcEdges.push(doc.edges[ei])
          continue
        }
        throw new Error('ops[' + i + '] duplicate: unknown id "' + id + '". Known nodes: ' + known())
      }
      if (typeof op.as === 'string' && op.as.length > 0 && srcNodes.length !== 1) {
        throw new Error('ops[' + i + '] duplicate: "as" 只在复制**单个节点**时可用（一组没有唯一的新 id 可指）')
      }
      if (srcNodes.length === 0) {
        // 只复制连线：接在节点上的边不行 —— 新边会继续指着**原来的**节点，那不是"复制"。
        for (let k = 0; k < srcEdges.length; k += 1) {
          const e = srcEdges[k]
          if (typeof e.from === 'string' && typeof e.to === 'string') {
            throw new Error(
              'ops[' + i + '] duplicate: edge "' + e.id + '" 两端都接在节点上 —— 把它的两端节点一起写进 ids（否则新边还指着原来的节点）',
            )
          }
        }
      }
      const remap = {}
      for (let k = 0; k < srcNodes.length; k += 1) {
        const src = srcNodes[k]
        const id = nextId(doc.nodes, 'n')
        remap[String(src.id)] = id
        // 整份浅拷 + 改写 id 与新位置：label/style/w/h/data/layer 都在里面。
        const copy = Object.assign({}, src, {
          id: id,
          x: Math.round(numberOr(src.x, 0) + dx),
          y: Math.round(numberOr(src.y, 0) + dy),
        })
        if (layer !== undefined) copy.layer = layer
        assertLayerEditable(copy)
        doc.nodes.push(copy)
        recordCreated(id, 'node', typeof copy.label === 'string' ? copy.label : undefined)
        notes.push('+ node ' + id + '（复制自 ' + src.id + '）')
      }
      const wantEdges = srcEdges.slice()
      if (withEdges && srcNodes.length > 0) {
        for (let k = 0; k < doc.edges.length; k += 1) {
          const e = doc.edges[k]
          // 两端都在新节点里就带上（自环 from === to 也自然算在内）
          if (remap[String(e.from)] === undefined || remap[String(e.to)] === undefined) continue
          let already = false
          for (let j = 0; j < wantEdges.length; j += 1) if (wantEdges[j].id === e.id) already = true
          if (already === false) wantEdges.push(e)
        }
      }
      for (let k = 0; k < wantEdges.length; k += 1) {
        const src = wantEdges[k]
        const from = src.from === undefined ? undefined : remap[String(src.from)]
        const to = src.to === undefined ? undefined : remap[String(src.to)]
        if (src.from !== undefined && from === undefined) {
          throw new Error('ops[' + i + '] duplicate: edge "' + src.id + '" 的起点 ' + src.from + ' 不在被复制的节点里（把两端一起复制）')
        }
        if (src.to !== undefined && to === undefined) {
          throw new Error('ops[' + i + '] duplicate: edge "' + src.id + '" 的终点 ' + src.to + ' 不在被复制的节点里（把两端一起复制）')
        }
        const id = nextId(doc.edges, 'e')
        const copy = Object.assign({}, src, { id: id })
        if (from !== undefined) copy.from = from
        if (to !== undefined) copy.to = to
        if (layer !== undefined) copy.layer = layer
        // 折点与自由端点**深拷**并跟着位移：共用数组是这类复制最经典的坑
        //（改一份另一份跟着变，客户端 pasteInto 里也专门盯着它）。
        if (Array.isArray(src.points)) copy.points = src.points.map((p) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) }))
        if (src.sourcePoint !== undefined && src.sourcePoint !== null) {
          copy.sourcePoint = { x: Math.round(src.sourcePoint.x + dx), y: Math.round(src.sourcePoint.y + dy) }
        }
        if (src.targetPoint !== undefined && src.targetPoint !== null) {
          copy.targetPoint = { x: Math.round(src.targetPoint.x + dx), y: Math.round(src.targetPoint.y + dy) }
        }
        assertLayerEditable(copy)
        doc.edges.push(copy)
        recordCreated(id, 'edge', typeof copy.label === 'string' ? copy.label : undefined)
        notes.push('+ edge ' + id + '（复制自 ' + src.id + '）')
      }
      if (typeof op.as === 'string' && op.as.length > 0 && srcNodes.length === 1) {
        registerAlias(op.as, remap[String(srcNodes[0].id)], 'ops[' + i + '] duplicate')
      }
      continue
    }

    if (kind === 'move') {
      const ids = idList(op, i, 'move')
      const hasX = Number.isFinite(Number(op.x))
      const hasY = Number.isFinite(Number(op.y))
      const dx = Number.isFinite(Number(op.dx)) ? Number(op.dx) : 0
      const dy = Number.isFinite(Number(op.dy)) ? Number(op.dy) : 0
      if (hasX === false && hasY === false && dx === 0 && dy === 0) {
        throw new Error('ops[' + i + '] move needs "x"/"y" (absolute) or a non-zero "dx"/"dy"')
      }
      // 批量移动只认相对位移：给一组 id + 一个绝对 x/y 等于"把它们全叠到同一个点上"，
      // 几乎不可能是本意（那是 N 个节点压成一摞），所以直接拒绝而不是猜。
      if (ids.length > 1 && (hasX || hasY)) {
        throw new Error('ops[' + i + '] move: with "ids" use "dx"/"dy" (one absolute x/y would stack them all on the same point)')
      }
      for (let k = 0; k < ids.length; k += 1) {
        const id = ids[k]
        // 节点：绝对坐标（给 x/y）或相对位移（给 dx/dy）都行。
        // 以前只能"删掉重画"来改位置 —— 那会丢 id、丢边上的端点约束与折点，是实打实的损失。
        const ni = findNode(id)
        if (ni >= 0) {
          const n = doc.nodes[ni]
          n.x = Math.round(hasX ? Number(op.x) : numberOr(n.x, 0) + dx)
          n.y = Math.round(hasY ? Number(op.y) : numberOr(n.y, 0) + dy)
          recordChanged(id)
          notes.push('~ node ' + id + ' @' + n.x + ',' + n.y)
          continue
        }
        // 连线：整体平移它**自己的**几何（折点 + 悬空端的自由点），
        // 与画布上"拖整组"完全同一套语义（端点接在节点上时由节点决定，不受影响）。
        const ei = findEdge(id)
        if (ei < 0) throw new Error('ops[' + i + '] move: unknown node or edge "' + id + '". Known nodes: ' + known())
        if (hasX || hasY) throw new Error('ops[' + i + '] move: an edge can only be moved by "dx"/"dy" (its geometry is relative)')
        const edge = doc.edges[ei]
        let touched = 0
        if (Array.isArray(edge.points)) {
          edge.points = edge.points.map((p) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) }))
          touched += 1
        }
        if (edge.sourcePoint !== undefined && edge.sourcePoint !== null) {
          edge.sourcePoint = { x: Math.round(edge.sourcePoint.x + dx), y: Math.round(edge.sourcePoint.y + dy) }
          touched += 1
        }
        if (edge.targetPoint !== undefined && edge.targetPoint !== null) {
          edge.targetPoint = { x: Math.round(edge.targetPoint.x + dx), y: Math.round(edge.targetPoint.y + dy) }
          touched += 1
        }
        recordChanged(id)
        notes.push('~ edge ' + id + ' moved by ' + dx + ',' + dy + (touched === 0 ? '（它两端都接在节点上、也没有折点，等于没有可平移的几何）' : ''))
      }
      continue
    }

    if (kind === 'order') {
      // 顺序（z-order）：模型数组里的先后 = 画布上的覆盖顺序 = 文件里单元的先后。
      // 与画布右键的「置顶/上移/下移/置底」完全同一套语义（见客户端 reorderItem）。
      //
      // 为什么 AI 需要它：**所有边都画在所有节点下面**（画布目前的层叠限制），
      // "让这条边压在那几个节点上面"只能靠图层，而图层 ops 还没有 —— 至少先把
      // 同一类之间的顺序（谁压谁）交给 AI。
      const ids = idList(op, i, 'order')
      const to = typeof op.to === 'string' ? op.to : undefined
      if (ORDER_MODES.indexOf(to) < 0) {
        throw new Error('ops[' + i + '] order needs "to": ' + ORDER_MODES.join('|') + '（后面的在上面）')
      }
      if (ids.length > 1 && to !== 'front' && to !== 'back') {
        throw new Error('ops[' + i + '] order: 一组只能用 front/back（up/down 是"挪一层"，一组里谁先谁后说不清）')
      }
      // 节点与连线是**两条**序列（文件里它们可能交错，但模型与画布都按各自的序列层叠）。
      let target = null
      for (let k = 0; k < ids.length; k += 1) {
        const id = ids[k]
        const ni = findNode(id)
        const ei = findEdge(id)
        if (ni < 0 && ei < 0) throw new Error('ops[' + i + '] order: unknown id "' + id + '". Known nodes: ' + known())
        const which = ni >= 0 ? 'node' : 'edge'
        if (target === null) target = which
        else if (target !== which) throw new Error('ops[' + i + '] order: 一次只能排同一类单元（节点和连线是两条序列）')
      }
      const list = target === 'node' ? doc.nodes : doc.edges
      if (to === 'up' || to === 'down') {
        const id = ids[0]
        let at = -1
        for (let k = 0; k < list.length; k += 1) {
          if (list[k].id === id) {
            at = k
            break
          }
        }
        const item = list.splice(at, 1)[0]
        // 与客户端同一套：at 是"拔出来之前"的位置，插回时按它 +1 / -1 并夹在范围内。
        if (to === 'up') list.splice(Math.min(at + 1, list.length), 0, item)
        else list.splice(Math.max(at - 1, 0), 0, item)
      } else {
        // 一组：先按它们在序列里的原顺序取出来，再整体放到头/尾 —— 组内相对顺序不变
        //（"把这三条边置顶"不该顺手把它们互换个位置）。
        const picked = []
        for (let k = list.length - 1; k >= 0; k -= 1) if (ids.indexOf(list[k].id) >= 0) picked.unshift(list.splice(k, 1)[0])
        if (to === 'front') for (let k = 0; k < picked.length; k += 1) list.push(picked[k])
        else for (let k = picked.length - 1; k >= 0; k -= 1) list.unshift(picked[k])
        for (let k = 0; k < ids.length; k += 1) recordChanged(ids[k])
        notes.push('~ order: ' + ids.join(', ') + ' → ' + to + '（' + (target === 'node' ? '节点' : '连线') + '共 ' + list.length + ' 个）')
        continue
      }
      recordChanged(ids[0])
      notes.push('~ order: ' + ids[0] + ' → ' + to)
      continue
    }

    if (kind === 'setEdge') {
      // 重接或编辑折点；未显式指定的几何与样式保持原样。
      // id、标签、标签位置、折点、端点约束（exitX/entryX）都留着。
      // 以前只能 remove + addEdge 重画，那会把这些全丢掉。
      const ids = idList(op, i, 'setEdge')
      if (ids.length !== 1) throw new Error('ops[' + i + '] setEdge: 一次改一条边，给单个 "id"')
      const id = ids[0]
      const ei = findEdge(id)
      if (ei < 0) throw new Error('ops[' + i + '] setEdge: unknown edge "' + id + '". Known edges: ' + knownEdges())
      const edge = doc.edges[ei]
      let touched = 0
      // 两端各处理一次：`from`（节点 id）/`fromPoint`（绝对点）二选一，`to`/`toPoint` 同理。
      for (let end = 0; end < 2; end += 1) {
        const isSource = end === 0
        const nodeKey = isSource ? 'from' : 'to'
        const pointKey = isSource ? 'fromPoint' : 'toPoint'
        const pointAlias = isSource ? 'sourcePoint' : 'targetPoint'
        const freeKey = isSource ? 'sourcePoint' : 'targetPoint'
        const rawPoint = op[pointKey] !== undefined ? op[pointKey] : op[pointAlias]
        const nodeDeclared = has(op, nodeKey)
        const rawNode = op[nodeKey]
        // 明确写 `from: null` / `to: null` = "这一端不接节点"（模型表达"脱开"的自然写法）。
        const hasNode = nodeDeclared && rawNode !== null
        const hasPoint = rawPoint !== undefined && rawPoint !== null
        if (nodeDeclared === true && rawNode === null && hasPoint === false) {
          throw new Error(
            'ops[' + i + '] setEdge: ' + nodeKey + ' 给 null 表示"这一端不接节点"，那就要一起给 ' + pointKey + '（自由端得有坐标）',
          )
        }
        if (hasNode === false && hasPoint === false) continue
        if (hasNode === true && hasPoint === true) {
          throw new Error('ops[' + i + '] setEdge: ' + nodeKey + ' 与 ' + pointKey + ' 只能给一个（接节点还是接一个自由点）')
        }
        if (hasNode === true) {
          const ref = rawNode
          if (typeof ref !== 'string' || ref.length === 0) {
            throw new Error('ops[' + i + '] setEdge: ' + nodeKey + ' 要么是节点 id，要么给 null + ' + pointKey + '（脱开节点需要有坐标）')
          }
          const nodeId = resolveId(ref)
          if (findNode(nodeId) < 0) throw new Error('ops[' + i + '] setEdge: unknown "' + nodeKey + '" node "' + nodeId + '". Known nodes: ' + known())
          if (isSource) edge.from = nodeId
          else edge.to = nodeId
          // 那一端接上节点之后，旧的自由点必须删掉：drawio 的规矩是"有真实顶点时忽略自由点"，
          // 留着不会显示，但会在文件里留一条过期几何，下次换个工具打开就是脏数据。
          delete edge[freeKey]
          touched += 1
          continue
        }
        const point = edgePointFromOp(rawPoint, 'ops[' + i + '] setEdge ' + pointKey)
        if (point === null) throw new Error('ops[' + i + '] setEdge: ' + pointKey + ' 需要 {x, y}')
        delete edge[nodeKey]
        edge[freeKey] = point
        touched += 1
      }
      if (has(op, 'points')) {
        if (op.avoid === true) throw new Error('setEdge: points and avoid:true conflict; use manual points or automatic routing')
        setExplicitWaypoints(edge, op.points, 'ops[' + i + '] setEdge')
        touched += 1
      }
      if (touched === 0) throw new Error('ops[' + i + '] setEdge needs "from"/"to", "fromPoint"/"toPoint", or "points"')
      const head = typeof edge.from === 'string' ? edge.from : '(free ' + edge.sourcePoint.x + ',' + edge.sourcePoint.y + ')'
      const tail = typeof edge.to === 'string' ? edge.to : '(free ' + edge.targetPoint.x + ',' + edge.targetPoint.y + ')'
      const kept = []
      if (!has(op, 'points') && Array.isArray(edge.points) && edge.points.length > 0) kept.push(edge.points.length + ' 个折点')
      if (typeof edge.label === 'string' && edge.label.length > 0) kept.push('标签')
      recordChanged(id)
      notes.push('~ edge ' + id + ' ' + head + ' -> ' + tail + (has(op, 'points') ? '，手动折点 ' + edge.points.length + ' 个' : '') + (kept.length > 0 ? '（' + kept.join('、') + '照旧）' : ''))
      continue
    }

    if (kind === 'setLabelPos') {
      // 边上的文字在**画布上的位置**。drawio 存法：边几何的 x = 沿边比例（-1..1，0 = 弧长中点）、
      // y = 垂直偏移 px、`<mxPoint as="offset">` = 取整剩下的零头（见 mxfile 的 relativeLabelPos）。
      //
      // 客户端能按住线上的字拖，AI 却既看不见位置、也改不了 —— "文字压住线"这种小毛病
      // 原来只能让用户自己动手。现在：read 回 x/y，改给 setLabelPos。
      const id = typeof op.id === 'string' && op.id.length > 0 ? editableId(op.id) : undefined
      if (id === undefined) throw new Error('ops[' + i + '] setLabelPos needs string "id"')
      const ei = findEdge(id)
      if (ei < 0) throw new Error('ops[' + i + '] setLabelPos: unknown edge "' + id + '". Known edges: ' + knownEdges())
      const edge = doc.edges[ei]
      // center：放回弧长中点（= 删掉位置，与画布右键「标签居中」同一件事）。
      if (op.center === true) {
        delete edge.labelX
        delete edge.labelY
        delete edge.labelOffsetX
        delete edge.labelOffsetY
        recordChanged(id)
        notes.push('~ edge ' + id + ' 标签放回弧长中点')
        continue
      }
      const hasX = Number.isFinite(Number(op.x))
      const hasY = Number.isFinite(Number(op.y))
      const dx = Number.isFinite(Number(op.dx)) ? Number(op.dx) : 0
      const dy = Number.isFinite(Number(op.dy)) ? Number(op.dy) : 0
      const hasOffX = Number.isFinite(Number(op.offsetX))
      const hasOffY = Number.isFinite(Number(op.offsetY))
      if (hasX === false && hasY === false && dx === 0 && dy === 0 && hasOffX === false && hasOffY === false) {
        throw new Error('ops[' + i + '] setLabelPos needs "x"/"y" (absolute, relative to the path) or "dx"/"dy" (nudge) or center:true')
      }
      const curX = Number.isFinite(Number(edge.labelX)) ? Number(edge.labelX) : 0
      const curY = Number.isFinite(Number(edge.labelY)) ? Number(edge.labelY) : 0
      const nextX = hasX ? Number(op.x) : curX + dx
      if (nextX < -1 || nextX > 1) {
        throw new Error('ops[' + i + '] setLabelPos: "x" 是**沿边比例**（-1..1，0 = 中点），要按像素挪动请用 dy')
      }
      // x 收四位小数（与客户端拖动时同一套存法）；y 取整。
      edge.labelX = Math.round(nextX * 10000) / 10000
      edge.labelY = Math.round(hasY ? Number(op.y) : curY + dy)
      // 零头只在显式给的时候写：它是"客户端拖到某个像素后取整剩下的那点偏移"，
      // 我们按 x/y 设定位置时留着它会把落点带偏（真实位置 = x/y + offset）。
      if (hasOffX || hasOffY) {
        const offX = hasOffX ? Math.round(Number(op.offsetX)) : numberOr(edge.labelOffsetX, 0)
        const offY = hasOffY ? Math.round(Number(op.offsetY)) : numberOr(edge.labelOffsetY, 0)
        if (offX === 0) delete edge.labelOffsetX
        else edge.labelOffsetX = offX
        if (offY === 0) delete edge.labelOffsetY
        else edge.labelOffsetY = offY
      } else {
        delete edge.labelOffsetX
        delete edge.labelOffsetY
      }
      recordChanged(id)
      notes.push('~ edge ' + id + ' 标签位置 x=' + edge.labelX + '（沿边比例）y=' + edge.labelY + 'px')
      continue
    }

    if (kind === 'addLayer' || kind === 'setLayer' || kind === 'setLayerProps') {
      applyLayerOperation(kind, op, i)
      continue
    }

    if (kind === 'export') {
      // 导出这张画布（svg 落成文件、png 走浏览器下载）。
      //
      // 为什么是"请求"而不是当场生成：渲染器在浏览器那一半（正交路由、避让、圆角、断线），
      // 宿主这边只有文档。所以这里只登记意图，真正的渲染由画布在下一次轮询时完成。
      const format = typeof op.format === 'string' ? op.format.toLowerCase() : 'svg'
      if (format !== 'svg' && format !== 'png') {
        throw new Error('ops[' + i + '] export: "format" 只能是 svg 或 png（默认 svg）')
      }
      let name = typeof op.name === 'string' ? op.name.trim() : ''
      if (name.length > 0) {
        name = name.replace(/\.(svg|png)$/i, '')
        // 只收**基名**：导出永远落在 .drawio 旁边，不收路径（想放别处请先让用户另存到那儿）。
        if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) {
          throw new Error('ops[' + i + '] export: "name" 只能是文件基名（不含路径分隔符与非法字符）')
        }
      }
      if (out !== undefined && out !== null) out.export = { format: format, name: name }
      notes.push('⤓ 已请求导出 ' + format.toUpperCase() + (name.length > 0 ? '（' + name + '）' : '') + '：画布下一次刷新时渲染')
      continue
    }

    if (kind === 'highlight') {
      // **只提示、不改文档**：把几个 id 记成"下次客户端来取时选中它们"，
      // 于是 AI 能说"你看这几个节点"而不用让用户自己找。
      const ids = Array.isArray(op.ids) ? op.ids.filter((v) => typeof v === 'string' && v.length > 0) : []
      if (ids.length === 0) throw new Error('ops[' + i + '] highlight needs non-empty string array "ids"')
      if (out !== undefined && out !== null) out.highlight = ids.slice()
      notes.push('👁 已请求高亮 ' + ids.length + ' 项（客户端下次刷新时会选中它们）')
      continue
    }

    if (kind === 'setLabel') {
      const label = typeof op.label === 'string' ? op.label : undefined
      if (label === undefined) throw new Error('ops[' + i + '] setLabel needs string "label"')
      const ids = idList(op, i, 'setLabel')
      for (let k = 0; k < ids.length; k += 1) {
        const id = ids[k]
        const ni = findNode(id)
        if (ni >= 0) {
          if (doc.nodes[ni].label !== label) {
            delete doc.nodes[ni].labelHtml
            if (doc.nodes[ni].data) delete doc.nodes[ni].data.drawaiTableEscaped
          }
          doc.nodes[ni].label = label
          recordChanged(id)
          notes.push('~ node ' + id + ' label = "' + label + '"')
          continue
        }
        const ei = findEdge(id)
        if (ei >= 0) {
          if (doc.edges[ei].label !== label) delete doc.edges[ei].labelHtml
          doc.edges[ei].label = label
          recordChanged(id)
          notes.push('~ edge ' + id + ' label = "' + label + '"')
          continue
        }
        throw new Error('ops[' + i + '] setLabel: unknown id "' + id + '". Known nodes: ' + known())
      }
      continue
    }

    if (kind === 'setStyle') {
      const ids = idList(op, i, 'setStyle')
      for (let k = 0; k < ids.length; k += 1) {
        const id = ids[k]
        const ni = findNode(id)
        if (ni < 0) {
          // 连线也归 setStyle 管 —— 节点的"画法"是 shape/style，连线的"画法"是线型/箭头/颜色。
          // 分成两个 op 只是多一条要记的规则，对模型和人都没有好处。
          const ei = findEdge(id)
          if (ei < 0) throw new Error('ops[' + i + '] setStyle: unknown node or edge "' + id + '". Known nodes: ' + known())
          const edge = doc.edges[ei]
          const where = 'ops[' + i + '] setStyle'
          // 键级合并：只改点到的键，其余（含认不出的键）原样留着 —— 开放集合的代价与好处都在这。
          const base = edge.style === undefined ? DEFAULT_EDGE_STYLE : edge.style
          const next = edgeStyleFromOp(base, op, where)
          updateRichLabelStyle(edge, op)
          if (next !== base) edge.style = next
          // 显式清折点（右键"自动路由"与 AI 都能用同一件事）。
          //
          // **自由端点不是折点**：一端没有真实顶点时，那个自由点就是这条线的落点。无条件删它，
          // "两端都自由"的独立线就一个落点都不剩 —— 写回会把它当成"两端都没有落点的边"整条跳过
          //（实测：画好的一条尾巴就这么没了，notes 里那句"已略过"没人会去看）。
          // 所以只在那一端**有真实顶点**时才删（那种情况下 drawio 本来就忽略自由点）。
          if (op.clearPoints === true) {
            delete edge.points
            if (typeof edge.from === 'string') delete edge.sourcePoint
            if (typeof edge.to === 'string') delete edge.targetPoint
          }
          // 线型带来的几何后果（与画布右键菜单同一套语义，见客户端的 applyLineKind）：
          //   直线 = 无折点：留着折点就不是直线了；
          //   曲线 = 把现有折线抹圆，而**两点直连的边**在 drawio 里曲线会退化成直线
          //   （mxPolyline.paintCurvedLine 两点时控制点落在起点上），所以补一个弓形中点。
          if (has(op, 'line')) {
            const kind = normalizeLineKind(op.line, where)
            if (kind === 'curved') edge.style = styleWithRoutingMode(edge.style || next, 'manual')
            if (kind === 'straight') delete edge.points
            else if (kind === 'curved' && (Array.isArray(edge.points) === false || edge.points.length === 0)) {
              const bow = arcWaypointFor(doc, edge)
              if (bow !== null) edge.points = [bow]
            }
          }
          recordChanged(id)
          notes.push('~ edge ' + id + ' style' + styleNote(edge.style === undefined ? base : edge.style))
          continue
        }
        const node = doc.nodes[ni]
        const nodeBase = node.style === undefined ? DEFAULT_NODE_STYLE : node.style
        const nextStyle = nodeStyleFromOp(nodeBase, op, 'ops[' + i + '] setStyle')
        updateRichLabelStyle(node, op, nextStyle)
        if (nextStyle !== nodeBase) node.style = nextStyle
        if (has(op, 'w')) node.w = numberOr(op.w, node.w)
        if (has(op, 'h')) node.h = numberOr(op.h, node.h)
        recordChanged(id)
        notes.push('~ node ' + id + ' [' + nodeShapeFromStyle(nextStyle) + ']' + (nextStyle.length === 0 ? ' (默认样式)' : ''))
      }
      continue
    }

    if (kind === 'remove') {
      const ids = idList(op, i, 'remove')
      for (let k = 0; k < ids.length; k += 1) {
        const id = ids[k]
        const ni = findNode(id)
        if (ni >= 0) {
          doc.nodes.splice(ni, 1)
          const kept = []
          let dropped = 0
          for (let j = 0; j < doc.edges.length; j += 1) {
            const e = doc.edges[j]
            if (e.from === id || e.to === id) {
              assertLayerEditable(e)
              dropped += 1
            }
            else kept.push(e)
          }
          doc.edges = kept
          if (removed.indexOf(id) < 0) removed.push(id)
          notes.push('- node ' + id + (dropped > 0 ? ' (and ' + dropped + ' edge(s))' : ''))
          continue
        }
        const ei = findEdge(id)
        if (ei >= 0) {
          doc.edges.splice(ei, 1)
          if (removed.indexOf(id) < 0) removed.push(id)
          notes.push('- edge ' + id)
          continue
        }
        throw new Error('ops[' + i + '] remove: unknown id "' + id + '". Known nodes: ' + known())
      }
      continue
    }

    // ── 视频媒体 ops（旁路 *.media/<clip>/；多数不改 .drawio）────────────────
    if (
      kind === 'listFrames' ||
      kind === 'getFrame' ||
      kind === 'setFrame' ||
      kind === 'appendFrames' ||
      kind === 'setMediaMeta' ||
      kind === 'importMedia' ||
      kind === 'extractFrames' ||
      kind === 'traceFrame' ||
      kind === 'exportSvgVideo' ||
      kind === 'exportMediaSource'
    ) {
      const drawioPath = opctx !== undefined && opctx !== null ? opctx.drawioPath : null
      if (typeof drawioPath !== 'string' || drawioPath.length === 0) {
        throw new Error('ops[' + i + '] ' + kind + ': 需要已绑定的画布路径（旁路媒体包跟 .drawio 走）')
      }
      const where = 'ops[' + i + '] ' + kind
      const id = typeof op.id === 'string' ? op.id : ''
      if (id.length === 0) throw new Error(where + ': "id" is required')
      const resolved = resolveVideoNode(doc, id, where)
      if (!['listFrames', 'getFrame', 'exportSvgVideo', 'exportMediaSource'].includes(kind)) assertLayerEditable(resolved.node)
      const clipDir = clipDirFor(drawioPath, resolved.meta.clip)
      ensureClipPack(drawioPath, resolved.meta.clip, {
        kind: resolved.meta.kind,
        fps: resolved.meta.fps,
        w: resolved.meta.w,
        h: resolved.meta.h,
      })
      let manifest = readManifest(clipDir)

      if (kind === 'listFrames') {
        const listed = listFrameEntries(manifest, op.from, op.to)
        if (out !== undefined && out !== null) {
          if (Array.isArray(out.media) === false) out.media = []
          out.media.push({ op: kind, id: id, clip: resolved.meta.clip, ...listed })
        }
        notes.push('listFrames ' + id + ' → ' + listed.total + ' frame(s)')
        continue
      }

      if (kind === 'getFrame') {
        const index = Math.floor(Number(op.index))
        const svg = readFrameSvg(clipDir, manifest, index)
        if (out !== undefined && out !== null) {
          if (Array.isArray(out.media) === false) out.media = []
          out.media.push({
            op: kind,
            id: id,
            clip: resolved.meta.clip,
            index: index,
            svg: svg.length > SVG_REPORT_LIMIT ? svg.slice(0, SVG_REPORT_LIMIT) + '…«truncated ' + svg.length + '»' : svg,
            svgChars: svg.length,
          })
        }
        notes.push('getFrame ' + id + '[' + index + '] ' + svg.length + ' chars')
        continue
      }

      if (kind === 'setFrame') {
        if (typeof op.svg !== 'string') throw new Error(where + ': "svg" markup required')
        const index = Math.floor(Number(op.index))
        manifest = writeFrameSvg(clipDir, manifest, index, op.svg)
        if (resolved.meta.posterFrame === index) {
          resolved.node.style = styleWithSvgMarkup(resolved.node.style || '', op.svg, '0')
          recordChanged(id)
        }
        notes.push('setFrame ' + id + '[' + index + '] → ' + manifest.frames.length + ' frame(s)')
        continue
      }

      if (kind === 'appendFrames') {
        if (Array.isArray(op.svgs) === false) throw new Error(where + ': "svgs" array required')
        const before = manifest.frames.length
        manifest = appendFrameSvgs(clipDir, manifest, op.svgs)
        notes.push('appendFrames ' + id + ' +' + (manifest.frames.length - before) + ' → ' + manifest.frames.length)
        continue
      }

      if (kind === 'setMediaMeta') {
        const next = Object.assign({}, resolved.meta)
        if (has(op, 'fps') || has(op, 'mediaFps')) next.fps = numberOr(op.fps, numberOr(op.mediaFps, next.fps))
        if (has(op, 'kind') || has(op, 'mediaKind')) {
          const k = op.kind !== undefined ? op.kind : op.mediaKind
          next.kind = k === 'raster' ? 'raster' : 'svg'
        }
        if (has(op, 'posterFrame') || has(op, 'mediaPosterFrame')) {
          next.posterFrame = Math.floor(numberOr(op.posterFrame, numberOr(op.mediaPosterFrame, next.posterFrame)))
        }
        if (has(op, 'w') || has(op, 'mediaW')) next.w = numberOr(op.w, numberOr(op.mediaW, next.w))
        if (has(op, 'h') || has(op, 'mediaH')) next.h = numberOr(op.h, numberOr(op.mediaH, next.h))
        resolved.node.data = Object.assign({}, resolved.node.data, videoDataAttrs(next))
        manifest.kind = next.kind
        manifest.fps = next.fps
        manifest.width = next.w
        manifest.height = next.h
        writeManifest(clipDir, manifest)
        if (next.posterFrame >= 0 && next.posterFrame < manifest.frames.length) {
          try {
            const posterSvg = readFrameSvg(clipDir, manifest, next.posterFrame)
            resolved.node.style = styleWithSvgMarkup(resolved.node.style || '', posterSvg, '0')
          } catch (error) {
            // 海报帧暂不可读时保留原海报
          }
        }
        recordChanged(id)
        notes.push('setMediaMeta ' + id + ' kind=' + next.kind + ' fps=' + next.fps)
        continue
      }

      if (kind === 'importMedia') {
        const file = typeof op.file === 'string' ? op.file : ''
        if (file.length === 0) throw new Error(where + ': "file" workspace path required')
        if (typeof opctx.readAbsolutePath !== 'function') {
          throw new Error(where + ': host cannot resolve workspace files')
        }
        const abs = await opctx.readAbsolutePath(file, where)
        const lower = abs.toLowerCase()
        if (/\.(webm|mp4|mov|mkv)$/.test(lower)) {
          const imported = importSourceFile(clipDir, abs)
          manifest = imported.manifest
          resolved.node.data = Object.assign({}, resolved.node.data, videoDataAttrs(Object.assign({}, resolved.meta, { kind: 'raster' })))
          recordChanged(id)
          notes.push('importMedia ' + id + ' ← ' + imported.rel + ' (raster)')
        } else if (/\.zip$/i.test(lower)) {
          const buf = await readFile(abs)
          manifest = unpackSvgVideoZip(buf, clipDir)
          resolved.node.data = Object.assign({}, resolved.node.data, videoDataAttrs(Object.assign({}, resolved.meta, { kind: 'svg' })))
          if (manifest.frames.length > 0) {
            try {
              const posterSvg = readFrameSvg(clipDir, manifest, 0)
              resolved.node.style = styleWithSvgMarkup(resolved.node.style || '', posterSvg, '0')
            } catch (error) {
              // ignore
            }
          }
          recordChanged(id)
          notes.push('importMedia ' + id + ' ← svg-video zip (' + manifest.frames.length + ' frames)')
        } else {
          throw new Error(where + ': unsupported media file (use .webm/.mp4/.mov/.mkv or .zip)')
        }
        continue
      }

      if (kind === 'extractFrames') {
        // 宿主侧解不了视频：真实抽帧由客户端（<video> + canvas）写 stills/。
        // 两种用法：
        //   1) 只回报 —— `{op:'extractFrames', id}`：回执照抄 stills 数量（模型拿它看进度）。
        //   2) 下计划 —— 带上 seconds/fps/width，宿主把计划挂给画布，浏览器按计划抽帧。
        const every = Math.max(1, Math.floor(numberOr(op.every, 1)))
        const max = Math.max(1, Math.floor(numberOr(op.max, 24)))
        const source = findSourceFile(clipDir, manifest)
        const stills = listStillIndices(clipDir)
        const wantsPlan = has(op, 'seconds') || has(op, 'fps') || has(op, 'width') || has(op, 'from')
        const plan =
          wantsPlan === true
            ? {
                from: Math.max(0, numberOr(op.from, 0)),
                seconds: Math.max(0.1, Math.min(3600, numberOr(op.seconds, 5))),
                fps: Math.max(0.1, Math.min(60, numberOr(op.fps, manifest.fps))),
                width: Math.max(16, Math.min(2048, Math.round(numberOr(op.width, manifest.width)))),
                max: Math.max(1, Math.min(1200, Math.floor(numberOr(op.max, 360)))),
              }
            : null
        if (out !== undefined && out !== null) {
          if (Array.isArray(out.media) === false) out.media = []
          out.media.push({
            op: kind,
            id: id,
            clip: resolved.meta.clip,
            hasSource: source !== null,
            ...(source !== null ? { source: source.rel } : {}),
            stills: stills.length,
            plan:
              plan !== null
                ? Object.assign({}, plan, { note: '已交给宿主后台抽帧，完成后写入 stills/' })
                : { every: every, max: max, note: '带上 seconds/fps/width 提交宿主抽帧任务' },
          })
          // 计划由 applyOps 收集、由外层挂到画布轮询上（见 diagram_apply 尾部）。
          if (plan !== null) out.extract = Object.assign({ clip: resolved.meta.clip }, plan)
        }
        notes.push(
          'extractFrames ' + id + ': source=' + (source !== null ? source.rel : 'none') +
            ', stills=' + stills.length + (plan !== null ? ', plan=' + plan.seconds + 's@' + plan.fps + 'fps ' + plan.width + 'w' : ' (report only)'),
        )
        continue
      }

      if (kind === 'traceFrame') {
        const index = Math.floor(Number(op.index))
        if (typeof opctx.readBytes !== 'function' && existsSync(joinPath(clipDir, 'stills', String(index + 1).padStart(4, '0') + '.png')) === false) {
          // still 在 clip 内，直接读盘即可
        }
        let png
        try {
          png = readStillPng(clipDir, index)
        } catch (error) {
          throw new Error(where + ': ' + messageOf(error) + ' —— 先 extractFrames 下发抽帧计划并等待 stills/ 写出')
        }
        const raster = await decodeRaster(png)
        const traced = await opctx.traceRaster(raster, op)
        if (traced.svg.length > MAX_FRAME_SVG_CHARS) {
          throw new Error(where + ': traced svg too long (' + traced.svg.length + ' > ' + MAX_FRAME_SVG_CHARS + ')')
        }
        manifest = writeFrameSvg(clipDir, manifest, index, traced.svg)
        if (resolved.meta.posterFrame === index) {
          resolved.node.style = styleWithSvgMarkup(resolved.node.style || '', traced.svg, '0')
          recordChanged(id)
        }
        if (out !== undefined && out !== null) {
          if (Array.isArray(out.trace) === false) out.trace = []
          out.trace.push(Object.assign({ frame: index, id: id }, summarizeTraceForAi(traced.metrics)))
        }
        notes.push('traceFrame ' + id + '[' + index + '] → ' + traced.svg.length + ' chars')
        continue
      }

      if (kind === 'exportSvgVideo') {
        const zip = packSvgVideoZip(clipDir)
        const outName =
          typeof op.out === 'string' && op.out.length > 0
            ? op.out
            : basenamePath(drawioPath).replace(/\.(?:drawio|drawai)$/i, '') + '-' + resolved.meta.clip + '.svgvideo.zip'
        if (typeof opctx.writeWorkspaceFile !== 'function') {
          throw new Error(where + ': cannot write export file')
        }
        const written = await opctx.writeWorkspaceFile(outName, zip, where)
        if (out !== undefined && out !== null) {
          if (Array.isArray(out.media) === false) out.media = []
          out.media.push({ op: kind, id: id, path: written, bytes: zip.length })
        }
        notes.push('exportSvgVideo ' + id + ' → ' + written)
        continue
      }

      if (kind === 'exportMediaSource') {
        const source = findSourceFile(clipDir, manifest)
        if (source === null) throw new Error(where + ': no source.* video in clip')
        const outName =
          typeof op.out === 'string' && op.out.length > 0
            ? op.out
            : basenamePath(drawioPath).replace(/\.(?:drawio|drawai)$/i, '') + '-' + resolved.meta.clip + '-' + source.rel
        if (typeof opctx.writeWorkspaceFile !== 'function') {
          throw new Error(where + ': cannot write export file')
        }
        const buf = await readFile(source.abs)
        const written = await opctx.writeWorkspaceFile(outName, buf, where)
        if (out !== undefined && out !== null) {
          if (Array.isArray(out.media) === false) out.media = []
          out.media.push({ op: kind, id: id, path: written, bytes: buf.length })
        }
        notes.push('exportMediaSource ' + id + ' → ' + written)
        continue
      }
    }

    throw new Error(
      'ops[' + i + '] unknown op ' + JSON.stringify(kind) +
        '. Supported: addNode, addEdge, setLabel, setLabelPos, setStyle, setEdge, order, duplicate, addLayer, setLayer, setLayerProps, move, remove, highlight, ' +
        'listFrames, getFrame, setFrame, appendFrames, setMediaMeta, importMedia, extractFrames, traceFrame, exportSvgVideo, exportMediaSource',
    )
  }
  // 结构化返回"这次到底动了什么"：模型要用新建的 id（或确认改到了谁）时不必解析 summary 文本。
  if (out !== undefined && out !== null) {
    out.created = created
    out.changed = changed
    out.removed = removed
  }
  return notes
}
