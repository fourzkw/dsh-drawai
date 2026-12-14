// Inlined in the desktop client factory. Project selection and association live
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
  const { sessionId, current, path, onOpen, onClose, onLocal, onRefresh, onUnlink, beforeTransfer } = props
  const [catalog, setCatalog] = React.useState(null)
  const [query, setQuery] = React.useState('')
  const [linked, setLinked] = React.useState(false)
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
      if (props.initial === 'fork' && data.enabled) inspect(data.ticket)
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
  const open = (item) => perform('正在连接工程…', async () => {
    const result = await projectRequest(sessionId, 'open', { ...scope, id: item.id })
    if (mounted.current) onOpen(result)
  })
  const inspect = (ticket) => perform('正在核对画布、素材和时间线…', async () => {
    await beforeTransfer()
    const info = await projectRequest(sessionId, 'inventory', { ticket, path })
    if (!mounted.current) return
    const name = current?.title || tabLabelOf(path).replace(/\.drawai$/i, '')
    const fork = info.managed || info.registered || props.initial === 'fork'
    change({ action: fork ? 'fork' : 'import', info }, name + (fork ? ' 副本' : ''))
  })
  function submit() {
    if (!form) return
    perform(form.info ? '正在复制并校验文件…' : '正在保存…', async () => {
      if (form.info || action === 'unlink') await beforeTransfer(form.item?.id)
      const result = await projectRequest(sessionId, action, {
        ...scope, title, ...(form.item && { id: form.item.id }), ...(form.info && { path, version: form.info.version }),
      })
      if (!mounted.current) return
      if (action === 'unlink') {
        if (onUnlink(result.id)) return
        await refresh()
      } else if (action === 'rename') await refresh()
      else onOpen(result)
    })
  }

  function renderForm() {
    const info = form.info
    const naming = action !== 'unlink'
    const disabled = (naming && !title.trim()) || (info && (info.missing.length > 0 || info.available < info.bytes))
    const label = { rename: '更改工程名', create: '新建全局工程', unlink: '解除工作区关联', fork: '创建独立副本', import: '迁入工程库' }[action]
    return h('div', { className: 'dai-project-body' },
      h('strong', null, label),
      naming && h('input', { ref: input, className: 'drawai-panel-input', placeholder: '工程名称', value: title, maxLength: 100,
        'aria-label': '工程名称', onChange: (event) => setTitle(event.target.value),
        onKeyDown: (event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !disabled) submit() } }),
      action === 'create' && note('画布、素材和剪辑时间线保存在本机工程库，可在其他工作区打开。'),
      action === 'unlink' && note('将撤销本工作区对「' + form.item.title + '」的访问。原件与其他工作区的关联均会保留。'),
      action === 'rename' && note('已关联的工作区会同步看到新名称。工程 ID 和素材路径不变。'),
      info && h('div', { className: 'dai-project-stats' },
        h('div', null, info.pages + ' 页 · ' + info.shots + ' 个镜头源 · ' + info.files + ' 个文件'),
        h('div', null, '约需 ' + size(info.bytes) + '，可用 ' + size(info.available)),
        info.missing.length > 0 && h('div', { role: 'alert' }, '缺少 ' + info.missing.length + ' 个素材，请先找回 ' + info.missing.slice(0, 3).join('、')),
        info.bytes > info.available && h('div', { role: 'alert' }, '工程库空间不足')),
      info && note(action === 'fork' ? '复制当前已保存的画布、时间线、素材与源码，生成新 ID。后续修改互不影响。'
        : '保留工程 ID。确认后请在工程库续编，工作区原件保留作备份。'),
      info && !info.managed && !info.registered && row(button(action === 'fork' ? '改为迁入原件' : '改为独立副本', () =>
        change({ ...form, action: action === 'fork' ? 'import' : 'fork' }, title))),
      info && info.registered && !info.managed && row(button('打开已登记的原件', () => open(info))),
      row(button('返回', () => change(null)), button(action === 'create' ? '创建并打开' : action === 'rename' ? '保存名称' : label, submit, { primary: true, disabled })),
      action === 'create' && button('仅在工作区新建画布…', onLocal))
  }

  function renderCatalog() {
    const items = catalog.projects.filter((item) => (!linked || item.linked) &&
      item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    return h('div', { className: 'dai-project-body' },
      row(button('新建工程', () => startCreate(catalog.projects), { primary: true, disabled: catalog.readOnly }),
        path && /\.drawai$/i.test(path) && button(current ? '复制当前工程' : '迁入当前画布', () => inspect(catalog.ticket), { disabled: catalog.readOnly }),
        button('刷新', () => perform('正在刷新…', refresh))),
      h('input', { type: 'search', ref: input, className: 'drawai-panel-input', placeholder: '搜索工程名称', value: query,
        'aria-label': '搜索工程', onChange: (event) => setQuery(event.target.value) }),
      row(h('strong', null, '最近打开 · ' + items.length),
        h('label', null, h('input', { type: 'checkbox', checked: linked, onChange: (event) => setLinked(event.target.checked) }), '仅已关联')),
      h('div', { className: 'dai-project-list' }, items.length ? items.map((item) => {
        const active = current?.id === item.id
        const badge = [active ? '当前' : '', item.offline ? '离线' : item.linked ? '已关联' : '', item.kind === 'fork' ? '独立副本' : '原件'].filter(Boolean).join(' · ')
        return h('article', { className: 'dai-project-item', key: item.id, 'aria-current': active || undefined },
          h('div', { className: 'dai-project-item-top' },
            h('strong', { title: item.title }, item.title),
            h('span', { className: 'dai-project-note' }, item.lastOpened?.slice(0, 10))),
          note(badge),
          row(button(item.offline ? '重新连接' : catalog.readOnly ? '只读查看' : item.linked ? '打开' : '关联并打开', () => open(item),
            { name: '打开工程 ' + item.title, hint: '仅为当前会话授权本工程' }),
          !item.offline && !catalog.readOnly && button('改名', () => change({ action: 'rename', item }, item.title), { name: '重命名 ' + item.title }),
          item.linked && !catalog.readOnly && button('解除关联', () => change({ action: 'unlink', item }), { name: '解除关联 ' + item.title })))
      }) : note(query || linked ? '没有符合条件的工程。' : '新建工程，或打开已有画布将它迁入工程库。')),
      note(catalog.readOnly ? '当前会话只能查看。' : '关联后本会话可编辑所选工程。导入的素材也会对其他获准访问该工程的工作区可见。'))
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
