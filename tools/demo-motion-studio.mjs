// A second, fully editable study. The three chapters reference a single
// HTML title, one Lottie source and one Three.js source at independent times.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseFragment } from 'parse5'
import { normalizeTimeline } from '../src/motion/timeline.js'
import { compileWebScene } from '../src/motion/web-scene.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import {
  width, height, fps, beat, duration, svg, group, text, fade, x, y, zoom, layer, clip, createStudy, renderStudy,
} from './motion-study.mjs'

const chapters = [
  ['立方阵', 'CUBE', '26 个方块，拼成一座小方阵。', '#ff9267', '#ff5521', '#562618'],
  ['环面结', 'KNOT', '沿着同一条曲线，绕回起点。', '#9cafff', '#353ee6', '#252158'],
  ['同心环', 'RINGS', '四重圆环，交错旋转。', '#65f0c8', '#00997d', '#063932'],
  ['DrawAI', 'STUDIO', '一条时间轴，三种形态。', '#c6edf3', '#181f29', '#193444'],
]
const { workspace, dir, shots, drawing } = await createStudy(chapters, {
  prefix: 'drawai-studio-',
  hint: '打开剪辑工作台。在「混合预览」中选中三维模型、HTML 标题或 Lottie 轨迹，分别修改它们的属性。',
})
const ink = '#1c2129'
const paper = '#f7f6f1'
const objects = [
  { model: 'cube', accent: '#fb501c', surface: 'metal', color: '#fff6e9', tilt: 26, turns: .5 },
  { model: 'knot', accent: '#3535ed', surface: 'satin', color: '#ffe9c7', tilt: -22, turns: -.75 },
  { model: 'rings', accent: '#00ae8a', surface: 'metal', color: '#ffc24a', tilt: 12, turns: .5 },
]
const titleFile = readFileSync(new URL('../examples/motion/studio-title.html', import.meta.url), 'utf8')
writeFileSync(join(workspace, 'studio-title.html'), titleFile)

