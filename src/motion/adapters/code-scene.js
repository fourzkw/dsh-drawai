import { pictureDensity } from '../source-adapters.js'
import { clipKeyframeValue } from '../keyframes.js'
import { workerSource } from './code-worker.js'

const libraries = {
  gsap: () => import('./gsap-player.js'),
  three: () => import('./three-code-player.js'),
  pixi: () => import('./pixi-player.js'),
}

// The bridge itself has no project code. It creates a dedicated worker in
// an opaque origin, passes only structured data and terminates the worker
// when its owner disappears. CSP is inherited by the blob worker.
function sandboxBridge() {
  let worker, address
  function close() {
    worker?.terminate()
    if (address) URL.revokeObjectURL(address)
    address = worker = null
  }
  addEventListener('pagehide', close, { once: true })
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.ports[0] || worker) return
    const channel = event.ports[0]
    const report = (message) => {
      close()
      channel.postMessage({ type: 'error', message: String(message).slice(0, 512) })
    }
    try {
      address = URL.createObjectURL(new Blob([event.data.code], { type: 'text/javascript' }))
      worker = new Worker(address, { name: 'DrawAI scene' })
      worker.onerror = (error) => {
        error.preventDefault()
        const line = error.lineno - event.data.sourceLine
        report((line > 0 ? '第 ' + line + ' 行 · ' : '') + (error.message || '代码场景编译失败'))
      }
      worker.onmessageerror = () => report('代码场景消息无法读取')
      worker.onmessage = ({ data }) => {
        if (!worker) return
        if (data?.type === 'error') return report(data.message)
        if (data?.type === 'ready') channel.postMessage({ type: 'ready' })
        else if (!event.data.layout && data?.type === 'frame' && data.bitmap instanceof ImageBitmap)
          channel.postMessage({ type: 'frame', bitmap: data.bitmap }, [data.bitmap])
        else if (event.data.layout && data?.type === 'frame' && typeof data.layout === 'string' && data.layout.length <= 2097152)
          channel.postMessage({ type: 'frame', layout: data.layout })
        else report('代码场景返回了无效画面')
      }
      channel.onmessage = ({ data }) => {
        if (data.type === 'stop') { close(); channel.close(); return }
        if (worker) worker.postMessage(data, data.type === 'init' ? Object.values(data.assets) : [])
      }
      channel.postMessage({ type: 'connected' })
    } catch (error) { report(error.message) }
  })
}

const maxPixels = 4096 * 4096
let live = 0, allocated = 0
export function startSandbox(script, pixels) {
  if (live >= 16 || allocated + pixels > 64 * 1024 * 1024)
    throw new Error('可见代码场景超出工作线程或画布像素预算，建议减少同时显示的场景或离线预渲染')
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('aria-hidden', 'true')
  frame.referrerPolicy = 'no-referrer'
  // The private export page already requires a script nonce. Never relax
  // script-src to allow inline code or eval in the host or the sandbox.
  const nonce = document.querySelector('script[nonce]')?.nonce ||
    btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))))
  if (!/^[\w+\/=-]+$/.test(nonce)) throw new Error('无法建立受控绘图环境')
  const policy = "default-src 'none'; script-src 'nonce-" + nonce + "'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'"
  frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy +
    '"><script nonce="' + nonce + '">(' + sandboxBridge.toString() + ')()</script>'
  const { port1: port, port2 } = new MessageChannel()
  let current, closed = false
  function finish(reason, bitmap) {
    if (!current) { bitmap?.close(); return }
    const task = current
    current = null
    clearTimeout(task.timer)
    if (reason) task.reject(reason)
    else task.resolve(bitmap)
  }
  function stop() {
    if (closed) return
    closed = true
    live--
    allocated -= pixels
    port.postMessage({ type: 'stop' })
    port.close()
    frame.remove()
    finish(new Error('代码场景已取消'))
  }
  function exchange(expect, ms, run) {
    return new Promise((resolve, reject) => {
      if (closed || current) return reject(new Error('代码场景通道不可用'))
      current = { resolve, reject, expect, timer: setTimeout(() => {
        finish(new Error('代码场景' + (expect === 'frame' ? '绘制' : '初始化') + '超时，已终止工作线程'))
        stop()
      }, ms) }
      try { run() } catch (error) { finish(error); stop() }
    })
  }
  port.onmessage = ({ data }) => {
    if (data.type === 'error') { finish(new Error(data.message)); stop(); return }
    if (data.type !== current?.expect) {
      data.bitmap?.close()
      finish(new Error('代码场景返回顺序无效'))
      stop()
      return
    }
    finish(null, script.layout ? data.layout : data.bitmap)
  }
  live++
  allocated += pixels
  const connected = exchange('connected', 3000, () => {
    frame.onload = () => {
      if (!closed) frame.contentWindow.postMessage(script, '*', [port2])
    }
    document.body.appendChild(frame)
  })
  return {
    stop,
    async init(data) {
      await connected
      await exchange('ready', 4500, () => port.postMessage({ type: 'init', ...data }, Object.values(data.assets)))
    },
    draw(api) { return exchange('frame', 1250, () => port.postMessage({ type: 'draw', api })) },
  }
}

