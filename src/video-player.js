import { drawaiT } from './i18n.js'

const VIDEO_READY_EVENTS = {
  loadedmetadata: 'onLoadedMetadata', durationchange: 'onDurationChange', loadeddata: 'onLoadedData',
  progress: 'onProgress', canplay: 'onCanPlay',
}
const VIDEO_EVENTS = {
  ...VIDEO_READY_EVENTS, seeked: 'onSeeked',
  timeupdate: 'onTimeUpdate', ended: 'onEnded', error: 'onError', pause: 'onPause', play: 'onPlay',
}
const SEEK_TOLERANCE = 0.1
const MAX_SEEK_ATTEMPTS = 2
const SEEK_TIMEOUT_MS = 10000
const DESKTOP_SEEK_RESTART_MS = 1500
const DESKTOP_BLOB_LIMIT = 32 * 1024 * 1024

async function desktopRasterUrl(url, signal) {
  // DSH Desktop removes Content-Length from forwarded responses. A media element can
  // play these as streams while reporting no usable seek range. Probe a single byte
  // before deciding whether the clip can be held as a size-bounded local Blob.
  try {
    const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(SEEK_TIMEOUT_MS)]) }
    const probe = await fetch(url, { ...options, headers: { Range: 'bytes=0-0' } })
    const size = Number(/^bytes 0-0\/(\d+)$/i.exec(probe.headers.get('Content-Range') || '')?.[1])
    await probe.body?.cancel()
    if (probe.status !== 206 || !Number.isSafeInteger(size) ||
      size < 1 || size > DESKTOP_BLOB_LIMIT) return url
    const response = await fetch(url, { ...options, headers: { Range: 'bytes=0-' + (size - 1) } })
    if (response.status !== 206 || response.headers.get('Content-Range') !== 'bytes 0-' + (size - 1) + '/' + size) {
      await response.body?.cancel()
      return url
    }
    const blob = await response.blob()
    if (blob.size === size) return URL.createObjectURL(blob)
  } catch (error) {
    if (signal.aborted) throw error
  }
  return url
}

