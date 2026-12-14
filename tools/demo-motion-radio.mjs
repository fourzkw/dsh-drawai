// A small product film built entirely from local geometry, editable
// typography, generated vectors and original synthesized stereo sound.
import assert from 'node:assert/strict'
import { renderProject } from '../src/motion/render.js'
import { writeTimeline } from '../src/motion/project.js'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseFragment } from 'parse5'
import { normalizeTimeline } from '../src/motion/timeline.js'
import { compileWebScene } from '../src/motion/web-scene.js'
import { glbElements, importGlb } from '../src/motion/glb.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { keyframeValueAt } from '../src/motion/keyframes.js'
import { radioModel } from './motion-radio-model.mjs'
import {
  width, height, fps, beat, duration, svg, group, text, key, fade, x, y, zoom, layer, clip, createStudy, renderStudy, writePcm,
} from './motion-study.mjs'

const chapters = [
  ['拾音', 'AIR 01', '便携收音机缓缓转向镜头。', '#ffcb81', '', '#164543'],
  ['调频', 'TUNING', '转动旋钮，指针移向 88.6。', '#ffc57f', '', '#7d341b'],
  ['入耳', 'ON AIR', '扬声器特写，信号变清晰。', '#ffbe9b', '', '#78311e'],
  ['相伴', 'RADIO', '拉回全景，留住一首歌。', '#ffcb81', '', '#164543'],
]
const { workspace, dir, assets, shots, drawing } = await createStudy(chapters, {
  prefix: 'drawai-radio-',
  ...(process.argv.includes('--studio') && { sampleId: (await import('../src/studio/study.js')).radioId }),
  hint: '选中调频镜头，切换「关键帧目标」查看调谐指针和旋钮，或在三维取景里调整倍率与中心。',
})
const glb = radioModel()
const imported = importGlb(glb)
const nodes = glbElements(imported.glb)
const pointer = nodes.find((n) => n.label === '调谐指针').id
const knob = nodes.find((n) => n.label === '调频旋钮').id
const titleFile = readFileSync(new URL('../examples/motion/radio-title.html', import.meta.url), 'utf8')
writeFileSync(join(workspace, 'radio-title.html'), titleFile)
writeFileSync(join(workspace, 'radio.glb'), glb)
console.log('Controls', { pointer, knob })

const ink = '#073f3d', cream = '#fff2d5', orange = '#d84411'
const rect = (x, y, w, h, fill, opacity = 1) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" opacity="${opacity}"/>`
const circle = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
const ellipse = (cx, cy, rx, ry, fill) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}"/>`
const rings = (x, y, radius, count, gap, color) => Array.from({ length: count }, (_, i) =>
  `<circle cx="${x}" cy="${y}" r="${radius + i * gap}" fill="none" stroke="${color}" stroke-opacity="${.34 - i * .038}" stroke-width="1.2"/>`).join('')
const logo = (x, y, color, size = 1) => `<g transform="translate(${x} ${y}) scale(${size})">
  <path stroke="${color}" stroke-width="7" d="M4 9l-6 15M18 1L6 32M26 9l-6 15"/></g>`
const mini = (x, y, value, color, anchor) => text(x, y, value, 16, color, 700, 3, anchor)
const tuning = (x, y, color, count, step, major) => Array.from({ length: count }, (_, i) =>
  rect(x + i * step, y, i % major ? 1.3 : 2.5, i % major ? 11 : 24, color, i % major ? .52 : .93)).join('')
const wash = (a, b) => `<defs>
  <radialGradient id="paper" cx=".32" cy=".18" r=".94"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>
  <radialGradient id="contact"><stop stop-color="#351809" stop-opacity=".31"/><stop offset="1" stop-color="#45230c" stop-opacity="0"/></radialGradient>
</defs>` + rect(0, 0, width, height, 'url(#paper)')
drawing('morning', '晨光 · 开场', svg(wash('#fffbeb', '#f2d39c') +
  group('sun', circle(885, 325, 302, '#ffba64') + rings(885, 325, 318, 5, 16, '#c77735')) +
  group('shadow', ellipse(878, 621, 330, 41, 'url(#contact)')) +
  group('brand', logo(95, 69, ink) + text(140, 96, 'AIR 01', 28, ink, 700, 2)) +
  group('scale', tuning(95, 581, ink, 33, 10, 8) + mini(93, 635, 'FM', ink) +
    mini(323, 635, '88.6 MHz', ink) + rect(146, 575, 4, 38, orange))))
