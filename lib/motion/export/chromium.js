import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { startBrowser } from '../browser-start.js'
import { browserLaunchEnv } from '../headless-browser.js'
import { exposureSamples, temporalAccumulator } from './temporal.js'
import { outputFrame } from '../core/transport-clock.js'

// A fresh headless instance per job. Two inherited pipes carry CDP messages,
// so there is no debugging port and no connection to an existing profile.
function launch(cwd, signal, executable, index) {
  signal.throwIfAborted()
  const child = spawn(executable, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-extensions', '--force-color-profile=srgb', '--remote-debugging-pipe',
    '--user-data-dir=' + join(cwd, index ? 'profile-' + index : 'profile'), 'about:blank',
  ], { cwd, env: browserLaunchEnv(), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
  const input = child.stdio[3], output = child.stdio[4]
  const pending = new Map()
  let serial = 0, error, stderr = '', partial = '', connected = false
  function fail(reason) {
    error ??= reason
    for (const item of pending.values()) item.reject(error)
    pending.clear()
  }
  function abort() { fail(signal.reason); child.kill() }
  signal.addEventListener('abort', abort, { once: true })
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-1200) })
  child.on('error', fail)
  input.on('error', fail)
  output.on('error', fail)
  const closed = new Promise((resolve) => child.once('close', (code) => {
    signal.removeEventListener('abort', abort)
    const hint = connected ? '' : '，尚未完成握手'
    fail(new Error('独立合成浏览器退出（' + code + '）' + hint + stderr))
    resolve()
  }))
  output.setEncoding('utf8')
  output.on('data', (chunk) => {
    let start = 0, end
    while ((end = chunk.indexOf('\0', start)) >= 0) {
      const raw = partial + chunk.slice(start, end)
      partial = ''
      start = end + 1
      try {
        const message = JSON.parse(raw)
        const item = pending.get(message.id)
        if (!item) continue
        connected = true
        pending.delete(message.id)
        if (message.error) item.reject(new Error(item.method + ' ' + message.error.message))
        else item.resolve(message.result)
      } catch (reason) { fail(reason) }
    }
    partial += chunk.slice(start)
  })
  function send(method, params = {}, sessionId, timeout = 45000) {
    if (error) return Promise.reject(error)
    const id = ++serial
    const timer = setTimeout(() => {
      const item = pending.get(id)
      pending.delete(id)
      item?.reject(new Error('独立合成器响应超时 ' + method))
    }, timeout)
    return new Promise((resolve, reject) => {
      pending.set(id, { method, resolve, reject })
      input.write(JSON.stringify({ id, method, params, sessionId }) + '\0')
    }).finally(() => clearTimeout(timer))
  }
  async function close() {
    const timer = setTimeout(() => child.kill(), 3000)
    if (!error) send('Browser.close').catch(() => child.kill())
    else child.kill()
    await closed
    clearTimeout(timer)
  }
  return { executable, send, close }
}

export async function openStage(url, plan, { cwd, signal, scale = 1, render = {} }) {
  const exposure = exposureSamples(render)
  const { browser, sessionId, info } = await startBrowser(async ({ executable, index, hasNext, failed }) => {
    const browser = launch(cwd, signal, executable, index)
    try {
      // An unpacked build can spend several seconds starting the first
      // profile. Verify the renderer can resize the blank page before
      // committing to this browser. Never retry the actual document.
      const deadline = performance.now() + (hasNext ? 12000 : 45000)
      const connect = (method, params, targetSession) => {
        const left = Math.ceil(deadline - performance.now())
        if (left <= 0) throw new Error('独立合成器握手超时 ' + method)
        return browser.send(method, params, targetSession, left)
      }
      const { product } = await connect('Browser.getVersion')
      const { targetInfos } = await connect('Target.getTargets')
      const target = targetInfos.find((info) => info.type === 'page') ||
        await connect('Target.createTarget', { url: 'about:blank' })
      const { sessionId } = await connect('Target.attachToTarget', { targetId: target.targetId, flatten: true })
      await connect('Emulation.setDeviceMetricsOverride', {
        width: plan.width, height: plan.height, deviceScaleFactor: scale, mobile: false,
      }, sessionId)
      return { browser, sessionId, info: { executable, version: product, downloaded: false,
        rasterScale: scale, ...(failed.length && { failed }) } }
    } catch (error) {
      await browser.close()
      throw signal.aborted ? signal.reason : error
    }
  }, { signal })
  try {
    const send = (method, params) => browser.send(method, params, sessionId)
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
      })
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text)
      return result.value
    }
    const { errorText } = await send('Page.navigate', { url })
    if (errorText) throw new Error('无法打开独立合成页 ' + errorText)
    const started = Date.now()
    while (true) {
      await delay(25, undefined, { signal })
      const status = await evaluate('({ready: !!window.drawFrame, error: window.stageError})')
      if (status.error) throw new Error(status.error)
      if (status.ready) break
      if (Date.now() - started > 15000) throw new Error('打开独立合成页超时')
    }
    const mixer = exposure.count > 1 ? temporalAccumulator(plan.width * scale, plan.height * scale, exposure.count, signal) : null
    return {
      browser: info, exposure,
      async capture(frame) {
        const index = outputFrame(frame, plan.durationFrames)
        const labels = new Set()
        let bytes
        for (const [i, offset] of exposure.offsets.entries()) {
          signal.throwIfAborted()
          labels.add(await evaluate('window.drawFrame(' + index + ',' + offset + ',' + exposure.sampleCaptions + ')'))
          const { data } = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
          const image = Buffer.from(data, 'base64')
          if (image.length < 24 || image.readUInt32BE(16) !== plan.width * scale ||
            image.readUInt32BE(20) !== plan.height * scale)
            throw new Error('合成截图尺寸与所选采样倍率不一致，请检查浏览器或降低采样倍率')
          bytes = mixer ? await mixer.add(image, i) : image
        }
        if (!bytes?.length) throw new Error('时间采样未完成')
        return { backend: [...labels].join(' / '), bytes }
      },
      async close() { await Promise.all([mixer?.stop(), browser.close()]) },
    }
  } catch (error) {
    await browser.close()
    throw signal.aborted ? signal.reason : error
  }
}