/** Playback is transient: no document mutations or undo entries. */
function createVideoController(request, environment = {}) {
  const raf = environment.raf || ((fn) => requestAnimationFrame(fn))
  const caf = environment.caf || ((id) => cancelAnimationFrame(id))
  const now = environment.now || (() => performance.now())
  const setSeekTimer = environment.setTimer || setTimeout
  const clearSeekTimer = environment.clearTimer || clearTimeout
  const desktop = (environment.protocol ?? globalThis.location?.protocol) === 'dsh-app:'
  const makeUrl = environment.makeUrl || ((source) => {
    if (!source || typeof source.url !== 'string') throw new Error(drawaiT('无法读取源视频地址'))
    return source.url
  })
  const revoke = environment.revoke || ((url) => { if (url.startsWith('blob:')) URL.revokeObjectURL(url) })
  const sessions = new Map()
  const listeners = new Set()
  const pendingAudio = new WeakSet()
  let activeId = null
  let generation = 0
  let animation = null
  let element = null
  let elementTime = 0
  let elementPositioned = false
  let elementSeek = null
  let sourceLoad = null
  let anchor = 0
  let anchorTime = 0
  const idle = Object.freeze({ status: 'idle', time: 0, duration: 0, index: 0, seeking: false, loop: true, muted: false, fit: 'contain', expanded: false })
  const get = (id) => sessions.get(id) || idle
  const emit = () => listeners.forEach((fn) => fn())
  /**
   * 每个 clip 的最后位置。
   *
   * 播放位置本来就该活过会话：节点数据一变（`prune`）、面板切换（`reset`）或者重新导入，
   * 会话会被释放；再次起播时 `<video>` 是新建的、`src` 也是新票，元素自己只会从 0 开始。
   * 于是画布上"拖一下进度条"看起来就是视频重载回到开头。记住位置，重建后落回原处。
   */
  const positions = new Map()
  function remember(state) {
    if (!state || typeof state.clip !== 'string' || state.clip === '') return
    const time = Number(state.time)
    if (state.status !== 'ended' && Number.isFinite(time) && time > 0.01) positions.set(state.clip, time)
    else positions.delete(state.clip)
  }
  function recalledTime(clip, duration) {
    const time = Number(positions.get(clip))
    if (!Number.isFinite(time) || time <= 0) return 0
    return Number.isFinite(duration) && duration > 0 ? Math.min(time, duration) : time
  }
  /**
   * 还没拿到时长时点下的进度条位置（0..1 的比例）。
   *
   * 视频刚打开、会话还没起播时没有实测时长，SVG 复刻的文档里也没有 `mediaDuration`，
   * 进度条的 `max` 只能是占位值 —— 这时点出来的只是一个相对位置。把它扔掉的话，
   * 用户看到的就是「点了进度条，它自己从头开始播」；所以先记下，等时长一到就落位。
   */
  const wants = new Map()
  /** 取走待落位的比例；时长还不知道时先留着（`return null`）。 */
  function takeSeek(id, duration) {
    if (!wants.has(id)) return null
    if (!(Number(duration) > 0)) return null
    const ratio = wants.get(id)
    wants.delete(id)
    return ratio * Number(duration)
  }
  const patch = (id, values) => {
    if (!sessions.has(id)) return
    sessions.set(id, Object.assign({}, get(id), values))
    if (values && 'time' in values) remember(sessions.get(id))
    emit()
  }
  const cancel = () => {
    if (animation !== null) caf(animation)
    animation = null
  }
  const svgTime = (state, ts = now()) => Math.max(0, state.audio && state.audio.readyState >= 2 && !state.audio.paused && !state.audio.seeking
    ? state.audio.currentTime - state.sourceOffset : anchorTime + (ts - anchor) / 1000)
  /** 时间 → 帧号：上下都钳制，避免负时间/空序列算出 -1 再显示成「第 0/-n 帧」。 */
  function frameIndexOf(state, time) {
    const last = Math.max(0, (state.frames && state.frames.length ? state.frames.length : 1) - 1)
    return Math.max(0, Math.min(last, Math.floor(Math.max(0, Number(time) || 0) * (Number(state.fps) > 0 ? state.fps : 1))))
  }
  function clampFrameIndex(state, index) {
    const last = Math.max(0, (state.frames && state.frames.length ? state.frames.length : 1) - 1)
    const i = Math.floor(Number(index))
    return Number.isFinite(i) ? Math.max(0, Math.min(last, i)) : 0
  }
  function wrapSvgTime(state, elapsed) {
    const time = Math.max(0, elapsed)
    if (!(state.duration > 0)) return 0
    return state.loop ? time % state.duration : Math.min(state.duration, time)
  }
  function canSeekMedia(media, time) {
    const seekable = media.seekable
    if (time === media.currentTime || !seekable) return true
    for (let i = 0; i < seekable.length; i += 1) {
      if (time >= seekable.start(i) && time <= seekable.end(i)) return true
    }
    return false
  }
  function seekAudio(state, time) {
    const audio = state.audio
    if (!audio) return
    const target = state.sourceOffset + time
    // 跳转暂不可用时先用 SVG 的播放时钟，避免音轨旧位置覆盖画面。
    if (audio.readyState < 1 || !canSeekMedia(audio, target)) {
      pendingAudio.add(audio)
      audio.pause()
      return
    }
    pendingAudio.delete(audio)
    if (target !== audio.currentTime) audio.currentTime = target
    if (state.id === activeId && state.status === 'playing' && audio.paused) playElement(state.id, audio)
  }
  function disposeAudio(state) {
    if (state.audio) { state.audio.pause(); state.audio.removeAttribute('src'); state.audio.load() }
    if (state.audioUrl) revoke(state.audioUrl)
  }
  function syncSvgClock(id) {
    if (id !== activeId) return
    const state = get(id)
    cancel()
    if (state.seeking) {
      if (state.audio) state.audio.pause()
      return
    }
    anchor = now()
    anchorTime = state.time
    seekAudio(state, anchorTime)
    if (state.status === 'playing') animation = raf(tick)
  }
  // 长序列按播放位置预取，最多保留 48 帧 SVG 内容，避免全片驻留内存。
  function loadSvgWindow(id, index) {
    const state = get(id), cache = state.cache
    if (!cache) return Promise.resolve()
    index = clampFrameIndex(state, index)
    cache.wanted = index
    if (cache.loading) return cache.loading
    const valid = () => get(id).cache === cache
    const indices = Array.from({ length: Math.min(12, Math.max(0, state.frames.length - index)) }, (_, i) => index + i)
      .filter((i) => i >= 0 && i < state.frames.length && !state.frames[i])
    if (!indices.length) return Promise.resolve()
    let cursor = 0
    cache.loading = Promise.all(Array.from({ length: Math.min(4, indices.length) }, async () => {
      while (cursor < indices.length && valid() && (!get(id).seeking || cache.wanted === index)) {
        const i = indices[cursor++]
        const frame = await request('media-frame', { clip: state.clip, index: i })
        if (!valid()) return
        if (!frame || typeof frame.svg !== 'string') throw new Error(drawaiT('读取第 {frame} 帧失败', { frame: i + 1 }))
        const uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(frame.svg)
        state.frames[i] = uri; cache.entries.set(i, uri)
        while (cache.entries.size > 48) {
          const currentIndex = get(id).index
          const remove = Array.from(cache.entries.keys()).sort((a, b) => Math.abs(b - currentIndex) - Math.abs(a - currentIndex))[0]
          cache.entries.delete(remove); delete state.frames[remove]
        }
        const current = get(id)
        const currentFrame = state.frames[current.index]
        if (currentFrame) {
          patch(id, { lastFrame: currentFrame, seeking: false })
          if (current.seeking) syncSvgClock(id)
        }
      }
    })).catch((error) => {
      if (valid()) { if (id === activeId) cancel(); if (state.audio) state.audio.pause(); patch(id, { status: 'error', error: error.message || String(error) }) }
      throw error
    }).finally(() => {
      cache.loading = null
      if (valid() && get(id).status !== 'error' && cache.wanted !== index) loadSvgWindow(id, cache.wanted).catch(() => {})
    })
    return cache.loading
  }
  function pause(id = activeId) {
    if (id !== activeId) return
    generation += 1
    sourceLoad?.abort()
    sourceLoad = null
    cancel()
    const state = get(id)
    if (element) {
      if (elementPositioned) patch(id, { time: decodedElementTime(element) })
      element.pause()
    }
    if (state.status === 'playing' && state.kind === 'svg' && !state.seeking) {
      const time = wrapSvgTime(state, svgTime(state))
      patch(id, { time, index: frameIndexOf(state, time) })
    }
    if (state.audio) state.audio.pause()
    if (state.status === 'playing') patch(id, { status: 'paused' })
    if (state.status === 'loading') patch(id, { status: 'idle' })
  }
  function tick(ts) {
    animation = null
    const state = get(activeId)
    if (state.status !== 'playing' || state.kind !== 'svg') return
    let time = svgTime(state, ts)
    if (time >= state.duration) {
      if (!state.loop) {
        if (state.audio) state.audio.pause()
        const endIndex = frameIndexOf(state, state.duration)
        patch(activeId, { status: 'ended', time: state.duration, index: endIndex })
        loadSvgWindow(activeId, endIndex).catch(() => {})
        return
      }
      time = wrapSvgTime(state, time)
      anchor = ts
      anchorTime = time
      seekAudio(state, time)
    }
    const index = frameIndexOf(state, time)
    if (index !== state.index || Math.abs(time - state.time) >= 0.1) patch(activeId, Object.assign({ time, index }, state.frames[index] ? { lastFrame: state.frames[index] } : {}))
    if (state.cache) loadSvgWindow(activeId, index).catch(() => {})
    animation = raf(tick)
  }
  function resume(id) {
    if (get(id).status === 'ended') seek(id, 0)
    patch(id, { status: 'playing', error: '' })
    const state = get(id)
    if (state.kind === 'svg') {
      if (state.cache) loadSvgWindow(id, state.index).catch(() => {})
      if (state.audio) state.audio.muted = state.muted
      syncSvgClock(id)
    } else if (element && elementPositioned) {
      playElement(id, element)
    }
  }
  function playElement(id, video) {
    const promise = video.play()
    if (promise && typeof promise.catch === 'function') promise.catch((error) => {
      if ((element === video || get(id).audio === video) && activeId === id && get(id).status === 'playing' && error.name !== 'AbortError') {
        pause(id)
        patch(id, { status: 'paused', error: drawaiT('播放失败，请点击重试：') + error.message })
      }
    })
  }
  function resetElementPosition() {
    if (elementSeek?.timer !== undefined) clearSeekTimer(elementSeek.timer)
    if (elementSeek?.restartTimer !== undefined) clearSeekTimer(elementSeek.restartTimer)
    elementPositioned = false
    elementSeek = null
  }
  function decodedElementTime(video) {
    return video.seeking ? elementTime : video.currentTime
  }
  function finishElementPosition(id, video, duration, status, seekError = '') {
    resetElementPosition()
    elementPositioned = true
    wants.delete(id)
    if (seekError && video.paused === false) video.pause()
    elementTime = seekError ? decodedElementTime(video) : video.currentTime
    const time = status === 'ended' ? duration : elementTime
    patch(id, { duration, time, status, seeking: false, seekError })
    if (status === 'playing' && video.paused !== false) playElement(id, video)
  }
  function positionElement(id, video, completed = false) {
    if (video.readyState < 1) return
    const state = get(id)
    const measured = Number.isFinite(video.duration) ? video.duration : 0
    const duration = measured || state.duration
    if (elementPositioned) {
      if (duration !== state.duration) patch(id, { duration })
      return
    }
    const ratio = wants.get(id)
    if (ratio !== undefined && measured <= 0) return
    const wanted = ratio === undefined ? state.time : ratio * measured
    const time = duration > 0 ? Math.min(wanted, duration) : wanted
    const status = ratio === 1 ? 'ended' : state.status
    if (elementSeek?.time !== time) {
      elementTime = decodedElementTime(video)
      resetElementPosition()
      elementSeek = { time, attempts: 0, awaiting: false }
    }
    const seek = elementSeek
    const landed = () => !video.seeking && (video.currentTime === time ||
      (seek.attempts > 0 && Math.abs(video.currentTime - time) <= SEEK_TOLERANCE))
    if (seek.restarting && video.readyState < 2) return
    if (seek.awaiting && (video.seeking || video.readyState < 2 || (!completed && !landed()))) return
    seek.awaiting = false
    if (status === 'ended' && video.paused === false) video.pause()
    if (landed()) {
      finishElementPosition(id, video, duration, status)
      return
    }
    if (!state.seeking || time !== state.time || duration !== state.duration || status !== state.status) {
      patch(id, { duration, time, status, seeking: true, seekError: '' })
    }
    const failed = () => finishElementPosition(id, video, get(id).duration, 'paused',
      drawaiT('无法跳转到 ') + videoTime(time) + drawaiT('，请重试'))
    if (seek.timer === undefined) {
      seek.timer = setSeekTimer(() => {
        if (activeId !== id || element !== video || elementSeek !== seek) return
        if (seek.attempts && video.readyState >= 2 && landed()) {
          const current = get(id)
          finishElementPosition(id, video, current.duration, current.status)
        } else failed()
      }, SEEK_TIMEOUT_MS)
    }
    // 有元数据不代表目标已可跳转。过早写 currentTime 会被浏览器钳回可跳转范围的开头。
    if (seek.attempts < MAX_SEEK_ATTEMPTS && !canSeekMedia(video, time)) {
      if (video.paused === false) video.pause()
      return
    }
    while (seek.attempts < MAX_SEEK_ATTEMPTS) {
      seek.attempts += 1
      try { video.currentTime = time } catch { break }
      if (video.seeking) {
        // 等片段解码并核对落点，再恢复播放。seeked 本身不保证跳到了目标。
        seek.awaiting = true
        if (video.paused === false) video.pause()
        if (desktop && seek.restartTimer === undefined) {
          seek.restartTimer = setSeekTimer(() => {
            if (activeId !== id || element !== video || elementSeek !== seek || !video.seeking) return
            // Reopen the same source at the target when the desktop decoder remains stuck
            // in an in-place seek. Clamp the endpoint to a frame the player can decode.
            seek.restarting = true
            seek.awaiting = false
            const start = time === duration ? Math.max(0, time - SEEK_TOLERANCE / 2) : time
            video.src = state.url + '#t=' + start.toFixed(3)
            video.load()
          }, DESKTOP_SEEK_RESTART_MS)
        }
        return
      }
      if (landed()) {
        finishElementPosition(id, video, duration, status)
        return
      }
    }
    failed()
  }
  async function play(node, meta) {
    const id = node.id
    if (!meta) {
      sessions.set(id, Object.assign({}, idle, { id, status: 'error', error: drawaiT('视频缺少媒体信息，请重新导入') }))
      emit()
      return
    }
    if (activeId !== id) {
      pause()
      if (activeId !== null) patch(activeId, { expanded: false, active: false })
      element = null
      resetElementPosition()
      activeId = id
    }
    const previous = get(id)
    patch(id, { active: true })
    if (previous.status === 'loading') return
    if (previous.status === 'playing' && previous.clip === meta.clip) return
    if (previous.clip === meta.clip && previous.kind && previous.status !== 'error' && previous.status !== 'idle') {
      resume(id)
      return
    }
    const token = ++generation
    if (previous.url) revoke(previous.url)
    disposeAudio(previous)
    const knownDuration = Number(meta.duration) > 0 ? Number(meta.duration) : 0
    const resumeAt = recalledTime(meta.clip, knownDuration)
    sessions.set(id, Object.assign({}, idle, { id, clip: meta.clip, sourceKind: meta.kind, active: true, status: 'loading', duration: knownDuration, time: resumeAt, expanded: previous.expanded, muted: previous.muted }))
    emit()
    const current = () => token === generation && activeId === id
    try {
      const info = await request('media-manifest', { clip: meta.clip })
      if (!current()) return
      if (!info) throw new Error(drawaiT('无法读取媒体，请检查画布是否已保存或重试'))
      if (info.missing) throw new Error(drawaiT('媒体包缺失：') + meta.clip)
      const manifest = info.manifest || {}
      const frames = Array.isArray(manifest.frames) ? manifest.frames : []
      const fps = Number(manifest.fps) > 0 ? Number(manifest.fps) : meta.fps
      if (meta.kind === 'raster' || (info.hasSource && frames.length === 0)) {
        const source = await request('media-source-url', { clip: meta.clip })
        if (!current()) return
        if (!source) throw new Error(drawaiT('无法读取源视频'))
        let url = makeUrl(source)
        if (desktop && !url.startsWith('blob:')) {
          const load = new AbortController()
          sourceLoad = load
          try { url = await desktopRasterUrl(url, load.signal) } finally { if (sourceLoad === load) sourceLoad = null }
          if (!current()) { revoke(url); return }
        }
        patch(id, { kind: 'raster', url, fps, status: 'ready' })
      } else {
        if (!frames.length) throw new Error(drawaiT('还没有 SVG 帧，请导入媒体或添加帧'))
        const svgs = new Array(frames.length)
        if (frames.length > 48) {
          patch(id, { kind: 'svg', frames: svgs, fps, duration: frames.length / fps,
            cache: { entries: new Map(), wanted: 0, loading: null } })
          await loadSvgWindow(id, 0)
          if (!current()) return
          patch(id, { status: 'ready' })
        } else {
        let cursor = 0
        // Bounded concurrency keeps long sequences from opening hundreds of requests.
        await Promise.all(Array.from({ length: Math.min(4, frames.length) }, async () => {
          while (cursor < frames.length && current()) {
            const index = cursor++
            const frame = await request('media-frame', { clip: meta.clip, index })
            if (!current()) return
            if (!frame || typeof frame.svg !== 'string') throw new Error(drawaiT('读取第 {frame} 帧失败', { frame: index + 1 }))
            svgs[index] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(frame.svg)
          }
        }))
        if (!current()) return
        patch(id, { kind: 'svg', frames: svgs, fps, duration: frames.length / fps, status: 'ready' })
        }
        if (info.hasSource) {
          const source = await request('media-source-url', { clip: meta.clip })
          if (!current()) return
          if (!source) throw new Error(drawaiT('无法读取复刻视频的音频来源'))
          const audio = environment.createAudio ? environment.createAudio() : document.createElement('audio')
          const audioUrl = makeUrl(source)
          audio.preload = 'auto'; audio.src = audioUrl; audio.muted = get(id).muted
          patch(id, { audio, audioUrl, sourceOffset: Number(manifest.sourceOffset) || 0 })
          const retryAudio = () => {
            const state = get(id)
            if (state.audio !== audio || state.seeking || !pendingAudio.has(audio)) return
            seekAudio(state, state.status === 'playing' ? wrapSvgTime(state, svgTime(state)) : state.time)
          }
          audio.onloadedmetadata = audio.onprogress = audio.oncanplay = retryAudio
          audio.onerror = () => { if (get(id).audio === audio) { pause(id); patch(id, { error: drawaiT('音频解码失败，请检查原视频格式') }) } }
        }
        const wanted = takeSeek(id, get(id).duration)
        if (wanted !== null) seek(id, wanted)
      }
      if (get(id).status !== 'ended') resume(id)
    } catch (error) {
      if (current()) {
        generation += 1
        patch(id, { status: 'error', error: error.message || String(error) })
      }
    }
  }
  function seek(id, value) {
    const state = get(id)
    if (!state.kind || state.status === 'loading' || state.status === 'error') {
      return
    }
    // 时长未知（还没拿到元数据）时不要拿 0 去钳 —— 那会把任何一次点击/拖动都压回开头。
    const wanted = Math.max(0, Number(value) || 0)
    const time = state.duration > 0 ? Math.min(state.duration, wanted) : wanted
    // 主动跳到终点时停住，避免播放时钟立刻触发循环。
    const atEnd = state.duration > 0 && time === state.duration
    if (atEnd && state.status === 'playing') pause(id)
    wants.delete(id)
    const index = state.kind === 'svg' ? frameIndexOf(state, time) : 0
    const seeking = !!state.cache && !state.frames[index]
    patch(id, { time, index, seeking, seekError: '',
      status: atEnd ? 'ended' : state.status === 'ended' ? 'paused' : state.status })
    if (state.cache) loadSvgWindow(id, index).catch(() => {})
    if (id === activeId) {
      if (state.kind === 'svg') syncSvgClock(id)
      if (element) {
        resetElementPosition()
        positionElement(id, element)
      }
    }
  }
  /**
   * 按进度条上的相对位置（0..1）落位。
   *
   * 会话已经能 seek 就直接换算成秒；否则（还没起播、还没有实测时长）先记下比例，
   * 等时长一到再落位 —— 丢掉的点击会让用户以为「进度条点不动、只能从头播」。
   */
  function seekRatio(id, ratio) {
    const value = Number(ratio)
    const wanted = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
    const state = get(id)
    const duration = Number(state.duration) > 0 ? Number(state.duration) : 0
    const awaitingElement = state.kind === 'raster' && id === activeId && !elementPositioned
    if (state.kind && duration > 0 && !awaitingElement && state.status !== 'loading' && state.status !== 'error') {
      seek(id, wanted * duration)
      return
    }
    const previous = wants.get(id)
    wants.set(id, wanted)
    if (awaitingElement && element && previous !== wanted) {
      resetElementPosition()
      positionElement(id, element)
    }
  }
  function release(id) {
    if (id === activeId) {
      pause(id)
      element = null
      resetElementPosition()
      activeId = null
    }
    const state = get(id)
    if (state.url) revoke(state.url)
    disposeAudio(state)
    wants.delete(id)
    sessions.delete(id)
    emit()
  }
  return {
    get,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    play,
    pause,
    toggle(node, meta) { return get(node.id).status === 'playing' ? pause(node.id) : play(node, meta) },
    seek,
    seekRatio,
    stop(id) { wants.delete(id); pause(id); seek(id, 0) },
    step(id, delta) { const s = get(id); if (s.kind === 'svg') { pause(id); seek(id, (s.index + delta) / s.fps) } },
    configure(id, values) {
      patch(id, values)
      if (id === activeId && element && 'loop' in values) element.loop = values.loop
      if (id === activeId && element && 'muted' in values) element.muted = values.muted
      if (get(id).audio && 'muted' in values) get(id).audio.muted = values.muted
    },
    /** 当前画面：源视频为 PNG data URI，SVG 视频为当前帧标记。 */
    still(id) {
      const state = get(id)
      if (state.kind === 'svg') {
        const uri = state.frames && state.frames[state.index]
        if (typeof uri !== 'string' || uri.length === 0) throw new Error(drawaiT('当前帧正在加载，请稍后再抽帧'))
        return { kind: 'svg', markup: decodeURIComponent(uri.split(',').slice(1).join(',')) }
      }
      if (state.kind !== 'raster' || id !== activeId || !element || element.readyState < 2 || !element.videoWidth) {
        throw new Error(drawaiT('请稍候，当前画面尚未解码'))
      }
      const canvas = document.createElement('canvas')
      canvas.width = element.videoWidth
      canvas.height = element.videoHeight
      const context = canvas.getContext('2d')
      if (!context) throw new Error(drawaiT('无法导出当前帧'))
      context.drawImage(element, 0, 0)
      return { kind: 'raster', png: canvas.toDataURL('image/png') }
    },
    poster(id) {
      const state = get(id)
      if (state.kind === 'svg') {
        if (!state.frames[state.index]) throw new Error(drawaiT('当前帧正在加载，请稍后再设为封面'))
        return decodeURIComponent(state.frames[state.index].split(',').slice(1).join(','))
      }
      if (id !== activeId || !element || element.readyState < 2) throw new Error(drawaiT('请先播放视频，再设置封面'))
      const canvas = document.createElement('canvas')
      canvas.width = element.videoWidth
      canvas.height = element.videoHeight
      canvas.getContext('2d').drawImage(element, 0, 0)
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + canvas.width + ' ' + canvas.height + '"><image width="100%" height="100%" href="' + canvas.toDataURL('image/png') + '"/></svg>'
    },
    attach(id, video) {
      if (id !== activeId) return
      if (element === video) return
      if (element) {
        const previous = element
        if (elementPositioned) patch(id, { time: decodedElementTime(previous) })
        element = null
        previous.pause()
      }
      element = video
      elementTime = 0
      resetElementPosition()
      if (!video) return
      video.loop = get(id).loop
      video.muted = get(id).muted
      positionElement(id, video)
    },
    detach(id, video) {
      if (id !== activeId || element !== video || !video) return
      if (elementPositioned) patch(id, { time: decodedElementTime(video) })
      element = null
      resetElementPosition()
      video.pause()
    },
    mediaEvent(id, video, type) {
      if (id !== activeId || element !== video) return
      const s = get(id)
      if (Object.hasOwn(VIDEO_READY_EVENTS, type)) {
        positionElement(id, video)
      } else if (type === 'error') {
        resetElementPosition()
        patch(id, { status: 'error', error: drawaiT('视频解码失败，请检查文件格式后重试') })
      } else if (type === 'seeked' || (type === 'timeupdate' && elementSeek?.awaiting)) {
        positionElement(id, video, type === 'seeked')
      } else if (!elementPositioned) {
        return
      } else if (type === 'ended') {
        patch(id, { status: 'ended', time: video.currentTime })
      } else if (type === 'timeupdate' || (type === 'pause' && video.paused !== false) || (type === 'play' && !video.paused)) {
        elementTime = decodedElementTime(video)
        const time = s.status === 'ended' && type !== 'play' ? s.duration : elementTime
        patch(id, { time, status: type === 'pause' && s.status === 'playing' ? 'paused' : type === 'play' ? 'playing' : s.status })
      }
    },
    suspend() { pause(); sessions.forEach((s, id) => { if (s.expanded) patch(id, { expanded: false }) }) },
    prune(nodes) {
      sessions.forEach((s, id) => {
        const n = nodes.find((node) => node.id === id)
        if (!n || !n.data || n.data.mediaClip !== s.clip || !['1', 1, true].includes(n.data.drawaiMedia) ||
          (n.data.mediaKind === 'raster' ? 'raster' : 'svg') !== s.sourceKind) release(id)
      })
    },
    reset() { Array.from(sessions.keys()).forEach(release); positions.clear(); wants.clear(); generation += 1 },
    expanded() { return Array.from(sessions.values()).find((s) => s.expanded) || null },
  }
}

