/**
 * 字号档位（菜单里可点的那几个；「默认」不在表里，它等于删掉 fontSize 键）。
 * 落盘是 drawio 的 `fontSize`，所以档位只是 UI 的便利值，不限制用户/AI 写别的数。
 */
const FONT_SIZE_PRESETS = [10, 12, 14, 18, 24]

/** 手动输入字号的允许范围（档位之外的任意整数都行，但太小/太大没有意义）。 */
const FONT_SIZE_MIN = 8
const FONT_SIZE_MAX = 72

/**
 * 手工输入的字号 → 可用的整数；认不出或超范围就夹到边界；空/非法返回 null（调用方忽略）。
 *
 * 纯函数：命令行自测能直接断言"输入 0 会变成 8、输入 999 会变成 72、输入 abc 直接忽略"，
 * 而不是只在浏览器里试。小数四舍五入到整数（drawio 的字号是整数）。
 */
function clampFontSize(value) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (text.length === 0) return null
  const n = Number(text)
  if (!Number.isFinite(n)) return null
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(n)))
}

/** 元素库：draw.io 那套形状词汇的可用子集。分区是飞书式可插入区块，不是"编辑→成组"。 */
const SHAPE_LIBRARY = [
  { shape: 'rect', get label() { return drawaiT('矩形') } },
  { shape: 'rounded', get label() { return drawaiT('圆角矩形') } },
  { shape: 'text', get label() { return drawaiT('文字') } },
  { shape: 'section', get label() { return drawaiT('分区') } },
  { shape: 'stadium', get label() { return drawaiT('胶囊 / 起止') } },
  { shape: 'ellipse', get label() { return drawaiT('椭圆') } },
  { shape: 'diamond', get label() { return drawaiT('判定') } },
  { shape: 'parallelogram', get label() { return drawaiT('数据') } },
  { shape: 'cylinder', get label() { return drawaiT('数据库') } },
  { shape: 'document', get label() { return drawaiT('文档') } },
  { shape: 'hexagon', get label() { return drawaiT('六边形') } },
  // 内容是一段**内嵌 SVG 标记**的节点（不是标签文字）：图标/logo/示意图这类
  // 流程图词汇表里没有的东西用它画。落盘是 drawio 原生的图片形状，桌面版也看得见。
  { shape: 'svg', get label() { return drawaiT('SVG 图形') } },
  // 内嵌位图（png/jpeg/gif/webp）：复制粘贴 / 拖放进画布；落盘同样是 shape=image + data URI。
  { shape: 'image', get label() { return drawaiT('图片') } },
  // 视频播放器：海报落盘为 svg image；帧/源片在旁路 *.media/<clip>/。
  { shape: 'video', get label() { return drawaiT('视频') } },
]

/**
 * 形状族：飞书侧栏"悬停/选中后只换同类型"。
 * 基础图形（矩形/圆角/菱形…）互相对换，算一族；文字 / 分区 / SVG / 图片 / 线条各自成族。
 * 注意：线条的 kind（rounded/sharp…）与节点 shape 名会撞车，线条族只用 EDGE_LINE_LIBRARY，
 * 不要靠 shapeFamilyOf('rounded') 判断（那永远是图形族）。
 */
function shapeFamilyOf(shape) {
  if (shape === 'table') return 'table'
  if (shape === 'text') return 'text'
  if (shape === 'section' || shape === 'swimlane') return 'section'
  if (shape === 'svg') return 'svg'
  if (shape === 'image') return 'image'
  if (shape === 'video') return 'video'
  return 'shape'
}

/** 外链图片虽然按矩形占位显示，也不能作为基础图形换形。 */
function isBasicShapeStyle(style) {
  return shapeFamilyOf(nodeShapeFromStyle(style)) === 'shape' &&
    imageValueFromStyle(style) === null && styleGet(style, 'shape', null) !== 'image'
}

function shapesInFamily(family) {
  if (family === 'edge') {
    const out = []
    for (let i = 0; i < EDGE_LINE_LIBRARY.length; i += 1) {
      out.push({ shape: EDGE_LINE_LIBRARY[i].kind, label: EDGE_LINE_LIBRARY[i].label })
    }
    return out
  }
  const out = []
  for (let i = 0; i < SHAPE_LIBRARY.length; i += 1) {
    if (shapeFamilyOf(SHAPE_LIBRARY[i].shape) === family) out.push(SHAPE_LIBRARY[i])
  }
  return out
}

function shapeLabelOf(shape) {
  for (let i = 0; i < SHAPE_LIBRARY.length; i += 1) {
    if (SHAPE_LIBRARY[i].shape === shape) return SHAPE_LIBRARY[i].label
  }
  return String(shape)
}

/**
 * 线条族的四种线型（与内核 styleWithLineKind 的 kind 对齐）。
 * 落成独立线时两端都不接节点；选中已有连线时换这一族 = 改线型。
 */
const EDGE_LINE_LIBRARY = [
  { kind: 'rounded', get label() { return drawaiT('折线') } },
  { kind: 'sharp', get label() { return drawaiT('直角折线') } },
  { kind: 'straight', get label() { return drawaiT('直线') } },
  { kind: 'curved', get label() { return drawaiT('曲线') } },
]

function isEdgeLineKind(kind) {
  for (let i = 0; i < EDGE_LINE_LIBRARY.length; i += 1) {
    if (EDGE_LINE_LIBRARY[i].kind === kind) return true
  }
  return false
}

function edgeLineLabelOf(kind) {
  for (let i = 0; i < EDGE_LINE_LIBRARY.length; i += 1) {
    if (EDGE_LINE_LIBRARY[i].kind === kind) return EDGE_LINE_LIBRARY[i].label
  }
  return String(kind)
}

/**
 * 右侧元素条只放**族入口**（图形 / 文字 / 分区 / SVG / 图片 / 线条），同族变体进侧面板。
 * `shape` 是该族落下时的缺省子形状（线条族里是缺省线型）；`icon` 见 railIcon。
 */
const RAIL_FAMILIES = [
  { family: 'shape', shape: 'rounded', get label() { return drawaiT('图形') }, icon: 'shape' },
  { family: 'text', shape: 'text', get label() { return drawaiT('文字') }, icon: 'text' },
  { family: 'section', shape: 'section', get label() { return drawaiT('分区') }, icon: 'section' },
  { family: 'svg', shape: 'svg', get label() { return drawaiT('SVG 图形') }, icon: 'image' },
  { family: 'image', shape: 'image', get label() { return drawaiT('图片') }, icon: 'photo' },
  { family: 'video', shape: 'video', get label() { return drawaiT('视频') }, icon: 'video' },
  { family: 'edge', shape: 'rounded', get label() { return drawaiT('线条') }, icon: 'edge' },
]

/**
 * 元素条线稿图标（描边 currentColor，与飞书侧栏同一套观感）。
 * @param {'shape'|'text'|'section'|'image'|'photo'|'edge'|'line-rounded'|'line-sharp'|'line-straight'|'line-curved'} kind
 */
