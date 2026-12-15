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

// Both entry points show the same user-directed permission screen.
function AgentConnections({ sessionId, project, onBack }) {
  const h = React.createElement
  const [data, setData] = React.useState(null)
  const [clipId, setClip] = React.useState('')
  const [hours, setHours] = React.useState(8)
  const [level, setLevel] = React.useState('view')
  const [allowExport, setExport] = React.useState(false)
  const [timing, setTiming] = React.useState(false)
  const [label, setLabel] = React.useState('Codex')
  const [selected, select] = React.useState('')
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const input = React.useRef(null)
  const working = React.useRef(false)
  async function send(verb, fields = {}) {
    if (working.current) return
    working.current = true
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      const info = await projectRequest(sessionId, 'list')
      if (!info.enabled || info.readOnly) throw Error(info.reason || '需要可编辑的本机工程')
      const result = await projectRequest(sessionId, 'connections', {
        ticket: info.ticket, path: project.path, id: project.id, verb, ...fields,
      })
      setData(result)
      select(result.created || '')
      if (result.created) setTiming(false)
    } catch (e) { setError(e.message) }
    finally { working.current = false; setBusy(false) }
  }
  React.useEffect(() => { send('list') }, [])
  async function copy() {
    input.current?.select()
    try {
      await navigator.clipboard.writeText(input.current.value)
      setCopied(true)
    } catch { setError('配置已选中，可以按 Ctrl+C 复制') }
  }
  const grant = data?.connections.find((v) => v.id === selected)
  const button = (name, onClick, primary = false) => h('button', { type: 'button', onClick, disabled: busy,
    className: 'drawai-btn' + (primary ? ' dai-project-primary' : '') }, name)
  const choices = (title, value, items, onChange) => h('label', null, title,
    h('select', { 'aria-label': title, value, disabled: busy, onChange: (e) => onChange(e.target.value) },
      items.map(([id, name]) => h('option', { value: id, key: id }, name))))
  const capability = (v) => [v.clipId || '整条时间线', v.edit ? '可直接编辑' : v.propose ? '只提交候选' : '只读', v.allowExport ? '可导出' : '',
    v.allowTiming ? '可编辑字幕与已有声音' : '',
    new Date(v.expires).toLocaleString('zh-CN', { hour12: false }) + ' 到期'].filter(Boolean).join(' · ')
  return h('section', { className: 'dai-connections', 'aria-label': 'Agent 授权' },
    h('div', null, onBack && button('返回', onBack), ' ', h('strong', null, project.title + ' · Agent 连接')),
    error && h('p', { role: 'alert' }, error),
    !data && busy && '正在读取授权…',
    !data && !busy && button('重新读取', () => send('list')),
    data && !grant && h('div', { className: 'dai-connect-fields' },
      h('label', null, '连接名称', h('input', { 'aria-label': '连接名称', maxLength: 40, value: label,
        onChange: (e) => setLabel(e.target.value) })),
      choices('有效期', hours, [[1, '1 小时'], [8, '8 小时'], [24, '1 天'], [168, '7 天'], [720, '30 天']], (v) => setHours(Number(v))),
      choices('访问范围', clipId, [['', '整条时间线'], ...data.clips.map((v) => [v.id, v.name + ' · ' + v.id])],
        (v) => { setClip(v); if (v) { setExport(false); setTiming(false) } }),
      choices('编辑权限', level, [['view', '只读和取帧'], ['propose', '只提交候选'], ['edit', '可直接修改']],
        (v) => { setLevel(v); if (v !== 'edit') setTiming(false) }),
      !clipId && level === 'edit' && h('label', { className: 'dai-allow-export' },
        h('input', { type: 'checkbox', checked: timing, 'aria-label': '字幕与声音授权',
          onChange: (e) => setTiming(e.target.checked) }), '允许增删改字幕、调整已有声音'),
      !clipId && h('label', { className: 'dai-allow-export' },
        h('input', { type: 'checkbox', checked: allowExport, onChange: (e) => setExport(e.target.checked) }), '允许原生导出 MP4'),
      h('p', null, clipId ? '只提供此片段的数据和对应时段的合成画面。画面可能包含同时显示的其他图层。' :
        '可读取当前工程的时间线和合成画面。其他工程与模型密钥不在授权范围。'),
      button('生成连接配置', () => send('create', { clipId, hours, propose: level === 'propose', edit: level === 'edit', allowExport,
        allowTiming: !clipId && level === 'edit' && timing, label }), true)),
    grant && h('div', { className: 'dai-connect-config' },
      h('strong', null, grant.label), h('p', null, capability(grant)),
      h('p', null, '将下方内容加入本机 Codex 的 config.toml 后重新加载。其他 MCP 客户端可使用同一命令和参数。请勿公开配置。'),
      h('textarea', { 'aria-label': 'Codex MCP 配置', ref: input, readOnly: true, value: grant.config, rows: 8 }),
      h('div', null, button(copied ? '已复制' : '复制配置', copy, true), ' ', button('返回连接列表', () => { select(''); setCopied(false) }))),
    data && !grant && h('strong', null, '有效连接 · ' + data.connections.length),
    data && !grant && data.connections.map((v) => h('div', { className: 'dai-connect-item', key: v.id },
      h('strong', null, v.label), h('p', null, capability(v)),
      button('查看配置', () => select(v.id)), ' ', button('撤回授权', () => send('revoke', { connection: v.id })))))
}

