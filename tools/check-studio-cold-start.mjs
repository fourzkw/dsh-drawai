import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installedBrowsers } from '../lib/motion/capture.js'
import { openStage } from '../lib/motion/export/chromium.js'

// Exercise the actual headless process and pipe. Delay only one CDP request.
// No busy loops, network requests or changes to a user's browser profile.
const [preferred, fallback] = installedBrowsers()
const stall = process.argv.includes('--stall-attach') ? 'Target.attachToTarget'
  : process.argv.includes('--stall-metrics') ? 'Emulation.setDeviceMetricsOverride' : ''
if (stall && !fallback) throw Error('备用握手验证需要两个可发现的浏览器路径')
const cwd = await mkdtemp(join(tmpdir(), 'drawai-cold-'))
const spawn = childProcess.spawn
const delayMs = 6400
let count = 0, navigations = 0
let stage
try {
  childProcess.spawn = (cmd, args, options) => {
    // The second path may be a launcher that cannot run headless. Use
    // another real process of the first browser as the known good backup.
    if (!args?.includes('--remote-debugging-pipe')) return spawn(cmd, args, options)
    count++
    const child = spawn(stall && cmd === fallback ? preferred : cmd, args, options)
    const first = cmd === preferred && count === 1
    const channel = child.stdio[3]
    const write = channel.write.bind(channel)
    channel.write = (chunk, ...rest) => {
      const { method } = JSON.parse(String(chunk).slice(0, -1))
      if (method === 'Page.navigate') navigations++
      if (first && method === stall) return true
      if (!first || method !== 'Browser.getVersion') return write(chunk, ...rest)
      const timer = setTimeout(() => { if (!channel.destroyed) write(chunk, ...rest) }, delayMs)
      child.once('close', () => clearTimeout(timer))
      return true
    }
    return child
  }
  syncBuiltinESMExports()
  const start = performance.now()
  const url = 'data:text/html,' + encodeURIComponent('<script>window.drawFrame = n => n</script>')
  stage = await openStage(url, { width: 160, height: 90, durationFrames: 2 },
    { cwd, signal: AbortSignal.timeout(25000) })
  assert.ok(performance.now() - start >= delayMs - 25)
  assert.equal(count, stall ? 2 : 1)
  assert.equal(stage.browser.executable, stall ? fallback : preferred)
  if (stall) {
    assert.equal(stage.browser.failed.length, 1)
    assert.ok(stage.browser.failed[0].reason.includes('超时 ' + stall))
  } else assert.equal(stage.browser.failed, undefined)
  assert.equal((await stage.capture(1)).backend, '1')
  assert.equal(navigations, 1)
  console.log('PASS 真实浏览器首个请求延迟', delayMs, stall
    ? 'ms，' + stall + ' 超时后切换浏览器，只打开一次合成页' : 'ms，首选进程完成握手并实际取帧')
} finally {
  childProcess.spawn = spawn
  syncBuiltinESMExports()
  await stage?.close()
  await rm(cwd, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
}
