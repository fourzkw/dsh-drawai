// A self-contained production fixture. Rebuild the motion study using only
// local drawing data, state-based animation, synthesized music and the actual
// DrawAI renderer. --hyperframes replaces the outer dial with a GSAP layer.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { normalizeTimeline } from '../src/motion/timeline.js'
import { writeTimeline, readTimeline } from '../src/motion/project.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { generateSource } from '../src/motion/generate-source.mjs'
import {
  width, height, fps, beat, duration, svg, group, text, key, fade, x, y, zoom, layer, clip, createStudy, renderStudy,
} from './motion-study.mjs'

const useHyperframes = process.argv.includes('--hyperframes')
const chapters = [
  ['凝聚', 'GATHER', '3,840 个点，汇成一颗星。', '#70f5d6', '#dcfff3', '#103942'],
  ['流动', 'FLOW', '同一组点，起伏成浪。', '#ff9069', '#fff6b0', '#41232d'],
  ['回环', 'ORBIT', '曲面扭转，首尾相接。', '#af94ff', '#ffc7f6', '#302954'],
  ['DrawAI', 'MOTION', '让画布动起来', '#8dfae0', '#edfff8', '#123844'],
]
const ink = '#080f1d'
const white = '#f0f4f8'
const muted = '#91a4bd'
const { dir, shots, drawing } = await createStudy(chapters, {
  prefix: 'drawai-form-study-',
  hint: '打开剪辑工作台，在「混合预览」里播放这四段动画。选中粒子片段可以调整形态和配色。',
})

function background(i, glow) {
  const cx = i === 3 ? 640 : 887
  return svg(`<defs>
    <radialGradient id="glow" cx="${cx}" cy="355" r="655" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="${glow}"/><stop offset=".54" stop-color="${glow}" stop-opacity=".5"/>
      <stop offset="1" stop-color="${ink}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="dots" width="40" height="40" patternUnits="userSpaceOnUse">
      <circle cx="20" cy="20" r="1.05" fill="#e3eef9" opacity=".12"/>
    </pattern>
   </defs>` + group('paper', `<rect width="1280" height="720" fill="${ink}"/>
    <rect width="1280" height="720" fill="url(#glow)"/>
    <rect width="1280" height="720" fill="url(#dots)"/>`))
}
function chapter(index, [title, latin, line, accent]) {
  return svg(
    group('index', `<rect x="82" y="182" width="46" height="4" rx="2" fill="${accent}"/>` +
      text(143, 191, '0' + (index + 1) + '   /   03', 18, accent, 600, 3)) +
    group('headline', text(70, 342, title, 133, white, 800, 4)) +
    group('latin', text(78, 411, latin, 47, accent, 700, 8)) +
    group('caption', text(82, 486, line, 23, '#b4c3d8', 400, 1)))
}
function furniture() {
  const ticks = Array.from({ length: 49 }, (_, i) => {
    const x = 80 + 1120 * i / 48, y = i % 12 ? i % 4 ? 659 : 656 : 650
    return `<path d="M${x} ${y}V666" stroke="${muted}" stroke-opacity="${i % 12 ? .38 : .85}" stroke-width="${i % 12 ? 1 : 2}"/>`
  }).join('')
  return svg(group('masthead',
    `<g fill="#79f5d9" transform="translate(79 42)"><path d="M0 29L16 0H26L10 29Z"/><path d="M16 29L28 8L34 18L28 29Z"/></g>` +
    text(128, 69, 'DrawAI', 27, white, 800, -.9) +
    text(1203, 67, 'MOTION     /     STUDIES', 15, '#bbcbdd', 500, 3, 'end')) +
    group('ruler', ticks + `<path d="M80 640H1200" stroke="#daf3ff" stroke-opacity=".23"/>`) +
    group('cursor', `<circle cx="80" cy="640" r="10" fill="#75fde0" opacity=".2"/><circle cx="80" cy="640" r="4.5" fill="#75fde0"/>`))
}

function dialMarks() {
  const ticks = Array.from({ length: 120 }, (_, i) => {
    const strong = i % 10 === 0
    return `<path transform="rotate(${i * 3})" d="M0 -290V-${strong ? 280 : 286}" stroke="#b5d7e6" stroke-width="${strong ? 2 : 1}" opacity="${strong ? .65 : .26}"/>`
  }).join('')
  return `<g transform="translate(887 354)">
    <g id="scale">${ticks}</g>
    <circle r="266" fill="none" stroke="#c5faff" stroke-opacity=".12"/>
    <g id="satellite"><circle cy="-266" r="5" fill="#f2ffff"/>
      <circle cy="266" r="3" fill="#b2ffef"/>
      <path d="M-102 -246A266 266 0 0 1 0 -266" stroke="#d6fffa" stroke-opacity=".8" stroke-width="1.6" fill="none"/>
    </g>
  </g>`
}
for (const [i, data] of chapters.entries()) {
  drawing('background-' + i, '色场 ' + (i + 1), background(i, data[5]))
  if (i < 3) drawing('type-' + i, data[0] + ' · 章节字卡', chapter(i, data))
}
drawing('meter', '标志与时间刻度', furniture(), duration)
if (!useHyperframes) drawing('dial', '轨道刻度', svg(group('orbit', dialMarks())))
const captions = chapters.slice(0, 3).map((_, i) => clip('lines-' + i, 'type-' + i, i * beat, beat, {
  keyframes: [...fade([[0, i ? .75 : .18], [5, 1], [65, 1], [71, 0]]), ...x([[0, -11], [18, 0], [63, 0], [71, 20]])],
  elementKeyframes: {
    index: [...x([[0, -40], [13, 0]], 'easeOut'), ...fade([[0, 0], [10, 1]])],
    headline: [...y([[0, i ? 25 : 48], [15, 0]], 'easeOut'), ...fade([[0, i ? .32 : .05], [9, 1]])],
    latin: [...x([[4, -26], [20, 0]], 'easeOut'), ...fade([[4, 0], [14, 1]])],
    caption: [...y([[14, 22], [30, 0]], 'easeOut'), ...fade([[13, 0], [24, 1]])],
  },
}))
const initial = normalizeTimeline({
  version: 2, width, height, fps, durationInFrames: duration, shots,
  tracks: [layer('main', chapters.map((_, i) => clip('bed-' + i, 'background-' + i, beat * i, beat)))],
  transitions: [0, 1, 2].map((i) => ({ id: 'dissolve-' + i, type: 'crossfade',
    fromClipId: 'bed-' + i, toClipId: 'bed-' + (i + 1), durationFrames: 18, easing: 'easeInOut' })),
})
writeTimeline(dir, initial)