drawing('pine', '松绿 · 背景', svg(group('light', wash('#3b6960', '#062b2d'))))
drawing('tangerine', '橘红 · 背景', svg(group('light', wash('#fa7333', '#bb3210'))))
drawing('afternoon', '暖阳 · 尾镜', svg(wash('#fffae8', '#f3daa9') +
  group('air', rings(640, 333, 322, 6, 33, '#bd7e3d')) +
  group('shadow', ellipse(640, 516, 244, 30, 'url(#contact)'))))
drawing('tune', '调频 · 刻度', svg(
  group('panel', rect(789, 0, 491, 720, ink)) +
  group('mark', logo(865, 72, '#ffb35e') + mini(917, 96, 'TUNING', cream)) +
  group('detail', text(862, 397, '调到喜欢的频率。', 32, cream, 700, 1)) +
  group('band', tuning(864, 548, cream, 41, 8, 5) +
    mini(862, 612, '88', cream) + mini(1008, 612, '98', cream) + mini(1142, 612, '108', cream)) +
  group('seek', rect(873, 534, 5, 51, '#ffb35e'))))
drawing('listen', '声场 · 收听', svg(
  group('panel', rect(0, 0, 458, 720, '#ca4016')) +
  group('mark', logo(95, 72, cream) + mini(145, 96, 'ON AIR', cream)) +
  group('first', text(82, 311, '好歌', 90, cream, 700, -3)) +
  group('second', text(82, 418, '入耳。', 90, cream, 700, -3))))
drawing('end', '尾标 · 拾音', svg(
  group('wordmark', logo(507, 558, orange, 1.35) +
    text(569, 601, '拾音', 54, ink, 700, -2) + text(696, 597, 'AIR 01', 34, ink, 700, 2)) +
  group('line', text(640, 650, '让好歌陪你久一点。', 23, ink, 400, 4, 'middle'))))

// An original twelve-second station ident at 80 bpm. The receiver sweeps
// across the band, locks, then opens from mono into a wider stereo sound.
function radioScore(assets) {
  const tau = 2 * Math.PI
  const hz = (note) => 440 * 2 ** ((note - 69) / 12)
  const sine = (note, t) => Math.sin(tau * t * hz(note))
  const chords = [
    [41, 53, 57, 60, 64, 67], [40, 52, 55, 59, 62, 64],
    [38, 50, 53, 57, 60, 64], [36, 52, 55, 59, 62, 67],
  ]
  const melody = [
    [0, 72], [.375, 76], [.75, 79], [1.875, 76], [2.25, 74],
    [3, 71], [4.125, 74], [4.50, 76], [5.25, 71],
    [6, 69], [6.375, 72], [6.75, 76], [7.5, 79], [8.25, 81], [8.625, 76],
    [9, 79], [9.375, 76], [9.75, 74], [10.125, 72],
  ]
  function keys(note, t, side, decay = 2.7) {
    const phase = tau * t * hz(note) * (1 + .00085 * side)
    const envelope = Math.min(1, t * 100) * Math.exp(-t * decay)
    return envelope * Math.sin(phase + .63 * Math.sin(2.003 * phase) * Math.exp(-t * 4))
  }
  let seed = 317
  const noise = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2147483648 - 1
  const recording = writePcm(assets, 'window.wav', duration / fps, (t, channel) => {
    const side = (channel ? 1 : -1) * Math.min(1, Math.max(0, (t - 5.25) * 1.5))
    const bar = Math.floor(t / 3)
    const offset = t % 3
    let v = 0
    for (const [when, note] of melody) {
      const at = t - when
      if (at < 0 || at > 2.5) continue
      v += .16 * keys(note, at, side)
      if (at > .28) v += .035 * keys(note, at - .28, -side)
    }
    for (const part of [bar - 1, bar]) {
      if (part < 0) continue
      for (const push of [0, 1.125, 2.25]) {
        if (part === 3 && push > 0) continue
        const age = t - 3 * part - push
        if (age < 0 || age >= 3.6) continue
        const chord = chords[part]
        const bass = chord[0] + (push === 1.125 ? 7 : 0)
        v += .17 * sine(bass, age) * Math.min(1, age * 32) * Math.exp(-age * 2.7)
        for (let i = 1; i < chord.length; i++) {
          const attack = age - .009 * i
          if (attack >= 0) v += (push ? .046 : .073) * keys(chord[i], attack, side, 1.46) * Math.min(1, attack * 65)
        }
      }
    }
    if (bar < 3) {
      const tick = offset % .75
      v += .12 * Math.sin(tau * (52 * tick + 1.2 * (1 - Math.exp(-tick * 34)))) * Math.exp(-tick * 22)
      const brush = (offset + .375) % .75
      v += .037 * noise() * Math.exp(-brush * 31)
    }
    const tune = Math.min(1, Math.max(0, (t - 3) * 5), Math.max(0, (5.5 - t) * 4))
    return v * (1 - tune * .42) * Math.min(1, (12 - t) * 1.25)
  })
  let low = 0, high = 0
  writePcm(assets, 'search.wav', 2.25, (t) => {
    const random = noise()
    low += .09 * (random - low)
    high += .35 * (random - high)
    const env = Math.sin(Math.PI * t / 2.25) ** 2
    const whistle = Math.sin(tau * (790 * t + 125 * t * t + 36 * Math.sin(4.5 * t)))
    return env * (.16 * (high - low) + .026 * whistle * Math.sin(8 * t))
  })
  writePcm(assets, 'switch.wav', .125, (t) => {
    const local = t < .038 ? t : t - .038
    return (.24 * noise() + .18 * sine(t < .038 ? 79 : 86, local)) * Math.exp(-local * 125)
  })
  const commands = [
    { op: 'add_audio', cueId: 'music', file: 'window.wav', role: 'bgm', from: 0, durationInFrames: duration,
      gainDb: -1, fadeIn: 1, fadeOut: 8 },
    { op: 'add_audio', cueId: 'tuning', file: 'search.wav', role: 'sfx', from: 77, durationInFrames: 54,
      gainDb: -3, fadeIn: 2, fadeOut: 3 },
    ...[2, 76, 103, 129].map((from) => ({ op: 'add_audio', cueId: 'switch-' + from, file: 'switch.wav',
      role: 'sfx', from, durationInFrames: 3, gainDb: -7 })),
  ]
  return { recording, commands }
}

