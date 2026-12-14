// A self-contained production fixture. Rebuild the motion study using only
// local drawing data, state-based animation, synthesized music and the actual
// DrawAI renderer. --hyperframes replaces the outer dial with a GSAP layer.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildCanvas } from '../src/canvas-format.js'
import { canvasProjectDir, ensureCanvasProject } from '../src/motion/canvas-project.js'
import { normalizeTimeline } from '../src/motion/timeline.js'
import { writeTimeline, readTimeline } from '../src/motion/project.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { renderProject } from '../src/motion/render.js'
import { generateSource } from '../src/motion/generate-source.mjs'

const useHyperframes = process.argv.includes('--hyperframes')
const stillsOnly = process.argv.includes('--stills')
const width = 1280, height = 720, fps = 24, beat = 72, duration = 288
const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const workspace = mkdtempSync(join(tmp, 'drawai-form-study-'))
const chapters = [
  ['凝聚', 'GATHER', '3,840 个点，汇成一颗星。', '#70f5d6', '#dcfff3', '#103942'],
  ['流动', 'FLOW', '同一组点，起伏成浪。', '#ff9069', '#fff6b0', '#41232d'],
  ['回环', 'ORBIT', '曲面扭转，首尾相接。', '#af94ff', '#ffc7f6', '#302954'],
  ['DrawAI', 'MOTION', '让画布动起来', '#8dfae0', '#edfff8', '#123844'],
]
const ink = '#080f1d'
const white = '#f0f4f8'
const muted = '#91a4bd'

// Keep the document and its persistent project ID together so the example
// opens through the same host paths as a user-created project.
const node = (id, label, x, y, w, h, style) => ({ id, label, x, y, w, h, layer: '1', style })
const labelStyle = (size, color, bold = false) =>
  'text;strokeColor=none;fillColor=none;align=left;verticalAlign=middle;fontSize=' + size + ';fontColor=' + color + ';fontStyle=' + (bold ? 1 : 0)
const nodes = [
  node('board', '', 40, 40, 1140, 434, 'rounded=1;arcSize=5;strokeColor=none;fillColor=' + ink),
  node('brand', 'DrawAI    /    MOTION STUDIES', 84, 77, 650, 40, labelStyle(24, white, true)),
  node('format', '12 秒    ·    24 fps    ·    1280 × 720', 888, 78, 271, 40, labelStyle(16, muted)),
]
for (const [i, [title, latin, line, color, , bg]] of chapters.entries()) {
  const left = 84 + 267 * i
  nodes.push(
    node('card-' + i, '', left, 146, 250, 225, 'rounded=1;arcSize=5;strokeColor=none;fillColor=' + bg),
    node('time-' + i, '0' + i * 3 + ' s      /      ' + latin, left + 21, 168, 212, 28, labelStyle(15, color, true)),
    node('title-' + i, title, left + 19, 212, 210, 82, labelStyle(46, white, true)),
    node('line-' + i, line, left + 21, 309, 218, 36, labelStyle(15, white)),
  )
}
nodes.push(node('hint', '打开剪辑工作台，在「混合预览」里播放这四段动画。选中粒子片段可以调整形态和配色。', 84, 398, 1040, 42, labelStyle(16, muted)))
const canvas = buildCanvas({ nodes, edges: [], layers: [{ id: '1', name: '分镜' }] }, { format: 'drawai', name: '动效分镜' })
const projectId = JSON.parse(canvas.text).id
writeFileSync(join(workspace, 'Motion.drawai'), canvas.text)
const dir = canvasProjectDir(workspace, projectId)
await ensureCanvasProject(dir, { projectId, width, height, fps, durationInFrames: duration })
const assets = join(dir, 'assets')
console.log('Workspace', workspace)
console.log('Project', dir)

const svg = (body) => '<svg width="1280" height="720" viewBox="0 0 1280 720" xmlns="http://www.w3.org/2000/svg">' + body + '</svg>'
const group = (id, content) => '<g data-node-id="' + id + '">' + content + '</g>'
const text = (x, y, value, size, fill, weight = 400, spacing = 0, anchor = 'start') =>
  `<text x="${x}" y="${y}" fill="${fill}" font-family="Noto Sans SC,sans-serif" font-weight="${weight}" font-size="${size}" letter-spacing="${spacing}" text-anchor="${anchor}">${value}</text>`
