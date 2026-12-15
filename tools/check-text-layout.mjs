import assert from 'node:assert/strict'
import { parseMxfile, buildMxfile, applyDocToMxfile } from '../src/mxfile.js'
import { parseFragment } from 'parse5'
import { createTextLayoutEngine } from '../src/text-layout.js'
import * as style from '../src/style-kernel.js'
import { buildExportSvg, exportBoxes, rasterizeSvgToPng } from '../src/svg-export.js'

// A fixed advance makes the word / punctuation / cluster tests independent of local fonts.
const measured = []
const engine = createTextLayoutEngine(style, { measure: (text, font) => {
  measured.push(font)
  return [...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(text)].length * 10
}, parseHtml: parseFragment })
const lines = (label, width, attrs) => engine.layout({ label, style: attrs }, width).lines.map(line => line.text)
assert.deepEqual(lines('中文 DrawAI 画板', 70), ['中文', 'DrawAI', '画板'])
assert.deepEqual(lines('开始操作，完成。', 40), ['开始操', '作，完', '成。'])
assert.deepEqual(lines('已开始「完成」', 40), ['已开始', '「完成」'])
assert.deepEqual(lines('请点击「确定」按钮', 40), ['请点击', '「确定」', '按钮'])
assert.deepEqual(lines('甲乙6.3版', 40), ['甲乙', '6.3版'])
assert.deepEqual(lines('发布0.4.0版本', 60), ['发布', '0.4.0版', '本'])
assert.deepEqual(lines('合计1,250元', 60), ['合计', '1,250元'])
assert.deepEqual(lines('甲乙说“6.3好”', 50), ['甲乙', '说“6.3', '好”'])
assert.deepEqual(lines('他说“完成”再走', 60), ['他说“完', '成”再走'])
assert.deepEqual(lines('longword', 30), ['lon', 'gwo', 'rd'])
assert.deepEqual(lines('A👨‍👩‍👧‍👧é🇨🇳', 10), ['A', '👨‍👩‍👧‍👧', 'é', '🇨🇳'])
assert.deepEqual(lines('第一段\r\n\n尾行\n', 60), ['第一段', '', '尾行', ''])
const metrics = createTextLayoutEngine(style, { measure: value => ({ width: value.length * 10, fontBoundingBoxAscent: 14, fontBoundingBoxDescent: 4 }) })
const metricLine = metrics.layout({ label: 'Ag' }, 100).lines[0]
assert.equal(metricLine.baseline, metricLine.center + 5)
const rich = {
  id: 'r', x: 100, y: 100, w: 180, h: 24, label: '中文 DrawAI\n完成',
  labelHtml: '中文 <b><span style="font-size:32px;color:#184dab;background-color:#ffee88">DrawAI</span></b><br><i>完成</i>',
  style: 'align=right;verticalAlign=bottom;fontSize=16;lineHeight=1.5;letterSpacing=1;paragraphSpacing=6;fontFamily=Arial;spacingBottom=4;',
}
const before = engine.layout(rich, 168)
assert.equal(before.height, 48 + 6 + 24)
assert.equal(before.lines[0].runs[1].face.fontWeight, 'bold')
assert.equal(before.lines[1].runs[0].face.fontStyle, 'italic')
assert.equal(before.lines[0].width, 9 * 11)
assert.ok(measured.some(font => font.includes('bold 32px Arial')))
const reads = measured.length
assert.equal(engine.layout({ ...rich, x: 900 }, 168), before)
assert.equal(measured.length, reads, 'moving a cell keeps the measured runs')
assert.notEqual(engine.layout({ ...rich, style: rich.style + 'fontSize=20;' }, 168), before)
engine.clear()
assert.notEqual(engine.layout(rich, 168), before)
const box = engine.labelTextBox({ node: rich, geo: { x: 100, y: 100, w: 180, h: 110 } })
assert.equal(box.y + box.h, 206)
assert.equal(engine.paintBounds(box).maxX, 274)
assert.equal(engine.nodeTextFitHeight(rich), 102)
assert.equal(engine.nodeTextFitHeight({ ...rich, labelHtml: '<b style="font-size:90px">大</b>' }), 159)
const auto = { label: '一段文字', style: 'text;drawaiTextFit=auto;fontSize=16;lineHeight=1.5;spacing=0;' }
assert.deepEqual(engine.textFrame(auto), { w: 41, h: 24 })
assert.deepEqual(engine.textFrame({ ...auto, w: 25, style: auto.style.replace('auto','wrap') }), { w: 25, h: 48 })
assert.equal(engine.textFrame({ ...auto, style: 'text;' }), null)
const html = root => engine.richRuns(parseFragment(root), engine.typography(''), true).map(run => run.text).join('')
assert.equal(html('甲<div>乙</div><div><br></div><div>丙</div>'), '甲\n乙\n\n丙')
assert.equal(html('甲<br><br>'), '甲\n')
assert.equal(html('<script>unsafe</script><b>安全</b>'), '安全')
assert.equal(engine.typography('fontStyle=15;').textDecoration, 'underline line-through')
for (const example of [
  { label: '  缩进  标题\n\n\n尾行\n', labelHtml: '<b>  缩进  标题</b><br><br><br>尾行<br>' },
  { label: '甲\n乙\n丙', labelHtml: '甲<div><b>乙</b></div><div>丙</div>' },
  { label: '把 <div> 作为文字输入 &amp; <b>纯文本</b>' },
]) {
  const saved = buildMxfile({ nodes: [{ ...rich, labelHtml: null, ...example }], edges: [] })
  const loaded = parseMxfile(saved.text).doc.nodes[0]
  assert.equal(loaded.label, example.label)
  assert.equal(loaded.labelHtml, example.labelHtml)
}
const doc = { nodes: [rich], edges: [] }
const { svg } = buildExportSvg(doc)
assert.match(svg, /font-weight="bold"[^>]*fill="#184dab"[^>]*>DrawAI/)
assert.match(svg, /font-style="italic"[^>]*>完成/)
assert.match(svg, /fill="#ffee88"/)
assert.match(svg, /letter-spacing="1"/)
assert.doesNotMatch(svg, /<foreignObject/)
assert.ok(exportBoxes(doc)[0].geo.h >= 102)
const bad = buildExportSvg({ nodes: [{ ...rich, labelHtml: '<img src=x onerror=alert(1)><script>hidden</script><span style="color:url(x);font-family:url(y)">内容</span>' }], edges: [] })
assert.doesNotMatch(bad.svg, /url\(x\)|url\(y\)|onerror|hidden|<script/)
const linked = {
  nodes: [{ id: 'a', x: 0, y: 0, w: 80, h: 40, label: '开始' }, { id: 'b', x: 450, y: 0, w: 80, h: 40, label: '提交' }],
  edges: [{ id: 'link', from: 'a', to: 'b', label: '已确认\nDesign', labelHtml: '<b>已确认</b><br><i>Design</i>',
    style: 'edgeStyle=none;endArrow=classic;html=1;fontSize=20;lineHeight=1.5;letterSpacing=2;paragraphSpacing=6;' }],
  labels: [
    { id: 'side', edgeId: 'link', relative: true, x: 0, y: 250, offsetX: 0, offsetY: 0, style: 'edgeLabel;fontSize=12;', text: '旁注\n一' },
    { id: 'loose', x: 760, y: 30, style: 'edgeLabel;fontSize=16;', text: '独立注释' },
  ],
}
const lineBox = engine.edgeLabelBox({ x: 145, y: 134 }, linked.edges[0].label, 20, linked.edges[0])
assert.equal(lineBox.h, 68)
assert.equal(lineBox.y + lineBox.h / 2, 135)
const linkSvg = buildExportSvg(linked).svg
assert.match(linkSvg, /font-weight="bold"[^>]*>已确认/)
assert.match(linkSvg, /font-style="italic"[^>]*>Design/)
assert.match(linkSvg, /letter-spacing="2"/)
assert.match(linkSvg, /旁注/)
assert.match(linkSvg, /独立注释/)
const [x, y, w, h] = /viewBox="([^"]+)"/.exec(linkSvg)[1].split(/\s+/).map(Number)
assert.ok(x + w > 760 && y < -200 && y + h > 20, 'all label bounds included in export')
const edgeFile = buildMxfile(linked).text
const importedEdge = parseMxfile(edgeFile).doc.edges[0]
assert.equal(importedEdge.label, linked.edges[0].label)
assert.equal(importedEdge.labelHtml, linked.edges[0].labelHtml)
const edgeDoc = parseMxfile(edgeFile).doc
edgeDoc.edges[0].labelHtml = '<u>已确认</u><br>Design'
const restyled = applyDocToMxfile(edgeFile, edgeDoc).text
assert.equal(parseMxfile(restyled).doc.edges[0].labelHtml, edgeDoc.edges[0].labelHtml, 'style-only edits survive file patching')
edgeDoc.edges[0].labelHtml = null
const cleared = parseMxfile(applyDocToMxfile(restyled, edgeDoc).text).doc.edges[0]
assert.equal(cleared.label, linked.edges[0].label)
assert.ok(!cleared.labelHtml, 'reset to plain text removes the existing markup')
const { png } = await rasterizeSvgToPng(svg)
assert.ok(png.length > 100)
console.log('Text layout: clusters, word boundaries, CJK punctuation, mixed sizes, paragraph metrics, auto fit, SVG/PNG and safe markup passed.')
