// Inlined in the desktop client factory. User-directed project selection lives
// here, separate from the model tools and the workspace file picker.
async function projectRequest(sessionId, action, args = {}) {
  const response = await fetch(SAVE_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [SAVE_HEADER]: '1' },
    body: JSON.stringify({ sessionId, action: 'project-' + action, ...args }),
  })
  const payload = await response.json()
  if (!payload?.ok) throw new Error(payload?.error || '工程操作未完成')
  return payload
}

function ProjectCenter(props) {
  const h = React.createElement
  const { sessionId, current, path, onOpen, onClose, onLocal, onRefresh, beforeTransfer } = props
  const [catalog, setCatalog] = React.useState(null)
  const [query, setQuery] = React.useState('')
  const [form, setForm] = React.useState(null)
  const [title, setTitle] = React.useState('')
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const running = React.useRef(false)
  const mounted = React.useRef(true)
  const input = React.useRef(null)
  const scope = { ticket: catalog?.ticket }
  const action = form?.action
  const size = (v) => v > 1024 ** 3 ? (v / 1024 ** 3).toFixed(2) + ' GiB'
    : v > 1024 ** 2 ? (v / 1024 ** 2).toFixed(1) + ' MiB' : Math.ceil(v / 1024) + ' KiB'
  const note = (text) => h('p', { className: 'dai-project-note' }, text)
  const button = (label, onClick, options = {}) => h('button', {
    type: 'button', className: 'drawai-btn' + (options.primary ? ' dai-project-primary' : ''),
    disabled: !!busy || options.disabled, onClick, title: options.hint, 'aria-label': options.name,
  }, label)
  const row = (...children) => h('div', { className: 'dai-project-row' }, ...children)
  const change = (next, initialTitle = '') => {
    setError('')
    setTitle(initialTitle)
    setForm(next)
  }

  async function perform(label, operation) {
    if (running.current) return
    running.current = true
    setBusy(label)
    setError('')
    try { await operation() }
    catch (cause) { if (mounted.current) setError(cause?.message || String(cause)) }
    finally {
      running.current = false
      if (mounted.current) setBusy('')
    }
  }
  function startCreate(items) {
    let name = '未命名工程'
    for (let n = 2; items.some((item) => item.title === name); n++) name = '未命名工程 ' + n
    change({ action: 'create' }, name)
  }
  React.useEffect(() => {
    mounted.current = true
    let active = true
    projectRequest(sessionId, 'list').then((data) => {
      if (!active) return
      setCatalog(data)
      if (props.initial === 'create') {
        if (data.enabled) startCreate(data.projects)
        else onLocal()
      }
    }).catch((cause) => { if (active) setError(cause.message) })
    return () => { active = false; mounted.current = false }
  }, [sessionId])
  React.useEffect(() => { input.current?.focus(); input.current?.select() }, [action, catalog?.enabled])

  async function refresh() {
    const data = await projectRequest(sessionId, 'list')
    if (!mounted.current) return
    setCatalog(data)
    onRefresh?.(data.projects)
    change(null)
  }
  async function openRegistered(id) {
    const result = await projectRequest(sessionId, 'open', { ...scope, id })
    if (mounted.current) onOpen(result)
  }
  const open = (item) => perform('正在打开工程…', () => openRegistered(item.id))
  const inspect = (ticket) => perform('正在核对画布、素材和时间线…', async () => {
    await beforeTransfer()
    const info = await projectRequest(sessionId, 'inventory', { ticket, path })
    if (!mounted.current) return
    if (info.registered) return openRegistered(info.id)
    const name = tabLabelOf(path).replace(/\.drawai$/i, '')
    change({ action: 'import', info }, name)
  })
  function submit() {
    if (!form) return
    perform(form.info ? '正在复制并校验文件…' : '正在保存…', async () => {
      if (form.info) await beforeTransfer()
      const result = await projectRequest(sessionId, action, {
        ...scope, title, ...(form.item && { id: form.item.id }), ...(form.info && { path, version: form.info.version }),
      })
      if (!mounted.current) return
      if (action === 'rename') await refresh()
      else onOpen(result)
    })
  }

  const history = () => perform('正在读取版本…', async () => {
    const result = await projectRequest(sessionId, 'history', { ...scope, path, id: current.id })
    if (mounted.current) change({ action: 'history', result })
  })
  function renderHistory() {
    const { items, revisions } = form.result
    function restore(item) {
      if (form.selected !== item.key) return change({ ...form, selected: item.key })
      perform('正在校验并恢复…', async () => {
        await beforeTransfer()
        const result = await projectRequest(sessionId, 'restore', { ...scope, path, id: current.id,
          kind: item.kind, key: item.key, baseRevision: revisions[item.kind] })
        if (mounted.current) props.onRestore(item.kind, result.revision)
      })
    }
    return h('div', { className: 'dai-project-body' },
      row(button('返回', () => change(null)), h('strong', null, '版本历史'), button('刷新', history)),
      note('按保存时间保留近期版本，画布和时间线可分别恢复。素材文件和场景源码不会被改写。'),
      h('div', { className: 'dai-project-list' }, items.length ? items.map((item) => {
        const label = item.kind === 'canvas' ? '画布' : '时间线'
        const selected = form.selected === item.key
        const active = revisions[item.kind] === item.revision
        return h('article', { key: item.key, className: 'dai-project-item' },
          h('strong', null, label + ' · ' + new Date(item.at).toLocaleString('zh-CN', { hour12: false })),
          note(item.damaged ? '记录损坏，无法恢复' : item.summary + ' · ' + String(item.revision).slice(0, 8)),
          !item.damaged && (active ? note('与当前版本一致') : !catalog.readOnly &&
            row(button(selected ? '确认恢复' : '恢复' + label, () => restore(item),
              { name: selected ? '确认恢复' + label : '恢复' + label, primary: selected }),
              selected && button('取消', () => change({ ...form, selected: null })))),
          selected && note('这会更新所有工作区的' + label + '，恢复前的版本也会保留。'))
      }) : note('还没有早期版本。首次修改保存后会出现记录。')))
  }

  function renderForm() {
    if (form.action === 'history') return renderHistory()
    const info = form.info
    const disabled = !title.trim() || (info && (info.missing.length > 0 || info.available < info.bytes))
    const label = { rename: '更改工程名', create: '新建全局工程', import: '迁入工程库' }[action]
    return h('div', { className: 'dai-project-body' },
      h('strong', null, label),
      h('input', { ref: input, className: 'drawai-panel-input', placeholder: '工程名称', value: title, maxLength: 100,
        'aria-label': '工程名称', onChange: (event) => setTitle(event.target.value),
        onKeyDown: (event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !disabled) submit() } }),
      action === 'create' && note('画布、素材和剪辑时间线保存在本机工程库，可在其他工作区打开。'),
      action === 'rename' && note('所有工作区会同步看到新名称，时间线和素材路径保持不变。'),
      info && h('div', { className: 'dai-project-stats' },
        h('div', null, info.pages + ' 页 · ' + info.shots + ' 个镜头源 · ' + info.files + ' 个文件'),
        h('div', null, '约需 ' + size(info.bytes) + '，可用 ' + size(info.available)),
        info.missing.length > 0 && h('div', { role: 'alert' }, '缺少 ' + info.missing.length + ' 个素材，请先找回 ' + info.missing.slice(0, 3).join('、')),
        info.bytes > info.available && h('div', { role: 'alert' }, '工程库空间不足')),
      info && note('保留原工程 ID。迁入后在工程库统一编辑，工作区原文件保留作备份。'),
      row(button('返回', () => change(null)), button(action === 'create' ? '创建并打开' : action === 'rename' ? '保存名称' : label, submit, { primary: true, disabled })))
  }

  function renderCatalog() {
    const items = catalog.projects.filter((item) =>
      item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    return h('div', { className: 'dai-project-body' },
      row(button('新建工程', () => startCreate(catalog.projects), { primary: true, disabled: catalog.readOnly }),
        !current && path && /\.drawai$/i.test(path) && button('迁入当前画布', () => inspect(catalog.ticket), { disabled: catalog.readOnly }),
        current && path && button('版本历史', history),
        button('刷新', () => perform('正在刷新…', refresh))),
      h('input', { type: 'search', ref: input, className: 'drawai-panel-input', placeholder: '搜索工程名称', value: query,
        'aria-label': '搜索工程', onChange: (event) => setQuery(event.target.value) }),
      h('strong', null, '全部工程 · ' + items.length),
      h('div', { className: 'dai-project-list' }, items.length ? items.map((item) => {
        const active = current?.id === item.id
        const badge = item.offline ? '离线' : active ? '正在编辑' : ''
        return h('article', { className: 'dai-project-item', key: item.id, 'aria-current': active || undefined },
          h('div', { className: 'dai-project-item-top' },
            h('strong', { title: item.title }, item.title),
            h('span', { className: 'dai-project-note' }, item.lastOpened?.slice(0, 10))),
          badge && note(badge),
          row(button(item.offline ? '重新连接' : catalog.readOnly ? '只读查看' : '打开', () => open(item),
            { name: '打开工程 ' + item.title }),
          !item.offline && !catalog.readOnly && button('改名', () => change({ action: 'rename', item }, item.title), { name: '重命名 ' + item.title })))
      }) : note(query ? '没有符合条件的工程。' : '新建工程，或打开已有画布将它迁入工程库。')),
      note(catalog.readOnly ? '当前会话只能查看。' : '本机所有工作区共用此工程库，保存后其他窗口也能看到修改。'))
  }

  return h('section', { className: 'drawai-menu drawai-docmenu drawai-special-panel dai-project-center', role: 'dialog',
    'aria-label': '工程中心', 'aria-busy': !!busy,
    onKeyDown(event) {
      if (event.key === 'Escape' && !busy) { event.stopPropagation(); form ? change(null) : onClose() }
    } },
    h('div', { className: 'dai-project-heading' },
      h('strong', null, '工程中心'), button('关闭', onClose, { name: '关闭工程中心' })),
    !catalog ? (!error && note('正在读取本机工程库…')) :
      !catalog.enabled ? h('div', { className: 'dai-project-body' }, note(catalog.reason), button('新建工作区画布…', onLocal))
        : form ? renderForm() : renderCatalog(),
    busy && h('div', { role: 'status' }, busy),
    error && h('div', { role: 'alert' }, error, ' ', button('刷新工程库', () => perform('正在刷新…', refresh))))
}