function useVideoSnapshot(controller, id) {
  const [state, setState] = React.useState(() => ({ id, value: controller.get(id) }))
  React.useEffect(() => {
    const sync = () => {
      const value = controller.get(id)
      setState((old) => old.id === id && old.value === value ? old : { id, value })
    }
    sync()
    return controller.subscribe(sync)
  }, [controller, id])
  return state.id === id ? state.value : controller.get(id)
}

function videoTime(seconds) {
  const value = Math.max(0, Math.floor(seconds || 0))
  return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0')
}

/** 优先使用实测时长，媒体未加载时可先使用节点保存的时长。 */
function progressDuration(state, meta) {
  const measured = Number(state.duration)
  if (Number.isFinite(measured) && measured > 0) return measured
  const declared = Number(meta && meta.duration)
  return Number.isFinite(declared) && declared > 0 ? declared : 0
}

function useProgressInput({ controller, node, meta }, state, duration) {
  const gesture = React.useRef(null)
  const [draft, setDraft] = React.useState(null)
  React.useEffect(() => () => gesture.current?.cleanup(), [])
  const span = gesture.current?.span ?? (duration || 1)
  const nominalStep = state.kind === 'svg' ? 1 / (state.fps || 1) : 0.01
  const intervals = Math.max(1, Math.round(span / nominalStep))
  // 对齐到整段时长并稍向下舍入，避免浮点误差让最后一档超出 max。
  const step = gesture.current?.step ?? span / intervals * (1 - 4 * Number.EPSILON)
  const seekTo = (ratio) => {
    controller.seekRatio(node.id, ratio)
    const current = controller.get(node.id)
    if (current.status === 'idle' || current.status === 'error') controller.play(node, meta)
  }
  const finish = (event, commit) => {
    const active = gesture.current
    if (!active || active.id !== event.pointerId) return
    active.cleanup()
    gesture.current = null
    setDraft(null)
    if (commit && active.ratio !== null) seekTo(active.ratio)
  }
  const input = {
    type: 'range', min: 0, max: span, step,
    value: draft ?? (duration > 0 ? Math.min(state.time, duration) : 0),
    disabled: !meta || !meta.clip || state.status === 'error', 'aria-label': drawaiT('播放进度'),
    onPointerDown: (event) => {
      if (event.button !== 0 || gesture.current) return
      const doc = event.currentTarget.ownerDocument
      const finishGesture = (event) => finish(event, event.type === 'pointerup')
      const cleanup = () => {
        doc.removeEventListener('pointerup', finishGesture, true)
        doc.removeEventListener('pointercancel', finishGesture, true)
      }
      gesture.current = { id: event.pointerId, span, step, ratio: null, cleanup }
      setDraft(Number(event.currentTarget.value))
      // Native range handles dragging. Listen on the document so releasing outside still commits.
      doc.addEventListener('pointerup', finishGesture, true)
      doc.addEventListener('pointercancel', finishGesture, true)
    },
    onChange: (event) => {
      const value = Math.max(0, Number(event.target.value) || 0)
      const target = span - value < step / 2 ? span : value
      const ratio = target / span
      if (!gesture.current) { seekTo(ratio); return }
      // 拖动时仅更新滑块，松手后跳转一次。加载和播放进度变化不会覆盖拖动位置。
      gesture.current.ratio = ratio
      setDraft(target)
    },
  }
  return { input, scrubbing: draft !== null }
}

