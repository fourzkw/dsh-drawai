// Self-authored source material. No network, sample pack or external model.
import { Resvg } from '@resvg/resvg-js'
import { radioModel } from '../motion-radio-model.mjs'

export function picture(w, h, content) {
  return Buffer.from(new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${content}</svg>`,
    { font: { loadSystemFonts: false } }).render().asPng())
}

export function rng(seed) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)
}

export function radio() {
  const imprint = picture(268, 60, `<rect width="268" height="60" fill="#183834"/>
    <g stroke="#fdf3cf" fill="none" stroke-width="6" stroke-linejoin="bevel">
      <path d="M17 47L34 11L51 47M23 36H45M65 12V47M84 47V14H101C116 14 116 32 101 32H84M97 32L112 47M205 30C205 54 176 54 176 30C176 6 205 6 205 30ZM221 24L232 14V47M221 45H244"/>
    </g><path d="M144 10L130 50H140L154 10Z" fill="#ff752d"/>`)
  return radioModel({ imprint })
}

function torn(color, seed) {
  const rand = rng(seed)
  const edge = (offset, fuzz) => {
    const path = ['M-2 342']
    for (let x = -2; x < 1539; x += 2) {
      const y = 77 + offset + 21 * Math.cos(x / 149 + seed) + Math.sin(x / 53) * 13 +
        Math.cos(x / 18) * 6 + Math.sin(x / 7 + seed) * 3 + (rand() - .5) * fuzz
      path.push('L' + x + ' ' + Math.round(y))
    }
    return path.join('') + 'V342Z'
  }
  let content = `<path d="${edge(-6, 13)}" fill="#fff2d4"/><path d="${edge(1, 10)}" fill="${color}"/>`
  for (let i = 0; i < 2200; i++) {
    const x = Math.floor(rand() * 1536), y = 124 + Math.floor(rand() * 218)
    content += `<path d="M${x} ${y}l${(rand()*8).toFixed(1)} -1" stroke="${i%3 ? '#fff7eb' : '#0e2526'}" opacity=".13"/>`
  }
  return picture(1536, 342, content)
}

export function paper() {
  const rand = rng(317)
  let specks = ''
  for (let i = 0; i < 19000; i++) {
    const x = Math.floor(rand() * 640), y = Math.floor(rand() * 540)
    const dx = (i % 35 === 0 ? 10 : 2) * rand(), dy = Math.sin(x * y) * dx * .45
    const ink = i % 5 < 2 ? '#261b16' : '#fffaf1'
    specks += `<path d="M${x} ${y}l${dx.toFixed(1)} ${dy.toFixed(1)}" opacity="${i%4 ? '.15' : '.28'}" stroke="${ink}"/>`
  }
  return { red: torn('#eb4c27', 2), pine: torn('#0c4844', 4), grain: picture(640, 540, specks) }
}

const rate = 48000, tau = Math.PI * 2
export function pcm(seconds, synth) {
  const count = Math.round(seconds * rate)
  const data = Buffer.alloc(44 + count * 2)
  data.write('RIFF', 0)
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(rate, 24)
  data.writeUInt32LE(rate * 2, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(count * 2, 40)
  for (let i = 0; i < count; i++) {
    const v = synth(i / rate)
    data.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, v))), 44 + 2*i)
  }
  return data
}

// A physical click, a short heterodyne sweep and a station lock tone.
export function tuning() {
  const rand = rng(91)
  return pcm(.8, t => {
    const hit = .67 * Math.sin(tau * (1250*t - 2350*t*t)) * Math.exp(-115 * t)
    const hiss = (rand() - .5) * (.36 * Math.exp(-80*t) + .085 * Math.exp(-6*t))
    const sweep = Math.sin(tau * (870*t + .89*Math.sin(35*t))) * .16 * Math.exp(-12*t)
    return hit + hiss + sweep + .11 * Math.sin(tau * 1318.5*t) * Math.exp(-8*t)
  })
}

export function music(duration, tempo = 120, shift = 0) {
  const notes = [64, 71, 73, 76, 74, 69, 66, 64, 62, 69, 71, 76, 73, 71, 66, 62]
  const rand = rng(89)
  const beat = 60 / tempo
  const hz = m => 440 * Math.pow(2, (m + shift - 69) / 12)
  return pcm(duration, t => {
    const n = Math.floor(t / beat), u = t - n * beat
    const bass = hz([40, 45, 38, 43][Math.floor(n / 4) % 4])
    let value = 0
    for (let i = 0; i < 4 && n >= i; i++) {
      const p = u + i * beat, w = tau * hz(notes[(n-i) % notes.length]) * p
      const attack = Math.min(1, p * 320)
      value += attack * Math.exp(-4.2*p) * (.082 * Math.sin(w + .25 * Math.sin(w * 2)) +
        .025 * Math.sin(2.003*w) + .013 * Math.sin(3.991*w))
    }
    const off = Math.max(0, u - beat*.57)
    value += .053 * Math.sin(tau * bass * u) * Math.min(1, 55*u) * Math.exp(-6*u)
    value += .036 * (rand() - .5) * Math.min(1,off*500) * Math.exp(-58*off)
    return value * Math.max(0, Math.min(1, t * 40, (duration - t) * 1.6, (beat-u)*450))
  })
}
