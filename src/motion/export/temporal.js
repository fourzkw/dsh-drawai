import { Worker } from 'node:worker_threads'

// One sample is the original frame. Multiple samples are centered inside
// this frame's shutter interval, never in a preceding/following cut.
export function exposureSamples({ samples = 1, shutter = .5, sampleCaptions = false } = {}) {
  if (!Number.isSafeInteger(samples) || samples < 1 || samples > 16 || !Number.isFinite(shutter) || shutter < 0 || shutter > 1)
    throw new Error('时间采样数需要 1–16 的整数，快门范围 0–1')
  const count = shutter > 0 ? samples : 1
  const offsets = Array.from({ length: count }, (_, i) => count === 1 ? 0 : (i + .5) * shutter / count)
  return { count, requested: samples, shutter, offsets, sampleCaptions: sampleCaptions === true,
    accumulation: count === 1 ? 'none' : 'linear-srgb' }
}

// A private, cancelable accumulator keeps decode, averaging and PNG
// compression off the DSH event loop. At most one screenshot is in flight.
export function temporalAccumulator(width, height, count, signal) {
  const pixels = width * height
  if (!Number.isSafeInteger(pixels) || pixels < 1 || pixels > 16 * 1024 * 1024)
    throw new Error('多采样画幅超过 16M 像素，请降低空间倍率或分辨率')
  signal?.throwIfAborted()
  const worker = new Worker(new URL('./accumulate.js', import.meta.url), {
    workerData: { width, height, count }, execArgv: [],
  })
  let pending, failure, stopped
  function stop(reason = new Error('已停止时间采样')) {
    if (stopped) return stopped
    signal?.removeEventListener('abort', cancel)
    failure = reason
    pending?.reject(reason)
    pending = null
    stopped = worker.terminate()
    return stopped
  }
  const cancel = () => stop(signal.reason)
  worker.on('error', stop)
  worker.on('exit', () => { if (!stopped) stop(new Error('时间采样线程意外退出')) })
  worker.on('message', (data) => {
    if (!pending || stopped) return
    const job = pending
    pending = null
    if (data.error) { job.reject(new Error(data.error)); stop(); return }
    job.resolve(data.png ? Buffer.from(data.png) : null)
  })
  signal?.addEventListener('abort', cancel, { once: true })
  return {
    stop,
    add(bytes, index) {
      if (failure) return Promise.reject(failure)
      if (pending) return Promise.reject(new Error('上一份采样尚未完成'))
      return new Promise((resolve, reject) => {
        pending = { resolve, reject }
        const copy = Uint8Array.from(bytes)
        worker.postMessage({ bytes: copy.buffer, index }, [copy.buffer])
      })
    },
  }
}