if (useHyperframes) {
  const executable = process.env.DRAWAI_HYPERFRAMES_CLI
  const require = createRequire(executable ? resolve(executable) : import.meta.url)
  const gsap = process.env.DRAWAI_GSAP_PATH || require.resolve('gsap/dist/gsap.min.js')
  const folder = join(dir, 'scenes', 'dial')
  mkdirSync(folder, { recursive: true })
  copyFileSync(gsap, join(folder, 'gsap.min.js'))
  writeFileSync(join(folder, 'index.html'), `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:transparent}#root{position:relative;width:1280px;height:720px;overflow:hidden}</style></head><body>
<div id="root" data-composition-id="dial" data-duration="3" data-start="0" data-width="1280" data-height="720">
<div id="marks" class="clip" data-start="0" data-duration="3" data-track-index="0">${svg(dialMarks())}</div>
</div>
<script src="./gsap.min.js"></script><script>
const tl=gsap.timeline({paused:true})
// These children already share a translated parent. Rotate about its local origin.
tl.to('#satellite',{rotation:360,svgOrigin:'0 0',duration:3,ease:'none'},0)
tl.to('#scale',{rotation:-30,svgOrigin:'0 0',duration:3,ease:'none'},0)
window.__timelines={dial:tl}
</script></body></html>`)
  console.log('Generating transparent GSAP orbit')
  await generateSource(dir, { engine: 'hyperframes', executable, input: 'scenes/dial/index.html',
    transparent: true, id: 'dial', name: '轨道刻度 · GSAP' })
}

let saved = readTimeline(dir)
const particleSource = { op: 'create_graphic', sourceId: 'cloud', name: '粒子 · 三维曲面', durationFrames: duration,
  graphic: { preset: 'particles', accent: '#70f5d6', color: '#dcfff3' } }
const titleSource = { op: 'create_graphic', sourceId: 'logo', name: '片尾标题', durationFrames: beat,
  graphic: { preset: 'title', title: 'DrawAI', subtitle: '让画布动起来', accent: '#70f5d6', color: white } }
saved = applyTimelineCommands(saved, [particleSource, titleSource]).timeline
const fields = chapters.map((data, i) => {
  const start = Math.max(0, beat * i - 8)
  const end = Math.min(duration, beat * (i + 1) + 8)
  const span = end - start
  const final = i === 3
  return clip('field-' + i, 'cloud', start, span, {
    inOffset: start, transform: { x: 247, y: -6 },
    ...(!final && { appearance: { grade: { brightness: 119, saturation: 115 } } }),
    parameters: { accent: data[3], color: data[4] },
    keyframes: final ? [
      ...fade([[0, 0], [11, .62], [30, .34], [65, .29], [79, 0]]),
      ...x([[0, 247], [8, 247], [31, 0]]), ...zoom([[0, .89], [12, .89], [41, 1.04], [79, 1.15]]),
    ] : [
      ...fade([[0, i ? 0 : .45], [i ? 16 : 12, 1], [span - 17, 1], [span - 1, 0]]),
      ...zoom([[0, i ? .89 : .62], [16, .89], [40, .93], [span - 17, .89], [span - 1, .89]]),
    ],
  })
})
const dial = saved.shots.find((s) => s.id === 'dial')
assert.equal(dial.sourceDurationFrames, beat)
const dials = [0, 1, 2].map((i) => clip('dial-' + i, 'dial', i * beat, beat, {
  keyframes: fade(i === 0 ? [[0, 0], [21, .86]] : i === 1 ? [[0, .86]] : [[0, .86], [57, .86], [71, 0]]),
  ...(!useHyperframes && { elementKeyframes: { orbit: key('transform.rotation', [[0, 0], [72, 360]], 'linear') } }),
}))
const finalTitle = clip('drawai', 'logo', beat * 3, beat, { inOffset: 3, keyframes: [
  ...zoom([[0, .97], [52, 1.25], [71, 1.28]]), ...fade([[0, .32], [8, 1], [62, 1], [71, 0]]),
] })
const meter = clip('meter-top', 'meter', 0, duration, { keyframes: fade([[0, 0], [9, 1], [261, 1], [286, 0]]),
  elementKeyframes: { cursor: x([[0, 0], [287, 1120]], 'linear'), masthead: fade([[0, 1], [214, 1], [229, 0]]) } })
const picture = normalizeTimeline({ ...saved, tracks: [
  saved.tracks[0], layer('particles-a', [fields[0], fields[2]]), layer('particles-b', [fields[1], fields[3]]),
  layer('rings', dials), layer('words', [...captions, finalTitle]), layer('layout', [meter]),
] })
await renderStudy(dir, picture)
