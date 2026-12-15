import React from 'react'
import { buildRenderGraph, evaluateFrame } from './render-graph.js'
import { fitViewport, transformCommand } from './playback.js'

export const SourceMonitorContext = React.createContext(null)

export function SourceMonitor({ source, close, base }) {
  const path = source.file.split('/').map(encodeURIComponent).join('/')
  const url = base.replace(/\/$/, '') + '/' + path
  return <div className="wb-source-monitor" onClick={(e) => e.stopPropagation()}>
    <div className="wb-monitor-head"><span>素材试播 · {source.name || source.label || source.id}</span>
      <button className="wb-btn" onClick={close}>返回成片</button></div>
    {source.recipeId === 'video' ? <video key={url} controls playsInline src={url} /> : <img src={url} alt={source.name || source.id} />}
  </div>
}

export function StageOverlay({ plan, store, selected, locked, select, pause, preview, commit }) {
  const root = React.useRef(null)
  const drag = React.useRef(null)
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize(entry.contentRect))
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  const graph = React.useMemo(() => buildRenderGraph(plan), [plan])
  const frame = React.useSyncExternalStore(store.subscribeUi, store.getUiFrame)
  const { scale, left, top } = fitViewport(size.width, size.height, plan.width, plan.height)
  const layers = evaluateFrame(graph, frame).layers.filter((row) => row.state.opacity > 0)
  React.useEffect(() => () => preview(null), [preview])
  React.useEffect(() => {
    const cancel = (event) => {
      if (drag.current && event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        end(event, false)
      }
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  })
  const layer = layers.find(({ clip }) => clip.id === selected)
  const pose = layer?.state.transform
  const width = plan.width * scale, height = plan.height * scale
  function start(event, mode, hit) {
    if (event.button !== 0 || drag.current || !scale) return
    event.stopPropagation()
    event.preventDefault()
    pause()
    select(hit.clip.id)
    if (locked.has(hit.clip.trackId)) return
    const p = hit.state.transform
    const rect = root.current.getBoundingClientRect()
    drag.current = { mode, id: event.pointerId, hit, p, x: event.clientX, y: event.clientY,
      cx: rect.left + rect.width / 2 + p.x * scale, cy: rect.top + rect.height / 2 + p.y * scale }
    root.current.setPointerCapture(event.pointerId)
  }
  function move(event) {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    const dx = event.clientX - d.x, dy = event.clientY - d.y
    if (!d.changes && Math.abs(dx) + Math.abs(dy) < 2) return
    const a = d.x - d.cx, b = d.y - d.cy
    const snap = (v) => Math.abs(v * scale) < 4 && !event.altKey ? 0 : Math.round(v)
    if (d.mode === 'scale') {
      d.changes = { scale: Math.max(0.01, d.p.scale * Math.hypot(a + dx, b + dy) / Math.max(1, Math.hypot(a, b))) }
    } else if (d.mode === 'rotate') {
      d.changes = { rotation: Math.round(d.p.rotation + (Math.atan2(b + dy, a + dx) - Math.atan2(b, a)) * 180 / Math.PI) }
    } else d.changes = { x: snap(d.p.x + dx / scale), y: snap(d.p.y + dy / scale) }
    // Preview precisely the same channels as the eventual edit. Removing
    // position keys for a drag would also remove tangent orientation.
    const command = transformCommand(d.hit.clip, d.hit.state.frame, d.changes)
    preview({ id: d.hit.clip.id, transform: command.transform, keyframes: command.keyframes || d.hit.clip.keyframes })
  }
  function end(event, apply) {
    const d = drag.current
    if (!d || (event.pointerId != null && d.id !== event.pointerId)) return
    drag.current = null
    if (root.current.hasPointerCapture(d.id)) root.current.releasePointerCapture(d.id)
    preview(null)
    if (apply && d.changes && frame === d.hit.state.projectFrame) commit(transformCommand(d.hit.clip, d.hit.state.frame, d.changes))
  }
  const box = (p) => ({
    width: width * p.scale, height: height * p.scale,
    left: left + width / 2 + p.x * scale, top: top + height / 2 + p.y * scale,
    transform: 'translate(-50%, -50%) rotate(' + p.rotation + 'deg)',
  })
  function corner(p, bottom) {
    const angle = p.rotation * Math.PI / 180
    const dx = width * p.scale / 2, dy = height * p.scale / 2 * (bottom ? 1 : -1)
    const x = size.width / 2 + p.x * scale + dx * Math.cos(angle) - dy * Math.sin(angle)
    const y = size.height / 2 + p.y * scale + dx * Math.sin(angle) + dy * Math.cos(angle)
    return { left: Math.max(14, Math.min(size.width - 14, x)), top: Math.max(14, Math.min(size.height - 14, y)) }
  }
  return <div ref={root} className="wb-stage-tools" onClick={(e) => e.stopPropagation()} onPointerMove={move}
    onPointerUp={(e) => end(e, true)} onLostPointerCapture={(e) => end(e, false)} onPointerCancel={(e) => end(e, false)}>
    {layers.map((row) => <div key={row.clip.id} className="wb-hit" style={box(row.state.transform)}
      onPointerDown={(e) => start(e, 'move', row)} />)}
    {pose && <>
      <div className="wb-selection" style={box(pose)} onPointerDown={(e) => start(e, 'move', layer)} />
      {!locked.has(layer.clip.trackId) && <>
        <button className="wb-grip scale" style={corner(pose, true)} aria-label="拖动缩放" onPointerDown={(e) => start(e, 'scale', layer)} />
        <button className="wb-grip rotate" style={corner(pose, false)} aria-label="拖动旋转" onPointerDown={(e) => start(e, 'rotate', layer)}>↻</button>
      </>}
    </>}
    {drag.current && pose?.x === 0 && <div className="wb-guide x" />}
    {drag.current && pose?.y === 0 && <div className="wb-guide y" />}
  </div>
}

