import React from 'react'

const PREVIEW_LOAD_TIMEOUT = 30000
const frameOf = (frame, total) => Math.max(0, Math.min(total - 1, Math.round(frame || 0)))
const playheadOf = (state, total) => frameOf(
  typeof state.getPlayhead === 'function' ? state.getPlayhead() : state.playhead,
  total,
)

export function useWorkbenchPreview(inputs, options) {
  const stageRef = React.useRef(null)
  const playerRef = React.useRef(null)
  const active = React.useRef(null)
  const pending = React.useRef(null)
  const latest = React.useRef(null)
  latest.current = { inputs, ...options }

  React.useLayoutEffect(() => {
    if (!inputs) return
    for (const slot of [active.current, pending.current]) {
      slot?.runtime?.render(inputs, playheadOf(latest.current, inputs.total))
    }
    if (playerRef.current?.getCurrentFrame() >= inputs.total) playerRef.current.seekTo(inputs.total - 1)
  }, [inputs])

  React.useEffect(() => () => {
    pending.current?.cancel()
    active.current?.runtime?.dispose?.()
    active.current?.iframe.remove()
    active.current = null
    playerRef.current = null
  }, [])

  const loadPreview = React.useCallback((url) => {
    if (active.current?.url === url) return Promise.resolve()
    pending.current?.cancel()
    return new Promise((resolve, reject) => {
      const iframe = document.createElement('iframe')
      iframe.className = 'wb-stage-frame'
      iframe.title = '视频预览'
      iframe.tabIndex = -1
      iframe.setAttribute('aria-hidden', 'true')
      const slot = { iframe, url, runtime: null, cancel: () => fail(new Error('预览加载已取消')) }
      pending.current = slot
      const timer = setTimeout(() => fail(new Error('等待预览画面超时')), PREVIEW_LOAD_TIMEOUT)

      function fail(error) {
        if (pending.current !== slot) {
          if (active.current === slot) latest.current.onError(error)
          return
        }
        pending.current = null
        clearTimeout(timer)
        slot.runtime?.dispose?.()
        iframe.remove()
        reject(error)
      }

      function show() {
        if (pending.current !== slot) return
        const { inputs: currentInputs, onFrame, onPlaying } = latest.current
        if (!currentInputs) return fail(new Error('时间轴数据无效'))
        const previous = active.current
        const oldPlayer = previous?.runtime
        const frame = frameOf(oldPlayer?.getCurrentFrame() ?? latest.current.getPlayhead?.() ?? latest.current.playhead, currentInputs.total)
        const playing = oldPlayer?.isPlaying() === true
        try {
          slot.runtime.alignFrame(frame)
        } catch (error) {
          return fail(error)
        }
        clearTimeout(timer)
        pending.current = null
        active.current = slot
        playerRef.current = slot.runtime
        iframe.classList.add('active')
        iframe.removeAttribute('aria-hidden')
        try { oldPlayer?.pause() } catch { /* The old frame is being removed. */ }
        oldPlayer?.dispose?.()
        previous?.iframe.remove()
        latest.current.onBackend?.(slot.backend || 'Remotion')
        onFrame(frame)
        onPlaying(false)
        resolve()
        if (playing) slot.runtime.play()
      }

      try {
        const scriptUrl = new URL(url, window.location.href)
        iframe.src = new URL('player.html', scriptUrl).href
        iframe.addEventListener('load', () => {
          if (pending.current !== slot) return
          try {
            const previewWindow = iframe.contentWindow
            const doc = iframe.contentDocument
            if (!doc?.getElementById('root')) throw new Error('预览页面加载失败')
            // The bundled player injects a fixed body color. Keep the area
            // outside the composition in sync with the editor theme.
            doc.body.style.backgroundColor = 'transparent'
            previewWindow.remotion_staticBase = latest.current.previewMediaBase || latest.current.mediaBase
            previewWindow.__DRAWAI_WORKBENCH_PREVIEW__ = {
              assetBase: latest.current.previewMediaBase || latest.current.mediaBase,
              connect(runtime) {
                if (pending.current !== slot) return
                slot.runtime = runtime
                const { inputs: currentInputs } = latest.current
                if (currentInputs) runtime.render(currentInputs, frameOf(playerRef.current?.getCurrentFrame() ?? latest.current.getPlayhead?.() ?? latest.current.playhead, currentInputs.total))
              },
              backend: (name) => {
                slot.backend = name
                if (active.current === slot) latest.current.onBackend?.(name)
              },
              ready: show,
              error: fail,
              frame: (frame) => { if (active.current === slot) latest.current.onFrame(frame) },
              playing: (playing) => { if (active.current === slot) latest.current.onPlaying(playing) },
            }
            const script = doc.createElement('script')
            script.src = scriptUrl.href
            script.onerror = () => fail(new Error('预览包加载失败'))
            previewWindow.addEventListener('error', (event) => fail(event.error || new Error(event.message)))
            doc.body.appendChild(script)
          } catch (error) { fail(error) }
        }, { once: true })
        stageRef.current.appendChild(iframe)
      } catch (error) {
        fail(error)
      }
    })
  }, [])

  return { stageRef, playerRef, loadPreview }
}
