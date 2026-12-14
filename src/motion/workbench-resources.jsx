import React from 'react'
import { resourceProfile } from './core/preview-resources.js'

const preferenceKey = 'drawai.workbench.preview-budget'
const choices = [['compact', '节省'], ['balanced', '均衡'], ['extended', '扩展']]
const display = (bytes) => {
  if (!bytes) return '0 MiB'
  if (bytes < 1048576) return Math.ceil(bytes / 1024) + ' KiB'
  return Number((bytes / 1048576).toFixed(1)) + ' MiB'
}

export function initialBudget() {
  try { return resourceProfile(window.localStorage.getItem(preferenceKey)) }
  catch { return 'balanced' }
}

function Usage({ label, bytes, limit, note, children }) {
  return <section className="wb-res-usage">
    <div><strong>{label}</strong><span>{display(bytes)} / {display(limit)}</span></div>
    <div className="wb-res-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit}
      aria-valuenow={bytes} aria-valuetext={display(bytes) + '，预算 ' + display(limit)}>
      <i style={{ width: Math.min(100, bytes / limit * 100) + '%' }} />
    </div>
    <div>{children}</div>
    {note && <p>{note}</p>}
  </section>
}

function LiveResources({ playerRef, profile, choose, playing }) {
  const [stats, refresh] = React.useState(() => playerRef.current?.resourceStats?.())
  const [message, announce] = React.useState('')
  // Reading is opt-in and local to the dialog. It never drives the editor
  // render loop or races the playhead with a second animation timer.
  React.useEffect(() => {
    const read = () => refresh(playerRef.current?.resourceStats?.())
    read()
    const interval = setInterval(read, 750)
    return () => clearInterval(interval)
  }, [playerRef, profile])
  if (!stats) return <p>选择混合预览并加载画面后，可查看缓存和纹理用量。</p>
  const { memory, proxy, audio, gpu } = stats
  const switchTo = (value) => {
    choose(value)
    announce('')
    try { window.localStorage.setItem(preferenceKey, value) } catch { /* per session */ }
  }
  const clear = () => {
    const bytes = playerRef.current?.clearIdleCache?.() || 0
    refresh(playerRef.current?.resourceStats?.())
    announce(bytes ? '已释放 ' + display(bytes) : '没有空闲缓存')
  }
  return <>
    <div className="wb-res-choice" role="group" aria-label="资源预算">
      {choices.map(([value, name]) => <button key={value} type="button" className="wb-btn"
        disabled={playing} aria-pressed={profile === value} onClick={() => switchTo(value)}>{name}</button>)}
    </div>
    <p>{playing ? '暂停后可调整资源预算。' : '设置保存在本机，只影响混合预览。切换时会重建预览缓存。'}</p>
    <Usage label="共享内存缓存" bytes={memory.bytes} limit={memory.limit}>
      <span>代理帧 {display(proxy?.bytes)}</span>
      <span>音频 {display(audio.bytes)}</span>
      <span>使用中 {display(memory.protectedBytes)}</span>
    </Usage>
    <Usage label="合成纹理估算" bytes={gpu.bytes} limit={gpu.limit}
      note="按源纹理和输出画布的 RGBA 像素估算，未计入驱动、解码器和三维场景的额外开销。">
      <span>活跃分组 {gpu.groups}</span><span>WebGL 上下文 {gpu.contexts}</span>
      {gpu.limited > 0 && <span>转到 DOM {gpu.limited} 组</span>}
    </Usage>
    <div className="wb-res-figures">
      {[[proxy?.frames, '已缓存帧'], [proxy?.hits, '缓存命中'], [proxy?.readers, 'WebCodecs 读取器'],
        [audio.pending, '音频加载中']].map(([value, name]) => <div key={name}><b>{value ?? 0}</b>{name}</div>)}
    </div>
    <div className="wb-res-actions">
      <span role="status">{message || '保留当前画面与待播音频'}</span>
      <button type="button" className="wb-btn" onClick={clear}>释放空闲缓存</button>
    </div>
  </>
}

export function ResourceMonitor({ label, ...props }) {
  const dialog = React.useRef(null)
  const [open, setOpen] = React.useState(false)
  React.useLayoutEffect(() => {
    if (open && !dialog.current.open) dialog.current.showModal()
  }, [open])
  return <>
    <button type="button" className="wb-res-open" aria-label="预览资源" title={'当前实际使用的预览引擎 · ' + label + '，点击查看资源用量'}
      aria-haspopup="dialog" onClick={() => {
        // The native close event is queued. A rapid reopen can precede it.
        if (open && !dialog.current.open) dialog.current.showModal()
        else setOpen(true)
      }}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <path d="M2 13V9m4 4V5m4 8V7m4 6V2" />
      </svg>{label}
    </button>
    <dialog ref={dialog} className="wb-resources" aria-label="预览资源" onClose={(event) => {
      if (!event.currentTarget.open) setOpen(false)
    }}
      onKeyDown={(event) => event.stopPropagation()} onClick={(event) => {
        if (event.target === dialog.current) dialog.current.close()
      }}>
      {open && <div className="wb-res-content">
        <header><div><strong>预览资源</strong><p>{label}</p></div>
          <button type="button" className="wb-btn" onClick={() => dialog.current.close()}>关闭</button></header>
        <LiveResources {...props} />
      </div>}
    </dialog>
  </>
}