// Shared by the standalone home, the DSH creator page and the project menu.
// Never preselect a library or let a stale list silently change a selection.
function LibraryPicker({ sessionId, catalog, onChange }) {
  const h = React.createElement
  const [selected, select] = React.useState(null)
  const [busy, pending] = React.useState(false)
  const [error, warn] = React.useState('')
  const token = catalog.selection
  const name = 'library-' + token
  const checked = selected?.token === token ? selected.index : null
  async function submit(refresh) {
    if (busy || (!refresh && checked === null)) return
    pending(true)
    warn('')
    try {
      const result = refresh ? await projectRequest(sessionId, 'list') :
        await projectRequest(sessionId, 'choose-library', { selection: token, index: checked })
      select(null)
      onChange(result)
    } catch (e) {
      warn(e.message)
      select(null)
    } finally { pending(false) }
  }
  return h('section', { className: 'dai-library-picker', 'aria-label': '选择主工程库', 'aria-busy': busy },
    h('strong', null, '选择主工程库'),
    h('p', null, '检测到多个工程库。独立版和 DSH 的所有工作区将共用所选目录。其他目录原样保留，工程不会自动合并。'),
    h('div', { role: 'radiogroup', 'aria-label': '已有工程库' },
      catalog.choices.map((item, index) => h('label', { key: item.directory },
        h('input', { type: 'radio', name, checked: checked === index, disabled: busy || item.blocked,
          onChange: () => { select({ token, index }); warn('') } }),
        h('span', null, h('b', null, item.origins.join(' / '), ' · ', item.count, ' 项'),
          h('span', { dir: 'auto' }, item.directory),
          item.blocked && h('small', null, '请从工程库以外的工作区操作'))))),
    error && h('p', { role: 'alert' }, error),
    h('div', { className: 'dai-project-row' },
      h('button', { type: 'button', disabled: busy, onClick: () => submit(true), className: 'drawai-btn' }, '重新检查'),
      h('button', { type: 'button', disabled: busy || checked === null, className: 'drawai-btn dai-project-primary ds-main',
        onClick: () => submit(false) }, '使用所选工程库')))
}

