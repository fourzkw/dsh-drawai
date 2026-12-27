import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

const mount = document.getElementById('studio')
const shapes = {
  plus: 'M12 5v14M5 12h14',
  folder: 'M3 17V6q0-2 2-2h5l3 3h6q2 0 2 2v2M3 18l2-7h17l-2 7q-.5 2-2 2H5q-2 0-2-2Z',
  pen: 'M4 15 15 4a3.5 3.5 0 1 1 5 5L9 20l-6 1 1-6ZM13 6l5 5',
  search: 'M17 17l4 4M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 1 1 0 15',
  close: 'M6 6l12 12M6 18 18 6',
  refresh: 'M21 10A9 9 0 1 0 19 18M21 4v6h-6',
  controls: 'M3 6h6m5 0h7M3 17h10m5 0h3M9 4h5v4H9zM13 15h5v4h-5z',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  full: 'M8 3H3v5M16 3h5v5M3 16v5h5m13-5v5h-5',
  check: 'M4 13l5 5L20 6',
}
function Icon({ name, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8"><path d={shapes[name]} /></svg>
}
function Poster({ seed = 0 }) {
  const palette = [['#6651eb', '#c9c0ff', '#f9eea9'], ['#146858', '#54d4ac', '#eff9ac'],
    ['#d25838', '#ffbba0', '#ffefcf'], ['#2857ad', '#8caaff', '#bdfcea']][seed % 4]
  const id = React.useId()
  return <svg className="ds-poster" viewBox="0 0 420 214" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><linearGradient id={id}><stop stopColor={palette[2]} /><stop offset="1" stopColor={palette[1]} /></linearGradient></defs>
    <path d="M0 0h420v214H0z" fill={palette[0]}/>
    <circle cx={310 - seed % 5 * 38} cy="65" r="36" fill={palette[2]} />
    {Array.from({ length: 24 }, (_, i) => <path key={i} fill="none" stroke={'url(#' + id + ')'} strokeWidth={1.1 + i / 15}
      d={'M-15 ' + (104 + i * 5.2) + 'C95 ' + (165 - i * 6.3) + ' 145 ' + (8 + i * 11.6) + ' 221 ' +
        (89 + i * 4) + 'S338 ' + (216 - i * 4) + ' 460 ' + (103 - i * 3 + seed % 3 * 26)} />)}
    <path d="M26 39V25H40M26 175v14h14M380 25h14v14M380 189h14v-14" fill="none" stroke="white" opacity=".64"/>
  </svg>
}
function Dialog({ title, dismiss, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    el.showModal()
    el.querySelector('input')?.select()
    return () => el.close()
  }, [])
  return <dialog ref={ref} className="ds-dialog" aria-label={title} onCancel={dismiss}>
    <header><strong>{title}</strong><button aria-label="关闭" onClick={dismiss}><Icon name="close"/></button></header>
    {children}
  </dialog>
}