// Measure the music at 29 logarithmically spaced frequencies with a
// Hann window. Bake the samples into CSS so reverse seeks and offline
// rendering need neither a running audio context nor a second clock.
function spectrum(pcm) {
  const rate = 48000, window = 4096
  const weights = Float64Array.from({ length: window }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (window - 1)))
  const curves = []
  let bars = ''
  for (let band = 0; band < 29; band++) {
    const frequency = 70 * 24 ** (band / 28)
    const coefficient = 2 * Math.cos(2 * Math.PI * frequency / rate)
    let envelope = .06
    const keys = []
    for (let frame = 0; frame <= beat; frame += 2) {
      const start = Math.round((2 * beat + frame) * rate / fps) - window / 2
      let a = 0, b = 0
      for (let i = 0; i < window; i++) {
        const offset = 44 + 4 * (start + i)
        const value = (pcm.readInt16LE(offset) + pcm.readInt16LE(offset + 2)) / 65536
        const next = weights[i] * value + coefficient * a - b
        b = a
        a = next
      }
      const amplitude = Math.sqrt(Math.max(0, a * a + b * b - coefficient * a * b)) / window
      envelope = Math.max(.072, envelope * .63, Math.min(1, 4.6 * amplitude ** .42))
      keys.push((100 * frame / beat).toFixed(4) + '%{transform:scaleY(' + envelope.toFixed(4) + ')}')
    }
    curves.push('@keyframes band' + band + '{' + keys.join('') + '}')
    bars += '<i style="animation:band' + band + ' 3s linear both"></i>'
  }
  return '<style>.meter{display:flex;position:absolute;left:89px;top:496px;gap:5px}' +
    'i{display:block;width:5px;height:118px;background:var(--ink);border-radius:3px}' +
    curves.join('\n') + '</style>' +
    '<section data-width="1280" data-height="720" data-duration="3"><div class="meter" data-layer="spectrum" data-label="音乐频谱">' +
    bars + '</div></section>'
}