function railIcon(kind) {
  const svg = (children) =>
    React.createElement(
      'svg',
      {
        width: 22,
        height: 22,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.75,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      children,
    )
  if(kind==='audio')return svg(React.createElement('path',{d:'M9 18V5l11-2v13M9 8l11-2M9 18a3 2 0 1 1-3-2 3 2 0 0 1 3 2zm11-2a3 2 0 1 1-3-2 3 2 0 0 1 3 2z'}))
  if (kind === 'shape') {
    return svg(React.createElement('rect', { x: 4, y: 6, width: 16, height: 12, rx: 3 }))
  }
  if (kind === 'text') {
    return svg(React.createElement('path', { d: 'M6 6.5h12M12 6.5V18' }))
  }
  if (kind === 'table') return svg(React.createElement('path', { d: 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14M15 5v14' }))
  if (kind === 'tasks') {
    return svg([
      React.createElement('path', { key: 'checks', d: 'M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2' }),
      React.createElement('path', { key: 'rows', d: 'M10 6h11M10 12h11M10 18h11' }),
    ])
  }
  if (kind === 'section') {
    // 叠框：分区 / 容器（对应飞书侧栏的重叠矩形）。
    return svg([
      React.createElement('rect', { key: 'a', x: 3.5, y: 4.5, width: 12, height: 10, rx: 1.5 }),
      React.createElement('rect', { key: 'b', x: 8.5, y: 9.5, width: 12, height: 10, rx: 1.5 }),
    ])
  }
  if (kind === 'image') {
    // SVG 图形族：矢量笔迹 + 锚点（别做成风景相框，免得和「图片」撞车）。
    return svg([
      React.createElement('path', { key: 'p', d: 'M5 16.5C8 10 11 7.5 14.5 7.5c2.2 0 4 .8 5.5 2.2' }),
      React.createElement('circle', { key: 'a', cx: 5, cy: 16.5, r: 1.5 }),
      React.createElement('circle', { key: 'b', cx: 14.5, cy: 7.5, r: 1.5 }),
      React.createElement('path', { key: 'pen', d: 'M16.2 4.2l3.6 3.6-1.1 1.1-3.6-3.6z' }),
    ])
  }
  if (kind === 'photo') {
    // 位图/粘贴图片：相框 + 山峦（侧栏「图片」入口）。
    return svg([
      React.createElement('rect', { key: 'f', x: 4, y: 4, width: 16, height: 16, rx: 2 }),
      React.createElement('circle', { key: 's', cx: 9.5, cy: 9, r: 1.6 }),
      React.createElement('path', { key: 'm', d: 'M5 17l4.5-5 3 3.5 2-2.5L19 17' }),
    ])
  }
  if (kind === 'video') {
    // 视频：圆角屏 + 播放三角。
    return svg([
      React.createElement('rect', { key: 'f', x: 3, y: 6, width: 18, height: 12, rx: 2 }),
      React.createElement('path', { key: 'p', d: 'M10 9.5 L10 14.5 L15 12 Z', fill: 'currentColor', stroke: 'none' }),
    ])
  }
  if (kind === 'shotcards') return svg([React.createElement('rect', { key: 'back', x: 3, y: 3, width: 14, height: 11, rx: 2 }), React.createElement('rect', { key: 'front', x: 7, y: 9, width: 14, height: 12, rx: 2 }), React.createElement('path', { key: 'play', d: 'M12 12l5 3-5 3z' })])
  // 整片风格：三联色卡 + 一条节奏线
  if (kind === 'mgstyles') return svg([
    React.createElement('rect', { key: 'a', x: 3, y: 4, width: 6, height: 9, rx: 1.5 }),
    React.createElement('rect', { key: 'b', x: 9.5, y: 4, width: 6, height: 9, rx: 1.5 }),
    React.createElement('rect', { key: 'c', x: 16, y: 4, width: 5, height: 9, rx: 1.5 }),
    React.createElement('path', { key: 'beat', d: 'M3 19h4l2-3 3 5 3-7 2 5h4' }),
  ])
  if (kind === 'edge') {
    // 线条族入口：对齐参考图的直角折线 + 开叉箭头。
    return svg([
      React.createElement('path', { key: 'p', d: 'M3.5 16.5 H9.5 V7.5 H16' }),
      React.createElement('path', { key: 'a', d: 'M13.2 5.2 L17.2 7.5 L13.2 9.8' }),
    ])
  }
  return svg(React.createElement('circle', { cx: 12, cy: 12, r: 6 }))
}

/**
 * 线条族气泡里的线型缩略图（44×30 视口）。
 * 画法对齐参考图：等宽描边、开叉 V 箭头（不是实心三角）。
 */
function railLineKindIcon(kind) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  }
  // 开叉箭头朝右（尖在 tip）。
  const arrowRight = (tipX, tipY) =>
    React.createElement('path', Object.assign({ key: 'a' }, common, {
      d: 'M' + (tipX - 5) + ' ' + (tipY - 3.2) + ' L' + tipX + ' ' + tipY + ' L' + (tipX - 5) + ' ' + (tipY + 3.2),
    }))
  // 开叉箭头朝右上（直线用）。
  const arrowNE = (tipX, tipY) =>
    React.createElement('path', Object.assign({ key: 'a' }, common, {
      d: 'M' + (tipX - 5.2) + ' ' + (tipY + 1) + ' L' + tipX + ' ' + tipY + ' L' + (tipX - 1) + ' ' + (tipY + 5.2),
    }))
  if (kind === 'straight') {
    // 参考图上：左下 → 右上对角线 + 箭头
    return [
      React.createElement('path', Object.assign({ key: 'p' }, common, { d: 'M7 24 L33.5 10.5' })),
      arrowNE(36, 9),
    ]
  }
  if (kind === 'sharp') {
    // 参考图中：右 → 上 → 右，直角折 + 箭头
    return [
      React.createElement('path', Object.assign({ key: 'p' }, common, { d: 'M5 21 H15 V10 H32' })),
      arrowRight(36, 10),
    ]
  }
  if (kind === 'curved') {
    // 参考图下：上走再平滑拐到右 + 箭头
    return [
      React.createElement('path', Object.assign({ key: 'p' }, common, { d: 'M11 25 V15 Q11 10 16 10 H32' })),
      arrowRight(36, 10),
    ]
  }
  // rounded / 折线：正交折线，拐角更圆（与直角折线区分）
  return [
    React.createElement('path', Object.assign({ key: 'p' }, common, { d: 'M5 21 H13 Q18 21 18 16 V13 Q18 10 23 10 H32' })),
    arrowRight(36, 10),
  ]
}

function defaultShapeOfFamily(family, preferred) {
  const pref = typeof preferred === 'string' ? preferred : ''
  if (pref.length > 0 && shapeFamilyOf(pref) === family) return pref
  for (let i = 0; i < RAIL_FAMILIES.length; i += 1) {
    if (RAIL_FAMILIES[i].family === family) return RAIL_FAMILIES[i].shape
  }
  return 'rounded'
}

function familyLabelOf(family) {
  for (let i = 0; i < RAIL_FAMILIES.length; i += 1) {
    if (RAIL_FAMILIES[i].family === family) return RAIL_FAMILIES[i].label
  }
  return String(family)
}

/**
 * 换形状时用的样式（右键里的形状格、与「改成某个形状」共用）。
 *
 * svg 是唯一一个"形状决定不了内容"的形状：手上没有内容就先塞一张占位图，
 * 否则换过去只会得到一个空框。
 */
function styleForShapePick(style, shape) {
  const next = styleWithNodeShape(style, shape)
  if (shape === 'svg' && svgMarkupFromStyle(next) === null) return styleWithSvgMarkup(next, DEFAULT_SVG_MARKUP)
  return next
}

// 调色板（8 个经典色）由样式内核的 PALETTE 提供，见文件顶部从 styleKernel 的解构 ——
// 这里不再留第二份"颜色名 → 十六进制"的表，否则两边迟早会漂移。

/**
 * 菜单里"当前值"要用到的几个中文名。与选项行用的是**同一份表**（下面那些 row 也读它），
 * 所以"当前值显示什么"和"下拉里有什么"不会各说一套。
 */
const PALETTE_LABELS = { get plain() { return drawaiT('默认') }, get blue() { return drawaiT('蓝') }, get green() { return drawaiT('绿') }, get orange() { return drawaiT('橙') }, get yellow() { return drawaiT('黄') }, get red() { return drawaiT('红') }, get purple() { return drawaiT('紫') }, get grey() { return drawaiT('灰') } }
const LINE_KIND_LABELS = { get straight() { return drawaiT('直线') }, get sharp() { return drawaiT('直角折线') }, get rounded() { return drawaiT('圆角折线') }, get curved() { return drawaiT('曲线') } }
const DASH_LABELS = { get solid() { return drawaiT('实线') }, get dashed() { return drawaiT('虚线') }, get dotted() { return drawaiT('点线') } }
const ARROW_LABELS = { get end() { return drawaiT('→ 单向') }, get both() { return drawaiT('↔ 双向') }, get none() { return drawaiT('— 无箭头') }, get start() { return drawaiT('← 反向') } }

/**
 * 右键菜单里每一类的**当前值**文字。
 *
 * 菜单不再把每一类的全部选项铺出来（形状 10 个缩略图 + 配色 8 个色块 + 字号 6 个 +
 * 线型 4 个 + 样式 3 个 + 箭头 4 个 —— 一屏全是按钮），改成"一类一行、只显示当前值 ▾"，
 * 点开才铺选项。这里只负责算那行文字：纯函数，能被命令行自测直接断言。
 *
 * @param {string} style 节点的或连线的 style 串
 * @param {string} kind 'shape' | 'color' | 'fontSize' | 'line' | 'dash' | 'arrow'
 */
function styleSummary(style, kind) {
  const s = typeof style === 'string' ? style : ''
  if (kind === 'shape') {
    const shape = nodeShapeFromStyle(s)
    for (let i = 0; i < SHAPE_LIBRARY.length; i += 1) if (SHAPE_LIBRARY[i].shape === shape) return SHAPE_LIBRARY[i].label
    return shape
  }
  if (kind === 'color') {
    // 独立文字没有填充/描边：它的"配色"就是字色（见 styleWithTextColorName）。
    const isText = nodeShapeFromStyle(s) === 'text'
    const name = isText ? textColorNameFromStyle(s) : colorNameFromStyle(s)
    if (name !== null) return PALETTE_LABELS[name] === undefined ? name : PALETTE_LABELS[name]
    // 认不出的颜色（drawio 文件里本来就只有十六进制）：把那个值原样给人看，别显示"未知"。
    const hex = isText ? styleGet(s, 'fontColor', null) : styleGet(s, 'fillColor', null) !== null ? styleGet(s, 'fillColor', null) : styleGet(s, 'strokeColor', null)
    return hex === null ? drawaiT('默认') : String(hex)
  }
  if (kind === 'fontColor') {
    // 字色：命中调色板给中文名，认不出的十六进制把那个值给人看（drawio 文件里本来就只有十六进制）。
    const name = textColorNameFromStyle(s)
    if (name !== null) return PALETTE_LABELS[name] === undefined ? name : PALETTE_LABELS[name]
    const hex = styleGet(s, 'fontColor', null)
    return hex === null ? drawaiT('默认') : String(hex)
  }
  if (kind === 'fontSize') {
    const n = styleNumber(s, 'fontSize', null)
    return n === null ? drawaiT('默认') : String(n)
  }
  if (kind === 'line') return LINE_KIND_LABELS[lineKindFromStyle(s)]
  if (kind === 'dash') return DASH_LABELS[dashFromStyle(s)]
  if (kind === 'arrow') return ARROW_LABELS[arrowFromStyle(s)]
  return ''
}

const STANDARD_COLORS = [
  ['#ffffff', '白'], ['#f5f5f5', '浅灰'], ['#e1d5e7', '浅紫'], ['#eff4ff', '冰蓝'],
  ['#d7def4', '浅靛蓝'], ['#d5e8d4', '浅绿'], ['#fff2cc', '浅黄'], ['#f8cecc', '浅红'],
  ['#000000', '黑'], ['#6b7280', '灰'], ['#bcc0c7', '银灰'], ['#8567c9', '紫'],
  ['#517bc8', '蓝'], ['#5364aa', '靛蓝'], ['#4e9a66', '绿'], ['#d8b953', '金黄'], ['#ef4444', '红'],
  ['#ffe6cc', '浅橙'], ['#ccfbf1', '浅青绿'], ['#cffafe', '浅青'], ['#f97316', '橙'],
  ['#14b8a6', '青绿'], ['#ec4899', '粉'], ['#92400e', '棕'],
]

function normalizeCustomColor(value) {
  const text = String(value || '').trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(text)) return text
  if (/^#[0-9a-f]{3}$/.test(text)) return '#' + text.slice(1).split('').map((c) => c + c).join('')
  return null
}

function customColorList(value) {
  return Array.isArray(value) ? Array.from(new Set(value.map(normalizeCustomColor).filter((color) => color !== null))) : []
}

/** 色板默认展示标准颜色，自定义取色仅作为添加入口。 */
function positionStylePanel(details, panel, anchor, vw, vh, width, height) {
  const toolbar = details.closest('.drawai-type-tools')
  const above = anchor.top - height - 12
  const below = anchor.bottom + 12
  let top = below + height > vh - 8 && above >= 8 ? above : below
  let left = anchor.left - 12
  if (toolbar) {
    // Open away from the selected object. On a short viewport use the free
    // space at the side of the controls before covering the edited label.
    const rect = toolbar.getBoundingClientRect()
    const up = toolbar.dataset.side === 'above'
    if (up && above >= 8) top = above
    else if (!up && below + height <= vh - 8) top = below
    else if (rect.right + width + 16 <= vw || rect.left >= width + 16) {
      left = rect.right + width + 16 <= vw ? rect.right + 8 : rect.left - width - 8
      top = rect.top
    }
  }
  panel.style.left = Math.max(8, Math.min(left, vw - width - 8)) + 'px'
  panel.style.top = Math.max(8, Math.min(top, vh - height - 8)) + 'px'
}

function ColorPalette(props) {
  const [draft, setDraft] = React.useState(() => normalizeCustomColor(props.value) || '#3b82f6')
  const [customOpen, setCustomOpen] = React.useState(false)
  const detailsRef = React.useRef(null)
  const panelRef = React.useRef(null)
  const closeTimerRef = React.useRef(null)
  const custom = customColorList(props.customColors)
  const normalized = normalizeCustomColor(draft)
  const positionPanel = () => {
    const details = detailsRef.current
    const panel = panelRef.current
    if (details === null || panel === null || !details.open) return
    if (typeof panel.showPopover === 'function' && !panel.matches(':popover-open')) panel.showPopover()
    const anchor = details.getBoundingClientRect()
    const preferredWidth = props.options && props.label === drawaiT('字号') ? 156 : 320
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight
    panel.style.width = Math.min(preferredWidth, Math.max(0, vw - 16)) + 'px'
    panel.style.maxHeight = Math.max(0, vh - 16) + 'px'
    const width = panel.offsetWidth || preferredWidth, height = panel.getBoundingClientRect().height
    positionStylePanel(details, panel, anchor, vw, vh, width, height)
  }
  const close = () => {
    if (closeTimerRef.current !== null) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null }
    if (detailsRef.current !== null) detailsRef.current.open = false
    const panel = panelRef.current
    if (panel !== null && typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) panel.hidePopover()
  }
  const keepOpen = () => {
    if (closeTimerRef.current !== null) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null }
    if (detailsRef.current !== null) { detailsRef.current.open = true; positionPanel() }
  }
  const scheduleClose = () => {
    const active = document.activeElement
    if (panelRef.current !== null && active && active.tagName === 'INPUT' && panelRef.current.contains(active)) return
    if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(close, 220)
  }
  React.useEffect(() => {
    const onOutside = (event) => {
      if (detailsRef.current !== null && !detailsRef.current.contains(event.target)) close()
    }
    document.addEventListener('pointerdown', onOutside, true)
    window.addEventListener('resize', close)
    return () => { document.removeEventListener('pointerdown', onOutside, true); window.removeEventListener('resize', close); if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current) }
  }, [])
  React.useEffect(() => { positionPanel() }, [customOpen, custom.length])
  const choose = (color, event) => {
    props.onPick(color)
  }
  const swatch = (color, name) => React.createElement('button', {
    key: color, type: 'button', className: 'drawai-palette-swatch',
    'aria-label': props.label + '：' + name, 'aria-pressed': (color === 'none' ? props.value === 'none' : normalizeCustomColor(props.value) === color),
    title: name + ' ' + color, style: { background: color },
    onClick: (event) => choose(color, event),
  })
  return React.createElement('details', { ref: detailsRef, className: 'drawai-color-palette', name: props.group,
    onPointerEnter: props.clickOnly ? undefined : keepOpen, onPointerLeave: props.clickOnly ? undefined : scheduleClose,
    onToggle: (event) => {
      if (event.target !== event.currentTarget) return
      if (event.currentTarget.open) { if (typeof props.onOpen === 'function') props.onOpen(); positionPanel() }
      else close()
    },
  },
    React.createElement('summary', { 'aria-label': props.label, title: props.label,
      onClick: (event) => { event.preventDefault(); if (props.clickOnly && detailsRef.current?.open) close(); else keepOpen() }, onFocus: props.clickOnly ? undefined : keepOpen,
    },
      React.createElement('span', { className: 'drawai-tool-icon' },
        props.icon || (props.kind === 'font' ? React.createElement('span', { className: 'drawai-font-icon', style: { borderColor: normalizeCustomColor(props.value) || 'currentColor' } }, 'A')
          : React.createElement('span', { className: 'drawai-color-preview' + (props.value === 'none' ? ' none' : '') + (props.kind === 'stroke' ? ' stroke' : ''),
            style: props.kind === 'stroke' ? { borderColor: normalizeCustomColor(props.value) || 'currentColor' } : { background: normalizeCustomColor(props.value) || undefined },
          })),
        React.createElement('span', { className: 'drawai-color-caret' }, '⌃')),
      React.createElement('span', { className: 'drawai-color-label' }, props.label)),
    React.createElement('div', { ref: panelRef, popover: 'manual', className: 'drawai-palette-panel', role: 'group', 'aria-label': drawaiT('{label}面板', { label: props.label }),
      onPointerEnter: props.clickOnly ? undefined : keepOpen, onPointerLeave: props.clickOnly ? undefined : scheduleClose,
      onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } },
    },
      props.options ? React.createElement(React.Fragment, null,
        React.createElement('div', { className: 'drawai-popover-title' }, props.label === drawaiT('形状') ? drawaiT('更改图形') : props.label),
        React.createElement('div', { className: props.label === drawaiT('形状') ? 'drawai-shape-options' : 'drawai-choice-options' },
          props.options.map(([value, label, icon]) => React.createElement('button', {
            key: value, type: 'button', className: 'drawai-choice-button' + (props.value === value ? ' on' : ''),
            'aria-label': props.label + '：' + label, 'aria-pressed': props.value === value, title: label,
            onClick: () => props.onChange(value),
          }, icon || label)),
        ), props.footer,
      ) : React.createElement(React.Fragment, null,
      props.header,
      React.createElement('div', { className: 'drawai-palette-grid' }, swatch('none', drawaiT('无颜色')), STANDARD_COLORS.map(([color, name]) => swatch(color, drawaiT(name)))),
      React.createElement('div', { className: 'drawai-palette-grid drawai-palette-custom' }, custom.map((color) => swatch(color, color)),
        React.createElement('button', { type: 'button', className: 'drawai-palette-plus', 'aria-label': drawaiT('添加自定义颜色'), 'aria-expanded': customOpen,
          onClick: () => setCustomOpen(!customOpen), title: drawaiT('添加自定义颜色'),
        }, '+')),
      customOpen ? React.createElement('div', { className: 'drawai-palette-add' },
        React.createElement('input', { type: 'color', 'aria-label': drawaiT('选择自定义颜色'), value: normalized || '#3b82f6', onChange: (event) => setDraft(event.target.value) }),
        React.createElement('input', { type: 'text', 'aria-label': drawaiT('自定义颜色 HEX'), value: draft, placeholder: '#RRGGBB', maxLength: 7,
          'aria-invalid': normalized === null, onChange: (event) => setDraft(event.target.value),
          onKeyDown: (event) => { event.stopPropagation(); if (event.key === 'Enter' && !event.isComposing) event.preventDefault() },
        }),
        React.createElement('button', { type: 'button', className: 'drawai-btn', disabled: normalized === null,
          onClick: (event) => { if (normalized !== null) { props.onSaveColor(normalized); choose(normalized, event); setCustomOpen(false) } },
        }, drawaiT('添加并应用')),
      ) : null,
      customOpen && normalized === null ? React.createElement('div', { className: 'drawai-palette-hint', role: 'status' }, drawaiT('请输入 #RGB 或 #RRGGBB 格式的颜色')) : null,
      typeof props.onOpacityChange === 'function' ? React.createElement('div', { className: 'drawai-palette-opacity' },
        React.createElement('div', { className: 'drawai-palette-opacity-label' }, drawaiT('不透明度'), React.createElement('span', null, props.opacity === '' ? drawaiT('混合') : props.opacity + '%')),
        React.createElement('input', { type: 'range', min: 0, max: 100, step: 1, 'aria-label': drawaiT('{label}不透明度', { label: props.label }),
          value: props.opacity === '' ? 100 : Number(props.opacity), onChange: (event) => props.onOpacityChange(Number(event.target.value)),
          onPointerUp: props.onOpacityEnd, onKeyUp: props.onOpacityEnd,
        }),
      ) : null,
      ),
    ),
  )
}