// Shared by the DSH project center and the standalone library. This screen
// only asks for saved revisions, so it never discards an unsaved editor.
function ProjectBackups({ sessionId, current, onBack, onBusy, onRestored }) {
  const h = React.createElement
  const [state, setState] = React.useState(null)
  const [pick, select] = React.useState(current?.id || '')
  const [dialog, show] = React.useState(null)
  const [error, fail] = React.useState('')
  const [notice, notify] = React.useState('')
  const [busy, working] = React.useState('')
  const [count, more] = React.useState(8)
  const locked = React.useRef(false)
  const pane = React.useRef(null)
  const alive = React.useRef(true)
  const size = (v) => v >= 1024 ** 3 ? (v / 1024 ** 3).toFixed(2) + ' GiB'
    : v >= 1024 ** 2 ? (v / 1024 ** 2).toFixed(1) + ' MiB' : Math.ceil(v / 1024) + ' KiB'
  const request = async (action, args) => {
    const data = await projectRequest(sessionId, 'list')
    if (!data.enabled || data.readOnly) throw Error(data.reason || '请在可编辑会话中使用工程备份')
    const value = await projectRequest(sessionId, action, { ...args, ticket: data.ticket })
    return { ...value, availableProjects: data.projects.filter((v) => !v.offline) }
  }
  async function run(message, fn) {
    if (locked.current) return
    locked.current = true
    fail(''); notify(''); working(message); onBusy?.(true)
    try { await fn() } catch (err) { if (alive.current) fail(err.message) }
    finally {
      locked.current = false
      if (alive.current) { working(''); onBusy?.(false) }
    }
  }
  React.useEffect(() => { if (pane.current) pane.current.scrollTop = 0 }, [busy, dialog])
  const refresh = async () => {
    const result = await request('backups')
    if (!alive.current) return
    setState(result)
    select((old) => result.availableProjects.some((item) => item.id === old) ? old : result.availableProjects[0]?.id || '')
    show(null)
  }
  React.useEffect(() => {
    alive.current = true
    run('正在查找备份…', refresh)
    return () => { alive.current = false }
  }, [sessionId])
  const button = (text, onClick, primary, disabled, label) => h('button', { type: 'button',
    className: 'drawai-btn' + (primary ? ' dai-project-primary ds-main' : ''), disabled: !!busy || !!disabled,
    onClick, 'aria-label': label }, text)
  const row = (...items) => h('div', { className: 'dai-brow' }, ...items)
  const note = (message) => h('p', null, message)
  const summary = (v) => v.pages + ' 页 · ' + v.shots + ' 个镜头源 · ' + v.files + ' 个文件 · ' + size(v.bytes)
  const plan = () => run('正在核对已保存的画布、素材和时间线…', async () => {
    const data = await request('backup-plan', { id: pick })
    if (alive.current) show({ create: true, data })
  })
  const check = (item) => run('正在逐个文件校验…', async () => {
    const result = await request('backup-check', { name: item.name })
    if (alive.current && result.verified) notify('《' + result.title + '》校验通过，' + result.files + ' 个文件完整。')
  })
  const confirm = () => run(dialog.create ? '正在写入并校验备份…' : '正在校验并恢复工程…', async () => {
    const v = dialog.data
    const result = dialog.create
      ? await request('backup', { id: v.id, version: v.version })
      : await request('backup-restore', { name: v.name })
    if (!alive.current) return
    if (dialog.create) {
      await refresh()
      notify('备份完成，' + result.files + ' 个文件。请完整保留文件夹 ' + result.name)
    } else onRestored(result)
  })
  const copy = () => run('正在复制位置…', async () => {
    if (!navigator.clipboard?.writeText) throw Error('当前窗口不能自动复制，请选择下方路径手动复制。')
    await navigator.clipboard.writeText(state.directory)
    notify('已复制备份目录路径。')
  })
  const v = dialog?.data
  const list = state?.backups || []
  return h('div', { className: 'dai-backups', ref: pane, 'aria-busy': !!busy },
    onBack && row(button('返回', onBack), h('strong', null, '工程备份')),
    (busy || notice) && h('div', { role: 'status' }, busy || notice),
    error && h('div', { role: 'alert' }, error),
    !state && error && button('重试', () => run('正在刷新…', refresh)),
    v ? h('div', { className: 'dai-bcard' },
      h('strong', null, (dialog.create ? '备份' : '恢复') + '《' + v.title + '》'),
      note(summary(v)),
      dialog.create ? h(React.Fragment, null,
        note('将保存画布、媒体、时间线和创作文件。当前备份位置可用 ' + size(v.available) + '。'),
        note('请先保存修改。历史、候选、任务、授权、外部依赖与已导出成片不随行。'),
        v.missing.length > 0 && h('div', { role: 'alert' }, '请先找回缺失的素材 ' + v.missing.slice(0, 3).join('、')),
        v.bytes > v.available && h('div', { role: 'alert' }, '备份目录可用空间不足。'))
        : h(React.Fragment, null, note(new Date(v.createdAt).toLocaleString()),
          note('将按原 ID 加入全局库，并核验所有文件。只恢复来源可信的工程，库中已有相同 ID 时会停止。')),
      row(button('取消', () => { show(null); fail('') }),
        button(dialog.create ? '确认备份' : '恢复并打开', confirm, true,
          dialog.create && (v.missing.length || v.bytes > v.available))))
      : state && h(React.Fragment, null,
        pick && h('div', { className: 'dai-bcard' },
          h('label', null, '选择要备份的工程', h('select', { 'aria-label': '要备份的工程', value: pick,
            onChange: (e) => select(e.target.value), disabled: !!busy },
            state.availableProjects.map((p) => h('option', { key: p.id, value: p.id }, p.title)))),
          row(button('查看备份范围', plan, true), h('span', null, '仅包含已保存的修改'))),
        row(h('strong', null, '本机备份 · ' + list.length),
          button('刷新', () => run('正在刷新…', refresh), false, false, '刷新备份列表')),
        !list.length && note('还没有备份。换机时可将完整备份文件夹放入下方目录，再点刷新。'),
        list.slice(0, count).map((item) => h('div', { className: 'dai-bcard', key: item.name },
          item.damaged ? note('无法读取此备份，请检查文件夹名和清单。' + item.name) :
            h(React.Fragment, null,
              h('strong', null, item.title),
              note(new Date(item.createdAt).toLocaleString() + ' · ' + size(item.bytes)),
              row(button('校验', () => check(item), false, false, '校验备份 ' + item.title),
                item.registered ? h('span', null, '库中已有原工程') :
                  button('恢复', () => { show({ data: item }); fail(''); notify('') }, false, false, '恢复工程 ' + item.title)),
              h('details', null, h('summary', null, '文件夹名称'), h('code', null, item.name))))),
        count < list.length && button('查看更多', () => more(count + 8))),
    state && h('div', { className: 'dai-bdir' }, row(h('strong', null, '备份目录'), button('复制路径', copy)),
      h('code', null, state.directory), note('换机时复制整个 .drawai-backup 文件夹，请勿改名。')))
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
  const [backupBusy, blockBack] = React.useState(false)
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
        else if (data.workspaceOnly) onLocal()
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
    if (form.action === 'connections') return h(AgentConnections, {
      sessionId, project: { ...current, path }, onBack: () => change(null),
    })
    if (form.action === 'history') return renderHistory()
    if (form.action === 'backups') return h(ProjectBackups, {
      sessionId, current, onBack: () => change(null), onRestored: onOpen, onBusy: blockBack,
    })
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
        !catalog.readOnly && button('工程备份', () => change({ action: 'backups' })),
        current && path && !catalog.readOnly && button('连接 Agent', () => change({ action: 'connections' })),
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
      if (event.key === 'Escape') {
        event.stopPropagation()
        if (!busy && !backupBusy) form ? change(null) : onClose()
      }
    } },
    h('div', { className: 'dai-project-heading' },
      h('strong', null, '工程中心'), button('关闭', onClose, { name: '关闭工程中心', disabled: backupBusy })),
    !catalog ? (!error && note('正在读取本机工程库…')) :
      catalog.choices ? h('div', { className: 'dai-project-body' }, h(LibraryPicker, {
        sessionId, catalog, onChange(data) { setCatalog(data); onRefresh?.(data.projects); change(null) },
      })) :
      !catalog.enabled ? h('div', { className: 'dai-project-body' }, note(catalog.reason), button('新建工作区画布…', onLocal))
        : form ? renderForm() : renderCatalog(),
    busy && h('div', { role: 'status' }, busy),
    error && h('div', { role: 'alert' }, error, ' ', button('刷新工程库', () => perform('正在刷新…', refresh))))
}
