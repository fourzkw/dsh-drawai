import assert from 'node:assert/strict'
import { createPlaybackScheduler } from '../src/motion/core/playback-scheduler.js'
import { createTransportClock, outputFrame, outputRange, synchronizedRate } from '../src/motion/core/transport-clock.js'

let wall = 120, audio = null
assert.equal(synchronizedRate(1, .01), 1)
assert.equal(synchronizedRate(2, -.04), 1.96)
assert.equal(synchronizedRate(.5, .04), .52)
assert.equal(synchronizedRate(1, -.04), .96)
const clock = createTransportClock({ now: () => wall, audioTime: () => audio })
const plan = { fps: 30, durationFrames: 300 }
assert.throws(() => clock.configure({ fps: 0, durationFrames: 1 }))
assert.throws(() => clock.configure({ fps: 30, durationFrames: Infinity }))
assert.equal(clock.configure(plan, false, 15).frame, 15)
assert.equal(clock.play().source, 'wall')
wall += 0.5
assert.equal(clock.sample().frame, 30)
audio = 0
wall += 0.1
assert.equal(clock.sample().frame, 33)
assert.equal(clock.snapshot().source, 'audio')
wall += 1
audio += 0.25
assert.equal(clock.sample().frame, 40, '音频运行时按音频时间推进')
assert.ok(Math.abs(clock.position() - 40.5) < 1e-8)
audio = null
wall += 1 / 60
assert.equal(clock.sample().frame, 41, '音频暂停后接续原来的半帧')
clock.pause()
wall += 20
assert.equal(clock.sample().frame, 41)
assert.equal(clock.seek(-10).frame, 0)
assert.equal(clock.seek(999).frame, 299)
assert.equal(clock.play().frame, 0)
wall += 10.1
assert.equal(clock.sample().frame, 299)
assert.equal(clock.snapshot().playing, false)

clock.configure(plan, true, 296)
const generation = clock.play().generation
wall += 20.15
const wrapped = clock.sample()
assert.ok(wrapped.playing && wrapped.generation > generation)
assert.equal(wrapped.frame, 0)
assert.ok(Math.abs(clock.position() - .5) < 1e-8)
wall += 1 / 60
assert.equal(clock.sample().frame, 1, '循环时保留不足一帧的时间')
clock.seek(99)
wall += 1 / 30
assert.equal(clock.sample().frame, 100)
clock.configure({ fps: 24, durationFrames: 24 }, false)
assert.equal(clock.snapshot().frame, 23)
clock.pause()
clock.configure(plan, false, 15)
audio = 7
clock.play()
wall += .045
clock.sample()
assert.equal(clock.waitingForAudio(), false, '短时间音频量化间隔不能暂停媒体')
wall += 14
assert.equal(clock.sample().frame, 15)
assert.equal(clock.waitingForAudio(), true)
audio += 1 / 30
wall += .02
assert.equal(clock.sample().frame, 16)
assert.equal(clock.waitingForAudio(), false, '恢复时不追赶停顿期间的墙钟')
wall += .1
clock.sample()
assert.equal(clock.waitingForAudio(), true)
clock.seek(60)
assert.equal(clock.waitingForAudio(), false)
clock.pause()
console.log('PASS stalled audio device, preserved project frame, resume and seek reset')
clock.configure({ fps: 30, durationFrames: 3_000_000 }, true, 0)
audio = 0
clock.play()
for (let step = 1; step <= 7200; step++) {
  audio += 1
  wall += 1.001
  assert.equal(clock.sample().frame, step * 30)
}
assert.deepEqual([100, 9, 100, 2].map((n) => outputFrame(n, 101)), [100, 9, 100, 2])
assert.deepEqual(outputRange([2, 2], 3), [2, 2])
assert.equal(outputRange(undefined, 3), undefined)
for (const invalid of [[1, 0], [0, 3], [2], [-1, 2], [1.1, 2], [0, NaN]]) {
  assert.throws(() => outputRange(invalid, 3), RangeError)
}

let next = 0
const requested = [], cancelled = [], ticks = []
const scheduler = createPlaybackScheduler((t) => ticks.push(t), {
  request: (run) => { requested.push(run); return next++ },
  cancel: (id) => cancelled.push(id),
  now: () => next,
})
scheduler.schedule()
scheduler.schedule()
assert.equal(requested.length, 1)
scheduler.flush()
scheduler.schedule()
requested[0]() // An already dispatched, cancelled callback arrives late.
scheduler.schedule()
assert.equal(requested.length, 2)
requested[1]()
scheduler.schedule()
scheduler.dispose()
requested[2]()
scheduler.flush()
scheduler.schedule()
assert.deepEqual(cancelled, [0, 2])
assert.deepEqual(ticks, [1, 2])
console.log('PASS transport timing, audio handover, looping, render frames and stale seek cancellation')