const shots = []
function drawing(id, name, markup, durationFrames = beat) {
  const file = id + '.svg'
  const elements = [...markup.matchAll(/data-node-id="([^"]+)"/g)].map((m) => ({ id: m[1] }))
  writeFileSync(join(assets, file), markup)
  shots.push({ id, name, file, recipeId: 'image', sourceDurationFrames: durationFrames, elements, width, height })
}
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
const key = (property, pairs, easing = 'easeInOut') => pairs.map(([frame, value]) => ({ property, frame, value, easing }))
const fade = (pairs) => key('opacity', pairs)
const x = (pairs, easing) => key('transform.x', pairs, easing)
const y = (pairs, easing) => key('transform.y', pairs, easing)
const zoom = (pairs) => key('transform.scale', pairs)
const layer = (id, clips) => ({ id, role: id === 'main' ? 'main' : 'overlay', clips })
const clip = (id, shotId, startFrame, durationFrames, extra) => ({ id, shotId, startFrame, durationFrames, ...extra })
const captions = chapters.slice(0, 3).map((_, i) => clip('lines-' + i, 'type-' + i, i * beat, beat, {
  keyframes: [...fade([[0, 0], [5, 1], [60, 1], [71, 0]]), ...x([[0, -11], [21, 0], [60, 0], [71, 26]])],
  elementKeyframes: {
    index: [...x([[0, -40], [13, 0]], 'easeOut'), ...fade([[0, 0], [10, 1]])],
    headline: [...y([[2, 56], [19, 0]], 'easeOut'), ...fade([[2, 0], [13, 1]])],
    latin: [...x([[7, -35], [24, 0]], 'easeOut'), ...fade([[7, 0], [17, 1]])],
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

// Original instrumental cue. Four chords, soft attacks and a sparse melody.
// Write PCM locally so the fixture needs neither external media nor network.
const rate = 48000, seconds = duration / fps
const tau = 2 * Math.PI
const hz = (note) => 440 * 2 ** ((note - 69) / 12)
const clamp = (v) => Math.max(-1, Math.min(1, v))
function sound(name, length, synth) {
  const samples = Math.round(rate * length)
  const data = Buffer.alloc(44 + 4 * samples)
  data.write('RIFF', 0)
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(2, 22)
  data.writeUInt32LE(rate, 24)
  data.writeUInt32LE(rate * 4, 28)
  data.writeUInt16LE(4, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(samples * 4, 40)
  for (let i = 0; i < samples; i++) {
    const t = i / rate
    const ramp = Math.min(1, t * 100, (length - t) * 40)
    for (let channel = 0; channel < 2; channel++) {
      data.writeInt16LE(Math.round(32767 * clamp(ramp * synth(t, channel))), 44 + i * 4 + 2 * channel)
    }
  }
  writeFileSync(join(assets, name), data)
}
const chords = [
  [38, 50, 57, 61, 64, 66], [33, 49, 57, 59, 61, 64],
  [35, 50, 54, 57, 61, 66], [38, 50, 57, 61, 64, 69],
]
const notes = [
  [74, 81, 78, 73, 76], [76, 73, 69, 71, 73],
  [71, 78, 81, 78, 73], [74, 81, 85, 86],
]
const starts = [0, .375, 1.125, 1.875, 2.25]
sound('study.wav', seconds, (t, side) => {
  let signal = 0
  for (let part = 0; part < 4; part++) {
    const time = t - 3 * part
    if (time < 0 || time > 4.6) continue
    const env = Math.min(1, time * 6) * Math.exp(-Math.max(0, time - 2.45) * 3.5)
    const chord = chords[part]
    signal += .135 * env * Math.sin(tau * time * hz(chord[0]))
    for (let i = 1; i < chord.length; i++) {
      const freq = hz(chord[i]) * (1 + (side ? 1 : -1) * .0009)
      const phase = tau * freq * time
      signal += env * (.041 + .011 * Math.sin(i + time * 2)) * (Math.sin(phase) + .17 * Math.sin(2 * phase + .4))
    }
    for (let i = 0; i < notes[part].length; i++) {
      const at = time - starts[i]
      if (at < 0) continue
      const phase = tau * at * hz(notes[part][i])
      signal += (side === i % 2 ? .115 : .084) * Math.min(1, at * 95) * Math.exp(-at * 3.3) *
        (Math.sin(phase) + .32 * Math.sin(2.005 * phase) * Math.exp(-at * 6) + .12 * Math.sin(3 * phase))
    }
    if (time < 3 && part < 3) {
      const pulse = time % .75
      signal += .13 * Math.sin(tau * (47 * pulse + 1.55 * (1 - Math.exp(-pulse * 24)))) * Math.exp(-pulse * 15)
    }
  }
  return signal * Math.min(1, (seconds - t) * 1.35)
})
sound('arc.wav', .75, (time, side) => {
  const duration = time / .75
  const f = 190 + 90 * side
  const phase = tau * (f * time + 280 * time ** 3)
  return .16 * Math.sin(Math.PI * duration) ** 4 * (Math.sin(phase) + .3 * Math.sin(phase * 2.02))
})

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
    parameters: { accent: data[3], color: data[4] },
    keyframes: final ? [
      ...fade([[0, 0], [13, .47], [31, .27], [68, .24], [79, 0]]),
      ...x([[0, 247], [16, 247], [38, 0]]), ...zoom([[0, .89], [16, .89], [42, 1.48], [79, 1.66]]),
    ] : [
      ...fade([[0, i ? 0 : .45], [i ? 16 : 12, 1], [span - 17, 1], [span - 1, 0]]),
      ...zoom([[0, i ? .89 : .78], [16, .89], [40, .93], [span - 17, .89], [span - 1, .89]]),
    ],
  })
})
const dial = saved.shots.find((s) => s.id === 'dial')
assert.equal(dial.sourceDurationFrames, beat)
const dials = [0, 1, 2].map((i) => clip('dial-' + i, 'dial', i * beat, beat, {
  keyframes: fade(i === 0 ? [[0, 0], [21, .86]] : i === 1 ? [[0, .86]] : [[0, .86], [57, .86], [71, 0]]),
  ...(!useHyperframes && { elementKeyframes: { orbit: key('transform.rotation', [[0, 0], [72, 360]], 'linear') } }),
}))
const finalTitle = clip('drawai', 'logo', beat * 3, beat, { keyframes: [
  ...zoom([[0, .97], [52, 1.25], [71, 1.28]]), ...fade([[0, 0], [15, 1], [61, 1], [71, 0]]),
] })
const meter = clip('meter-top', 'meter', 0, duration, { keyframes: fade([[0, 0], [9, 1], [261, 1], [286, 0]]),
  elementKeyframes: { cursor: x([[0, 0], [287, 1120]], 'linear'), masthead: fade([[0, 1], [206, 1], [224, 0]]) } })
const picture = normalizeTimeline({ ...saved, tracks: [
  saved.tracks[0], layer('particles-a', [fields[0], fields[2]]), layer('particles-b', [fields[1], fields[3]]),
  layer('rings', dials), layer('words', [...captions, finalTitle]), layer('layout', [meter]),
] })
const commands = [{ op: 'add_audio', cueId: 'music', file: 'study.wav', role: 'bgm', from: 0,
  durationInFrames: duration, gainDb: -2, fadeIn: 1, fadeOut: 9 },
  ...[1, 2, 3].map((n) => ({ op: 'add_audio', cueId: 'tone-' + n, file: 'arc.wav', role: 'sfx',
  from: beat * n - 10, durationInFrames: 18, gainDb: -12, fadeIn: 1, fadeOut: 1 }))]
const timeline = applyTimelineCommands(picture, commands).timeline
writeTimeline(dir, timeline)

const frames = [0, 32, 68, 106, 143, 182, 220, 257, 281]
const preview = renderProject(dir, { backend: 'drawai', operation: 'still', frames })
assert.equal(preview.backend, 'drawai')
const check = await preview.promise
assert.equal(new Set(check.frames.map((frame) => frame.sha256)).size, frames.length)
console.log('Stills', join(dir, '.out', 'qa'), check.frames.map((frame) => frame.compositor).join(', '))
if (!stillsOnly) {
  const film = renderProject(dir, { backend: 'drawai', operation: 'full', render: { crf: 14, preset: 'medium' } })
  assert.equal(film.backend, 'drawai')
  const result = await film.promise
  assert.equal(result.frames, duration)
  assert.equal(result.qa.audio, 'mixed')
  assert.ok(!result.mixError, result.mixError)
  console.log('Film', film.output, result.frames, 'frames', result.qa.compositors)
}
