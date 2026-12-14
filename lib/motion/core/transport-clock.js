// Project time is expressed in frames. Wall time and AudioContext time are
// sampled in seconds. Never advance by counting requestAnimationFrame callbacks.
export function boundedFrame(value, length) {
  const frame = Number.isFinite(value) ? Math.round(value) : 0
  return Math.min(Math.max(0, length - 1), Math.max(0, frame))
}

// A decoder may start before the audio device advances its first quantum.
// Ease real-time media back into step without repeatedly seeking a playing
// element. Large jumps, exact seeks and freeze frames bypass this control.
export function synchronizedRate(speed, difference) {
  const drift = difference / speed
  const correction = Math.abs(drift) > .035 ? .04 : Math.abs(drift) > .012 ? .02 : 0
  return speed * (1 + Math.sign(drift) * correction)
}

export function createTransportClock({
  now = () => performance.now() / 1000,
  audioTime = () => null,
} = {}) {
  let fps = 30, length = 1, loop = false
  let frame = 0, playing = false, generation = 0
  let origin = 0, start = 0, source = 'wall', lastTime = 0, lastWall = 0
  let progressedAt = 0
  const snapshot = () => ({ frame, playing, generation, source: playing ? source : 'seek' })

  function rebase(position, audio = audioTime(), wall = now()) {
    start = position
    source = Number.isFinite(audio) ? 'audio' : 'wall'
    lastWall = progressedAt = wall
    origin = lastTime = source === 'audio' ? audio : wall
  }

  function seek(position) {
    frame = boundedFrame(position, length)
    generation++
    if (playing) rebase(frame)
    return snapshot()
  }

  function sample() {
    if (!playing) return snapshot()
    const audio = audioTime()
    const next = Number.isFinite(audio) ? 'audio' : 'wall'
    const wall = now()
    const time = next === 'audio' ? audio : wall
    // The audio context may start asynchronously, be suspended by the OS,
    // or restart at zero. Preserve the last position across clock domains.
    if (next !== source || time < lastTime)
      rebase(start + (lastTime - origin + Math.max(0, wall - lastWall)) * fps, audio, wall)
    else {
      if (time !== lastTime) progressedAt = wall
      lastTime = time
    }
    lastWall = wall
    const elapsed = start + (lastTime - origin) * fps
    frame = Math.floor(elapsed + 1e-7)
    if (frame >= length) {
      generation++
      if (loop) {
        const cycles = Math.floor(frame / length)
        frame -= cycles * length
        start -= cycles * length
      } else {
        frame = length - 1
        playing = false
      }
    }
    return snapshot()
  }

  return {
    configure(plan, repeat, position = frame) {
      if (!Number.isFinite(plan.fps) || plan.fps <= 0 ||
          !Number.isSafeInteger(plan.durationFrames) || plan.durationFrames < 1)
        throw new RangeError('播放需要有效的帧率与总帧数')
      fps = plan.fps
      length = plan.durationFrames
      loop = repeat === true
      return seek(position)
    },
    play() {
      if (!playing) {
        playing = true
        seek(frame === length - 1 ? 0 : frame)
      }
      return snapshot()
    },
    pause() {
      if (playing) { generation++; playing = false }
      return snapshot()
    },
    // Fractional frames let audio schedule against the exact same clock
    // sample that selected the discrete picture.
    position: () => playing ? start + (lastTime - origin) * fps : frame,
    // An output device may stop delivering quanta without changing the
    // AudioContext state. Keep project time and queued cues on the same
    // clock, but don't let independently playing media run ahead of it.
    waitingForAudio: () => playing && source === 'audio' && lastWall - progressedAt >= .065,
    seek, sample, snapshot,
  }
}

// The export path has no wall clock, retries and out-of-order captures must
// evaluate the identical frame. Do not silently round invalid render requests.
export function outputFrame(index, length) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(length) || index >= length)
    throw new RangeError('预览帧超出 0–' + (length - 1))
  return index
}

export function outputRange(range, length) {
  if (range == null) return undefined
  if (!Array.isArray(range) || range.length !== 2 || range[1] < range[0])
    throw new RangeError('渲染帧区间无效')
  return range.map((frame) => outputFrame(frame, length))
}
