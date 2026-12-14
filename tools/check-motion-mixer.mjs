import assert from 'node:assert/strict'
import { createAudioBufferPool } from '../src/motion/core/audio-buffer-pool.js'
import { indexUpcoming, scheduleBuffer, createAudioMixer } from '../src/motion/audio-engine.js'
import { createGainEvaluator, normalizeCue } from '../src/motion/audio-plan.js'

const tick = () => new Promise((resolve) => setImmediate(resolve))
const approx = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' ≠ ' + b)
const requests = [], signals = []
const decoder = {
  async decodeAudioData(bytes) {
    return { length: bytes.byteLength, numberOfChannels: 2, duration: .5 }
  },
}
const pool = createAudioBufferPool({
  maxLoads: 1, maxBytes: 32, maxFiles: 3, maxInput: 8, createDecoder: () => decoder,
  async fetchFile(url, signal) {
    requests.push(url)
    signals.push(signal)
    const size = url === 'too-large' ? 12 : 3
    return new Response(new Uint8Array(size), { headers: { 'Content-Length': size } })
  },
})
const one = pool.request('one')
assert.equal(pool.request('one'), one)
assert.equal(pool.request('two'), null)
await tick()
assert.equal(one.buffer.duration, .5)
assert.equal(pool.stats().bytes, 24)
const large = pool.request('too-large')
await tick()
assert.equal(large.buffer, null)
assert.equal(large.controller, null)
const two = pool.request('two')
await tick()
assert.equal(two.buffer.duration, .5)
assert.equal(pool.stats().bytes, 24, '按解码字节回收最旧缓存')
const stale = pool.request('one')
assert.notEqual(stale, one)
pool.cancelUnused(new Set())
await tick()
assert.ok(signals.at(-1).aborted)
assert.equal(stale.buffer, null)
assert.deepEqual(requests, ['one', 'too-large', 'two', 'one'])
pool.dispose()
assert.equal(pool.request('closed'), null)
assert.deepEqual(pool.stats(), { bytes: 0, files: 0, pending: 0 })
console.log('PASS audio buffer deduplication, fetch limit, abort, fallback and decoded memory bound')

const fps = 24
const cue = (id, from, extra = {}) => normalizeCue({
  id, file: id + '.wav', durationInFrames: 36, from, role: 'sfx', gainDb: 0, ...extra,
}, fps, 2400)
const rows = Array.from({ length: 1200 }, (_, i) => cue('s' + i, i * 2)).reverse()
const upcoming = indexUpcoming(rows, fps)
assert.deepEqual(upcoming(200).map((row) => row.from), [202, 204, 206, 208, 210, 212, 214, 216])
assert.equal(upcoming(2397).length, 1)
assert.equal(upcoming(2398).length, 0)
assert.equal(indexUpcoming(rows, fps, 20)(80).length, 12)
assert.equal(rows[0].from, 2398)
const sources = [], gains = [], streams = [], elements = []
function track(node, list) {
  node.connect = (next) => next
  node.disconnect = () => { node.disconnected = true }
  list.push(node)
  return node
}
class Context {
  state = 'running'
  currentTime = 10
  destination = {}
  async resume() { this.state = 'running' }
  async close() { this.state = 'closed' }
  createGain() {
    const events = []
    return track({ events, gain: {
      cancelScheduledValues() { events.length = 0 },
      setValueAtTime(value, time) { events.push([value, time]) },
      linearRampToValueAtTime(value, time) { events.push([value, time]) },
      setTargetAtTime(value, time) { events.push([value, time]) },
    } }, gains)
  }
  createBufferSource() {
    return track({
      start(...args) { this.at = args },
      stop(...args) { this.until = args },
    }, sources)
  }
  createMediaElementSource(el) { return track({ el }, streams) }
}
const context = new Context(), buffer = { duration: 1.5 }
const loop = cue('loop', 24, { trimStart: .5, loop: true, fadeIn: 3, fadeOut: 5 })
const schedule = (position) => scheduleBuffer(context, buffer, loop, fps, position, createGainEvaluator([loop]))
const stop = schedule(12.5)
approx(sources[0].at[0], 10 + 11.5 / 24)
assert.equal(sources[0].at[1], .5)
assert.equal(sources[0].loop, true)
assert.equal(sources[0].loopStart, .5)
assert.equal(sources[0].loopEnd, 1.5)
approx(sources[0].until[0], 10 + 47.5 / 24)
assert.equal(gains[0].events.length, 37)
assert.equal(gains[0].events[0][0], 0)
assert.equal(gains[0].events.at(-1)[0], 0)
stop()
assert.ok(sources[0].disconnected && gains[0].disconnected)
schedule(54.5)
approx(sources[1].at[1], .5 + 6.5 / fps)
approx(sources[1].until[0], 10 + 5.5 / fps)
schedule(25.5)
approx(gains.at(-1).events[0][0], .5)
assert.equal(schedule(60), null)
assert.equal(scheduleBuffer(context, buffer, { ...loop, loop: false }, fps, 54, () => 1), null)
console.log('PASS bounded cue lookahead, sub-frame scheduling, fades, trim, loop points and live seek')

