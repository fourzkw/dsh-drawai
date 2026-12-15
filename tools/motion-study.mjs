// Shared project, score and checks for the original twelve-second films.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildCanvas } from '../src/canvas-format.js'
import { canvasProjectDir, ensureCanvasProject } from '../src/motion/canvas-project.js'
import { writeTimeline } from '../src/motion/project.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { renderProject } from '../src/motion/render.js'

export const width = 1280, height = 720, fps = 24, beat = 72, duration = 288
export const svg = (body) => '<svg width="1280" height="720" viewBox="0 0 1280 720" xmlns="http://www.w3.org/2000/svg">' + body + '</svg>'
export const group = (id, content) => '<g data-node-id="' + id + '">' + content + '</g>'
export const text = (x, y, value, size, fill, weight = 400, spacing = 0, anchor = 'start') =>
  `<text x="${x}" y="${y}" fill="${fill}" font-family="Noto Sans SC,sans-serif" font-weight="${weight}" font-size="${size}" letter-spacing="${spacing}" text-anchor="${anchor}">${value}</text>`
export const key = (property, pairs, easing = 'easeInOut') => pairs.map(([frame, value]) => ({ property, frame, value, easing }))
export const fade = (pairs) => key('opacity', pairs)
export const x = (pairs, easing) => key('transform.x', pairs, easing)
export const y = (pairs, easing) => key('transform.y', pairs, easing)
export const zoom = (pairs) => key('transform.scale', pairs)
export const layer = (id, clips) => ({ id, role: id === 'main' ? 'main' : 'overlay', clips })
export const clip = (id, shotId, startFrame, durationFrames, extra) => ({ id, shotId, startFrame, durationFrames, ...extra })

export async function createStudy(chapters, { prefix, hint, sampleId, seconds = 12 }) {
  const tmp = resolve('.tmp')
  mkdirSync(tmp, { recursive: true })
  const workspace = mkdtempSync(join(tmp, prefix))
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
    node('format', seconds + ' 秒    ·    24 fps    ·    1280 × 720', 888, 78, 271, 40, labelStyle(16, muted)),
  ]
  for (const [i, [title, latin, line, color, time, bg]] of chapters.entries()) {
    const left = 84 + 267 * i
    nodes.push(
      node('card-' + i, '', left, 146, 250, 225, 'rounded=1;arcSize=5;strokeColor=none;fillColor=' + bg),
      node('time-' + i, (seconds === 12 ? '0' + i * 3 : time) + ' s      /      ' + latin, left + 21, 168, 212, 28, labelStyle(15, color, true)),
      node('title-' + i, title, left + 19, 212, 210, 82, labelStyle(46, white, true)),
      node('line-' + i, line, left + 21, 309, 218, 36, labelStyle(15, white)),
    )
  }
  nodes.push(node('hint', hint, 84, 398, 1040, 42, labelStyle(16, muted)))
  const canvas = buildCanvas({ nodes, edges: [], layers: [{ id: '1', name: '分镜' }] }, { format: 'drawai', name: '动效分镜' })
  const project = JSON.parse(canvas.text)
  if (sampleId) project.id = sampleId
  const projectId = project.id
  writeFileSync(join(workspace, 'Motion.drawai'), sampleId ? JSON.stringify(project, null, 2) : canvas.text)
  const dir = canvasProjectDir(workspace, projectId)
  await ensureCanvasProject(dir, { projectId, width, height, fps, durationInFrames: seconds * fps })
  const assets = join(dir, 'assets')
  console.log('Workspace', workspace)
  console.log('Project', dir)
  const shots = []
  function drawing(id, name, markup, durationFrames = beat) {
    const file = id + '.svg'
    const elements = [...markup.matchAll(/data-node-id="([^"]+)"/g)].map((m) => ({ id: m[1] }))
    writeFileSync(join(assets, file), markup)
    shots.push({ id, name, file, recipeId: 'image', sourceDurationFrames: durationFrames, elements, width, height })
  }
  return { workspace, dir, assets, shots, drawing }
}

export function writePcm(assets, name, length, synth) {
  const rate = 48000
  const clamp = (v) => Math.max(-1, Math.min(1, v))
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
  return data
}

function score(assets) {
  // Original instrumental cue. Four chords, soft attacks and a sparse melody.
  // Write PCM locally so the fixture needs neither external media nor network.
  const seconds = duration / fps
  const tau = 2 * Math.PI
  const hz = (note) => 440 * 2 ** ((note - 69) / 12)
  const chords = [
    [38, 50, 57, 61, 64, 66], [33, 49, 57, 59, 61, 64],
    [35, 50, 54, 57, 61, 66], [38, 50, 57, 61, 64, 69],
  ]
  const notes = [
    [74, 81, 78, 73, 76], [76, 73, 69, 71, 73],
    [71, 78, 81, 78, 73], [74, 81, 85, 86],
  ]
  const starts = [0, .375, 1.125, 1.875, 2.25]
  writePcm(assets, 'study.wav', seconds, (t, side) => {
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
  writePcm(assets, 'arc.wav', .75, (time, side) => {
    const duration = time / .75
    const f = 190 + 90 * side
    const phase = tau * (f * time + 280 * time ** 3)
    return .16 * Math.sin(Math.PI * duration) ** 4 * (Math.sin(phase) + .3 * Math.sin(phase * 2.02))
  })
}

function studyMusic(assets) {
  score(assets)
  return [{ op: 'add_audio', cueId: 'music', file: 'study.wav', role: 'bgm', from: 0,
    durationInFrames: duration, gainDb: -2, fadeIn: 1, fadeOut: 9 },
    ...[1, 2, 3].map((n) => ({ op: 'add_audio', cueId: 'tone-' + n, file: 'arc.wav', role: 'sfx',
    from: beat * n - 10, durationInFrames: 18, gainDb: -12, fadeIn: 1, fadeOut: 1 }))]
}

export async function renderStudy(dir, picture, commands = studyMusic(join(dir, 'assets'))) {
  const timeline = applyTimelineCommands(picture, commands).timeline
  writeTimeline(dir, timeline)

  const frames = [0, 32, 68, 106, 143, 182, 220, 257, 281]
  const preview = renderProject(dir, { backend: 'drawai', operation: 'still', frames })
  assert.equal(preview.backend, 'drawai')
  const check = await preview.promise
  assert.equal(new Set(check.frames.map((frame) => frame.sha256)).size, frames.length)
  console.log('Stills', join(dir, '.out', 'qa'), check.frames.map((frame) => frame.compositor).join(', '))
  if (!process.argv.includes('--stills')) {
    const film = renderProject(dir, { backend: 'drawai', operation: 'full', render: { crf: 14, preset: 'medium' } })
    assert.equal(film.backend, 'drawai')
    const result = await film.promise
    assert.equal(result.frames, duration)
    assert.equal(result.qa.audio, 'mixed')
    assert.ok(!result.mixError, result.mixError)
    console.log('Film', film.output, result.frames, 'frames', result.qa.compositors)
  }
}