function VideoSurface(props) {
  const { controller, node, meta, poster, preview } = props
  const state = useVideoSnapshot(controller, node.id)
  const videoRef = React.useRef(null)
  const hoverState = React.useState(false)
  const hovered = hoverState[0]
  const setHovered = hoverState[1]
  React.useEffect(() => {
    if (!state.active || state.kind !== 'raster' || (!preview && state.expanded)) return
    const video = videoRef.current
    controller.attach(node.id, video)
    return () => controller.detach(node.id, video)
  }, [controller, node.id, state.url, state.expanded, state.active, preview])
  let media
  const mediaStyle = { width: '100%', height: '100%', objectFit: state.fit, display: 'block', pointerEvents: 'none' }
  if (state.kind === 'raster' && state.url && (preview || !state.expanded)) {
    const events = {}
    for (const [type, name] of Object.entries(VIDEO_EVENTS)) {
      events[name] = (event) => controller.mediaEvent(node.id, event.currentTarget, type)
    }
    media = React.createElement('video', Object.assign({ ref: videoRef, src: state.url, muted: state.muted, playsInline: true,
      preload: state.active ? 'auto' : 'metadata', loop: state.loop, style: mediaStyle }, events))
  } else {
    media = React.createElement('img', { src: state.kind === 'svg' ? state.frames[state.index] || state.lastFrame || poster : poster, alt: '', draggable: false, style: mediaStyle })
  }
  const loading = state.status === 'loading'
  const playing = state.status === 'playing'
  const duration = progressDuration(state, meta)
  const { input: progress, scrubbing } = useProgressInput(props, state, duration)
  // 中央播放/暂停与底部进度条均仅悬停时显示；加载中/出错时保留可点的中央按钮。
  const showCenter = preview ? !playing : (hovered || loading || !!state.error)
  const showChrome = !preview && (hovered || scrubbing) && !state.error
  const stopBubble = (event) => event.stopPropagation()
  const centerLabel = loading ? drawaiT('正在加载视频') : state.error ? drawaiT('重试播放') : playing ? drawaiT('暂停视频') : drawaiT('播放视频')
  const centerTitle = loading ? drawaiT('正在加载') : state.error ? drawaiT('重试播放') : playing ? drawaiT('暂停视频') : drawaiT('播放视频')
  return React.createElement('div', {
    xmlns: 'http://www.w3.org/1999/xhtml', className: 'drawai-video-surface' + (hovered ? ' is-hovered' : ''),
    onPointerEnter: () => setHovered(true), onPointerLeave: () => setHovered(false),
  }, media,
    showCenter ? React.createElement('button', {
      type: 'button', className: 'drawai-video-play', disabled: loading,
      title: centerTitle, 'aria-label': centerLabel,
      onPointerDown: stopBubble, onDoubleClick: stopBubble,
      onClick: (event) => {
        event.stopPropagation()
        if (playing) { controller.pause(node.id); return }
        if (props.onPlay) props.onPlay()
        controller.play(node, meta)
      },
    }, loading ? '…' : state.error ? drawaiT('重试') : playing ? '❚❚' : '▶') : null,
    showChrome ? React.createElement('div', {
      className: 'drawai-video-chrome', role: 'group', 'aria-label': drawaiT('节点播放控制'),
      onPointerDown: stopBubble, onDoubleClick: stopBubble,
    },
      React.createElement('button', {
        type: 'button', className: 'drawai-video-chrome-toggle',
        title: playing ? drawaiT('暂停') : drawaiT('播放'), 'aria-label': playing ? drawaiT('暂停') : drawaiT('播放'),
        onClick: (event) => {
          event.stopPropagation()
          if (!playing && props.onPlay) props.onPlay()
          controller.toggle(node, meta)
        },
      }, playing ? '❚❚' : '▶'),
      React.createElement('input', { ...progress, className: 'drawai-video-chrome-progress' }),
      React.createElement('span', { className: 'drawai-video-chrome-time' }, videoTime(state.time) + ' / ' + videoTime(duration)),
    ) : null,
    state.error ? React.createElement('div', { className: 'drawai-video-message', role: 'status' }, state.error)
      : (state.seeking || state.seekError) && (preview || !state.expanded) ? React.createElement('div', {
        className: 'drawai-video-message', role: 'status', style: { top: 0, bottom: 'auto', textAlign: 'center' },
      }, state.seeking ? drawaiT('正在定位视频…') : state.seekError) : null,
    !preview && state.expanded ? React.createElement('div', { className: 'drawai-video-message' }, drawaiT('正在放大预览')) : null,
  )
}

