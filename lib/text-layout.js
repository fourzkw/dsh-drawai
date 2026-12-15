/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
/**
 * Shared by the inline editor, SVG renderer, host export and layout checks.
 * Measurements are in document units. Pan, zoom and device pixel ratio are never
 * inputs. A line retains its styled runs as well as its measured advance.
 */
export function createTextLayoutEngine(kernel, options = {}) {
  const { styleGet, styleNumber } = kernel
  const family = 'Helvetica, Arial, "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", sans-serif'
  const defaults = { fontSize: 12, fontFamily: family, ratio: 14 / 12, letterSpacing: 0, paragraphSpacing: 0 }
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max))
  const layouts = new Map()
  const baselines = new Map()
  const measures = new Map()
  const segmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null
  const safeFamily = value => typeof value === 'string' && /^[\p{L}\p{N} ,'"_-]{1,160}$/u.test(value) ? value.trim() : ''
  const safeColor = value => /^(?:#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{1,20})$/i.test(value || '') ? value : ''
  const mark = (cache, key, value, limit) => {
    if (cache.size >= limit) cache.delete(cache.keys().next().value)
    cache.set(key, value)
    return value
  }
  function clear() { layouts.clear(); measures.clear(); baselines.clear() }

  function typography(style, size) {
    const flags = styleNumber(style, 'fontStyle', 0)
    const line = styleNumber(style, 'lineHeight', defaults.ratio)
    const ratio = clamp(line > 10 ? line / 100 : line, 1, 3)
    const name = safeFamily(styleGet(style, 'fontFamily', ''))
    const fontSize = clamp(Number(size) || styleNumber(style, 'fontSize', defaults.fontSize) || defaults.fontSize, 1, 2048)
    return {
      fontSize, fontFamily: name ? name + ', ' + family : family,
      fontWeight: flags & 1 ? 'bold' : 'normal', fontStyle: flags & 2 ? 'italic' : 'normal',
      textDecoration: [flags & 4 ? 'underline' : '', flags & 8 ? 'line-through' : ''].filter(Boolean).join(' ') || 'none',
      ratio, lineHeight: fontSize * ratio, letterSpacing: clamp(styleNumber(style, 'letterSpacing', 0), -fontSize * .2, 80),
      paragraphSpacing: clamp(styleNumber(style, 'paragraphSpacing', 0), 0, 500),
    }
  }

  function graphemes(text) {
    // Keep the common CJK/ASCII path cheap. A surrogate, accent, joiner or
    // variation selector opts into full Unicode grapheme segmentation.
    if (!segmenter || !/[\u200D\uFE00-\uFE0F\u{10000}-\u{10FFFF}]|\p{M}/u.test(text)) return Array.from(text)
    return Array.from(segmenter.segment(text), part => part.segment)
  }

  // The host may have no canvas. Use proportional advances for Latin text and
  // one em per CJK/emoji cluster, not one em per code point in an emoji.
  function fallbackWidth(text, face) {
    let units = 0
    const bold = face.fontWeight === 'bold' || Number(face.fontWeight) >= 600
    for (const ch of graphemes(text)) {
      if (/[\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]|\p{Extended_Pictographic}/u.test(ch)) units += 1
      else if (/[il.,'!:;|]/.test(ch)) units += bold ? .28 : .23
      else if (/[ \u00a0ftjr()]/.test(ch)) units += bold ? .34 : .29
      else if (/[wmMW@%]/.test(ch)) units += bold ? .9 : .84
      else if (/[A-Z]/.test(ch)) units += bold ? .7 : .66
      else units += bold ? .59 : .55
    }
    return units * face.fontSize
  }

  const fontName = face => face.fontStyle + ' ' + face.fontWeight + ' ' + face.fontSize + 'px ' + face.fontFamily

  function measureRun(text, face, count) {
    if (!text) return 0
    const font = fontName(face)
    const key = text.length <= 160 ? font + '\n' + text : null
    let width = key && measures.get(key)
    if (width == null) {
      const metrics = options.measure?.(text, font)
      width = metrics?.width ?? metrics
      if (!Number.isFinite(width)) width = fallbackWidth(text, face)
      if (!baselines.has(font) && Number.isFinite(metrics?.fontBoundingBoxAscent) && Number.isFinite(metrics.fontBoundingBoxDescent)) {
        // Unlike actualBoundingBox*, font bounds do not jump between "a" and "g".
        mark(baselines, font, (metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2, 512)
      }
      if (key) mark(measures, key, width, 8192)
    }
    return width + (face.letterSpacing ? (count ?? graphemes(text).length) * face.letterSpacing : 0)
  }

  const blockTags = new Set(['DIV', 'P', 'LI', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR'])
  const discard = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'IMG', 'VIDEO', 'AUDIO', 'LINK', 'META', 'TEMPLATE'])
  // Accept the inert DOM fragment in the browser and a parse5 fragment on the
  // host. Only whitelisted values may become SVG attributes or font strings.
  function richRuns(root, base, editable = false) {
    const parts = []
    let blockEnded = false
    function push(text, face) {
      if (!text) return
      if (blockEnded) { parts.push({ text: '\n', face: base }); blockEnded = false }
      const last = parts[parts.length - 1]
      if (last && last.face === face) last.text += text
      else parts.push({ text, face })
    }
    function walk(parent, inherited, depth) {
      if (depth > 80) return
      const children = parent.childNodes || []
      for (let index = 0; index < children.length; index++) {
        const child = children[index]
        if (child.nodeType === 3 || child.nodeName === '#text') {
          push((child.nodeValue ?? child.value ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' '), inherited)
          continue
        }
        const tag = String(child.tagName || '').toUpperCase()
        if (!tag || discard.has(tag)) continue
        if (tag === 'BR') {
          // Chrome leaves a final <br> so the cursor can sit on an empty last line.
          if (editable && index === children.length - 1 && (children.length === 1 || String(children[index - 1].tagName).toUpperCase() === 'BR')) continue
          push('\n', inherited)
          continue
        }
        const block = blockTags.has(tag)
        if (block && parts.length) {
          if (blockEnded || !parts[parts.length - 1].text.endsWith('\n')) parts.push({ text: '\n', face: inherited })
          blockEnded = false
        }
        const get = key => child.getAttribute ? child.getAttribute(key) : child.attrs?.find(attr => attr.name === key)?.value
        const face = { ...inherited }
        const css = {}
        for (const rule of (get('style') || '').split(';')) {
          const split = rule.indexOf(':')
          if (split > 0) css[rule.slice(0, split).trim().toLowerCase()] = rule.slice(split + 1).trim()
        }
        const weight = css['font-weight']
        const slant = css['font-style']
        if (tag === 'B' || tag === 'STRONG') face.fontWeight = 'bold'
        if (tag === 'I' || tag === 'EM') face.fontStyle = 'italic'
        if (/^(?:normal|bold|[1-9]00)$/.test(weight)) face.fontWeight = weight
        if (/^(?:normal|italic|oblique)$/.test(slant)) face.fontStyle = slant
        const color = safeColor(css.color) || (tag === 'FONT' && safeColor(get('color')))
        const bg = safeColor(css['background-color'])
        const name = safeFamily(css['font-family']) || (tag === 'FONT' && safeFamily(get('face')))
        if (color) face.color = color
        if (bg) face.backgroundColor = bg
        if (name) face.fontFamily = name + ', ' + family
        const decor = new Set(face.textDecoration.split(' ').filter(t => t !== 'none'))
        if (tag === 'U') decor.add('underline')
        if (['S', 'DEL', 'STRIKE'].includes(tag)) decor.add('line-through')
        if (tag === 'A' && /^(?:https?:\/\/|mailto:|#)/i.test(get('href'))) {
          decor.add('underline')
          if (!face.color) face.color = '#1a73e8'
        }
        const line = css['text-decoration-line'] || css['text-decoration'] || ''
        if (line === 'none') decor.clear()
        for (const token of line.split(/\s+/)) if (token === 'underline' || token === 'line-through') decor.add(token)
        face.textDecoration = [...decor].join(' ') || 'none'
        if (tag === 'SUP' || tag === 'SUB') {
          face.baselineShift = tag === 'SUP' ? 'super' : 'sub'
          face.fontSize *= .75
        }
        if (tag === 'FONT' && /^[1-7]$/.test(get('size'))) face.fontSize = [0, 10, 13, 16, 18, 24, 32, 48][Number(get('size'))]
        const size = /^(\d{1,4}(?:\.\d+)?)(px|pt|em|%)$/.exec(css['font-size'] || '')
        if (size) {
          const n = Number(size[1])
          face.fontSize = clamp(size[2] === 'px' ? n : size[2] === 'pt' ? n * 4 / 3 : inherited.fontSize * n / (size[2] === '%' ? 100 : 1), 1, 2048)
        }
        walk(child, face, depth + 1)
        if ((tag === 'TD' || tag === 'TH') && index + 1 < children.length) push(' ', inherited)
        if (block) blockEnded = true
      }
    }
    walk(root, base, 0)
    return parts
  }

  const opening = /^[（〔［｛〈《「『【〖〘〚“‘([{]$/u
  const closing = /^[，。、：；？！…％）〕］｝〉》」』】〗〙〛”’、.,:;!?%)\]}]$/u
  const word = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}_]$/u
  function mayBreak(a, b, previous) {
    if (opening.test(a) || closing.test(b) || b === ' ') return false
    if (word.test(a) && word.test(b)) return false
    // Match the editor's strict line breaking for versions, grouped digits
    // and curly quotes. Overlong tokens still fall back to a grapheme break.
    if ((a === '.' || a === ',') && /\p{Nd}/u.test(previous) && /\p{Nd}/u.test(b)) return false
    if ((a !== ' ' && /[“‘]/u.test(b)) || /[”’]/u.test(a)) return false
    return !(word.test(a) && /['’]/.test(b) || /['’]/.test(a) && word.test(b))
  }

  function flow(parts, base, wrapAt) {
    const lines = []
    let y = 0, widest = 0, chars = []
    function emit(start, end) {
      const runs = []
      let height = base.lineHeight, largest = base
      for (let i = start; i < end; i++) {
        const { ch, face } = chars[i]
        let run = runs[runs.length - 1]
        if (!run || run.face !== face) {
          run = { text: '', face, count: 0 }
          runs.push(run)
          if (face.fontSize > largest.fontSize) largest = face
          height = Math.max(height, face.fontSize * base.ratio)
        }
        run.text += ch
        run.count++
      }
      let width = 0
      for (const run of runs) {
        run.x = width
        run.width = measureRun(run.text, run.face, run.count)
        width += run.width
      }
      const center = y + height / 2
      const baseline = center + (baselines.get(fontName(largest)) ?? largest.fontSize * .35)
      lines.push({ runs, text: runs.map(run => run.text).join(''), width, height, top: y, center, baseline })
      y += height
      widest = Math.max(widest, width)
    }
    function paragraph() {
      if (!chars.length || wrapAt === Infinity) emit(0, chars.length)
      for (let from = 0; from < chars.length && wrapAt !== Infinity;) {
        let width = 0, lastBreak = from, to = from
        while (to < chars.length) {
          const item = chars[to]
          if (to > from && mayBreak(chars[to - 1].ch, item.ch, chars[to - 2]?.ch)) lastBreak = to
          if (width + item.advance > wrapAt + .01 && to > from && item.ch !== ' ') break
          width += item.advance
          to++
        }
        if (to < chars.length && lastBreak > from) to = lastBreak
        let end = to
        if (to < chars.length) while (end > from && chars[end - 1].ch === ' ') end--
        emit(from, end)
        from = to
      }
      chars = []
    }
    for (const part of parts) {
      const face = part.face
      for (const ch of graphemes(part.text)) {
        if (ch === '\n') { paragraph(); y += base.paragraphSpacing }
        else chars.push({ ch, face, advance: wrapAt === Infinity ? 0 : measureRun(ch, face, 1) })
      }
    }
    paragraph()
    return { base, lines, width: widest, height: y }
  }

  function layout(cell, width, size, wrap = true, text = cell.label) {
    const style = cell.style || ''
    const html = typeof cell.labelHtml === 'string' && text === cell.label ? cell.labelHtml : ''
    const label = String(text ?? '').replace(/\r\n?/g, '\n')
    const limit = wrap && Number.isFinite(width) ? Math.max(1, width) : Infinity
    const cacheable = typeof style === 'string' && style.length < 1200 && html.length + label.length <= 1600
    const key = cacheable ? JSON.stringify([style, label, html, limit, size]) : null
    const hit = cacheable && layouts.get(key)
    if (hit) return hit
    const base = typography(style, size)
    const fragment = html ? options.parseHtml?.(html) : null
    const parts = fragment ? richRuns(fragment, base) : []
    const rich = parts.length > 0
    const result = { ...flow(rich ? parts : [{ face: base, text: label }], base, limit), rich }
    return cacheable ? mark(layouts, key, result, 2048) : result
  }

  // Edge text has an anchor, not a fixed-width node. The one-unit vertical
  // offset and the 3x1 padding are part of the existing draw.io geometry.
  function edgeLabelBox(pos, text, size, cell = {}) {
    if (!pos) return null
    const line = layout(cell, Infinity, size, false, text)
    const w = line.width, h = line.height
    const x = pos.x - w / 2, y = pos.y + 1 - h / 2
    return { x: x - 3, y: y - 1, w: w + 6, h: h + 2,
      textBox: { x, y, w, h, layout: line, align: 'center' } }
  }

  function labelWraps(node) {
    return styleGet(node.style || '', 'whiteSpace', 'wrap') !== 'nowrap'
  }

  function labelInsetsOf(node) {
    const style = node.style || ''
    const shape = kernel.nodeShapeFromStyle(style)
    const section = shape === 'section'
    const base = styleNumber(style, 'spacing', null)
    return {
      left: styleNumber(style, 'spacingLeft', section ? 10 : (base ?? 6)),
      right: styleNumber(style, 'spacingRight', base ?? 6),
      top: styleNumber(style, 'spacingTop', section ? 6 : (base ?? 0)),
      bottom: styleNumber(style, 'spacingBottom', base ?? 0),
      align: styleGet(style, 'align', section || shape === 'swimlane' ? 'left' : 'center'),
      verticalAlign: styleGet(style, 'verticalAlign', section ? 'top' : 'middle'),
      labelPosition: styleGet(style, 'labelPosition', 'center'),
      verticalLabelPosition: styleGet(style, 'verticalLabelPosition', 'middle'),
    }
  }

  function labelTextWidth(node, w) {
    const insets = labelInsetsOf(node)
    const shape = kernel.nodeShapeFromStyle(node.style || '')
    const inner = Math.max(12, w - insets.left - insets.right)
    return Math.max(12, inner * (shape === 'diamond' ? .6 : shape === 'ellipse' ? .72 : 1))
  }

  function labelTextBox({ node, geo, fontSize, text = node.label ?? '' }) {
    const insets = labelInsetsOf(node)
    const shape = kernel.nodeShapeFromStyle(node.style || '')
    const area = { ...geo }
    if (shape === 'swimlane') area.h = Math.min(geo.h, options.swimlaneStartSize(node))
    if ((shape === 'image' || shape === 'svg') && text.length > 0) {
      const pos = insets.labelPosition
      const vpos = insets.verticalLabelPosition
      const lh = typography(node.style, fontSize).lineHeight
      if (pos === 'right' || pos === 'left') {
        const img = options.imageContentRect(node, geo)
        if (pos === 'right') area.x += img.w
        area.w = Math.max(12, geo.w - img.w)
      } else if (pos === 'bottom' || pos === 'top') {
        const img = options.imageContentRect(node, geo)
        if (pos === 'bottom') area.y += img.h
        area.h = Math.max(lh, geo.h - img.h)
      } else if (vpos === 'top' || vpos === 'bottom') {
        const caption = options.imageGenCaptionHeight?.(node, text, geo.w) || 0
        area.h = caption > 0 ? Math.min(geo.h, caption) : Math.max(lh + insets.top + insets.bottom, Math.min(geo.h * .35, 28))
        if (vpos === 'bottom') area.y += geo.h - area.h
      }
    }
    const w = labelTextWidth(node, area.w)
    const result = layout(node, w, fontSize, labelWraps(node), text)
    const h = result.height
    const { align, verticalAlign } = insets
    const left = area.x + insets.left, right = area.x + area.w - insets.right
    const top = area.y + insets.top, bottom = area.y + area.h - insets.bottom
    const x = align === 'left' ? left : align === 'right' ? right - w : (left + right - w) / 2
    const y = verticalAlign === 'top' ? top : verticalAlign === 'bottom' ? bottom - h : (top + bottom - h) / 2
    return { x, y, w, h, fontSize: result.base.fontSize, lineHeight: result.base.lineHeight, align, verticalAlign, layout: result }
  }

  function paintBounds(box) {
    const width = box.layout.width
    const minX = box.align === 'left' ? box.x : box.align === 'right' ? box.x + box.w - width : box.x + (box.w - width) / 2
    return { minX, minY: box.y, maxX: minX + width, maxY: box.y + box.h }
  }

  function nodeTextFitHeight(node) {
    if (!node || typeof node !== 'object') return 0
    const shape = kernel.nodeShapeFromStyle(node.style || '')
    const w = Number(node.w) || 170
    if (shape === 'image') return options.imageGenCaptionHeight?.(node, node.label, w) || 0
    if (!node.label || ['text', 'section', 'swimlane', 'svg', 'video'].includes(shape)) return 0
    const wrap = labelWraps(node)
    if (!wrap && !node.labelHtml && !node.label.includes('\n')) return 0
    const result = layout(node, labelTextWidth(node, w), undefined, wrap)
    const { top, bottom } = labelInsetsOf(node)
    if (result.lines.length === 1 && result.height + top + bottom <= (Number(node.h) || 60)) return 0
    return result.height + Math.max(top + bottom, result.base.lineHeight)
  }

  // Only explicitly auto-sized text nodes follow the label. Imported text
  // frames keep their stored size and alignment, even in multi-page documents.
  function textFrame(node) {
    const mode = styleGet(node.style || '', 'drawaiTextFit', '')
    if ((mode !== 'auto' && mode !== 'wrap') || kernel.nodeShapeFromStyle(node.style) !== 'text') return null
    const { left, right, top, bottom } = labelInsetsOf(node)
    const natural = mode === 'auto' ? layout(node, Infinity) : null
    const w = natural ? clamp(Math.ceil(natural.width + left + right + 1), 36, 560) : Math.max(24, Number(node.w) || 160)
    const lines = layout(node, labelTextWidth(node, w), undefined, labelWraps(node))
    return { w, h: Math.ceil(lines.height + top + bottom) }
  }

  return { family, typography, layout, measure: measureRun, clear, richRuns, labelWraps, labelInsetsOf, labelTextWidth,
    labelTextBox, edgeLabelBox, paintBounds, nodeTextFitHeight, textFrame }
}