function frequencyDisplay(needle) {
  const numbers = []
  for (let frame = 0; frame < beat; frame++) {
    const mhz = 88.6 + 12.1 * (1 + keyframeValueAt(needle, 'transform.x', frame) / 81)
    const digits = mhz.toFixed(1)
    const last = numbers.at(-1)
    if (!last || last.digits !== digits) numbers.push({ digits, start: Math.max(0, (frame - .5) / fps) })
  }
  const layers = numbers.map(({ digits, start }, i) => {
    const end = numbers[i + 1]?.start ?? 3
    return `<b data-start="${start}" data-duration="${end - start}">${digits}</b>`
  })
  return `<style>
    .readout{position:absolute;left:854px;top:197px;font-family:"Noto Sans SC",sans-serif;color:var(--ink)}
    b{position:absolute;top:0;left:0;line-height:1.2;font-size:112px;font-weight:700;letter-spacing:-5px;white-space:nowrap}
    b::after{content:"MHz";margin-left:16px;letter-spacing:0;font-size:23px;font-weight:700;color:var(--accent)}
  </style><section data-width="1280" data-height="720" data-duration="3">
    <div class="readout" data-layer="readout" data-label="收音频率">${layers.join('')}</div>
  </section>`
}

const travel = [[0, 0], [4, 0], [28, .62], [35, .56], [54, .98], [57, 1], [71, 1]]
const adjust = (from, to) => travel.map(([frame, p]) => [frame, from + (to - from) * p])
const controls = (from, to) => ({
  [pointer]: x(adjust(from, to)),
  [knob]: key('transform.rotation', adjust(0, (to - from) * 1.22)),
})
const tuned = { [pointer]: x([[0, -81]]), [knob]: key('transform.rotation', [[0, -98.82]]) }