// A host may mount the editor in a zero-width iframe before revealing it.
// Drawer visibility is transient. Only an explicit desktop change should
// change the desktop layout restored by a draft or by resizing the host.
export function useResponsivePane(maxWidth, initial) {
  const media = React.useMemo(() => typeof window === 'undefined'
    ? null : window.matchMedia?.('(max-width:' + maxWidth + 'px)'), [maxWidth])
  const [compact, setCompact] = React.useState(!!media?.matches)
  const [docked, setDocked] = React.useState(initial !== false)
  const [drawer, setDrawer] = React.useState(false)
  React.useLayoutEffect(() => {
    if (!media) return
    function sync() {
      setDrawer(false)
      setCompact(media.matches)
    }
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [media])
  const setOpen = React.useCallback((value) => {
    if (media?.matches) setDrawer(value)
    else setDocked(value)
  }, [media])
  return { open: compact ? drawer : docked, compact, docked, setOpen }
}

export function usePaneLayout(rootRef) {
  // A saved height may have been set on a larger screen. Reserve space for
  // the actual toolbar rows and transport, then constrain the current view
  // without rewriting that preference when the window is temporarily small.
  React.useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    let id
    const size = () => {
      const main = root.querySelector('.wb-main'), rows = root.querySelector('.wb-tl-scroll')
      if (!main || !rows || !root.clientHeight || root.dataset.expanded === 'true') return
      const controls = [...main.querySelectorAll('.wb-preview-col > .wb-transport')].reduce((n, el) => n + el.offsetHeight + 8, 18)
      const available = main.clientHeight + rows.offsetHeight - controls
      const maxRows = Math.max(100, available - Math.max(133, Math.round(available * .36)))
      root.style.setProperty('--wb-room', maxRows + 'px')
    }
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(id)
      id = requestAnimationFrame(size)
    })
    observer.observe(root)
    for (const el of root.querySelectorAll('.wb-main,.wb-header,.wb-tl-toolbar,.wb-tl-scroll,.wb-preview-col > .wb-transport')) {
      observer.observe(el)
    }
    size()
    return () => { cancelAnimationFrame(id); observer.disconnect() }
  }, [rootRef])
  const key = 'drawai:motion:panes:v1'
  const [layout, change] = React.useState(() => {
    try { return JSON.parse(localStorage.getItem(key)) || {} } catch { return {} }
  })
  React.useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(layout)) } catch { /* optional */ }
  }, [layout])
  const style = Object.fromEntries(Object.entries(layout).filter(([k,v]) =>
    ['library', 'inspector', 'tracks'].includes(k) && Number.isFinite(v)).map(([k, v]) => ['--wb-' + k, v + 'px']))
  function handle(id, label) {
    const vertical = id === 'tracks'
    const reset = () => change((prev) => ({ ...prev, [id]: undefined }))
    const adjust = (initial, delta) => {
      const size = Math.round(Math.max(vertical ? 100 : 225, Math.min(vertical ? innerHeight * .58 : innerWidth * .32, initial + delta)))
      change((prev) => ({ ...prev, [id]: size }))
    }
    const dimension = (el) => {
      const pane = el.parentElement.querySelector(vertical ? '.wb-tl-scroll' : '.wb-' + id)
      return vertical ? pane?.offsetHeight : pane?.offsetWidth
    }
    return <div role="separator" tabIndex={0} aria-orientation={vertical ? 'horizontal' : 'vertical'} aria-label={label}
      className={'wb-resize ' + id} title={label + '，双击恢复默认'}
      onDoubleClick={reset}
      onKeyDown={(event) => {
        const delta = vertical ? { ArrowUp: 1, ArrowDown: -1 } : { ArrowLeft: -1, ArrowRight: 1 }
        const sign = delta[event.key]
        if (!sign && event.key !== 'Home') return
        event.preventDefault()
        event.stopPropagation()
        if (!sign) reset()
        else adjust(dimension(event.currentTarget), sign * (event.shiftKey ? 40 : 12) * (id === 'inspector' ? -1 : 1))
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        const initial = dimension(el)
        if (!initial) return
        el.onpointermove = (ev) => {
          const delta = vertical ? e.clientY - ev.clientY : (ev.clientX - e.clientX) * (id === 'library' ? 1 : -1)
          adjust(initial, delta)
        }
        el.onlostpointercapture = () => { el.onpointermove = null }
      }} />
  }
  return { style, handle }
}