/** 图层名（没名字的用"第 N 层"兜底，与 drawio 的面板一致：它也只显示空名字）。 */
function layerLabelOf(layer, index) {
  if (layer === null || layer === undefined) return ''
  const name = typeof layer.name === 'string' ? layer.name : ''
  return name.length > 0 ? name : drawaiT('第 {index} 层', { index: index + 1 })
}

/** 缩略图独立读图层内容；隐藏图层仍有预览，不改变原文档。 */
function layerPreviewDoc(doc, layerId) {
  const source = doc || { nodes: [], edges: [], layers: [] }
  const layers = Array.isArray(source.layers) ? source.layers.filter((layer) => layer && typeof layer.id === 'string') : []
  const firstId = layers.length > 0 ? layers[0].id : null
  const belongs = (cell) => (cell.layer || firstId) === layerId
  const nodes = (source.nodes || []).filter(belongs).map((node) => Object.assign({}, node))
  const ownIds = new Set(nodes.map((node) => node.id))
  const allNodes = new Map((source.nodes || []).map((node) => [node.id, node]))
  const edges = (source.edges || []).filter(belongs).map((edge) => {
    const copy = Object.assign({}, edge)
    for (const [end, point] of [['from', 'sourcePoint'], ['to', 'targetPoint']]) {
      if (copy[end] && !ownIds.has(copy[end])) {
        const node = allNodes.get(copy[end])
        if (node) { const box = nodeBoxOf(node); copy[point] = { x: box.x + box.w / 2, y: box.y + box.h / 2 } }
        delete copy[end]
      }
    }
    return copy
  })
  const labels = (source.labels || []).filter(belongs).map((label) => Object.assign({}, label))
  const ids = new Set(nodes.concat(edges, labels).map((cell) => cell.id))
  return Object.assign({}, source, { nodes, edges, labels,
    layers: layers.filter((layer) => layer.id === layerId).map((layer) => Object.assign({}, layer, { visible: true, locked: false })),
    drawOrder: Array.isArray(source.drawOrder) ? source.drawOrder.filter((id) => ids.has(id)) : undefined,
  })
}