const { recording, commands } = radioScore(assets)
const tuningMotion = controls(0, -81)
function htmlAsset(id, name, markup) {
  writeFileSync(join(workspace, 'radio-' + id + '.html'), markup)
  return { op: 'create_graphic', sourceId: id, name, durationFrames: beat,
    graphic: { ...compileWebScene(parseFragment(markup)), color: cream, accent: '#ffbc73' } }
}
const bg = (id, at, elementKeyframes) => clip('back-' + id, id, at * beat, beat, { elementKeyframes })
const timeline = normalizeTimeline({ version: 2, width, height, fps, durationInFrames: duration, shots, tracks: [
  layer('main', [
    bg('morning', 0, {
      sun: zoom([[0, .68], [17, 1.06], [46, 1], [71, 1.18]]),
      shadow: zoom([[0, .65], [20, 1], [45, .82], [71, 1]]),
      scale: fade([[0, .4], [16, 1]]),
    }),
    bg('pine', 1), bg('tangerine', 2),
    bg('afternoon', 3, {
      air: [...zoom([[0, 1.35], [22, 1], [71, .91]]), ...fade([[0, 0], [19, 1]])],
      shadow: zoom([[0, 1.3], [20, .9], [41, 1.12], [71, 1]]),
    }),
  ]),
] })
const saved = applyTimelineCommands(timeline, [
  htmlAsset('readout', 'HTML · 调频读数', frequencyDisplay(tuningMotion[pointer])),
  htmlAsset('meter', 'HTML · 音乐频谱', spectrum(recording)),
  { op: 'create_graphic', sourceId: 'model', name: '三维 · 拾音 AIR 01', durationFrames: beat,
    graphic: { ...imported, turns: 0, color: '#fff8e9' } },
  { op: 'create_graphic', sourceId: 'title', name: 'HTML · 产品名', durationFrames: beat,
    graphic: { ...compileWebScene(parseFragment(titleFile)), color: ink, accent: '#c63d11' } },
]).timeline
function shot(i, curves, elements) {
  const keyframes = Object.entries(curves).flatMap(([name, values]) => key(
    (['zoom', 'centerX', 'centerY'].includes(name) ? 'camera.' : 'model.') + name, values))
  return clip('radio-' + i, 'model', i * beat, beat, { keyframes, elementKeyframes: elements })
}
const models = [
  shot(0, {
    yaw: [[0, -48], [24, -30], [56, -12], [71, -4]], tilt: [[0, 21], [34, 11], [71, 6]],
    roll: [[0, -7], [27, -3], [56, 2], [71, 0]],
    zoom: [[0, 1.03], [19, 1.34], [51, 1.27], [65, 1.31], [71, 1.62]],
    centerX: [[0, -21], [19, -13.4], [51, -14.5], [65, -14], [71, -11]],
    centerY: [[0, 0], [19, 1.9], [45, 3.5], [67, 2], [71, 1]],
  }),
  shot(1, {
    zoom: [[0, 3.3], [24, 3.48], [56, 3.6], [71, 3.47]],
    yaw: [[0, -8], [38, 1], [71, 6]], tilt: [[0, 3], [71, 7]],
    centerX: [[0, 14], [32, 15.1], [71, 15.8]], centerY: [[0, 1.5], [71, 2.5]],
  }, tuningMotion),
  shot(2, {
    zoom: [[0, 3.26], [13, 2.89], [42, 2.61], [71, 2.37]],
    centerX: [[0, -13], [39, -14.7], [71, -16]], centerY: [[0, 5.4], [71, 6.5]],
    tilt: [[0, -2], [71, 10]], roll: [[0, -5], [71, 5]], yaw: [[0, 9], [71, 23]],
  }, tuned),
  shot(3, {
    zoom: [[0, 1.43], [19, 1.03], [44, 1.07], [71, 1]],
    centerY: [[0, 1], [22, 7.5], [44, 8.6], [71, 7.5]],
    yaw: [[0, 34], [30, 14], [71, -3]], tilt: [[0, 14], [71, 6]], roll: [[0, 6], [20, -2], [62, 0]],
  }, tuned),
]
const lift = (delay) => [...fade([[delay, 0], [delay + 10, 1]]), ...y([[delay, 23], [delay + 13, 0]], 'easeOut')]
const titles = [
  clip('intro', 'title', 0, beat, { elementKeyframes: { copy: [
    ...fade([[0, 1], [63, 1], [71, .05]]), ...x([[0, 0], [63, 0], [71, -40]]),
  ] } }),
  clip('card-1', 'tune', beat, beat, { elementKeyframes: {
    detail: lift(3), mark: lift(1), seek: x(adjust(194, 0)), band: fade([[0, .3], [9, 1]]),
  } }),
  clip('card-2', 'listen', 2 * beat, beat, { elementKeyframes: {
    first: lift(1), second: lift(6), mark: lift(0),
  } }),
  clip('card-3', 'end', 3 * beat, beat, { elementKeyframes: { wordmark: lift(11), line: lift(17) } }),
]
const instruments = [
  clip('display', 'readout', beat, beat, { keyframes: lift(2) }),
  clip('vu', 'meter', 2 * beat, beat, { keyframes: fade([[0, 0], [10, 1]]) }),
]
const picture = normalizeTimeline({ ...saved, tracks: [
  ...saved.tracks, layer('product', models), layer('titles', titles), layer('instruments', instruments),
] })
if (process.argv.includes('--studio')) {
  writeTimeline(dir, applyTimelineCommands(picture, commands).timeline)
  const view = await renderProject(dir, { backend: 'drawai', operation: 'still', frames: [32] }).promise
  copyFileSync(join(dir, '.out', 'qa', view.frames[0].filename), join(workspace, 'poster.png'))
  console.log('Study', JSON.stringify({ workspace, dir }))
} else if (process.argv.includes('--shift-knob')) {
  const revised = applyTimelineCommands(picture, [{ op: 'shift_keyframes', clipId: 'radio-1', elementId: knob,
    points: [{ property: 'transform.rotation', frame: 57 }], deltaFrames: 12 }]).timeline
  const expected = structuredClone(picture)
  const edited = expected.tracks.flatMap((track) => track.clips).find((v) => v.id === 'radio-1')
  edited.elementKeyframes[knob].find((v) => v.frame === 57).frame = 69
  assert.deepEqual(revised, expected)
  const samples = [47, 126, 129, 131, 137, 141, 143, 199, 260]
  const capture = async (name, visual) => {
    writeTimeline(dir, applyTimelineCommands(visual, commands).timeline)
    const { frames } = await renderProject(dir, { backend: 'drawai', operation: 'still', frames: samples }).promise
    for (const { frame, filename } of frames) copyFileSync(join(dir, '.out', 'qa', filename), join(workspace, name + '-' + frame + '.png'))
    return frames
  }
  const before = await capture('before', picture)
  const after = await capture('after', revised)
  const diff = samples.map((frame, i) => ({ frame, before: before[i].sha256, after: after[i].sha256,
    changed: before[i].sha256 !== after[i].sha256 }))
  writeFileSync(join(workspace, 'knob-comparison.json'), JSON.stringify({ knob, pointer, diff }, null, 2))
  assert.deepEqual(diff.filter((v) => v.changed).map((v) => v.frame), [129, 131, 137])
  console.log('PASS 修改仅影响抽检中的第 129、131、137 帧，另 6 帧与原版完全一致')
  await renderStudy(dir, revised, commands)
} else await renderStudy(dir, picture, commands)
