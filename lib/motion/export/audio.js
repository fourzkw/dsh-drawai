import { open, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { cueGain, duckWindows } from '../audio-plan.js'
import { sourceFrameAt } from '../timeline-time.js'
import { runFfmpeg } from '../ffmpeg.js'

const channels = 2
const bytes = channels * Float32Array.BYTES_PER_ELEMENT
const chunk = 32768

// Express even an inclusive pilot range in terms of *global* sample
// boundaries. Rounding each clip's duration separately accumulates drift.
export function audioSpans(plan, [first, last], rate) {
  const sample = (frame) => Math.round(frame * rate / plan.fps)
  const voices = duckWindows(plan.audio || [])
  const spans = []
  function add(item, from, duration, original, left = first, right = last + 1) {
    const start = Math.max(left, from)
    const end = Math.min(right, from + duration)
    if (end <= start) return
    const speed = original ? item.speed || 1 : 1
    const trim = original ? sourceFrameAt(item, start) : Math.round(item.trimStart * plan.fps) + (item.loop ? 0 : start - from)
    spans.push({
      file: item.file, original, speed, trim: trim / plan.fps, loop: !original && item.loop,
      skip: !original && item.loop ? sample(start) - sample(from) : 0,
      offset: sample(start) - sample(first), count: sample(end) - sample(start),
      local: start - from, gain: original ? null : (local) => cueGain(item, local, voices),
    })
  }
  // Map source-local starts to the root once. A parent trim constrains both
  // the sound window and the source offset, including repeated instances.
  function visit(picture, origin, left, right) {
    for (const clip of picture.shots) {
      const from = origin + clip.startFrame
      const end = from + clip.durationFrames
      if (end <= left || from >= right) continue
      if (clip.recipeId === 'sequence') {
        visit(clip.childPlan, from - (clip.inOffset || 0), Math.max(from, left), Math.min(end, right))
      } else if (clip.recipeId === 'video') {
        add({ ...clip, startFrame: from }, from, clip.durationFrames, true, left, right)
      }
    }
  }
  visit(plan, 0, first, last + 1)
  for (const cue of plan.audio || []) add(cue, cue.from, cue.durationInFrames, false)
  return { spans, length: sample(last + 1) - sample(first) }
}

function tempo(speed) {
  if (!Number.isFinite(speed) || speed <= 0) throw new Error('视频变速无效')
  const chain = []
  while (speed < 0.5) { chain.push('atempo=0.5'); speed *= 2 }
  while (speed > 2) { chain.push('atempo=2'); speed /= 2 }
  if (speed !== 1) chain.push('atempo=' + speed)
  return chain
}

async function transfer(file, method, buffer, offset, size, position) {
  for (let done = 0; done < size;) {
    const result = await file[method](buffer, offset + done, size - done, position + done)
    const count = result.bytesRead ?? result.bytesWritten
    if (!count) throw new Error('混音临时文件读写不完整')
    done += count
  }
}

async function accumulate(mix, decoded, span, samples, rate, fps, signal) {
  if (!samples) return
  const limit = span.loop ? span.count : Math.min(samples, span.count)
  const input = Buffer.alloc(chunk * bytes), output = Buffer.alloc(chunk * bytes)
  const src = new Float32Array(input.buffer, input.byteOffset, chunk * channels)
  const dst = new Float32Array(output.buffer, output.byteOffset, chunk * channels)
  // Interpolate the same envelope as the live mixer between project frames.
  // This preserves ducking across a pilot cut and avoids per-frame clicks.
  let frame = -1, a = 1, b = 1
  for (let at = 0; at < limit; at += chunk) {
    signal.throwIfAborted()
    const count = Math.min(chunk, limit - at), position = (span.offset + at) * bytes
    const start = (span.skip + at) % samples
    const head = Math.min(count, samples - start)
    await transfer(decoded, 'read', input, 0, head * bytes, start * bytes)
    if (head < count) {
      const tail = Math.min(count - head, samples)
      await transfer(decoded, 'read', input, head * bytes, tail * bytes, 0)
      // A short loop can repeat several times within a single block.
      for (let copied = head + tail; copied < count; copied += samples)
        input.copy(input, copied * bytes, head * bytes, (head + Math.min(samples, count - copied)) * bytes)
    }
    await transfer(mix, 'read', output, 0, count * bytes, position)
    for (let i = 0; i < count; i++) {
      const local = span.local + (at + i) * fps / rate
      if (span.gain && Math.floor(local) !== frame) {
        frame = Math.floor(local)
        a = span.gain(frame)
        b = span.gain(frame + 1)
      }
      const volume = span.gain ? a + (b - a) * (local - frame) : 1
      dst[i * 2] += src[i * 2] * volume
      dst[i * 2 + 1] += src[i * 2 + 1] * volume
    }
    await transfer(mix, 'write', output, 0, count * bytes, position)
  }
}

// Mix one input at a time. Only two PCM files and two small sample blocks
// are live, regardless of the number of sources or the number of tracks.
export async function renderAudio(plan, range, assets, { cwd, signal, rate, timeoutMs }) {
  const { spans, length } = audioSpans(plan, range, rate)
  const run = (args, extra) => runFfmpeg(args, { cwd, signal, timeoutMs, log: 'audio.log', ...extra })
  const probe = new Map()
  const destination = join(cwd, 'mix.f32'), source = join(cwd, 'clip.f32')
  let mix
  try {
    for (const span of spans) {
      signal.throwIfAborted()
      const file = assets.get(span.file)
      if (span.original) {
        if (!probe.has(file)) {
          const info = await run(['-i', file], { allowFail: true })
          if (!/Stream #.*Video:/.test(info)) throw new Error('无法读取视频 ' + span.file)
          probe.set(file, /Stream #.*Audio:/.test(info))
        }
        if (!probe.get(file)) continue
      }
      const filters = tempo(span.speed)
      const count = span.count + span.skip
      await run(['-ss', String(span.trim), '-i', file, '-map', '0:a:0', '-vn',
        ...(filters.length ? ['-af', filters.join(',')] : []),
        '-t', String(count / rate), '-ac', String(channels), '-ar', String(rate), '-f', 'f32le', source])
      const samples = Math.floor((await stat(source)).size / bytes)
      if (!mix) {
        mix = await open(destination, 'w+')
        await mix.truncate(length * bytes)
      }
      const decoded = await open(source, 'r')
      try { await accumulate(mix, decoded, span, samples, rate, plan.fps, signal) }
      finally { await decoded.close() }
      await rm(source)
    }
    return mix ? destination : null
  } finally { await mix?.close() }
}