function layerActionIcon(kind) {
  const paths = {
    eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    hidden: 'M3 3l18 18 M9 6.4A13 13 0 0 1 12 6c6.5 0 10 6 10 6a19 19 0 0 1-3 3.5 M6 7.5A19 19 0 0 0 2 12s3.5 6 10 6a13 13 0 0 0 5-1',
    lock: 'M7 10V7a5 5 0 0 1 10 0v3 M6 10h12v11H6z M12 14v3',
    unlock: 'M7 10V7a5 5 0 0 1 9-3 M6 10h12v11H6z M12 14v3',
    more: 'M5 12h.01 M12 12h.01 M19 12h.01',
    edit: 'M4 16l12-12 4 4L8 20H4z M14 6l4 4',
  }
  return React.createElement('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: kind === 'more' ? 4 : 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    React.createElement('path', { d: paths[kind] || paths.more }))
}

function LayerThumbnail(props) {
  const makePreview = () => layerPreviewDoc(props.doc, props.id)
  const preview = typeof React.useMemo === 'function' ? React.useMemo(makePreview, [props.doc, props.id]) : makePreview()
  if (preview.nodes.length + preview.edges.length + preview.labels.length === 0) return React.createElement('span', { className: 'drawai-layer-empty' }, drawaiT('空图层'))
  return renderDiagram(preview, props.mode, props.uid, { current: null }, { showGrid: false }, computeFitView(contentBounds(preview), 1.4))
}

function LayersPanel(props) {
  const [query, setQuery] = React.useState('')
  const [edit, setEdit] = React.useState(null)
  const [moreId, setMoreId] = React.useState(null)
  const editRef = React.useRef(null)
  const layers = (props.doc && Array.isArray(props.doc.layers) ? props.doc.layers : []).filter((layer) => layer && typeof layer.id === 'string')
  const startEdit = (id, name) => { editRef.current = { id, name, original: name, done: false }; setEdit({ id, name }); setMoreId(null) }
  const finishEdit = (name, cancel) => {
    const current = editRef.current
    if (current === null || current.done) return
    current.done = true
    setEdit(null)
    if (!cancel && String(name).trim() !== current.original) props.onRename(current.id, String(name).trim())
  }
  // 在宿主关闭下拉之前提交草稿；直接卸载输入框不保证触发 blur。
  React.useEffect(() => {
    const commitOutside = (event) => {
      const current = editRef.current
      if (current === null || current.done) return
      if (event.target && typeof event.target.closest === 'function' && event.target.closest('.drawai-layer-name-input')) return
      finishEdit(current.name, false)
    }
    document.addEventListener('pointerdown', commitOutside, true)
    return () => document.removeEventListener('pointerdown', commitOutside, true)
  }, [])
  const ownCount = (id) => {
    const first = layers.length > 0 ? layers[0].id : null
    return (props.doc.nodes || []).concat(props.doc.edges || []).filter((cell) => (cell.layer || first) === id).length
  }
  const rows = layers.map((layer, index) => {
    const name = layerLabelOf(layer, index)
    if (!name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) return null
    const active = layer.id === props.activeId
    const editing = edit !== null && edit.id === layer.id
    const nextLayer = layers.length > 1 ? layers[index < layers.length - 1 ? index + 1 : index - 1] : null
    const iconButton = (label, icon, onClick) => React.createElement('button', { type: 'button', className: 'drawai-layer-icon', 'aria-label': label + ' ' + name, title: label, onClick }, layerActionIcon(icon))
    return React.createElement('div', { key: layer.id, className: 'drawai-layer-entry' },
      React.createElement('div', { className: 'drawai-layer-row' + (active ? ' active' : '') + (layer.visible === false ? ' hidden' : '') },
        React.createElement('button', { type: 'button', className: 'drawai-layer-thumb', 'aria-label': drawaiT('设为当前图层 ') + name, onClick: () => props.onSelect(layer.id) },
          React.createElement(LayerThumbnail, { doc: props.doc, id: layer.id, mode: props.mode, uid: props.uid + '-layer-' + index })),
        React.createElement('div', { className: 'drawai-layer-namebox' },
          editing ? React.createElement('input', { className: 'drawai-layer-name-input', 'aria-label': drawaiT('图层名称'), autoFocus: true, value: edit.name,
            onFocus: (event) => event.target.select(), onChange: (event) => { if (editRef.current) editRef.current.name = event.target.value; setEdit({ id: layer.id, name: event.target.value }) },
            onBlur: (event) => finishEdit(event.target.value, false),
            onKeyDown: (event) => {
              event.stopPropagation()
              if (event.isComposing || event.keyCode === 229) return
              if (event.key === 'Enter') { event.preventDefault(); finishEdit(event.target.value, false) }
              if (event.key === 'Escape') { event.preventDefault(); finishEdit(event.target.value, true) }
            },
          }) : React.createElement('button', { type: 'button', className: 'drawai-layer-name', title: name, onClick: () => props.onSelect(layer.id), onDoubleClick: () => startEdit(layer.id, name) }, name),
          React.createElement('span', { className: 'drawai-layer-meta' }, (active ? drawaiT('当前 · ') : '') + ownCount(layer.id) + drawaiT(' 个元素')),
        ),
        iconButton(layer.visible === false ? drawaiT('显示') : drawaiT('隐藏'), layer.visible === false ? 'hidden' : 'eye', () => props.onVisible(layer.id)),
        iconButton(layer.locked ? drawaiT('解锁') : drawaiT('锁定'), layer.locked ? 'lock' : 'unlock', () => props.onLocked(layer.id)),
        iconButton(drawaiT('重命名'), 'edit', () => startEdit(layer.id, name)),
        iconButton(drawaiT('更多'), 'more', () => setMoreId(moreId === layer.id ? null : layer.id)),
      ),
      moreId === layer.id ? React.createElement('div', { className: 'drawai-layer-more' },
        React.createElement('button', { type: 'button', className: 'drawai-btn', disabled: nextLayer === null, onClick: () => { props.onRemove(layer.id); setMoreId(null) } }, drawaiT('合并并删除图层')),
        React.createElement('span', null, nextLayer ? drawaiT('内容将并入「') + layerLabelOf(nextLayer, layers.indexOf(nextLayer)) + '」' : drawaiT('保留至少一个图层')),
      ) : null,
    )
  }).filter(Boolean)
  const selectedCount = filterEditableIds(props.doc, props.selectedIds || []).length
  return React.createElement('div', { className: 'drawai-layers-panel' },
    React.createElement('div', { className: 'drawai-panel-heading' }, drawaiT('图层'), React.createElement('span', null, layers.length)),
    layers.length > 8 ? React.createElement('input', { className: 'drawai-panel-input', type: 'search', 'aria-label': drawaiT('搜索图层'), placeholder: drawaiT('搜索图层'), value: query, onChange: (event) => setQuery(event.target.value) }) : null,
    React.createElement('div', { className: 'drawai-layer-list' }, rows.length > 0 ? rows : React.createElement('div', { className: 'drawai-note' }, layers.length === 0 ? drawaiT('打开或新建画布后显示图层') : drawaiT('没有匹配的图层'))),
    React.createElement('div', { className: 'drawai-layer-footer' },
      React.createElement('button', { type: 'button', className: 'drawai-btn', disabled: !props.doc, onClick: () => {
        const id = props.onCreate()
        if (id) { setQuery(''); startEdit(id, drawaiT('图层 ') + (layers.length + 1)) }
      } }, drawaiT('＋ 新建图层')),
      selectedCount > 0 ? React.createElement('label', { className: 'drawai-layer-move' }, drawaiT('移动选中项（') + selectedCount + '）',
        React.createElement('select', { 'aria-label': drawaiT('移动到图层'), value: '', onChange: (event) => props.onMove(event.target.value) },
          React.createElement('option', { value: '', disabled: true }, drawaiT('选择目标图层')),
          layers.map((layer, index) => React.createElement('option', { key: layer.id, value: layer.id, disabled: layer.locked === true }, layerLabelOf(layer, index) + (layer.locked ? drawaiT('（已锁定）') : ''))),
        )) : null,
    ),
  )
}

/** 选区工具栏「绘制」面板正文（嵌在悬停悬浮卡片里）。 */
function VideoTracePanel(props) {
  const panelRef = React.useRef(null)
  React.useEffect(() => { if (!props.inline) panelRef.current?.focus() }, [])
  const [options, setOptions] = React.useState(() => Object.assign({ range: 'clip', from: 0, end: 5, fps: 12, resolution: '480', width: 1024,
    level: 'medium', preset: 'default', colors: 12, removeBg: false }, props.initialOptions || props.job && props.job.options || {}))
  const job = props.job
  const [submitting, setSubmitting] = React.useState(false)
  const [submitError, setSubmitError] = React.useState('')
  const busy = submitting || job && job.busy
  const changeOptions = (patch) => {
    const next = Object.assign({}, options, patch)
    setOptions(next)
    if (props.onOptionsChange) props.onOptionsChange(next)
  }
  const field = (key, label, choices, min, max, step) => React.createElement('label', { className: 'drawai-export-field' },
    React.createElement('span', null, label), React.createElement(choices ? 'select' : 'input', {
      'aria-label': label, value: options[key], disabled: busy, type: choices ? undefined : 'number', min, max, step,
      onChange: (event) => changeOptions({ [key]: choices || event.target.value === '' ? event.target.value : Number(event.target.value) }),
    }, choices ? choices.map(([value, text]) => React.createElement('option', { key: value, value }, text)) : undefined))
  let estimate = drawaiT('填写范围后可估算帧数；完整视频的实际时长将在开始时读取。')
  let invalid = ''
  try {
    const knownDuration = Number(props.source && props.source.duration)
    const end = options.end === '' ? knownDuration : Number(options.end)
    const duration = knownDuration > 0 ? knownDuration : (options.range === 'clip' && end > 0 ? end : Math.max(1, Number(options.from) + 1))
    const plan = videoTracePlan(options, duration, Number(props.source?.w) || 1920, Number(props.source?.h) || 1080)
    if (knownDuration > 0 || (options.range === 'clip' && options.end !== '')) {
      estimate = drawaiT('预计 ') + plan.count.toLocaleString() + drawaiT(' 帧，') + plan.w + '×' + plan.h + 'px。' + (knownDuration > 0 ? '' : drawaiT('实际以源视频尺寸和时长为准。'))
    }
  } catch (error) { invalid = error.message }
  return React.createElement('div', { ref: panelRef, tabIndex: props.inline ? undefined : -1, className: props.inline ? 'drawai-video-trace-inline' : 'drawai-video-preview', role: props.inline ? 'group' : 'dialog', 'aria-modal': props.inline ? undefined : true, 'aria-label': drawaiT('视频分段复刻'),
    style: props.inline ? undefined : { alignItems: 'center', justifyContent: 'center' },
    onKeyDown: (event) => { event.stopPropagation(); if (event.key === 'Escape') { if (busy) { if (props.onCancel) props.onCancel() } else props.onClose() } },
    onPointerDown: (event) => event.stopPropagation() },
    React.createElement('div', { className: 'drawai-export-panel', style: props.inline ? undefined : { padding: '20px', width: '360px', maxWidth: '100%', boxSizing: 'border-box', maxHeight: '100%', overflow: 'auto', borderRadius: '12px' } },
      React.createElement('div', { className: 'drawai-popover-title' }, drawaiT('视频分段复刻')),
      field('range', drawaiT('复刻范围'), [['clip', drawaiT('指定时间范围')], ['all', drawaiT('完整视频')]]),
      options.range === 'clip' ? field('from', drawaiT('开始时间（秒）'), null, 0, undefined, 'any') : null,
      options.range === 'clip' ? field('end', drawaiT('结束时间（秒，留空到结尾）'), null, 0, undefined, 'any') : null,
      field('fps', drawaiT('帧率（fps）'), null, 0.01, undefined, 'any'),
      field('resolution', drawaiT('采样画质'), [['480', drawaiT('快速 · 长边 480px')], ['887', drawaiT('标准 · 长边 887px')], ['1440', drawaiT('高清 · 长边 1440px')], ['0', drawaiT('原始尺寸')], ['custom', drawaiT('自定义长边')]]),
      options.resolution === 'custom' ? field('width', drawaiT('自定义长边（px）'), null, 1, 16384, 1) : null,
      field('level', drawaiT('碎片数量'), [['low', drawaiT('低')], ['medium', drawaiT('中')], ['high', drawaiT('高')]]),
      field('preset', drawaiT('画风'), [['default', drawaiT('碎片色块')], ['lineart', drawaiT('保留线稿')], ['photo', drawaiT('照片色块')], ['simple', drawaiT('大块简化')]]),
      field('colors', drawaiT('颜色数'), [[6, drawaiT('6 色')], [12, drawaiT('12 色')], [18, drawaiT('18 色')], [24, drawaiT('24 色')]]),
      React.createElement('label', { className: 'drawai-export-check' }, React.createElement('input', {
        type: 'checkbox', checked: options.removeBg, disabled: busy,
        onChange: (event) => changeOptions({ removeBg: event.target.checked }),
      }), drawaiT('去除背景')),
      React.createElement('div', { className: 'drawai-export-info', role: 'status' }, invalid || estimate),
      React.createElement('div', { className: 'drawai-export-info' }, drawaiT('画质、帧率和范围由你决定。提高尺寸、帧率或时长会增加处理时间与文件大小；小视频不放大。原视频保留，结果不含音轨。')),
      job ? React.createElement('div', { role: job.error ? 'alert' : 'status', 'aria-live': 'polite' }, job.message) : null,
      submitError ? React.createElement('div', { role: 'alert', className: 'drawai-err' }, submitError) : null,
      // 排队模式只给 queued/onStart/onClose，提交中 busy=true 但还没有 job：进度条退化为不确定态。
      busy ? React.createElement('progress', { value: job ? job.done || 0 : undefined, max: job ? job.total || 1 : undefined, 'aria-label': drawaiT('视频复刻进度'), style: { width: '100%' } }) : null,
      job && job.svg ? React.createElement('img', { src: 'data:image/svg+xml,' + encodeURIComponent(job.svg), alt: drawaiT('最近完成的 SVG 帧'), style: { width: '100%', maxHeight: '180px', objectFit: 'contain' } }) : null,
      React.createElement('div', { className: 'drawai-layer-footer' },
        props.inline ? null : React.createElement('button', { type: 'button', className: 'drawai-btn', onClick: busy ? props.onCancel : props.onClose }, busy ? drawaiT('取消复刻') : drawaiT('关闭')),
        React.createElement('button', { type: 'button', className: 'drawai-btn drawai-primary-btn', disabled: busy || !!invalid,
          onClick: async () => {
            setSubmitting(true); setSubmitError('')
            try { await props.onStart(options) }
            catch (error) { setSubmitError(String(error.message || error)) }
            finally { setSubmitting(false) }
          } }, job && job.error ? drawaiT('重新复刻') : props.queued ? drawaiT('加入绘制队列') : drawaiT('让大肥鱼开始画画！')))))
}

function ImageTracePanel(props) {
  const initial = props.initialOptions || {}
  const [level, setLevel] = React.useState(initial.level || 'medium')
  const [preset, setPreset] = React.useState(initial.preset || 'default')
  const [colors, setColors] = React.useState(String(initial.colors || 12))
  const [removeBg, setRemoveBg] = React.useState(initial.removeBg === true)
  const [state, setState] = React.useState({ busy: false, error: '' })
  const alive = React.useRef(true)
  React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const change = (key, setter, value) => {
    setter(value); setState({ busy: false, error: '' })
    if (props.onOptionsChange) props.onOptionsChange(Object.assign({ level, preset, colors: Number(colors), removeBg }, { [key]: key === 'colors' ? Number(value) : value }))
  }
  const choice = (field, label, value, options, setter) => React.createElement('label', { className: 'drawai-export-field' },
    React.createElement('span', null, label), React.createElement('select', {
      'aria-label': label, value, disabled: state.busy, onChange: (event) => change(field, setter, event.target.value),
    }, options.map(([key, text]) => React.createElement('option', { key, value: key }, text))))
  return React.createElement('div', { className: 'drawai-export-panel' },
    React.createElement('div', { className: 'drawai-popover-title' }, drawaiT('图像绘制')),
    choice('level', drawaiT('碎片数量'), level, [['low', drawaiT('低 · 较少碎片')], ['medium', drawaiT('中 · 适中碎片')], ['high', drawaiT('高 · 较多碎片')]], setLevel),
    choice('preset', drawaiT('画风'), preset, [['default', drawaiT('碎片色块')], ['lineart', drawaiT('保留线稿')], ['photo', drawaiT('照片色块')], ['simple', drawaiT('大块简化')]], setPreset),
    choice('colors', drawaiT('颜色数'), colors, [['6', drawaiT('6 色')], ['12', drawaiT('12 色')], ['18', drawaiT('18 色')], ['24', drawaiT('24 色')]], setColors),
    React.createElement('label', { className: 'drawai-export-check' },
      React.createElement('input', { type: 'checkbox', checked: removeBg, disabled: state.busy, 'aria-label': drawaiT('去除背景'), onChange: (event) => change('removeBg', setRemoveBg, event.target.checked) }), drawaiT('去除背景')),
    React.createElement('div', { className: 'drawai-export-info' }, drawaiT('先分析原图，再从大色块到细节逐步展示复刻过程；原图保留，结果在右侧新建 SVG。')),
    state.error ? React.createElement('div', { role: 'alert', className: 'drawai-export-info' }, state.error) : null,
    React.createElement('div', { className: 'drawai-layer-footer' },
      React.createElement('button', { type: 'button', className: 'drawai-btn drawai-primary-btn', disabled: state.busy, onClick: async () => {
        if (state.busy) return
        setState({ busy: true, error: '' })
        try {
          const selectedOptions = { level, preset, colors: Number(colors), removeBg }
          if (props.onEnqueue) await props.onEnqueue(selectedOptions)
          else {
            const result = await props.onGenerate(selectedOptions)
            await props.onApply(result)
          }
          if (alive.current) setState({ busy: false, error: '' })
        } catch (error) {
          if (alive.current) setState({ busy: false, error: String(error.message || error) })
        }
      } }, state.busy ? drawaiT('大肥鱼正在分析原图…') : props.onEnqueue ? drawaiT('加入绘制队列') : drawaiT('让大肥鱼开始画画！'))),
  )
}

/** Keep floating tools near their canvas anchor and within the visible window. */
// The same controls work for a single editor and a selection of labels.
function typeAlignIcon(value) {
  const h = React.createElement
  const vertical = ['top', 'middle', 'bottom'].includes(value)
  const paths = {
    left: 'M4 5h16M4 10h10M4 15h16M4 20h12',
    center: 'M4 5h16M7 10h10M4 15h16M6 20h12',
    right: 'M4 5h16M10 10h10M4 15h16M8 20h12',
    top: 'M3 4h18M6 9h12M6 13h12M6 17h7',
    middle: 'M3 12h18M6 8h12M6 16h12',
    bottom: 'M3 20h18M6 7h12M6 11h12M6 15h7',
  }
  return h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': true },
    h('path', { d: paths[value] || paths.left, stroke: 'currentColor', fill: 'none', strokeLinecap: 'round', strokeWidth: vertical ? 1.8 : 2 }))
}

