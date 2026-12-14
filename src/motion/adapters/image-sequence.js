// Seek an animated image on the project clock. Keep the frame boundaries
// and one staged VideoFrame, never a decoded array of full-size frames.
// Every visible instance owns its canvas so two clips can use different
// offsets of the same file. Decode requests coalesce at each frame boundary.
export function imageFrameIndex(ends, count, repeats, time) {
  if (count === 1) return 0
  let target = Math.max(0, time)
  if (ends.length === count) {
    const duration = ends[count - 1]
    if (target >= duration * (1 + repeats)) return count - 1
    target %= duration
  }
  let lo = 0, hi = ends.length
  while (lo < hi) {
    const mid = lo + ((hi - lo) >> 1)
    if (ends[mid] <= target) lo = mid + 1
    else hi = mid
  }
  // If the offset has not been indexed yet, decode the next frame once
  // to learn its actual duration. Later seeks binary-search this table.
  return lo
}

export function createImageReader(canvas, url, file) {
  const controller = new AbortController()
  const { signal } = controller
  const ctx = canvas.getContext('2d')
  const ends = []
  let decoder, count = 0, repeats = 0, painted = -1, next = null
  let time = 0, pending, error

  async function open() {
    const type = 'image/' + file.split('.').at(-1).toLowerCase()
    if (!globalThis.ImageDecoder || !await ImageDecoder.isTypeSupported(type)) {
      throw new Error('当前浏览器无法逐帧解码 ' + file + '，请使用支持 ImageDecoder 的浏览器并通过本机地址或 HTTPS 打开')
    }
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error('无法读取动图 ' + file + ' · ' + response.status)
    const data = await response.arrayBuffer()
    signal.throwIfAborted()
    // Let the decoder select the default track. Forcing an animation track
    // makes Chromium reject some otherwise valid single-image AVIFs.
    decoder = new ImageDecoder({ data, type })
    await Promise.all([decoder.tracks.ready, decoder.completed])
    signal.throwIfAborted()
    const track = decoder.tracks.selectedTrack
    if (!track?.frameCount) throw new Error('图片没有可解码的画面 ' + file)
    count = track.frameCount
    repeats = Math.max(0, track.repetitionCount || 0)
  }

  const target = () => imageFrameIndex(ends, count, repeats, time)
  const ready = () => count && (target() === painted || next?.index === target())
  function discard() {
    next?.image.close()
    next = null
  }
  async function step() {
    if (!count) await open()
    while (!signal.aborted && !ready()) {
      discard()
      const index = target()
      const { image } = await decoder.decode({ frameIndex: index })
      if (signal.aborted) { image.close(); return }
      if (index === ends.length) ends.push((ends.at(-1) || 0) + (image.duration > 0 ? image.duration : 100000))
      if (index === target()) next = { index, image }
      else image.close()
    }
  }

  return {
    // A synchronous hit is essential for repeated frames during playback.
    // Otherwise return the single ongoing seek and let the registry retry.
    request(frame, fps) {
      if (error) throw error
      time = Math.round(Math.max(0, frame) * 1e6 / fps)
      if (ready()) return null
      return pending ??= step().catch((reason) => {
        if (!signal.aborted) {
          error = new Error('图片逐帧解码失败 ' + file + ' · ' + reason.message)
          throw error
        }
      }).finally(() => { pending = null })
    },
    present() {
      if (!next || next.index !== target()) return
      const { image, index } = next
      try {
        if (canvas.width !== image.displayWidth) canvas.width = image.displayWidth
        if (canvas.height !== image.displayHeight) canvas.height = image.displayHeight
        ctx.globalCompositeOperation = 'copy'
        ctx.drawImage(image, 0, 0)
        painted = index
      } finally { discard() }
      if (count === 1) { decoder.close(); decoder = null }
    },
    dispose() {
      controller.abort()
      discard()
      decoder?.close()
      canvas.width = canvas.height = 0
    },
  }
}

export function registerImageSequence(registry, urlOf) {
  registry.register('image-sequence', {
    output: 'canvas',
    create({ resource }, { fail }) {
      const canvas = document.createElement('canvas')
      const reader = createImageReader(canvas, urlOf(resource), resource)
      let waiting
      return {
        decoder: 'WebCodecs',
        renderFrame({ state }, { fps }) {
          const task = reader.request(state.sourceFrame, fps)
          if (task) {
            if (task !== waiting) { waiting = task; task.catch(fail) }
            return null
          }
          reader.present()
          return canvas
        },
        dispose() { reader.dispose(); canvas.remove() },
      }
    },
  })
}