function Controls({ info, dismiss }) {
  const [state, setState] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const pending = new AbortController()
    fetch('/studio/health', { method: 'POST', headers: { 'x-drawai-diagnostics': '1' }, signal: pending.signal })
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok) throw new Error(result.error)
        if (!pending.signal.aborted) setState(result)
      }).catch((e) => { if (!pending.signal.aborted) setError(e.message) })
    return () => pending.abort()
  }, [])
  const data = [
    ...(state?.build ? [['DrawAI 版本', state.build.version + ' · ' + state.build.id]] : []),
    ['工程库', state?.library.reason || state?.library.directory || info.libraryError || info.library], ['本地文件目录', info.workspace], ['用户数据', info.home],
    ['FFmpeg 缓存', info.ffmpeg], ['React 场景兼容环境', info.compatibleRuntime ? '已就绪' : '需要时联网准备'],
    ...(state ? [['合成浏览器', state.browser.path || state.browser.reason],
      ...(state.browser.failed?.length && state.browser.verified
        ? [['自动切换', state.browser.failed.map(({ name, reason }) => name + ' ' + reason).join('。')]] : []),
      ['合成取帧', state.browser.verified ? state.browser.version + ' · 两帧通过，' + state.browser.elapsedMs + ' ms'
        : state.browser.reason || '只读模式跳过取帧检查'],
      ['字体和内置素材', state.assets.ready ? (state.assets.source === 'bundled' ? '程序自带' : '本机缓存') : '需要时联网准备'],
      ['编码器', state.ffmpeg.ready ? (state.ffmpeg.source === 'bundled' ? '程序自带 FFmpeg' : state.ffmpeg.path)
        : state.ffmpeg.reason || (info.readOnly ? '只读模式跳过检查' : '待准备')]] : [])]
  return <Dialog title="本机设置" dismiss={dismiss}>
    <dl>{data.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    {error && <p role="alert">{error}</p>}
    {!state && !error && <p role="status">正在检查本机可用资源…</p>}
    <p>工程库与 DSH 插件共享。画布、时间线和历史记录保存在同一目录。工作区文件菜单只访问本地文件目录。</p>
    <footer><button className="ds-main" onClick={dismiss}>完成</button></footer>
  </Dialog>
}
function Library({ info, request, open, active, LibraryPicker, ProjectBackups }) {
  const [backups, setBackups] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const [data, setData] = useState(null)
  const [query, setQuery] = useState('')
  const [form, setForm] = useState(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const alive = useRef(true)
  const order = useRef(0)
  async function refresh() {
    const version = ++order.current
    try {
      const next = await request('list')
      if (version !== order.current || !alive.current) return
      setData(next)
      setError(next.enabled || next.choices ? '' : next.reason)
    } catch (e) { if (alive.current) setError(e.message) }
  }
  useEffect(() => {
    alive.current = true
    refresh()
    const focus = () => { if (!running.current) refresh() }
    window.addEventListener('focus', focus)
    return () => { alive.current = false; window.removeEventListener('focus', focus) }
  }, [])
  async function act(action, id) {
    if (running.current) return
    setBusy(true); setError('')
    running.current = true
    try {
      const scope = await request('list')
      if (!scope.enabled) throw new Error(scope.reason)
      if (action === 'example') {
        const response = await fetch('/studio/example', { method: 'POST', headers: { 'x-drawai-study': id || info.sampleId } })
        const value = await response.json()
        if (!response.ok) throw new Error(value.error)
        id = value.id
        action = 'open'
      }
      const item = await request(action, { id, ticket: scope.ticket, ...(action !== 'open' && { title: name.trim() }) })
      if (action === 'rename') {
        if (active?.id === id) open({ ...active, title: name.trim() }, true)
        setForm(null)
        await refresh()
      } else open(item)
    } catch (e) { setError(e.message) }
    finally { running.current = false; if (alive.current) setBusy(false) }
  }
  function create() {
    setError('')
    let label = '未命名工程'
    for (let i = 2; data.projects.some((row) => row.title === label); i++) label = '未命名工程 ' + i
    setName(label)
    setForm({ action: 'create' })
  }
  const disabled = busy || !data?.enabled || !!data?.readOnly
  const all = data?.projects || []
  const term = query.trim().toLowerCase()
  const studyFor = new Map((info.studies || []).map((s) => [s.id, s]))
  const matching = (info.studies || []).filter((s) => !info.readOnly &&
    !all.some((item) => item.id === s.id) && s.title.toLowerCase().includes(term))
  const offerStudy = matching.some((s) => s.key === 'radio')
  const extraStudies = matching.filter((s) => s.key !== 'radio')
  const list = all.filter((v) => v.title.toLowerCase().includes(term))
  const when = (v) => v && !isNaN(Date.parse(v)) ? new Intl.DateTimeFormat('zh-CN',
    { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(v)) : '尚未打开'
  return <section className="ds-library">
    <div className="ds-shelf">
      <div className="ds-heading">
        <h1>我的工程</h1>
        <div className="ds-actions">
          <label className="ds-search"><Icon name="search" size={16}/><input type="search" value={query}
            aria-label="搜索工程" placeholder="搜索工程" onChange={(e) => setQuery(e.target.value)}/></label>
          <button className="ds-main" disabled={disabled} onClick={create}><Icon name="plus"/>新建工程</button>
        </div>
      </div>
      <div className="ds-count"><span>最近打开 <b>{list.length}</b></span>
        <div className="ds-actions">
          {data?.enabled && !data.readOnly && <button disabled={disabled} onClick={() => setBackups(true)}>工程备份</button>}
          {offerStudy && !!all.length && <button disabled={disabled} onClick={() => act('example')}>添加示例《拾音》</button>}
          <button disabled={busy} onClick={refresh} aria-label="刷新工程列表" title="刷新工程列表"><Icon name="refresh" size={16}/></button>
        </div></div>
      {data?.choices && <LibraryPicker sessionId={info.sessionId} catalog={data} onChange={(next) => {
        ++order.current
        setData(next)
        setError(next.enabled || next.choices ? '' : next.reason)
      }}/>}
      {error && !form && <p role="alert">{error}</p>}
      {!data && !error && <p>正在读取工程库…</p>}
      {data?.enabled && !all.length && offerStudy && <div className="ds-first ds-study">
        <div><span className="ds-eyebrow">示例工程　 /　12 秒　·　24 fps</span>
          <h2>拾音 · 便携收音机</h2>
          <p>在剪辑工作台试着调整主光方位，或让旋钮与调频声同时停下。</p>
          <button disabled={disabled} onClick={() => act('example')}>添加并打开《拾音》 <Icon name="arrow"/></button>
        </div>
        <img className="ds-poster" src="/studio/radio.png" alt="拾音原片画面"/>
      </div>}
      {data?.enabled && !all.length && !offerStudy && !term && <div className="ds-first">
        <div><h2>开始第一份作品</h2>
          <p>在画布上组织想法和素材，进入剪辑工作台，把它们做成一段视频。</p>
          <button disabled={disabled} onClick={create}>创建空白画布 <Icon name="arrow" /></button>
        </div><Poster/>
      </div>}
      {!!term && !list.length && !matching.length && <p>没有找到匹配的工程。</p>}
      <div className="ds-grid">{list.map((item) => <article key={item.id} className={active?.id === item.id ? 'ds-current' : ''}>
        <button className="ds-card" aria-label={'打开 ' + item.title} disabled={busy || item.offline}
          onClick={() => act('open', item.id)}>
          {studyFor.has(item.id) ? <img className="ds-poster" src={'/studio/' + studyFor.get(item.id).key + '.png'} alt="示例原片"/> :
            <Poster seed={Array.from(item.id).reduce((acc, v) => acc + v.charCodeAt(0), 0)} />}
          <span><strong>{item.title}</strong><small>{item.offline ? '工程离线' :
            (active?.id === item.id ? '正在编辑  ·  ' : '') + when(item.lastOpened)}</small></span>
        </button>
        <button className="ds-rename" aria-label={'重命名 ' + item.title} title="重命名" disabled={disabled || item.offline}
          onClick={() => { setError(''); setName(item.title); setForm({ action: 'rename', id: item.id }) }}><Icon name="pen" size={16}/></button>
      </article>)}</div>
      {data?.enabled && !!extraStudies.length && <section className="ds-collection" aria-label="可编辑的示例">
        <div className="ds-collection-head">
          <h2>试试这些镜头</h2>
          <span>首次打开加入工程库，所有工作区共用</span>
        </div>
        <div className="ds-studies">{extraStudies.map((s) => <button key={s.id}
          className="ds-example" aria-label={'添加并打开《' + s.name + '》'} disabled={disabled} onClick={() => act('example', s.id)}>
          <img alt={s.name + '原片画面'} src={'/studio/' + s.key + '.png'}/>
          <span className="ds-cap">{s.seconds} 秒</span>
          <span className="ds-caption"><strong>{s.title}<Icon name="arrow" size={17}/></strong><small>{s.detail}</small></span>
        </button>)}</div>
      </section>}
      {backups && <Dialog title="工程备份" dismiss={(e) => {
        if (backupBusy) { e.preventDefault(); return }
        setBackups(false)
        refresh()
      }}>
        <ProjectBackups sessionId={info.sessionId} current={active} onBusy={setBackupBusy}
          onRestored={(result) => { setBackups(false); open(result) }}/>
      </Dialog>}
      {form && <Dialog title={form.action === 'create' ? '新建工程' : '重命名工程'} dismiss={() => { if (!busy) setForm(null) }}>
        <form onSubmit={(e) => { e.preventDefault(); act(form.action, form.id) }}>
          <label>工程名称<input aria-label="工程名称" value={name} maxLength={100} autoFocus
            onChange={(e) => setName(e.target.value)} /></label>
          {error && <p role="alert">{error}</p>}
          <footer><button type="button" disabled={busy} onClick={() => setForm(null)}>取消</button>
            <button className="ds-main" disabled={disabled || !name.trim()}>{form.action === 'create' ? '创建并打开' : '保存名称'}</button></footer>
        </form>
      </Dialog>}
    </div>
  </section>
}

function start(plugin, info) {
  const disposers = []
  const bridge = {
    connect(open) { bridge.open = open; return () => { bridge.open = null } },
    active(project) { bridge.onActive?.(project) },
  }
  const { CanvasBody, projectRequest, AgentConnections, LibraryPicker, ProjectBackups } = plugin.createCanvasEditor({
    remote: {}, get() {},
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
    interval(fn, ms) { const id = setInterval(fn, ms); return () => clearInterval(id) },
    timeout(fn, ms) { const id = setTimeout(fn, ms); return () => clearTimeout(id) },
  }, bridge)
  const request = (action, fields) => projectRequest(info.sessionId, action, fields)
  function App() {
    const [active, setActive] = useState(null)
    const [home, setHome] = useState(true)
    const [connections, connect] = useState(false)
    const [settings, setSettings] = useState(false)
    const [error, setError] = useState('')
    const lastProject = useRef(null)
    const key = 'drawai:open:' + info.sessionId
    function open(project, keep = false) {
      if (!bridge.open?.(project)) throw new Error('编辑器尚未就绪')
      setError('')
      if (!keep) setHome(false)
    }
    bridge.onActive = (project) => {
      if (!project && lastProject.current) setHome(true)
      if (project?.id) sessionStorage.setItem(key, project.id)
      else if (lastProject.current) sessionStorage.removeItem(key)
      lastProject.current = project
      setActive(project)
    }
    useEffect(() => {
      const id = sessionStorage.getItem(key) || info.projectId
      if (!id) return
      request('list').then(({ ticket }) => request('open', { id, ticket })).then((item) => open(item))
        .catch((e) => { sessionStorage.removeItem(key); setError(e.message) })
    }, [])
    useEffect(() => {
      document.title = !home && active?.title ? active.title + ' · DrawAI' : 'DrawAI'
    }, [home, active?.title])
    return <>
      <header className="ds-bar">
        <button className="ds-name" aria-label="DrawAI 主页" onClick={() => setHome(true)}>
          <img alt="" width="27" height="27" src="/studio/icon.svg"/>DrawAI
        </button>
        <button className="ds-tab" aria-pressed={home} onClick={() => setHome(true)}><Icon name="folder" size={16}/>工程库</button>
        {active && <button className="ds-tab" aria-pressed={!home} onClick={() => setHome(false)}>
          <Icon name="pen" size={15}/><span>{active.title || '编辑器'}</span></button>}
        <div className="ds-end"/>
        {!info.readOnly && !home && active?.id && <button className="ds-tab" onClick={() => connect(true)}>连接 Agent</button>}
        {info.readOnly && <small>只读</small>}
        <button title="本机设置" aria-label="本机设置" onClick={() => setSettings(true)}><Icon name="controls"/></button>
        <button title="全屏" aria-label="全屏" onClick={() => {
          const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
          change.catch((e) => setError(e.message))
        }}><Icon name="full" size={16}/></button>
      </header>
      {error && <div className="ds-warning" role="alert">{error}<button onClick={() => setError('')}>关闭</button></div>}
      <div className="ds-editor" hidden={home} inert={home || undefined}>
        <CanvasBody sessionId={info.sessionId}/>
      </div>
      {home && <Library LibraryPicker={LibraryPicker} ProjectBackups={ProjectBackups} info={info} request={request} open={open} active={active}/>}
      {connections && active?.id && <Dialog title="连接 Agent" dismiss={() => connect(false)}>
        <AgentConnections key={active.id} sessionId={info.sessionId} project={active}/>
      </Dialog>}
      {settings && <Controls info={info} dismiss={() => setSettings(false)}/>}
    </>
  }
  const root = createRoot(mount)
  root.render(<App/>)
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
      root.unmount()
      for (const dispose of disposers.reverse()) dispose()
    }
  })
}

async function launch() {
  const fragment = location.hash.slice(1)
  history.replaceState(null, '', location.pathname)
  const response = await fetch('/studio/session', { method: 'POST', headers: { 'x-drawai-launch': fragment } })
  const info = await response.json()
  if (!response.ok) throw Error(info.error)
  const heartbeat = () => fetch('/studio/heartbeat', { method: 'POST' }).catch(() => {})
  setInterval(heartbeat, 20000)
  window.addEventListener('focus', heartbeat)
  await new Promise((resolve, reject) => {
    window.__ModuleLoader__ = { load({ factory }) {
      try {
        const plugin = factory((name) => {
          if (name === 'react') return React
          throw Error('缺少界面模块 ' + name)
        })
        start(plugin, info)
        resolve()
      } catch (error) { reject(error) }
      finally { delete window.__ModuleLoader__ }
    } }
    const script = document.createElement('script')
    script.src = '/studio/editor.js'
    script.onerror = () => reject(Error('未能加载画布编辑器，请重新启动 DrawAI'))
    document.head.appendChild(script)
  })
}
launch().catch((e) => { mount.firstElementChild.textContent = e.message })