function TextSettings({ cells, change, reset, edgeOnly = false }) {
  const h = React.createElement
  const value = (key, fallback) => {
    const read = cell => styleGet(cell.style || '', key, typeof fallback === 'function' ? fallback(cell) : fallback)
    const first = read(cells[0])
    return cells.every(cell => read(cell) === first) ? first : ''
  }
  const options = (key, label, choices, fallback, icons) => {
    const current = value(key, fallback)
    return h('div', { className: 'drawai-type-row' },
      h('span', null, label),
      h('div', { className: 'drawai-type-options', role: 'group', 'aria-label': label }, choices.map(([id, title]) =>
        h('button', { key: id, type: 'button', title, 'aria-label': title, 'aria-pressed': current === id,
          onClick: () => change({ [key]: id || null }) }, icons ? typeAlignIcon(id) : title))))
  }
  const numberField = (key, label, min, max, step, suffix, fallback) => {
    const raw = value(key, fallback)
    const v = raw === '' ? '' : Math.round((key === 'lineHeight' && Number(raw) > 10 ? Number(raw) / 100 : Number(raw)) * 100) / 100
    return h('label', null, label, h('span', null, h('input', {
      key: key + v, type: 'number', min, max, step, defaultValue: v, placeholder: drawaiT('混合'), 'aria-label': label,
      onBlur: event => {
        const number = event.currentTarget.valueAsNumber
        const next = Number.isFinite(number) ? clampNumber(number, min, max) : v
        event.currentTarget.value = String(next)
        if (next !== v) change({ [key]: String(next) })
      },
      onKeyDown: event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') event.currentTarget.value = String(v)
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.blur()
        }
      },
    }), suffix))
  }
  const families = [['', drawaiT('系统默认')], ['Microsoft YaHei', drawaiT('微软雅黑')], ['PingFang SC', drawaiT('苹方')], ['SimSun', drawaiT('宋体')],
    ['KaiTi', drawaiT('楷体')], ['Noto Sans CJK SC', drawaiT('思源黑体')], ['Arial', 'Arial'], ['Georgia', 'Georgia'], ['Consolas', 'Consolas']]
  const family = value('fontFamily', '')
  if (family && !families.some(([key]) => key === family)) families.push([family, family])
  const textOnly = cells.every(cell => nodeShapeFromStyle(cell.style || '') === 'text')
  return h('div', { className: 'drawai-type-settings' },
    h('div', { className: 'drawai-type-heading' }, h('strong', null, drawaiT('文字排版')),
      h('button', { type: 'button', onClick: reset, title: drawaiT('清除所选文字或整个标签的格式') }, drawaiT('清除格式'))),
    h('label', { className: 'drawai-type-row' }, drawaiT('字体'),
      h('select', { 'aria-label': drawaiT('字体'), value: family, onChange: event => change({ fontFamily: event.target.value || null }) },
        families.map(([key, title]) => h('option', { key, value: key, style: { fontFamily: key || 'inherit' } }, title)))),
    !edgeOnly && options('align', drawaiT('水平对齐'), [['left', drawaiT('左对齐')], ['center', drawaiT('居中对齐')], ['right', drawaiT('右对齐')]], n => labelInsetsOf(n).align, true),
    !edgeOnly && (!textOnly || value('drawaiTextFit', 'fixed') === 'fixed') && options('verticalAlign', drawaiT('垂直对齐'), [['top', drawaiT('顶端对齐')], ['middle', drawaiT('垂直居中')], ['bottom', drawaiT('底端对齐')]], n => labelInsetsOf(n).verticalAlign, true),
    h('div', { className: 'drawai-type-spacing' },
      numberField('lineHeight', drawaiT('行高'), 1, 3, .1, drawaiT('倍'), String(14 / 12)),
      numberField('letterSpacing', drawaiT('字距'), -2, 40, .5, 'px', '0'),
      numberField('paragraphSpacing', drawaiT('段距'), 0, 160, 2, 'px', '0')),
    edgeOnly ? null : textOnly ? options('drawaiTextFit', drawaiT('文字框'), [['auto', drawaiT('自动宽度')], ['wrap', drawaiT('固定宽度')], ['fixed', drawaiT('固定大小')]], 'fixed')
      : options('whiteSpace', drawaiT('换行'), [['wrap', drawaiT('自动换行')], ['nowrap', drawaiT('不换行')]], 'wrap'))
}

function CanvasShortcuts({ onClose }) {
  const dialogRef = React.useRef(null)
  const h = React.createElement
  React.useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    return () => { if (dialog.open) dialog.close?.() }
  }, [])
  const groups = [
    [drawaiT('移动视野'), [
      [drawaiT('平移'), drawaiT('空格 + 拖动'), drawaiT('中键拖动')], [drawaiT('适应全部'), 'Shift + 1'], [drawaiT('适应选区'), 'Shift + 2'],
      [drawaiT('实际大小'), 'Ctrl + 0'], [drawaiT('放大或缩小'), drawaiT('Ctrl + 加号 / 减号')],
    ]],
    [drawaiT('创建与连线'), [
      [drawaiT('选择工具'), 'V'], [drawaiT('文字'), 'T', drawaiT('双击空白处')], [drawaiT('矩形 / 椭圆'), 'R / O'],
      [drawaiT('创建相邻节点'), drawaiT('单击连接点')], [drawaiT('连接到已有节点'), drawaiT('拖动连接点')],
      [drawaiT('改接起点 / 终点'), drawaiT('拖动绿色 / 红色圆点')], [drawaiT('自由移动端点'), drawaiT('Alt + 拖动')],
    ]],
    [drawaiT('选择与排列'), [
      [drawaiT('增减选中项'), drawaiT('Shift + 单击')], [drawaiT('复制选区'), 'Ctrl + D', drawaiT('Alt + 拖动')], [drawaiT('沿单轴移动'), drawaiT('Shift + 拖动')],
      [drawaiT('临时关闭吸附'), drawaiT('拖动后按 Alt')], [drawaiT('微移 1 像素'), drawaiT('Shift + 方向键')],
    ]],
    [drawaiT('编辑文字'), [
      [drawaiT('全选文字 / 在末尾编辑'), 'Enter / F2'], [drawaiT('粗体、斜体、下划线'), 'Ctrl + B / I / U'],
      [drawaiT('粘贴纯文本'), 'Ctrl + Shift + V'], [drawaiT('换行 / 完成'), 'Enter / Ctrl + Enter'], [drawaiT('取消本次编辑'), 'Esc'],
    ]],
  ]
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || '')
  return h('dialog', { className: 'drawai-keyhelp', ref: dialogRef, 'aria-label': drawaiT('画布快捷键'),
    onCancel: event => { event.preventDefault(); onClose() },
    onClick: event => { if (event.target === event.currentTarget) onClose() },
    onKeyDown: event => {
      if (['Escape', '?', '？'].includes(event.key)) { event.preventDefault(); onClose() }
      event.stopPropagation()
    },
  }, h('div', { className: 'drawai-keyhelp-inner' },
    h('div', { className: 'drawai-keyhelp-title' }, h('strong', null, drawaiT('画布快捷键')),
      h('button', { type: 'button', 'aria-label': drawaiT('关闭快捷键'), onClick: onClose }, '×')),
    h('div', { className: 'drawai-keyhelp-groups' }, groups.map(([title, rows]) =>
      h('section', { key: title }, h('strong', null, title),
        rows.map(([label, ...keys]) => h('div', { key: label }, h('span', null, label),
          ...keys.map(key => h('kbd', { key }, mac ? key.replace('Ctrl', '⌘').replace('Alt', '⌥') : key))))))),
    h('p', null, drawaiT('在画布上按 ? 打开或收起。拖到画布边缘稍作停留，可继续向外移动。'))))
}

function NodeToolCard(props) {
  const ref = React.useRef(null)
  const metrics = React.useRef(null)
  const reposition = React.useRef(null)
  const { canvasRef, children, fallbackTop, selection, ...attributes } = props
  ;(React.useLayoutEffect || React.useEffect)(() => {
    const panel = ref.current
    if (!panel) return
    if (typeof panel.showPopover === 'function' && !panel.matches(':popover-open')) panel.showPopover()
    // Reuse the last measured footprint while only the camera changes. Reading
    // layout after every SVG viewBox update forces a full synchronous reflow.
    reposition.current = (measure = true) => {
      const canvas = canvasRef.current
      if (!canvas) return
      if (measure || !metrics.current) metrics.current = {
        anchor: canvas.getBoundingClientRect(), width: panel.offsetWidth || 0, height: panel.offsetHeight || 0,
      }
      const margin = 8
      const { anchor, width, height } = metrics.current
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight
      const preferredLeft = anchor.left + (selection ? selection.center - width / 2 : parseFloat(props.style.left) || 0)
      let preferredTop = anchor.top + (parseFloat(props.style.top) || 0)
      const alternativeTop = anchor.top + Number(fallbackTop)
      if (selection) {
        const gap = selection.editing ? 12 : 34
        const above = anchor.top + selection.top - gap - height
        const below = anchor.top + selection.bottom + gap
        const canUseBelow = below + height <= Math.min(anchor.bottom, viewportHeight) - margin
        preferredTop = !canUseBelow || (!selection.preferBelow && above >= Math.max(margin, anchor.top + margin)) ? above : below
        panel.dataset.side = preferredTop === above ? 'above' : 'below'
      } else if (preferredTop < margin && Number.isFinite(Number(fallbackTop)) && alternativeTop + height <= viewportHeight - margin) preferredTop = alternativeTop
      const leftLimit = selection ? Math.max(margin, anchor.left + margin) : margin
      const rightLimit = selection ? Math.min(viewportWidth, anchor.right) - width - margin : viewportWidth - width - margin
      panel.style.left = Math.max(leftLimit, Math.min(preferredLeft, rightLimit)) + 'px'
      panel.style.top = Math.max(margin, Math.min(preferredTop, viewportHeight - height - margin)) + 'px'
    }
    reposition.current(typeof ResizeObserver !== 'function')
  })
  // Parent refs attach after a child layout effect on a shared mount.
  React.useEffect(() => {
    const panel = ref.current, canvas = canvasRef.current
    if (!panel || !canvas) return
    const position = () => reposition.current?.()
    if (!metrics.current) position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(position) : null
    observer?.observe(canvas)
    observer?.observe(panel)
    return () => { observer?.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); metrics.current = null }
  }, [canvasRef])
  return React.createElement('div', { ...attributes, ref, popover: 'manual',
    style: { position: 'fixed', inset: 'auto', margin: 0, maxWidth: 'calc(100vw - 16px)', ...props.style },
    onPointerDown: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(),
    onKeyDown: (event) => event.stopPropagation() }, children)
}