// Animated vector accent with two counter-rotating sets of marks. The
// authored frame rate (30) intentionally differs from the project rate.
function dial() {
  const fixed = (k) => ({ a: 0, k })
  const rotate = (angle) => ({ a: 1, k: [
    { t: 0, s: [0], e: [angle], o: { x: .33, y: .33 }, i: { x: .67, y: .67 } },
    { t: 90, s: [angle] },
  ] })
  const mark = (angle, radius, w, h, opacity) => ({ ty: 'gr', it: [
    { ty: 'rc', p: fixed([0, -radius]), s: fixed([w, h]), r: fixed(w / 2), d: 1 },
    { ty: 'fl', c: fixed([0, 0, 0, 1]), o: fixed(opacity), r: 1 },
    { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(angle),
      o: fixed(100), sk: fixed(0), sa: fixed(0) },
  ] })
  const ring = (ind, angle, shapes) => ({
    ddd: 0, ind, ty: 4, nm: 'Track ' + ind, sr: 1, ip: 0, op: 90, st: 0, bm: 0,
    ks: { o: fixed(100), r: rotate(angle), p: fixed([888, 350, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
    shapes,
  })
  return { v: '5.12.1', w: width, h: height, fr: 30, ip: 0, op: 90, assets: [], layers: [
    ring(1, 360, [mark(25, 278, 12, 12, 100), mark(205, 278, 6, 6, 100), mark(22, 278, 6, 6, 60)]),
    ring(2, -60, Array.from({ length: 60 }, (_, i) =>
      i % 5 === 0 ? mark(i * 6, 294, 2, 12, 70) : mark(i * 6, 294, 2, 3, 44))),
  ] }
}
const animation = dial()
writeFileSync(join(workspace, 'studio-dial.json'), JSON.stringify(animation))

// The lighting bed and contact shadow live beneath all transparent sources.
drawing('paper', '暖白背景', svg(group('sheet', `<rect width="1280" height="720" fill="${paper}"/>`)), duration)
for (const [i, [, latin, , , accent]] of chapters.slice(0, 3).entries()) {
  const art = `<defs>
    <radialGradient id="wash">
      <stop stop-color="${accent}" stop-opacity=".20"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="bounce">
      <stop stop-color="#282721" stop-opacity=".21"/><stop offset="1" stop-color="#282721" stop-opacity="0"/>
    </radialGradient>
  </defs>` +
    group('wash', `<circle cx="888" cy="350" r="378" fill="url(#wash)"/>
      <circle cx="888" cy="350" r="278" fill="none" stroke="${accent}" stroke-opacity=".3"/>`) +
    group('shadow', '<ellipse cx="888" cy="577" rx="195" ry="28" fill="url(#bounce)"/>') +
    group('label', text(82, 629, '0' + (i + 1), 38, ink, 700, -1) +
      '<path d="M151 615H214" fill="none" stroke="#1c2129" stroke-width="1.5"/>' +
      text(239, 622, latin, 19, ink, 700, 3))
  drawing('print-' + i, latin + ' · 色光与投影', svg(art))
}
drawing('brand', '标志与进度', svg(
  group('mark', `<g fill="${ink}" transform="translate(82 58)"><path d="M0 29L16 0H26L10 29Z"/><path d="M16 29L28 8L34 18L28 29Z"/></g>` +
    text(130, 85, 'DrawAI', 28, ink, 700, -1)) +
  group('index', text(1200, 78, 'MOTION     /     02', 16, ink, 700, 3, 'end')) +
  group('rule', '<path d="M80 666H1200" stroke="#191e26" stroke-opacity=".23"/>') +
  group('marker', '<rect x="80" y="664" width="64" height="4" fill="#191e26"/>')), duration)

const initial = normalizeTimeline({ version: 2, width, height, fps, durationInFrames: duration, shots,
  tracks: [layer('main', [clip('base', 'paper', 0, duration)])] })
const source = (id, name, graphic) => ({ op: 'create_graphic', sourceId: id, name, durationFrames: beat, graphic })
const saved = applyTimelineCommands(initial, [
  source('model', '三维 · 形态研究', { preset: 'three', ...objects[0] }),
  source('title', 'HTML · 形态字卡', { ...compileWebScene(parseFragment(titleFile)), color: ink, accent: '#ff5521' }),
  source('dial', 'Lottie · 环形刻度', { preset: 'lottie', animation, tint: true }),
  source('logo', '片尾标题', { preset: 'title', title: 'DrawAI', subtitle: chapters[3][2], accent: ink, color: ink }),
]).timeline
const ids = [0, 1, 2]
const envelope = (i) => fade([[0, i ? .1 : .85], [9, 1], [63, 1], [71, .18]])
const prints = ids.map((i) => clip('print-' + i + '-a', 'print-' + i, i * beat, beat, {
  keyframes: envelope(i),
  elementKeyframes: { shadow: [...zoom([[0, .65], [19, 1], [43, .78], [60, 1], [71, .7]]),
    ...fade([[0, .45], [17, 1], [43, .72], [58, 1], [71, .55]])] },
}))
const titles = ids.map((i) => clip('words-' + i, 'title', i * beat, beat, {
  parameters: { title: chapters[i][0], subtitle: chapters[i][2], accent: chapters[i][4] },
}))
const dials = ids.map((i) => clip('spokes-' + i, 'dial', i * beat, beat, {
  parameters: { accent: chapters[i][4] }, keyframes: envelope(i),
}))
const models = ids.map((i) => clip('shape-' + i, 'model', i * beat, beat, {
  parameters: objects[i], transform: { x: 248, y: -10 },
  keyframes: [
    ...zoom([[0, i ? .49 : .73], [13, .88], [37, .81], [58, .85], [71, .53]]),
    ...y([[0, 6], [13, -10], [37, -28], [58, -10], [71, -36]]),
    ...fade([[0, i ? .33 : .93], [8, 1], [63, 1], [71, .22]]),
  ],
}))
const ending = ids.map((i) => layer('outro-' + i, [
  clip('object-' + i, 'model', beat * 3 + i * 3, beat - i * 3, {
    parameters: { ...objects[i], turns: (.4 + i * .06) * (i === 1 ? -1 : 1) },
    transform: { x: 260 * (i - 1), y: -134 }, keyframes: [
      ...fade([[0, 0], [11, 1], [56 - i * 3, 1], [71 - i * 3, 0]]),
      ...y([[0, -74], [16, -134], [41, -143], [71 - i * 3, -129]]),
      ...zoom([[0, .21], [17, .4], [50, .37], [71 - i * 3, .29]]),
    ],
  }),
]))
const end = clip('wordmark', 'logo', beat * 3, beat, {
  transform: { y: 104 }, keyframes: [...fade([[0, 0], [16, 1], [59, 1], [71, 0]]), ...zoom([[0, .92], [16, 1]])],
})
const brand = clip('bar', 'brand', 0, duration, {
  keyframes: fade([[0, .9], [9, 1], [263, 1], [287, 0]]),
  elementKeyframes: { marker: x([[0, 0], [287, 1056]], 'linear'), mark: fade([[0, 1], [204, 1], [217, 0]]) },
})
const picture = normalizeTimeline({ ...saved, tracks: [
  saved.tracks[0], layer('lights', prints), layer('dial', dials), layer('models', models),
  ...ending, layer('typography', [...titles, end]), layer('brand', [brand]),
] })
await renderStudy(dir, picture)
