import { drawaiT as tr } from '../i18n.js'
import React from 'react'
import { buildRenderGraph, evaluateFrame } from './render-graph.js'
import { fitViewport, transformCommand } from './playback.js'

export const SourceMonitorContext = React.createContext(null)

export function SourceMonitor({ source, close, base }) {
  const path = source.file.split('/').map(encodeURIComponent).join('/')
  const url = base.replace(/\/$/, '') + '/' + path
  return <div className="wb-source-monitor" onClick={(e) => e.stopPropagation()}>
    <div className="wb-monitor-head"><span>{tr('素材试播 ·')} {source.name || source.label || source.id}</span>
      <button className="wb-btn" onClick={close}>{tr('返回成片')}</button></div>
    {source.recipeId === 'video' ? <video key={url} controls playsInline src={url} /> : <img src={url} alt={source.name || source.id} />}
  </div>
}

// Instances have local clip ids. Carry the full path through nested shots
// so two uses of the same source can be opened independently.
export function layersAtFrame(layers) {
  const rows = []
  function visit(items, path, names, inherited) {
    for (let i = items.length - 1; i >= 0; i--) {
      const { clip, state, prewarmFrame } = items[i]
      if (prewarmFrame != null) continue
      const name = clip.name || clip.label || clip.file || clip.sourceId || clip.id
      const opacity = inherited * state.opacity
      const route = [...path, clip.id]
      rows.push({ id: clip.id, name, path, route, names, child: !!clip.childPlan,
        local: state.sourceFrame, opacity, trackId: clip.trackId, type: clip.graphic?.preset || clip.recipeId })
      if (clip.childPlan && path.length < 8) visit(evaluateFrame(buildRenderGraph(clip.childPlan), state.sourceFrame).layers,
        route, [...names, name], opacity)
    }
  }
  visit(layers, [], [], 1)
  return rows
}

function LayerPicker({ layers, frame, selected, locked, select, enter, pause }) {
  const [expanded, toggle] = React.useState(false)
  const [filter, search] = React.useState('')
  const [limit, more] = React.useState(48)
  const matches = React.useMemo(() => !expanded ? [] : layersAtFrame(layers).filter((item) =>
    [item.name, item.type, ...item.names, ...item.route].join(' ').toLowerCase().includes(filter.trim().toLowerCase())),
    [layers, filter, expanded])
  return <div className="wb-layer-picker" onKeyDown={(event) => {
    event.stopPropagation()
    if (event.key === 'Escape') { event.preventDefault(); toggle(false) }
  }}>
    <button className="wb-btn" aria-label={tr('查找当前帧图层')} aria-expanded={expanded} onClick={() => {
      pause(); search(''); more(48); toggle(!expanded)
    }} title={tr('查找画面中的片段和子层，也可按 Alt 点击画面循环选择')}>{tr('图层 ·')} {layers.length}</button>
    {expanded && <div className="wb-layer-list">
      <input type="search" autoFocus placeholder={tr('名称、片段 ID、类型')} aria-label={tr('搜索当前帧图层')} value={filter}
        onChange={(e) => { search(e.target.value); more(48) }} />
      <div className="wb-mini">{tr('第 {frame} 帧', { frame })} · {matches.length} {tr('项 · 从上到下')}</div>
      {matches.slice(0,limit).map((row) => {
        const nested = row.path.length !== 0
        return <button key={JSON.stringify(row.route)} className="wb-layer-item" type="button"
          title={[...row.names, row.name].join(' / ') + ' · ' + row.route.join(' / ')}
          aria-pressed={!nested && selected === row.id} disabled={nested && !enter}
          onClick={() => {
            if (nested) enter(row.path, row.id)
            else select(row.id)
            toggle(false)
          }}>
          <span>{nested ? '↳ ' : ''}{row.name}</span>
          <small>{row.type} · {Math.round(row.opacity*100)}% · {nested ? row.names.at(-1) : row.trackId}
            {!nested && locked.has(row.trackId) ? tr(' · 锁定') : ''}</small>
        </button>
      })}
      {matches.length > limit && <button type="button" className="wb-btn" onClick={() => more(limit+48)}>{tr('更多图层')}</button>}
    </div>}
  </div>
}

export function StageOverlay({ plan, store, selected, locked, select, pause, preview, commit, enter }) {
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
  const active = React.useMemo(() => evaluateFrame(graph, frame).layers.filter((row) => row.prewarmFrame == null), [graph, frame])
  const layers = active.filter((row) => row.state.opacity > 0)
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
    if (mode === 'move' && (event.ctrlKey || event.metaKey || event.shiftKey)) {
      select(hit.clip.id, true)
      return
    }
    if (mode === 'move' && event.altKey) {
      const stack = document.elementsFromPoint(event.clientX, event.clientY)
        .filter((el) => el.parentElement === root.current && el.hasAttribute('data-layer-id'))
        .map((el) => el.dataset.layerId)
      if (stack.length > 1) {
        select(stack[(stack.indexOf(selected) + 1) % stack.length])
        return
      }
    }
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
    {layers.map((row) => <div key={row.clip.id} className="wb-hit" data-layer-id={row.clip.id} style={box(row.state.transform)}
      onPointerDown={(e) => start(e, 'move', row)} />)}
    {pose && <>
      <div className="wb-selection" style={box(pose)} onPointerDown={(e) => start(e, 'move', layer)} />
      {!locked.has(layer.clip.trackId) && <>
        <button className="wb-grip scale" style={corner(pose, true)} aria-label={tr('拖动缩放')} onPointerDown={(e) => start(e, 'scale', layer)} />
        <button className="wb-grip rotate" style={corner(pose, false)} aria-label={tr('拖动旋转')} onPointerDown={(e) => start(e, 'rotate', layer)}>↻</button>
      </>}
    </>}
    <LayerPicker layers={active} selected={selected} frame={frame} locked={locked} select={select} enter={enter} pause={pause} />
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
      className={'wb-resize ' + id} title={label + tr('，双击恢复默认')}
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