/** 选区工具栏的共享悬停卡片：图片绘制、视频绘制和导出复用同一交互。 */
function ToolbarPopover(props) {
  const detailsRef = React.useRef(null)
  const panelRef = React.useRef(null)
  const closeTimerRef = React.useRef(null)
  const disabled = props.disabled === true
  const label = props.label || drawaiT('绘制')
  const positionPanel = () => {
    const details = detailsRef.current
    const panel = panelRef.current
    if (details === null || panel === null || !details.open || disabled) return
    if (typeof panel.showPopover === 'function' && !panel.matches(':popover-open')) panel.showPopover()
    const anchor = details.getBoundingClientRect()
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight
    panel.style.width = Math.min(352, Math.max(0, vw - 16)) + 'px'
    panel.style.maxHeight = Math.max(0, vh - 16) + 'px'
    const width = panel.offsetWidth || 352, height = panel.getBoundingClientRect().height
    positionStylePanel(details, panel, anchor, vw, vh, width, height)
  }
  const close = () => {
    if (closeTimerRef.current !== null) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null }
    if (detailsRef.current !== null) detailsRef.current.open = false
    const panel = panelRef.current
    if (panel !== null && typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) panel.hidePopover()
  }
  const keepOpen = () => {
    if (disabled) return
    if (closeTimerRef.current !== null) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null }
    if (detailsRef.current !== null) { detailsRef.current.open = true; positionPanel() }
  }
  const scheduleClose = () => {
    const active = document.activeElement
    if (props.renderPanel && panelRef.current && active && ['INPUT', 'SELECT', 'TEXTAREA'].includes(active.tagName) && panelRef.current.contains(active)) return
    if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(close, 220)
  }
  React.useEffect(() => {
    const onOutside = (event) => {
      if (detailsRef.current !== null && !detailsRef.current.contains(event.target)) close()
    }
    document.addEventListener('pointerdown', onOutside, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', onOutside, true)
      window.removeEventListener('resize', close)
      if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current)
    }
  }, [])
  const icon = props.icon || React.createElement('svg', { width: 22, height: 22, viewBox: '0 0 24 24', 'aria-hidden': true },
    React.createElement('path', { d: 'M4 17.5V20h2.5L17 9.5 14.5 7 4 17.5z', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round' }),
    React.createElement('path', { d: 'M13.2 8.3l2.5 2.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
    React.createElement('path', { d: 'M4 4h7M4 8h4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))
  return React.createElement('details', {
    ref: detailsRef, className: 'drawai-color-palette' + (disabled ? ' disabled' : ''), name: props.group,
    onPointerEnter: props.clickOnly ? undefined : keepOpen, onPointerLeave: props.clickOnly ? undefined : scheduleClose,
    onToggle: (event) => {
      if (event.target !== event.currentTarget) return
      if (disabled) { event.currentTarget.open = false; return }
      if (event.currentTarget.open) positionPanel()
      else close()
    },
  },
    React.createElement('summary', {
      'aria-label': label, 'aria-disabled': disabled,
      title: disabled ? props.disabledTitle || drawaiT('请先导入图片文件后再绘制') : label,
      onClick: (event) => { event.preventDefault(); if (!disabled) { if (props.clickOnly && detailsRef.current?.open) close(); else keepOpen() } },
      onFocus: props.clickOnly ? undefined : keepOpen,
    },
      React.createElement('span', { className: 'drawai-tool-icon' }, icon,
        React.createElement('span', { className: 'drawai-color-caret' }, '⌃')),
      React.createElement('span', { className: 'drawai-color-label' }, label)),
    disabled ? null : React.createElement('div', {
      ref: panelRef, popover: 'manual', className: 'drawai-palette-panel', role: 'group', 'aria-label': drawaiT('{label}面板', { label }),
      onPointerEnter: props.clickOnly ? undefined : keepOpen, onPointerLeave: props.clickOnly ? undefined : scheduleClose,
      onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } },
    }, props.renderPanel ? props.renderPanel(close) : React.createElement(ImageTracePanel, {
      key: props.source && props.source.id, source: props.source,
      onGenerate: (options) => props.onGenerate(props.source, options),
      onEnqueue: props.onEnqueue ? async (options) => { const job = await props.onEnqueue(props.source, options); close(); return job } : undefined,
      onApply: (result) => { props.onApply(props.source, result); close() },
    })),
  )
}

const ImageTraceControl = ToolbarPopover

function VideoTraceStatusCard(props) {
  const [collapsed, setCollapsed] = React.useState(false)
  const job = props.job
  const percent = Math.min(100, Math.round((job.done || 0) / Math.max(1, job.total || 1) * 100))
  return React.createElement('section', { className: 'drawai-video-task-card', role: 'region', 'aria-label': drawaiT('视频复刻任务'),
    onPointerDown: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation(),
  }, React.createElement('div', { className: 'drawai-trace-card-heading' },
    React.createElement('span', null, job.busy ? drawaiT('视频复刻 · ') + percent + '%' : job.error ? drawaiT('视频复刻失败') : drawaiT('视频复刻')),
    React.createElement('div', { className: 'drawai-trace-card-actions' },
      job.busy ? React.createElement('button', { type: 'button', className: 'drawai-trace-pin', onClick: props.onCancel }, drawaiT('取消')) :
        React.createElement('button', { type: 'button', className: 'drawai-trace-pin', onClick: props.onClose }, drawaiT('关闭')),
      React.createElement('button', { type: 'button', className: 'drawai-trace-pin', 'aria-label': collapsed ? drawaiT('展开复刻进度') : drawaiT('收起复刻进度'), 'aria-expanded': !collapsed,
        onClick: () => setCollapsed(!collapsed) }, collapsed ? drawaiT('展开') : drawaiT('收起')))),
    job.busy ? React.createElement('progress', { value: job.done || 0, max: job.total || 1, 'aria-label': drawaiT('视频复刻进度') }) : null,
    collapsed ? null : React.createElement('div', { className: 'drawai-video-task-detail' },
      React.createElement('div', { role: job.error ? 'alert' : 'status', 'aria-live': 'polite' }, job.message),
      job.busy && job.total > 1 ? React.createElement('small', null, (job.done || 0).toLocaleString() + ' / ' + job.total.toLocaleString() + drawaiT(' 帧')) : null,
      job.error && job.options ? React.createElement('button', { type: 'button', className: 'drawai-btn', onClick: props.onRetry }, drawaiT('重试复刻')) : null))
}

function VideoExportJobs(props) {
  const [collapsed, setCollapsed] = React.useState(false)
  if (!props.jobs.length) return null
  const button = (label, onClick) => React.createElement('button', { type: 'button', className: 'drawai-trace-pin', onClick }, label)
  return React.createElement('section', { className: 'drawai-video-task-card', role: 'region', 'aria-label': drawaiT('后台视频导出'),
    style: { top: 68, bottom: 'auto', left: 12, right: 'auto', width: 320, maxHeight: '45%', overflow: 'auto' },
    onPointerDown: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation(),
  }, React.createElement('div', { className: 'drawai-trace-card-heading' },
    React.createElement('strong', null, drawaiT('后台导出 · ') + props.jobs.length),
    button(collapsed ? drawaiT('展开') : drawaiT('收起'), () => setCollapsed(!collapsed))),
  collapsed ? null : props.jobs.map((job) => React.createElement('div', { key: job.token, className: 'drawai-video-task-detail' },
    React.createElement('strong', null, job.clip + ' · ' + job.format.toUpperCase() + ' · ' +
      ({ preparing: drawaiT('正在准备 FFmpeg'), queued: drawaiT('等待开始'), rendering: drawaiT('正在渲染'), encoding: drawaiT('正在编码'), done: drawaiT('已保存'), error: drawaiT('导出失败') }[job.status] || job.status)),
    job.message ? React.createElement('small', { role: 'status' }, job.message) : null,
    ['rendering', 'encoding'].includes(job.status) ? React.createElement('small', null,
      (job.status === 'rendering' ? job.received : job.encoded) + (job.count ? '/' + job.count : '') + drawaiT(' 帧；切换页面后仍会继续')) : null,
    job.path ? React.createElement('small', { style: { overflowWrap: 'anywhere', userSelect: 'text' } }, drawaiT('已保存：') + job.path) : null,
    job.error ? React.createElement('div', { className: 'drawai-err', role: 'alert' }, job.error) : null,
    React.createElement('div', { className: 'drawai-trace-card-actions' },
      job.error ? button(drawaiT('复制错误'), () => writeClipboardText(job.error).catch(() => {})) : null,
      job.status === 'done' ? button(drawaiT('下载文件'), () => props.onDownload(job)) : null,
      button(['done', 'error'].includes(job.status) ? drawaiT('移除记录') : drawaiT('取消导出'), () => props.onDiscard(job))))))
}

function DrawingQueuePanel(props) {
  const [, refresh] = React.useState(0)
  const [collapsed, setCollapsed] = React.useState(false)
  const [error, setError] = React.useState('')
  React.useEffect(() => drawingQueue.subscribe(() => refresh((value) => value + 1)), [])
  const jobs = drawingQueue.list(props.sessionId || '')
  if (!jobs.length) return null
  const paused = drawingQueue.isPaused(props.sessionId)
  const labels = { queued: drawaiT('等待绘制'), running: drawaiT('绘制中'), paused: drawaiT('已暂停'), cancelling: drawaiT('正在取消'), ready_to_apply: drawaiT('等待加入原画布'), applied: drawaiT('正在自动保存'), succeeded: drawaiT('已完成'), failed: drawaiT('失败'), cancelled: drawaiT('已取消') }
  const button = (label, action, disabled) => React.createElement('button', { key: label, type: 'button', className: 'drawai-trace-pin', disabled, onClick: action }, label)
  const done = jobs.filter((job) => ['succeeded', 'failed', 'cancelled'].includes(job.status))
  return React.createElement('section', { className: 'drawai-video-task-card', role: 'region', 'aria-label': drawaiT('绘制队列'),
    style: { width: 340, maxHeight: '55%', overflow: 'auto' },
    onPointerDown: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation(),
  }, React.createElement('div', { className: 'drawai-trace-card-heading' },
    React.createElement('span', null, drawaiT('绘制队列 · ') + jobs.filter((job) => !['succeeded', 'failed', 'cancelled'].includes(job.status)).length + drawaiT(' 项待完成')),
    button(collapsed ? drawaiT('展开') : drawaiT('收起'), () => setCollapsed(!collapsed))),
    collapsed ? null : React.createElement('div', null,
      React.createElement('div', { className: 'drawai-trace-card-actions' },
        button(paused ? drawaiT('继续队列') : drawaiT('暂停队列'), () => drawingQueue.pauseQueue(props.sessionId, !paused)),
        done.length ? button(drawaiT('清除已结束'), () => done.forEach((job) => drawingQueue.remove(job.id))) : null),
      React.createElement('small', null, paused ? drawaiT('当前任务继续；后续任务暂不启动。') : drawaiT('依次绘制；切换标签或对话可继续。刷新或重启会中断。')),
      error ? React.createElement('div', { className: 'drawai-err', role: 'alert' }, error) : null,
      jobs.map((job) => {
        const here = job.scope.path === props.path && job.scope.page === props.page
        const preview = job.kind === 'video' && job.status === 'running' ? canvasSessions.task(job.scope.sessionId, job.scope.path, job.scope.page).job?.svg : null
        const message = job.error || (job.pauseRequested ? drawaiT('等待当前在途帧完成后暂停') : job.status === 'running' ? job.message : '')
        return React.createElement('div', { key: job.id, className: 'drawai-video-task-detail', style: { borderTop: '1px solid #8883', paddingTop: 8 } },
          React.createElement('strong', null, job.label + ' · ' + (job.status === 'applied' && job.error ? drawaiT('自动保存失败') : labels[job.status])),
          React.createElement('small', null, String(job.scope.path).split(/[\\/]/).pop() + drawaiT(' · 第 {page} 页 · ', { page: job.scope.page + 1 }) + job.options.colors + drawaiT(' 色 / ') + job.options.level),
          job.status === 'running' && job.total > 1 ? React.createElement('progress', { value: job.done, max: job.total, 'aria-label': drawaiT('{label}绘制进度', { label: job.label }) }) : null,
          preview ? React.createElement('img', { src: 'data:image/svg+xml,' + encodeURIComponent(preview), alt: drawaiT('最近完成的绘制帧'), style: { width: '100%', maxHeight: 140, objectFit: 'contain' } }) : null,
          message ? React.createElement('div', { className: job.error ? 'drawai-err' : 'drawai-note', style: { whiteSpace: 'pre-wrap' } }, message) : null,
          React.createElement('div', { className: 'drawai-trace-card-actions', style: { flexWrap: 'wrap' } },
            job.status === 'queued' ? [button(drawaiT('上移'), () => drawingQueue.move(job.id, -1)), button(drawaiT('下移'), () => drawingQueue.move(job.id, 1)), button(drawaiT('暂停'), () => drawingQueue.pause(job.id))] : null,
            job.status === 'running' && job.kind === 'video' ? button(drawaiT('暂停'), () => drawingQueue.pause(job.id), job.pauseRequested) : null,
            job.status === 'paused' ? button(drawaiT('继续'), () => drawingQueue.resume(job.id)) : null,
            ['queued', 'running', 'paused'].includes(job.status) ? button(drawaiT('取消'), () => drawingQueue.cancel(job.id)) : null,
            ['failed', 'cancelled'].includes(job.status) ? button(drawaiT('重试'), () => { try { drawingQueue.retry(job.id); setError('') } catch (error) { setError(String(error.message || error)) } }) : null,
            job.error ? button(drawaiT('复制错误'), () => writeClipboardText(job.error).catch(() => {})) : null,
            job.status === 'applied' && job.error && here ? button(drawaiT('重试自动保存'), props.onSave) : null,
            job.status === 'ready_to_apply' && here ? button(drawaiT('加入画布'), props.onApply) : null,
            job.status === 'ready_to_apply' ? button(drawaiT('放弃结果'), () => {
              const owner = canvasSessions.task(job.scope.sessionId, job.scope.path, job.scope.page)
              if (owner.result?.taskId === job.id) canvasSessions.update(owner, { result: null })
              drawingQueue.discardReady(job.id)
            }) : null,
            ['ready_to_apply', 'applied'].includes(job.status) && !here ? React.createElement('small', null, drawaiT('返回原画布页面后会自动接收并保存')) : null))
      })))
}

function ExportPanel(props) {
  const saved = props.prefs && props.prefs.exportOptions || {}
  const [format, setFormat] = React.useState(saved.format === 'svg' ? 'svg' : 'png')
  const [scope, setScope] = React.useState('all')
  const [transparent, setTransparent] = React.useState(saved.transparent === true)
  const [scale, setScale] = React.useState([1, 2, 4].includes(saved.scale) ? saved.scale : 4)
  const [name, setName] = React.useState(() => String(props.path || 'diagram').split(/[\\/]/).pop().replace(/\.(?:drawio|drawai)$/i, ''))
  const [busy, setBusy] = React.useState(false)
  const [padding, setPadding] = React.useState(numberOr(saved.padding, 24))
  const [grid, setGrid] = React.useState(saved.grid === true)
  const [backgroundColor, setBackgroundColor] = React.useState(normalizeCustomColor(saved.backgroundColor) || '#ffffff')
  const [sizeMode, setSizeMode] = React.useState(saved.sizeMode === 'custom' ? 'custom' : 'scale')
  const [pixelWidth, setPixelWidth] = React.useState(saved.pixelWidth || 1024)
  const [pixelHeight, setPixelHeight] = React.useState(saved.pixelHeight || 768)
  const [lockAspect, setLockAspect] = React.useState(saved.lockAspect !== false)
  const [chosenLayers, setChosenLayers] = React.useState(props.activeLayerId ? [props.activeLayerId] : [])
  const [estimate, setEstimate] = React.useState({ status: 'idle' })
  const selected = Array.isArray(props.selectedIds) ? props.selectedIds : []
  const selection = scope === 'selection'
  const layers = props.doc && Array.isArray(props.doc.layers) ? props.doc.layers : []
  const layerIds = scope === 'current-layer' ? (props.activeLayerId ? [props.activeLayerId] : []) : scope === 'layers' ? chosenLayers.filter((id) => layers.some((layer) => layer.id === id)) : undefined
  const config = { format, transparent, scale, padding: Math.max(0, Math.min(2048, Number(padding) || 0)), grid, backgroundColor, lockAspect,
    ...(selection ? { ids: selected.slice() } : {}), ...(layerIds ? { layerIds } : {}),
    ...(sizeMode === 'custom' ? { pixelWidth: Number(pixelWidth), pixelHeight: Number(pixelHeight) } : {}) }
  const exportDoc = exportDocument(props.doc, config)
  const geometry = exportDoc ? exportGeometry(exportDoc, config) : { width: 1, height: 1 }
  const output = exportOutputSize(geometry.width, geometry.height, config)
  const ratio = geometry.width / geometry.height
  const hidden = hiddenLayerIds(exportDoc)
  const count = exportDoc ? exportDoc.nodes.concat(exportDoc.edges, exportDoc.labels || []).filter((cell) => !isHiddenCell(hidden, cell)).length : 0
  const invalid = !exportDoc || name.trim().length === 0 || (sizeMode === 'custom' && (!Number.isFinite(Number(pixelWidth)) || !(Number(pixelWidth) > 0) || !Number.isFinite(Number(pixelHeight)) || !(Number(pixelHeight) > 0)))
  const estimateKey = JSON.stringify(config)
  React.useEffect(() => {
    if (invalid || typeof props.onEstimate !== 'function') { setEstimate({ status: 'idle' }); return }
    let alive = true
    setEstimate({ status: 'loading' })
    const timer = setTimeout(() => {
      Promise.resolve(props.onEstimate(config)).then((result) => { if (alive) setEstimate({ status: 'ready', bytes: result.bytes }) },
        () => { if (alive) setEstimate({ status: 'error' }) })
    }, 400)
    return () => { alive = false; clearTimeout(timer) }
  }, [estimateKey, props.doc, props.mode, invalid])
  const field = (label, control) => React.createElement('label', { className: 'drawai-export-field' }, React.createElement('span', null, label), control)
  const choice = (label, value, options, change) => React.createElement('select', { 'aria-label': label, value, onChange: (event) => change(event.target.value) },
    options.map(([v, text, disabled]) => React.createElement('option', { key: v, value: v, disabled: disabled === true }, text)))
  const dimensions = (label, value, change) => React.createElement('label', { className: 'drawai-export-dimension' }, label,
    React.createElement('input', { type: 'number', min: 1, step: 1, 'aria-label': label, value, onChange: (event) => change(event.target.value), onKeyDown: (event) => event.stopPropagation() }))
  return React.createElement('div', { className: 'drawai-export-panel' },
    React.createElement('div', { className: 'drawai-panel-heading' }, drawaiT('导出')),
    React.createElement('div', { className: 'drawai-export-fields' },
      field(drawaiT('范围'), choice(drawaiT('导出范围'), scope, [['all', drawaiT('当前页 · 全部可见图层')], ['selection', drawaiT('当前选区（') + selected.length + '）', selected.length === 0],
        ['current-layer', drawaiT('当前图层'), !props.activeLayerId], ['layers', drawaiT('指定图层'), layers.length === 0]], setScope)),
      scope === 'layers' ? React.createElement('div', { className: 'drawai-export-layer-options' }, layers.map((layer, index) => React.createElement('label', { key: layer.id },
        React.createElement('input', { type: 'checkbox', 'aria-label': drawaiT('导出图层 ') + layerLabelOf(layer, index), checked: chosenLayers.includes(layer.id),
          onChange: (event) => setChosenLayers((current) => event.target.checked ? current.concat(layer.id) : current.filter((id) => id !== layer.id)) }), layerLabelOf(layer, index) + (layer.visible === false ? drawaiT('（隐藏）') : '')))) : null,
      field(drawaiT('格式'), choice(drawaiT('导出格式'), format, [['png', drawaiT('PNG 图片')], ['svg', drawaiT('SVG 矢量图')]], setFormat)),
      field(drawaiT('背景'), choice(drawaiT('导出背景'), transparent ? 'transparent' : 'paper', [['paper', drawaiT('保留背景')], ['transparent', drawaiT('透明')]], (value) => setTransparent(value === 'transparent'))),
      format === 'png' && sizeMode === 'scale' ? field(drawaiT('分辨率'), choice(drawaiT('导出分辨率'), String(scale), [[1, '1×'], [2, '2×'], [4, '4×']], (value) => setScale(Number(value)))) : null,
      field(drawaiT('文件名'), React.createElement('div', { className: 'drawai-export-filename' },
        React.createElement('input', { 'aria-label': drawaiT('导出文件名'), value: name, onChange: (event) => setName(event.target.value), onKeyDown: (event) => event.stopPropagation() }),
        React.createElement('span', null, '.' + format))),
      React.createElement('details', { className: 'drawai-export-advanced' }, React.createElement('summary', null, drawaiT('更多设置')),
        field(drawaiT('尺寸'), choice(drawaiT('导出尺寸方式'), sizeMode, [['scale', format === 'png' ? drawaiT('按倍数') : drawaiT('按内容')], ['custom', drawaiT('指定宽高')]], (value) => {
          if (value === 'custom' && sizeMode !== 'custom') { setPixelWidth(output.width); setPixelHeight(output.height) }
          setSizeMode(value)
        })),
        sizeMode === 'custom' ? React.createElement('div', { className: 'drawai-export-dimensions' },
          dimensions(drawaiT('宽度 px'), pixelWidth, (value) => { setPixelWidth(value); if (lockAspect && Number(value) > 0) setPixelHeight(Math.max(1, Math.round(Number(value) / ratio))) }),
          dimensions(drawaiT('高度 px'), pixelHeight, (value) => { setPixelHeight(value); if (lockAspect && Number(value) > 0) setPixelWidth(Math.max(1, Math.round(Number(value) * ratio))) }),
          React.createElement('label', { className: 'drawai-export-check' }, React.createElement('input', { type: 'checkbox', 'aria-label': drawaiT('保持宽高比'), checked: lockAspect, onChange: (event) => {
            setLockAspect(event.target.checked); if (event.target.checked && Number(pixelWidth) > 0) setPixelHeight(Math.max(1, Math.round(Number(pixelWidth) / ratio)))
          } }), drawaiT('保持宽高比')),
        ) : null,
        field(drawaiT('留白 px'), React.createElement('input', { type: 'number', min: 0, max: 2048, 'aria-label': drawaiT('四周留白'), value: padding, onChange: (event) => setPadding(event.target.value), onKeyDown: (event) => event.stopPropagation() })),
        React.createElement('label', { className: 'drawai-export-check' }, React.createElement('input', { type: 'checkbox', 'aria-label': drawaiT('导出网格'), checked: grid, onChange: (event) => setGrid(event.target.checked) }), drawaiT('显示网格')),
        !transparent ? React.createElement(ColorPalette, { label: drawaiT('背景色'), kind: 'fill', value: backgroundColor, group: 'drawai-export-color', customColors: props.prefs && props.prefs.customColors,
          onPick: setBackgroundColor, onSaveColor: (color) => props.onPrefs({ customColors: customColorList(customColorList(props.prefs && props.prefs.customColors).concat(color)) }),
        }) : null,
      ),
      React.createElement('div', { className: 'drawai-export-info', 'aria-live': 'polite' },
        format === 'png' ? output.width + ' × ' + output.height + ' px' : drawaiT('矢量格式 · ') + output.width + ' × ' + output.height,
        React.createElement('div', null, count + drawaiT(' 个对象 · 当前页 ') + (numberOr(props.pageIndex, 0) + 1)),
        estimate.status === 'ready' ? React.createElement('div', null, drawaiT('预计文件大小：') + (estimate.bytes < 1048576 ? (estimate.bytes / 1024).toFixed(1) + ' KB' : (estimate.bytes / 1048576).toFixed(2) + ' MB'))
          : React.createElement('div', null, estimate.status === 'loading' ? drawaiT('正在编码预估文件大小…') : estimate.status === 'error' ? drawaiT('暂时无法预估大小') : ''),
        output.limited ? React.createElement('div', null, drawaiT('尺寸已按浏览器容量限制等比缩小')) : null),
    ),
    React.createElement('div', { className: 'drawai-layer-footer' },
      React.createElement('button', { type: 'button', className: 'drawai-btn drawai-primary-btn', disabled: invalid || busy, onClick: () => {
        if (invalid || busy) return
        setBusy(true)
        props.onPrefs({ exportOptions: { format, transparent, scale, padding: config.padding, grid, backgroundColor, sizeMode, pixelWidth: Number(pixelWidth), pixelHeight: Number(pixelHeight), lockAspect } })
        const filename = name.trim().replace(/[\\/:*?"<>|]/g, '_').replace(/\.(png|svg)$/i, '') || 'diagram'
        props.onExport(Object.assign({}, config, { name: filename }))
      } }, busy ? drawaiT('正在导出…') : drawaiT('导出')),
    ),
  )
}

/**
 * 菜单行是同一个 children 数组里的兄弟，React 要求每个都带 key。
 * 各处 `rows.push(...)` 写法新旧不一，统一在这里补：已有 key 的保持原样，缺的按顺序生成。
 */
function keyedRows(rows) {
  return rows.map((row, index) =>
    row && typeof row === 'object' && row.type !== undefined && row.key == null ? elementWithKey(row, 'row-' + index) : row)
}

function menuTitle(text) {
  // 菜单行是同一个 children 数组里的兄弟，必须带 key；用文字派生，避免同一菜单里多个标题撞车。
  return React.createElement('div', { key: 'menu-title-' + String(text), className: 'drawai-menu-title' }, text)
}

/**
 * 字号行：节点标签、边标签、独立文字**共用**这一个控件（"文字的字号均可修改"）。
 *
 * 落盘还是 drawio 的 `fontSize` 键（缺省不写键）。「默认」= 删键回到各自缺省
 * （节点/文字 12、连线 10），其余是常用档位。
 */
function fontSizeRow(style, closeSelect, apply) {
  const current = styleNumber(style, 'fontSize', null)
  // 档位里**没有「默认」这一项**：它唯一的作用是删掉 fontSize 键，而看到的样子和"选中那个
  // 等价档位"完全一样（节点缺省 12、连线缺省 10 —— 两个都在下面这排档位里）。
  // 一个"选了等于没选"的选项只会让人犹豫。
  const items = FONT_SIZE_PRESETS.map((n) => [n, String(n)])
  const cells = items.map((it) =>
    React.createElement(
      'button',
      {
        key: 'fs-' + String(it[0]),
        className: 'drawai-btn' + (String(current) === String(it[0]) ? ' on' : ''),
        title: drawaiT('字号 ') + it[0] + 'px',
        onClick: () => {
          if (String(current) !== String(it[0])) apply(it[0])
          closeSelect()
        },
      },
      it[1],
    ),
  )
  // 手动调节：`−` [输入框] `＋` —— 档位之外的任意整数（8…72）都能用。
  // 输入框是**非受控**的：key 里带上当前值，值一变就重挂（于是步进之后显示的就是新值），
  // 而打字过程中不改文档（回车或失焦才落盘），与"双击改标签"同一套节奏。
  const commit = (raw, close) => {
    const next = clampFontSize(raw)
    if (next === null) return
    if (next !== current) apply(next)
    if (close === true) closeSelect()
  }
  const step = (delta) => {
    const base = current === null ? FONT_SIZE_PRESETS[1] : current
    const next = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, base + delta))
    if (next !== current) apply(next)
  }
  cells.push(
    React.createElement('button', { key: 'fs-minus', className: 'drawai-btn', title: drawaiT('小一号'), onClick: () => step(-1) }, '−'),
    React.createElement('input', {
      key: 'fs-input-' + String(current),
      className: 'drawai-fontsize',
      type: 'number',
      min: FONT_SIZE_MIN,
      max: FONT_SIZE_MAX,
      step: 1,
      defaultValue: current === null ? '' : String(current),
      placeholder: drawaiT('字号'),
      'aria-label': drawaiT('字号'),
      onKeyDown: (event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          commit(event.target.value, true)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          closeSelect()
        }
      },
      onBlur: (event) => commit(event.target.value, false),
    }),
    React.createElement('button', { key: 'fs-plus', className: 'drawai-btn', title: drawaiT('大一号'), onClick: () => step(1) }, '＋'),
  )
  return React.createElement('div', { className: 'drawai-fontrow' }, cells)
}

/**
 * 把若干"类"渲染成**一行横排的当前值按钮** + （打开的那一类的）选项体。
 *
 * 一类只占一个按钮：`配色：蓝 ▾`，几个类并排在同一行里（放不下就换行 —— 右栏窄，
 * 连线的四类会折成两行）。点某一类才把它的选项铺在下面**整行**里。
 *
 * 以前两类做法都试过：全部选项铺在菜单里（一屏都是按钮、看不出现在是什么）、
 * 一类占一整行（菜单太矮太长的竖条）。现在这样菜单更矮，一眼能看到每一类的当前值。
 *
 * **形状不走这里**：入口是右侧常驻元素条（`renderShapeRail`）。这里剩下的是配色/字色/字号/线型/箭头。
 *
 * 展开状态记在 menu 对象上（`menu.openKey`）—— 换一个元素右键时 menu 是新对象，下拉自然收起；
 * 同一个菜单里点另一类会把上一类收起来。
 *
 * @param {Array} cats [{ key, label, value, hint, body }]
 * @returns 要 push 进 rows 的元素数组
 */
function menuSelectRow(cats, menu, setMenu) {
  const chips = cats.map((cat) => {
    const open = menu.openKey === cat.key
    return React.createElement(
      'button',
      {
        key: 'sel-' + cat.key,
        className: 'drawai-btn drawai-select-chip' + (open ? ' on' : ''),
        'aria-label': cat.label,
        onClick: () => setMenu(Object.assign({}, menu, { openKey: open ? null : cat.key })),
      },
      cat.label + '：' + cat.value,
      React.createElement('span', { className: 'drawai-menu-caret' }, open ? '▴' : '▾'),
    )
  })
  const out = [React.createElement('div', { key: 'chips', className: 'drawai-select-chips' }, chips)]
  for (let i = 0; i < cats.length; i += 1) {
    if (menu.openKey !== cats[i].key) continue
    out.push(React.createElement('div', { key: 'body-' + cats[i].key, className: 'drawai-menu-select-body' }, cats[i].body))
  }
  return out
}

function textEditorMenu(menu, size, setMenu, onSave) {
  const svg = menu.kind === 'svg'
  const title = svg ? drawaiT('SVG 图形内容') : menu.dataKind === 'edge' ? drawaiT('连线的数据') : drawaiT('节点的数据')
  const placeholder = svg
    ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">\n  <circle cx="12" cy="12" r="9"/>\n</svg>'
    : drawaiT('每行一项，形如：\nsubnet=192.168.0\nowner=我')
  const hint = svg
    ? drawaiT('整段替换（没有"只改某一根线"）。要带 viewBox（否则放大缩小时图形不跟着变）；') +
          drawaiT('颜色写在标记自己身上（fill/stroke）。留空保存 = 清掉内容、这个节点回到矩形。')
    : drawaiT('空行与 # 开头的行忽略；没有 = 的行也忽略。这些属性写在 <object> 上，drawio 同样认。')
  const rows = [
    menuTitle(title),
    React.createElement('textarea', {
      key: menu.kind + '-text', className: 'drawai-data', autoFocus: true, rows: svg ? 8 : 6,
      value: typeof menu.text === 'string' ? menu.text : '', placeholder,
      onChange: event => setMenu({ ...menu, text: event.target.value }),
      onKeyDown: event => {
        if (event.key === 'Escape') { event.preventDefault(); setMenu(null) }
      },
    }),
    React.createElement('div', { className: 'drawai-note' }, hint),
    React.createElement('div', { className: 'drawai-menu-row' },
      React.createElement('button', { className: 'drawai-btn', onClick: onSave }, drawaiT('保存')),
      React.createElement('button', { className: 'drawai-btn', onClick: () => setMenu(null) }, drawaiT('取消'))),
  ]
  const left = Math.max(0, Math.min(menu.left, size.w - 214))
  const top = Math.max(0, Math.min(menu.top, size.h - 8))
  return React.createElement('div', { className: 'drawai-menu', style: { left: left + 'px', top: top + 'px' } }, keyedRows(rows))
}

function tableCellRows(menu, tableNode, setMenu, openTableCell, applyTableOp) {
  const rows = []
  // 表格：行列操作都挂在这一格上（参考飞书表格），不再另开一页编辑。
  const tableModel = tableNode === null ? null : parseCanvasTable(tableNode)
  const cellRow = typeof menu.row === 'number' ? menu.row : 0
  const cellCol = typeof menu.col === 'number' ? menu.col : 0
  const rowCount = tableModel === null ? 0 : tableModel.rows.length
  const colCount = tableModel === null || !tableModel.rows.length ? 0 : tableModel.rows[0].length
  const fixedCols = tableModel !== null && tableModel.storyboard === true
  rows.push(menuTitle(drawaiT('表格：第 {row} 行 · 第 {col} 列', { row: cellRow + 1, col: cellCol + 1 })))
  rows.push(
    React.createElement(
      'div',
      { className: 'drawai-menu-row' },
      React.createElement('button', { className: 'drawai-btn', onClick: () => { setMenu(null); openTableCell(menu.id, cellRow, cellCol) } }, drawaiT('编辑此格')),
    ),
  )
  rows.push(
    React.createElement(
      'div',
      { className: 'drawai-menu-row' },
      React.createElement('button', { className: 'drawai-btn', onClick: () => applyTableOp(menu.id, 'row-above', cellRow, cellCol) }, drawaiT('上方插入行')),
      React.createElement('button', { className: 'drawai-btn', onClick: () => applyTableOp(menu.id, 'row-below', cellRow, cellCol) }, drawaiT('下方插入行')),
    ),
  )
  rows.push(
    React.createElement(
      'div',
      { className: 'drawai-menu-row' },
      React.createElement('button', { className: 'drawai-btn', onClick: () => applyTableOp(menu.id, 'row-delete', cellRow, cellCol), disabled: rowCount <= 2, title: rowCount <= 2 ? drawaiT('至少要留 2 行') : drawaiT('删除第 {row} 行', { row: cellRow + 1 }) }, drawaiT('删除本行')),
    ),
  )
  if (!fixedCols) {
    rows.push(
      React.createElement(
        'div',
        { className: 'drawai-menu-row' },
        React.createElement('button', { className: 'drawai-btn', onClick: () => applyTableOp(menu.id, 'col-left', cellRow, cellCol) }, drawaiT('左侧插入列')),
        React.createElement('button', { className: 'drawai-btn', onClick: () => applyTableOp(menu.id, 'col-right', cellRow, cellCol) }, drawaiT('右侧插入列')),
      ),
    )
    rows.push(
      React.createElement(
        'div',
        { className: 'drawai-menu-row' },
        React.createElement('button', { className: 'drawai-btn', onClick: () => applyTableOp(menu.id, 'col-delete', cellRow, cellCol), disabled: colCount <= 2, title: colCount <= 2 ? drawaiT('至少要留 2 列') : drawaiT('删除第 {col} 列', { col: cellCol + 1 }) }, drawaiT('删除本列')),
      ),
    )
  } else {
    rows.push(React.createElement('div', { className: 'drawai-note' }, drawaiT('分镜表的列是固定的（结构由视频工作流决定），不能增删列。')))
  }
  return rows
}

function renameLayerRows(newName, setNewName, commitRenameLayer, cancel) {
  const rows = []
  rows.push(menuTitle(drawaiT('重命名图层')))
  rows.push(
    React.createElement('input', {
      className: 'drawai-edit doc-menu-input',
      autoFocus: true,
      onFocus: (event) => {
        try {
          event.target.select()
        } catch (error) {
          /* ignore */
        }
      },
      value: newName,
      placeholder: drawaiT('图层名（可留空）'),
      onChange: (event) => setNewName(event.target.value),
      onKeyDown: (event) => {
        if (event.key === 'Enter') commitRenameLayer(newName)
        else if (event.key === 'Escape') cancel()
      },
    }),
  )
  rows.push(React.createElement('div', { className: 'drawai-note' }, drawaiT('空名字会显示为「第 N 层」。')))
  rows.push(
    React.createElement(
      'div',
      { className: 'drawai-menu-row' },
      React.createElement('button', { className: 'drawai-btn', onClick: () => commitRenameLayer(newName) }, drawaiT('确定')),
      React.createElement(
        'button',
        {
          className: 'drawai-btn',
          onClick: cancel,
        },
        drawaiT('取消'),
      ),
    ),
  )
  return rows
}

function findMenuRows(hits, findQuery, setFindQuery, jumpToFindHit, close) {
  const rows = []
  rows.push(menuTitle(drawaiT('查找')))
  rows.push(
    React.createElement('input', {
      className: 'drawai-edit doc-menu-input',
      autoFocus: true,
      value: findQuery,
      placeholder: drawaiT('标签或 id 子串'),
      onChange: (event) => setFindQuery(event.target.value),
      onKeyDown: (event) => {
        if (event.key === 'Escape') close()
        else if (event.key === 'Enter' && hits.length > 0) jumpToFindHit(hits[0])
      },
    }),
  )
  if (findQuery.trim().length === 0) {
    rows.push(React.createElement('div', { className: 'drawai-note' }, drawaiT('输入关键字，匹配节点/连线的标签或 id。')))
  } else if (hits.length === 0) {
    rows.push(React.createElement('div', { className: 'drawai-note' }, drawaiT('没有匹配项')))
  } else {
    rows.push(React.createElement('div', { className: 'drawai-note' }, hits.length + drawaiT(' 项匹配（点一项选中并跳转）')))
    for (let i = 0; i < Math.min(hits.length, 24); i += 1) {
      const hit = hits[i]
      rows.push(
        React.createElement(
          'button',
          {
            key: hit.id,
            className: 'drawai-btn',
            style: { display: 'block', width: '100%', textAlign: 'left', marginBottom: '3px' },
            onClick: () => jumpToFindHit(hit),
          },
          (hit.kind === 'edge' ? drawaiT('线 ') : drawaiT('节点 ')) + hit.id + (hit.label.length > 0 ? ' · ' + hit.label : ''),
        ),
      )
    }
    if (hits.length > 24) {
      rows.push(React.createElement('div', { className: 'drawai-note' }, drawaiT('只显示前 24 项，请再缩小关键字')))
    }
  }
  rows.push(
    React.createElement(
      'div',
      { className: 'drawai-menu-row' },
      React.createElement('button', { className: 'drawai-btn', onClick: close }, drawaiT('关闭')),
    ),
  )
  return rows
}

function historyButton(back, disabled, run, rootRef) {
  return React.createElement('button', {
    type: 'button', title: back ? drawaiT('撤销  Ctrl+Z') : drawaiT('重做  Ctrl+Shift+Z'),
    'aria-label': back ? drawaiT('撤销上一步') : drawaiT('重做上一步'),
    disabled,
    onMouseDown: event => event.preventDefault(),
    onClick: () => { run(); rootRef.current?.focus({ preventScroll: true }) },
  }, React.createElement('svg', { width: 16, height: 16, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true },
    React.createElement('path', { d: 'M7.5 3.5 3 8l4.5 4.5M3.5 8H12a5 5 0 0 1 5 5v2.5',
      transform: back ? undefined : 'translate(20 0) scale(-1 1)',
      stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round', strokeLinecap: 'round' })))
}
