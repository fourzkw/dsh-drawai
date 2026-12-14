import { createAudioMixer } from './audio-engine.js'
import { buildRenderGraph } from './render-graph.js'
import { createTransportClock } from './core/transport-clock.js'
import { createPlaybackMetrics } from './core/playback-metrics.js'
import { createPlaybackScheduler } from './core/playback-scheduler.js'
import { canCacheProxy } from './core/proxy-pool.js'
import { createPreviewResources, resourceProfile } from './core/preview-resources.js'
import { createFrameSources } from './core/engine-registry.js'
import { indexCaptions, pictureFrame, frameRequests } from './compositor/composition-planner.js'
import { createHybridCompositor } from './compositor/hybrid-compositor.js'

export function supportsMediaPlan(plan) {
  return !!plan?.shots?.length && (!plan.audio?.length || typeof AudioContext === 'function') &&
    !plan.transitions?.some((row) => !row.fromClipId || !row.toClipId || !row.type) &&
    !plan.previewSegments?.some((row) => !row.file || !(row.end > row.start)) &&
    !plan.subtitles?.some((row) => !row.text && !row.words?.length)
}

export function createMediaPlayer({ root, host, urlOf, fallback, registry, captions }) {
  let resources = createPreviewResources()
  let mixer = createAudioMixer(urlOf, fail, { buffers: resources.audio })
  const clock = createTransportClock({ audioTime: () => mixer.audioTime() })
  const scheduler = createPlaybackScheduler(tick)
  const metrics = createPlaybackMetrics()
  let proxyMode, playback
  function releasePlayback() {
    playback?.abort()
    playback = null
  }
  const sources = createFrameSources(registry, { fail })
  const compositor = createHybridCompositor({
    root, captions, onBackend: host.backend, background: '#000', recoverGpu: true,
    invalidate() { last = -1; scheduler.schedule() },
  })
  let last = -1, generation = -1, disposed = false
  let holding = false, audioHolds = 0
  let plan, graph, assets, captionsAt, ready = false, waiting = null

  function fail(error) {
    if (!disposed) fallback(error)
  }
  function stopSources() {
    releasePlayback()
    holding = false
    mixer.pause()
    sources.pause()
  }
  function pause() {
    if (!clock.snapshot().playing) return
    clock.pause()
    stopSources()
    host.playing(false)
    scheduler.schedule()
  }
  function seekTo(position) {
    const { frame, playing } = clock.seek(position)
    host.frame(frame)
    // Scrubbing is already coalesced by the workbench. Issue the actual
    // video seeks now instead of waiting for another animation frame.
    if (playing) {
      // Future Web Audio nodes run independently of the next animation
      // callback. Cancel them as soon as the playhead leaves this time.
      mixer.pause()
      scheduler.schedule()
    } else scheduler.flush()
  }
  function tick(now) {
    if (disposed) return
    try {
      const before = clock.snapshot()
      const { frame, playing, generation: stamp } = clock.sample()
      if (before.playing && !playing) {
        stopSources()
        host.playing(false)
      }
      if (frame !== before.frame) host.frame(frame)
      const reset = stamp !== generation
      if (reset) {
        generation = stamp
        last = -1
        waiting = null
      }
      if (reset || !playing) metrics.boundary()
      if (playing) metrics.tick(now)
      const position = clock.position()
      if (clock.waitingForAudio()) {
        metrics.hold()
        if (!holding) {
          holding = true
          audioHolds++
          mixer.holdStreams()
          sources.pause()
          // Reacquire the exact source frames when the device advances.
          // A device interruption is independent of the decode timeout.
          last = -1
          waiting = null
        }
        scheduler.schedule()
        return
      }
      holding = false
      if (playing || reset) mixer.sync(frame, reset, position, playing)
      if (frame !== last) {
        const exact = last === -1 && waiting === null
        if (playing && resources.profile !== 'compact') playback ??= new AbortController()
        const start = playing ? performance.now() : 0
        const picture = pictureFrame(graph, frame, true, !!playback)
        const surfaces = sources.prepare(frameRequests(picture), {
          frame, fraction: position - frame, playing, exact, plan, assets, fps: plan.fps, preview: true,
          playbackSignal: playback?.signal,
          proxyMode, proxyPool: playing ? null : resources.proxy,
        })
        const prepared = playing ? performance.now() : 0
        if (playing) metrics.prepare(prepared - start)
        if (!surfaces) {
          if (playing) metrics.wait(prepared)
          waiting ??= now
          if (now - waiting > 5000) throw new Error('等待解码超时')
          scheduler.schedule()
        } else {
          waiting = null
          compositor.paint(surfaces, captionsAt(frame), frame)
          if (playing) {
            const done = performance.now()
            metrics.submit(frame, plan.fps, done, done - prepared)
          }
          last = frame
          ready = true
        }
      }
      if (playing) scheduler.schedule()
    } catch (error) { fail(error) }
  }
  return {
    render(inputs, initial) {
      if (disposed) return
      plan = inputs.inputProps.plan
      if (resourceProfile(inputs.resourceProfile) !== resources.profile) {
        releasePlayback()
        mixer.dispose()
        resources.dispose()
        resources = createPreviewResources(inputs.resourceProfile)
        mixer = createAudioMixer(urlOf, fail, { buffers: resources.audio })
      }
      proxyMode = inputs.proxyMode === 'video' || !canCacheProxy() ? 'video'
        : inputs.proxyMode === 'webcodecs' && typeof VideoDecoder === 'function' ? 'webcodecs' : 'auto'
      resources.selectProxy(proxyMode)
      assets = inputs.inputProps.assets || {}
      mixer.update(plan)
      const current = clock.snapshot()
      if (current.playing) mixer.start()
      graph = buildRenderGraph(plan, true)
      captionsAt = indexCaptions(plan.subtitles)
      clock.configure(plan, inputs.loop, ready ? current.frame : initial)
      compositor.configure(plan, resources.limits)
      scheduler.schedule()
    },
    isPlaying: () => clock.snapshot().playing, getCurrentFrame: () => clock.snapshot().frame, seekTo,
    proxyStats: () => resources.proxy?.stats() ?? null,
    resourceStats: () => ({ ...resources.stats(), gpu: compositor.stats(),
      transport: { clock: clock.snapshot().source, holding, audioHolds, timing: metrics.snapshot() } }),
    clearIdleCache() { releasePlayback(); compositor.clearIdle(); return resources.clearIdle() },
    alignFrame(at) { if (at !== clock.snapshot().frame) seekTo(at) },
    play() {
      if (clock.snapshot().playing || disposed) return
      resources.proxy?.suspend()
      metrics.reset()
      mixer.start()
      const { frame } = clock.play()
      host.frame(frame)
      host.playing(true)
      scheduler.schedule()
    },
    pause,
    dispose() {
      disposed = true
      pause()
      scheduler.dispose()
      sources.dispose()
      mixer.dispose()
      resources.dispose()
      compositor.dispose()
    },
  }
}
