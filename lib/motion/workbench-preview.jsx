import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { staticFile } from 'remotion'
import { createMediaPlayer, supportsMediaPlan } from './media-engine.js'
import { Player } from '@remotion/player'
import { MotionMovie } from './entry.gen.jsx'

class PreviewBoundary extends React.Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error) { this.props.onError(error) }
  render() { return this.state.failed ? null : this.props.children }
}

export function registerWorkbenchPreview(scenes) {
  const host = window.__DRAWAI_WORKBENCH_PREVIEW__
  const root = createRoot(document.getElementById('root'))
  let player = null
  let frameRendered = false
  let notified = false

  function Movie({ plan }) {
    React.useEffect(() => {
      frameRendered = true
      return () => { frameRendered = false }
    }, [])
    return <MotionMovie plan={plan} scenes={scenes} />
  }

  const listeners = {
    frameupdate: (event) => host.frame(event.detail.frame),
    play: () => host.playing(true),
    pause: () => host.playing(false),
    error: (event) => host.error(event.detail.error),
  }
  const attach = (next) => {
    for (const [name, listener] of Object.entries(listeners)) {
      player?.removeEventListener(name, listener)
      next?.addEventListener(name, listener)
    }
    player = next
  }

  const waitForFrame = () => {
    if (notified) return
    // The new frame stays underneath the active preview while its media and fonts load.
    const loadingMedia = [...document.querySelectorAll('#root video, #root img')].some((media) =>
      !media.closest('[data-drawai-prewarm]') &&
      (media.tagName === 'VIDEO' ? media.readyState < 2 || media.seeking : !media.complete))
    if (!player || !frameRendered || loadingMedia || document.fonts?.status === 'loading') {
      requestAnimationFrame(waitForFrame)
      return
    }
    notified = true
    requestAnimationFrame(host.ready)
  }

  const standard = {
    render({ inputProps, total, width, height, fps, loop }, initialFrame) {
      root.render(
        <PreviewBoundary onError={host.error}>
          <Player
            ref={attach}
            component={Movie}
            inputProps={inputProps}
            durationInFrames={total}
            compositionWidth={width}
            compositionHeight={height}
            fps={fps}
            loop={loop}
            initialFrame={Math.min(initialFrame, total - 1)}
            controls={false}
            clickToPlay={false}
            numberOfSharedAudioTags={32}
            acknowledgeRemotionLicense
            style={{ width: '100%', height: '100%' }}
            errorFallback={({ error }) => { queueMicrotask(() => host.error(error)); return null }}
          />
        </PreviewBoundary>,
      )
    },
    getCurrentFrame: () => player?.getCurrentFrame(),
    seekTo: (frame) => player?.seekTo(frame),
    alignFrame: (frame) => {
      if (player && player.getCurrentFrame() !== frame) flushSync(() => player?.seekTo(frame))
    },
    isPlaying: () => player?.isPlaying() === true,
    play: (event) => player?.play(event),
    pause: () => player?.pause(),
  }
  let backend = standard, latest = null, failed = ''
  function standardPreview(position, resume) {
    if (backend !== standard) backend.dispose()
    backend = standard
    standard.render(latest, position)
    host.backend?.(failed || 'Remotion')
    if (resume) requestAnimationFrame(() => { if (backend === standard) standard.play() })
  }
  function fallback(error) {
    failed = 'Remotion · ' + error.message
    standardPreview(backend.getCurrentFrame() ?? 0, backend.isPlaying())
    if (!notified) requestAnimationFrame(waitForFrame)
  }
  window.addEventListener('pagehide', () => backend.dispose?.(), { once: true })
  host.connect({
    render(inputs, initial) {
      latest = inputs
      const plan = inputs.inputProps.plan
      if (inputs.backend !== 'media') failed = ''
      if (inputs.backend === 'media' && !failed && supportsMediaPlan(plan)) {
        if (backend === standard) {
          const canvas = document.createElement('canvas')
          canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain'
          try {
            const next = createMediaPlayer({ canvas, urlOf: staticFile, fallback,
              host: { ...host, ready() { if (!notified) { notified = true; host.ready() } } } })
            const resume = standard.isPlaying()
            standard.pause()
            flushSync(() => root.render(null))
            document.body.appendChild(canvas)
            backend = next
            backend.render(inputs, initial)
            host.backend?.('WebGL 2')
            if (resume) backend.play()
          } catch (error) { fallback(error) }
        } else backend.render(inputs, initial)
      } else standardPreview(initial, backend !== standard && backend.isPlaying())
    },
    getCurrentFrame: () => backend.getCurrentFrame(),
    isPlaying: () => backend.isPlaying(),
    play: (event) => backend.play(event),
    pause: () => backend.pause(),
    alignFrame: (frame) => backend.alignFrame(frame),
    seekTo: (frame) => backend.seekTo(frame),
  })
  requestAnimationFrame(waitForFrame)
}