function VideoControls(props) {
  const { controller, node, meta, actions } = props
  const state = useVideoSnapshot(controller, node.id)
  const ready = !!state.kind && !['idle', 'loading', 'error'].includes(state.status)
  const duration = progressDuration(state, meta)
  const { input: progress } = useProgressInput(props, state, duration)
  const button = (text, title, click, disabled = false) => React.createElement('button', { type: 'button', title, disabled, onClick: click }, text)
  if (props.compact) {
    const icon = (kind) => React.createElement('svg', { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      React.createElement('path', { d: kind === 'draw' ? 'M14 4l6 6M5 15L17 3l4 4L9 19H5v-4zM3 21h7' : kind === 'preview' ? 'M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5' : kind === 'frame' ? 'M4 5h16v14H4zM8 5v14M4 9h4M4 15h4' : 'M12 3v12m-4-4l4 4 4-4M4 16v5h16v-5' }))
    const run = (action) => Promise.resolve().then(action.run).catch(props.onError)
    const primary = (actions || []).find((action) => action.primary && (!action.mediaKind || action.mediaKind === meta?.kind))
    const grab = (actions || []).find((action) => action.grab)
    const exports = (actions || []).filter((action) => action.export && (!action.mediaKind || action.mediaKind === meta?.kind))
    const face = (kind, label) => [React.createElement('span', { key: 'icon', className: 'drawai-tool-icon', style: { paddingRight: 0 } }, icon(kind)),
      React.createElement('span', { key: 'label', className: 'drawai-color-label' }, label)]
    return React.createElement('div', { className: 'drawai-video-actions', role: 'toolbar', 'aria-label': drawaiT('视频操作'),
      onPointerDown: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(),
      onKeyDown: (event) => { event.stopPropagation(); if (event.key === 'Escape') for (const menu of event.currentTarget.querySelectorAll('details[open]')) menu.open = false },
    },
    primary ? props.renderDraw ? props.renderDraw(primary, state, icon('draw')) : React.createElement('button', { type: 'button', className: 'drawai-toolbar-button', 'aria-label': drawaiT('绘制复刻'), title: drawaiT('设置画质、帧率和范围，绘制 SVG 视频'), disabled: primary.disabled(state), onClick: () => run(primary) }, face('draw', drawaiT('绘制复刻'))) : null,
    React.createElement('button', { type: 'button', className: 'drawai-toolbar-button', 'aria-label': drawaiT('预览'), title: drawaiT('打开视频预览'), disabled: state.status === 'loading', onClick: () => run({ run: async () => {
      if (!ready) await controller.play(node, meta)
      if (controller.get(node.id).kind) controller.configure(node.id, { expanded: true })
    } }) }, face('preview', drawaiT('预览'))),
    grab ? React.createElement('button', { type: 'button', className: 'drawai-toolbar-button', 'aria-label': drawaiT('抽帧'), title: drawaiT('把当前画面抽成图像节点'), disabled: grab.disabled(state), onClick: () => run(grab) }, face('frame', drawaiT('抽帧'))) : null,
    exports.length ? props.renderExport ? props.renderExport(exports, state, run, icon('export')) : React.createElement('details', { className: 'drawai-color-palette', onPointerEnter: (event) => { event.currentTarget.open = true } },
      React.createElement('summary', { title: drawaiT('导出视频'), 'aria-label': drawaiT('导出') }, face('export', drawaiT('导出'))),
      React.createElement('div', { className: 'drawai-video-export-menu', role: 'group', 'aria-label': drawaiT('视频导出') }, exports.map((action) => React.createElement('button', {
        key: action.label, type: 'button', disabled: action.disabled(state), onClick: (event) => { event.currentTarget.closest('details').open = false; run(action) },
      }, action.label)))) : null)
  }
  return React.createElement('div', { className: 'drawai-video-controls', role: 'toolbar', 'aria-label': drawaiT('视频控制'),
    onPointerDown: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation(),
  },
  button(state.status === 'playing' ? drawaiT('暂停') : state.status === 'loading' ? drawaiT('加载中…') : drawaiT('播放'), drawaiT('播放 / 暂停'), () => controller.toggle(node, meta), state.status === 'loading'),
  button(drawaiT('停止'), drawaiT('停止并回到开头'), () => controller.stop(node.id), !ready),
  button(state.muted ? drawaiT('开启声音') : drawaiT('静音'), drawaiT('切换视频声音'), () => controller.configure(node.id, { muted: !state.muted }), !ready),
  button('‹', drawaiT('上一帧'), () => controller.step(node.id, -1), !ready || state.kind !== 'svg'),
  button('›', drawaiT('下一帧'), () => controller.step(node.id, 1), !ready || state.kind !== 'svg'),
  React.createElement('input', progress),
  React.createElement('span', { className: 'drawai-video-time' }, videoTime(state.time) + ' / ' + videoTime(duration)),
  React.createElement('label', null, React.createElement('input', { type: 'checkbox', checked: state.loop, disabled: !ready, onChange: (event) => controller.configure(node.id, { loop: event.target.checked }) }), drawaiT('循环')),
  React.createElement('select', { value: state.fit, disabled: !ready, 'aria-label': drawaiT('画面适配'), onChange: (event) => controller.configure(node.id, { fit: event.target.value }) },
    ['contain', 'cover', 'fill'].map((fit, i) => React.createElement('option', { key: fit, value: fit }, [drawaiT('等比适配'), drawaiT('裁切填满'), drawaiT('拉伸')][i]))),
  button(state.expanded ? drawaiT('收起') : drawaiT('放大'), drawaiT('放大预览'), async () => { if (!ready) await controller.play(node, meta); if (controller.get(node.id).kind) controller.configure(node.id, { expanded: !controller.get(node.id).expanded }) }),
  actions ? React.createElement('details', { className: 'drawai-video-more' }, React.createElement('summary', null, drawaiT('更多')),
    React.createElement('div', null, actions.map((action) => React.createElement('button', { key: action.label, type: 'button', disabled: action.disabled(state), onClick: (event) => {
      event.currentTarget.closest('details').open = false
      Promise.resolve().then(action.run).catch(props.onError)
    } }, action.label)))) : null,
  state.kind === 'svg' ? React.createElement('span', null, (state.index + 1) + ' / ' + state.frames.length + drawaiT(' 帧')) : null,
  state.error ? React.createElement('span', { role: 'status' }, state.error) : null,
  )
}

function VideoPreview(props) {
  const [expanded, setExpanded] = React.useState(() => props.controller.expanded())
  React.useEffect(() => props.controller.subscribe(() => {
    const next = props.controller.expanded()
    setExpanded((old) => old && next && old.id === next.id ? old : next)
  }), [props.controller])
  const closeRef = React.useRef(null)
  React.useEffect(() => {
    if (!expanded) return
    const previous = document.activeElement
    if (closeRef.current) closeRef.current.focus()
    return () => { if (previous && previous.isConnected) previous.focus() }
  }, [expanded && expanded.id])
  if (!expanded) return null
  const node = props.nodes.find((n) => n.id === expanded.id)
  if (!node) return null
  const close = () => props.controller.configure(node.id, { expanded: false })
  return React.createElement('div', { className: 'drawai-video-preview', role: 'dialog', 'aria-modal': true, 'aria-label': drawaiT('视频预览'),
    onPointerDown: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(),
    onKeyDown: (event) => {
      event.stopPropagation()
      if (event.key === 'Escape') { event.preventDefault(); close() }
      if (event.key === 'Tab') {
        const items = Array.from(event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary'))
        const index = items.indexOf(document.activeElement)
        if (event.shiftKey && index <= 0) { event.preventDefault(); items[items.length - 1].focus() }
        else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0].focus() }
      }
    },
  }, React.createElement('button', { ref: closeRef, type: 'button', className: 'drawai-video-close', onClick: close }, drawaiT('关闭预览 ×')),
  React.createElement('div', { className: 'drawai-video-preview-media' }, React.createElement(VideoSurface, { controller: props.controller, node, meta: props.metaOf(node), poster: props.posterOf(node), preview: true })),
  React.createElement(VideoControls, { controller: props.controller, node, meta: props.metaOf(node) }))
}

export { createVideoController, VideoSurface, VideoControls, VideoPreview }