globalThis.AudioContext = Context
globalThis.Audio = class {
  constructor() { elements.push(this) }
  paused = true
  currentTime = 0
  duration = 100
  readyState = 4
  async play() { this.paused = false }
  pause() { this.paused = true }
  removeAttribute(name) { delete this[name] }
  load() {}
}
const faults = []
const cache = { request: () => ({ buffer }), cancelUnused() {}, dispose() { this.closed = true } }
const mixer = createAudioMixer((v) => v, (e) => faults.push(e), { buffers: cache })
const music = cue('music', 0, { role: 'bgm', durationInFrames: 2000, trimStart: 2 })
const pulse = cue('pulse', 18, { durationInFrames: 1 })
const incoming = cue('voice', 30, { role: 'voice', durationInFrames: 600 })
mixer.update({ fps, audio: [music, pulse, incoming] })
mixer.sync(0, true, 0, false)
assert.equal(elements.length, 1)
assert.equal(elements[0].currentTime, 2)
assert.equal(elements[0].paused, true)
assert.equal(streams.length, 0, '未播放时只预取，不连接音频输出')
mixer.start()
mixer.sync(0, true)
const scheduled = sources.at(-1)
assert.deepEqual(scheduled.at, [10.75, 0])
assert.equal(elements[0].paused, false)
mixer.sync(7, false)
assert.equal(elements.length, 2)
assert.equal(elements[1].paused, true)
assert.equal(scheduled, sources.at(-1))
mixer.holdStreams()
assert.ok(elements.every((el) => el.paused))
assert.ok(!scheduled.disconnected, '音频设备中断不应取消预排的短音效')
mixer.sync(8, false)
assert.equal(elements[0].paused, false)
assert.equal(scheduled, sources.at(-1))
mixer.pause()
assert.deepEqual(scheduled.until, [])
assert.ok(elements.every((el) => el.paused))
mixer.sync(14, true)
assert.notEqual(scheduled, sources.at(-1))
mixer.sync(150, true)
assert.ok(sources.at(-1).disconnected, '跳过预定音效后要取消节点')
assert.equal(elements[0].currentTime, 8.25)
assert.equal(elements[1].paused, false)
mixer.sync(0, true)
assert.equal(elements[1].src, undefined)
mixer.update({ fps, audio: [] })
assert.ok(streams.every((stream) => stream.disconnected))
assert.equal(mixer.audioTime(), null)
assert.ok(elements.every((el) => !el.src && el.paused))
assert.deepEqual(faults, [])
mixer.dispose()
assert.ok(cache.closed)
console.log('PASS paused warmup, stream promotion, one-frame pulse, pause, rewind, plan change and audio disposal')
