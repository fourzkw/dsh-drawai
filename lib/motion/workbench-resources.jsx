import React from 'react'
import { rangeBudgetBytes } from './cache-window.js'
import { resourceProfile } from './core/preview-resources.js'

const preferenceKey = 'drawai.workbench.preview-budget'
const choices = [['compact', '节省'], ['balanced', '均衡'], ['extended', '扩展']]
const display = (bytes) => {
  if (!bytes) return '0 MiB'
  if (bytes < 1048576) return Math.ceil(bytes / 1024) + ' KiB'
  if (bytes >= 1073741824) return Number((bytes / 1073741824).toFixed(2)) + ' GiB'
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
  const { memory, proxy, audio, gpu, layers, transport } = stats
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
    <p>{playing ? '暂停后可调整资源预算。' : '设置保存在本机。切换时会重建预览缓存。'}</p>
    <p>本工程分段缓存上限 {display(rangeBudgetBytes(profile))}。达到上限后可复用旧分段，已有内容会保留。</p>
    {transport && (playing || transport.audioHolds > 0) && <p>
      {transport.holding ? '正在等待音频设备恢复' : transport.clock === 'audio' ? '音频时钟' :
        transport.clock === 'wall' ? '系统时钟' : '播放头已暂停'}
      {transport.audioHolds > 0 && ' · 本次预览等待音频 ' + transport.audioHolds + ' 次'}
    </p>}
    {transport?.timing?.worst && <details className="wb-res-timing">
      <summary>本次播放 · 最长画面间隔 {transport.timing.worst.gapMs} ms · 跳过 {transport.timing.skips} 帧</summary>
      <p>最长间隔在第 {transport.timing.worst.frame} 帧。浏览器回调最长相隔 {transport.timing.worst.callbackMs} ms，
        准备图层最长 {transport.timing.worst.prepareMs} ms，提交合成 {transport.timing.worst.paintMs} ms。</p>
      <p>该段等素材 {transport.timing.worst.retries} 次，耗时 {transport.timing.worst.waitMs} ms。
        {transport.timing.worst.held ? '音频设备曾暂停。' : ''}各项时间可能重叠。手动跳转和暂停不计入。</p>
    </details>}
    {layers && <details className="wb-res-timing" open={layers.errors.length > 0 || undefined}>
      <summary>图层 {layers.visible} · 等待 {layers.pending} · 预热 {layers.warm}/{layers.warmLimit}
        {layers.errors.length > 0 && ' · 图层异常 ' + layers.errors.length}</summary>
      <p>本帧预热估算 {display(layers.warmBytes)} / {display(layers.warmBytesLimit)}，
        跳过 {layers.skipped} 个预热。当前纹理转 DOM {gpu.refusedLayers || 0} 层。</p>
      <p>累计取消 {layers.cancellations} 个任务，代理回退 {layers.fallbacks} 次，重试 {layers.retries} 层。</p>
      {layers.errors.map((issue, i) => <p key={i}>{issue.id} · {issue.engine} · {issue.message}</p>)}
      <button type="button" className="wb-btn" onClick={() => playerRef.current?.retryLayers?.()}>重试异常图层</button>
    </details>}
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

function DiskStorage({ request, readOnly }) {
  const [storage, setStorage] = React.useState(null)
  const [target, setTarget] = React.useState(1024)
  const [busy, setBusy] = React.useState(false)
  const [message, announce] = React.useState('')
  const [confirming, confirm] = React.useState(false)
  const inspect = async (next, approval) => {
    if (busy) return
    setTarget(next)
    setBusy(true)
    confirm(false)
    announce('')
    setStorage(null)
    let result = ''
    try {
      if (approval && !readOnly) {
        const { removed } = await request('clean-preview-storage', { targetMiB: next, approval })
        result = '已清理 ' + removed.count + ' 份，释放 ' + display(removed.bytes)
        if (removed.skipped) result += '，跳过 ' + removed.skipped + ' 份'
        announce(result)
      }
      const { storage: current } = await request('preview-storage', { targetMiB: next })
      if (!current) throw Error('请更新工作台后重试')
      setStorage(current)
    } catch (error) { announce([result, error.message].filter(Boolean).join('。')) }
    finally { setBusy(false) }
  }
  return <section className="wb-res-usage wb-disk">
    <div><strong>工程磁盘缓存</strong>
      <button type="button" className="wb-btn" disabled={busy} onClick={() => inspect(target)}>
        {busy ? '处理中…' : storage ? '刷新用量' : '检查用量'}
      </button>
    </div>
    {storage && <>
      <div className="wb-res-figures">
        {[[storage.bytes, '合计'], [storage.videos, '视频代理'], [storage.images, '预览图'], [storage.ranges, '分段']].map(([bytes, label]) =>
          <div key={label}><b>{display(bytes)}</b>{label}</div>)}
      </div>
      {!readOnly && <div>
        <label htmlFor="wb-disk-goal">清理目标</label>
        <select id="wb-disk-goal" className="wb-btn" value={target} onChange={(e) => inspect(Number(e.target.value))}>
          <option value="4096">降至 4 GiB</option>
          <option value="1024">降至 1 GiB</option>
          <option value="256">降至 256 MiB</option>
          <option value="0">全部可清理项</option>
        </select>
      </div>}
      <div><span>受保护 {display(storage.protectedBytes)}</span>
        {!readOnly && <span>预计清理 {storage.selectedCount} 份 · {display(storage.selectedBytes)}</span>}
      </div>
    </>}
    <p>仅处理本工程中生成超过 24 小时、未受保护的预览文件，先清理较早的文件。保留原始素材、成片、当前代理和活跃窗口用过的预览。{readOnly ? '当前画布为只读。' : '受保护文件可能使占用超过目标。'}</p>
    {message && <p role="status">{message}</p>}
    {!readOnly && storage?.selectedCount > 0 && <div className="wb-res-actions">
      {confirming ? <>
        <span>确定删除这 {storage.selectedCount} 份预览缓存？</span>
        <button type="button" className="wb-btn" onClick={() => confirm(false)}>取消</button>
        <button type="button" className="wb-btn" onClick={() => inspect(target, storage.approval)}>确认清理</button>
      </> : <>
        <span>清理后预计剩余 {display(storage.bytes - storage.selectedBytes)}</span>
        <button type="button" className="wb-btn" onClick={() => confirm(true)}>清理旧缓存</button>
      </>}
    </div>}
  </section>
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
        <DiskStorage request={props.request} readOnly={props.readOnly} />
      </div>}
    </dialog>
  </>
}