async function loadImages(files, urlOf, signal) {
  const assets = {}
  let pixels = 0
  try {
    for (const [name, file] of Object.entries(files || {})) {
      if (!urlOf) throw new Error('缺少工程图片读取器')
      const res = await fetch(urlOf(file), { signal, redirect: 'error' })
      if (!res.ok || Number(res.headers.get('content-length')) > 16 * 1024 * 1024)
        throw new Error('图片缺失或超过 16 MiB ' + name)
      const blob = await res.blob()
      if (blob.size > 16 * 1024 * 1024 || !/^image\/(?:webp|png|jpeg)$/i.test(blob.type))
        throw new Error('图片格式或尺寸无效 ' + name)
      const image = assets[name] = await createImageBitmap(blob)
      pixels += image.width * image.height
      signal.throwIfAborted()
      if (pixels > maxPixels) throw new Error('代码场景引用的图片合计超过 16M 像素')
    }
    return assets
  } catch (error) {
    for (const image of Object.values(assets)) image.close()
    throw error
  }
}

async function createSession(clip, width, height, scale, urlOf, signal) {
  const { program } = clip.graphic
  const pixelWidth = Math.max(1, Math.round(width * scale)), pixelHeight = Math.max(1, Math.round(height * scale))
  if (!Number.isSafeInteger(pixelWidth * pixelHeight) || pixelWidth * pixelHeight > maxPixels ||
      pixelWidth > 8192 || pixelHeight > 8192 || typeof OffscreenCanvas !== 'function')
    throw new Error('代码场景需要 OffscreenCanvas，单层最大 16M 像素')
  const library = libraries[program.runtime] ? (await libraries[program.runtime]()).source : ''
  signal.throwIfAborted()
  const assets = await loadImages(clip.codeAssets, urlOf, signal)
  let sandbox
  try {
    signal.throwIfAborted()
    const script = workerSource(program, library)
    sandbox = startSandbox(script, pixelWidth * pixelHeight)
    signal.addEventListener('abort', sandbox.stop, { once: true })
    await sandbox.init({ runtime: program.runtime, sourceLine: script.sourceLine, seed: program.seed,
      shader: program.runtime === 'shader' ? program.source : '', controls: program.controls, assets,
      width, height, scale, pixelWidth, pixelHeight })
    return { ...sandbox, pixelWidth, pixelHeight }
  } catch (error) {
    sandbox?.stop()
    throw error
  } finally { for (const image of Object.values(assets)) image.close() }
}

export function frameAPI(clip, frame, localFrame, plan) {
  const { width, height, fps } = plan
  const { program, props } = clip.graphic
  const values = { ...props }
  for (const spec of program.controls) if (spec.animatable) {
    const value = clipKeyframeValue(clip, 'param.' + spec.name, localFrame, values[spec.name])
    values[spec.name] = Math.max(spec.min, Math.min(value, spec.max))
  }
  const durationFrames = clip.sceneDurationFrames || clip.sourceDurationFrames || clip.durationFrames
  return { frame, localFrame, time: frame / fps, width, height, fps, durationFrames,
    progress: Math.max(0, Math.min(1, frame / Math.max(1, durationFrames - 1))), props: values }
}

export function createCodePlayer(canvas, urlOf) {
  const ctx = canvas.getContext('2d')
  let session, lifetime, fingerprint, lastGraphic, lastAssets, currentSize, pending, failure, last, closed = false
  let completed, errors = 0
  function reset() {
    lifetime?.abort()
    completed?.bitmap.close()
    lifetime = session = pending = completed = last = failure = null
  }
  function publish(result) {
    const { bitmap } = result
    try {
      if (canvas.width !== bitmap.width) canvas.width = bitmap.width
      if (canvas.height !== bitmap.height) canvas.height = bitmap.height
      ctx.globalCompositeOperation = 'copy'
      ctx.drawImage(bitmap, 0, 0)
      last = result.key
    } finally { bitmap.close() }
  }
  function paint(clip, frame, plan, localFrame = frame, _signal, _warm, playing = false) {
    if (closed) return false
    const scale = pictureDensity(plan)
    const { width, height } = plan
    const size = width + ':' + height + ':' + scale
    if (clip.graphic !== lastGraphic || clip.codeAssets !== lastAssets || currentSize !== size) {
      const key = JSON.stringify([clip.graphic.program, clip.codeAssets, size])
      if (key !== fingerprint) { reset(); fingerprint = key; errors = 0 }
      lastGraphic = clip.graphic
      lastAssets = clip.codeAssets
      currentSize = size
    }
    if (failure) throw failure
    const api = frameAPI(clip, frame, localFrame, plan)
    const key = JSON.stringify(api)
    if (completed) {
      const result = completed
      completed = null
      if (result.key === key || playing) publish(result)
      else result.bitmap.close()
    }
    if (last === key) return true
    if (!pending) {
      if (!session) {
        lifetime = new AbortController()
        session = createSession(clip, width, height, scale, urlOf, lifetime.signal)
      }
      const owner = lifetime
      pending = session.then(async (worker) => {
        const bitmap = await worker.draw(api)
        if (owner.signal.aborted) { bitmap.close(); return }
        if (bitmap.width !== worker.pixelWidth || bitmap.height !== worker.pixelHeight) {
          bitmap.close()
          throw new Error('返回尺寸与场景画幅不一致')
        }
        completed = { bitmap, key }
      }).catch((error) => {
        if (owner.signal.aborted) return
        if (/上下文丢失/.test(error.message) && errors++ === 0) { reset(); return }
        failure = new Error('代码场景 ' + (clip.id || clip.sourceId || '') + ' · 帧 ' + frame + ' · ' + error.message)
        owner.abort()
      }).finally(() => { if (lifetime === owner) pending = null })
    }
    // Playback may show the most recent completed frame. Paused motion,
    // reviews and export always block until the requested key matches.
    return playing && last != null
  }
  return {
    get pending() { return pending },
    paint,
    cancel() { if (pending || completed) reset() },
    dispose() { closed = true; reset() },
  }
}
