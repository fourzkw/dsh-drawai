// Three-way comparison is local. The server still compares revisions under the
// project write lock when publishing, including after the user has reviewed it.
export function compareCanvasChanges(base, draft, latest, choices = new Map()) {
  const rows = [], errors = new Set()
  const keyOf = (value) => JSON.stringify(value, (key, item) => {
    if (key === '__routePreview' || key === '__routePeers') return undefined
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      return Object.fromEntries(Object.keys(item).sort().map((k) => [k, item[k]]))
    }
    return item
  })
  function select(id, label, before, local, remote, protectedCell = false) {
    const a = keyOf(before), b = keyOf(local), c = keyOf(remote)
    if (b === c) return remote
    const kind = b === a ? 'remote' : c === a && !protectedCell ? 'local' : 'conflict'
    const side = protectedCell ? 'remote' : choices.get(id) || (kind === 'conflict' ? null : kind)
    rows.push({ id, label, kind, side, local, remote, protectedCell })
    return side === 'local' ? local : remote
  }
  const result = { ...latest }
  const cells = new Set()
  const locked = new Set((latest.layers || []).filter((layer) => layer.locked).map((layer) => layer.id))
  function mergeOrder(field, label, before, local, remote, live) {
    const shared = new Set(before.filter((id) => live.has(id)))
    for (const version of [local, remote]) {
      const present = new Set(version)
      for (const id of shared) if (!present.has(id)) shared.delete(id)
    }
    const common = (order) => order.filter((id) => shared.has(id))
    const order = select(field, label, common(before), common(local), common(remote))
    const primary = keyOf(order) === keyOf(common(remote)) ? remote : local
    return Array.from(new Set([...primary, ...remote, ...local, ...live])).filter((id) => live.has(id))
  }
  function collect(field, label) {
    const maps = [base, draft, latest].map((doc) => new Map((doc[field] || []).map((v) => [v.id, v])))
    const live = new Map()
    for (const id of new Set(maps.flatMap((m) => Array.from(m.keys())))) {
      const values = maps.map((m) => m.get(id))
      const protect = field !== 'layers' && values.some((v) => v && locked.has(v.layer))
      const value = select(field + '/' + id, label + ' ' + id, ...values, protect)
      if (!value) continue
      if (field !== 'layers') {
        if (cells.has(id)) errors.add('元素编号重复 ' + id)
        cells.add(id)
      }
      live.set(id, value)
    }
    if (field === 'layers') {
      const order = mergeOrder('layerOrder', '图层顺序', ...maps.map((m) => [...m.keys()]), new Set(live.keys()))
      return order.map((id) => live.get(id))
    }
    return [...live.values()]
  }
  result.layers = collect('layers', '图层')
  result.nodes = collect('nodes', '节点')
  result.edges = collect('edges', '连线')
  const orderOf = (doc) => doc.drawOrder?.length ? doc.drawOrder : [...doc.edges, ...doc.nodes].map((v) => v.id)
  result.drawOrder = mergeOrder('drawOrder', '叠放顺序', ...[base, draft, latest].map(orderOf), cells)
  for (const field of new Set([base, draft, latest].flatMap(Object.keys))) {
    if (['revision', 'nodes', 'edges', 'layers', 'drawOrder'].includes(field)) continue
    if (field === 'meta') {
      result.meta = { ...latest.meta }
      for (const name of new Set([base, draft, latest].flatMap((v) => Object.keys(v.meta || {})))) {
        if (['pageIndex', 'pageCount', 'pageNames', 'pinned'].includes(name)) continue
        const value = select('meta/' + name, '画布设置 ' + name, base.meta?.[name], draft.meta?.[name], latest.meta?.[name])
        if (value === undefined) delete result.meta[name]
        else result.meta[name] = value
      }
      continue
    }
    const value = select('page/' + field, field, base[field], draft[field], latest[field])
    if (value === undefined) delete result[field]
    else result[field] = value
  }
  const nodes = new Map(result.nodes.map((v) => [v.id, v]))
  const layers = new Set(result.layers.map((v) => v.id))
  const checked = new Set()
  for (const cell of [...result.nodes, ...result.edges]) {
    if (cell.layer && !layers.has(cell.layer)) errors.add(cell.id + ' 所在图层已删除')
    const chain = new Set()
    for (let p = cell.parent; p && !checked.has(p); p = nodes.get(p)?.parent) {
      if (chain.has(p)) { errors.add('分组循环引用 ' + p); break }
      if (!nodes.has(p)) { errors.add(cell.id + ' 所在分组已删除'); break }
      chain.add(p)
    }
    for (const p of chain) checked.add(p)
  }
  for (const edge of result.edges) {
    for (const id of [edge.source, edge.target]) if (id && !nodes.has(id)) errors.add(edge.id + ' 连接的节点已删除')
  }
  return { doc: result, rows, errors: Array.from(errors), pending: rows.filter((v) => !v.side).length }
}

function canvasChangeLabel(value) {
  if (value === undefined) return '已删除或未添加'
  if (Array.isArray(value)) return value.join(' · ').slice(0, 90)
  if (value && typeof value === 'object') {
    const label = String(value.label || value.name || value.text || '').slice(0, 50)
    const coords = Number.isFinite(value.x) ? ' (' + Math.round(value.x) + ', ' + Math.round(value.y) + ')' : ''
    if (label || coords) return label + coords
  }
  return JSON.stringify(value).slice(0, 88)
}

function CanvasReview({ review, onResolve, onClose, onReload }) {
  const h = React.createElement
  const [choices, setChoices] = React.useState(() => new Map())
  const [confirm, setConfirm] = React.useState(false)
  const data = React.useMemo(() => review.latest && compareCanvasChanges(review.base, review.draft, review.latest, choices), [review, choices])
  const button = (label, click, extra) => h('button', { type: 'button', className: 'drawai-btn', onClick: click, ...extra }, label)
  const note = (text) => h('p', { className: 'dai-project-note' }, text)
  function row(item) {
    const describe = (side) => {
      const value = item[side]
      if (!value || !item.local || !item.remote || Array.isArray(value) || typeof value !== 'object') return canvasChangeLabel(value)
      const fields = new Set([...Object.keys(item.local), ...Object.keys(item.remote)])
      const changes = [...fields].filter((name) => !name.startsWith('__') &&
        JSON.stringify(item.local[name]) !== JSON.stringify(item.remote[name]))
      return changes.slice(0, 5).map((name) => {
        const label = { label: '文字', style: '样式', w: '宽', h: '高', layer: '图层', name: '名称', locked: '锁定' }[name] || name
        if (name === 'style') {
          const other = side === 'local' ? item.remote.style : item.local.style
          const different = String(value.style || '').split(';').filter((v) => v && !String(other || '').split(';').includes(v))
          return label + ' ' + (different.join(' · ').slice(0, 72) || '默认')
        }
        return label + ' ' + String(value[name] == null ? '无' : typeof value[name] === 'object' ? JSON.stringify(value[name]) : value[name]).slice(0, 60)
      }).join(' · ') || canvasChangeLabel(value)
    }
    const option = (side, label) => button(label + ' · ' + describe(side),
      () => setChoices(new Map(choices).set(item.id, side)),
      { disabled: item.protectedCell, 'aria-pressed': item.side === side, 'aria-label': item.label + ' 采用' + label })
    return h('article', { className: 'dai-project-item', key: item.id },
      h('strong', null, item.label),
      note(item.protectedCell ? '所在图层已锁定，保留最新状态' :
        item.kind === 'conflict' ? '两边都有改动，请选择' : item.kind === 'local' ? '本窗口修改' : '其他窗口修改'),
      option('local', '本窗口'), option('remote', '工程库'))
  }
  const groups = data ? ['conflict', 'local', 'remote'].map((kind) => data.rows.filter((v) => v.kind === kind)) : []
  return h('div', { className: 'dai-review-mask', onKeyDown(e) { e.stopPropagation(); if (e.key === 'Escape') onClose() } },
    h('section', { className: 'dai-project-center dai-project-review', role: 'dialog', 'aria-modal': 'true', 'aria-label': '比较画布修改' },
      h('div', { className: 'dai-project-heading' }, h('strong', null, '比较画布修改'), button('稍后处理', onClose, { autoFocus: true })),
      !data ? review.error ? h('div', { role: 'alert' }, review.error, ' ', button('重新比较', onReload)) : note('正在读取最新版本…') :
        h(React.Fragment, null,
          note('本窗口改动 ' + groups[1].length + ' 项，其他窗口改动 ' + groups[2].length + ' 项，待选择 ' + data.pending + ' 项。'),
          h('div', { className: 'dai-project-list' }, groups.flat().map(row)),
          data.errors.length > 0 && h('div', { role: 'alert' }, data.errors.slice(0, 3).join('、') + '。请一起保留或移除相关元素。'),
          h('div', { className: 'dai-project-row' },
            button('合并并保存', () => onResolve(review, data.doc),
              { disabled: !!data.pending || !!data.errors.length, className: 'drawai-btn dai-project-primary' }),
            button(confirm ? '确认放弃本地修改' : '使用工程库版本', () => confirm ? onResolve(review, null) : setConfirm(true))),
          note(confirm ? '确认后将放弃此页未保存的修改。' : '合并后可撤销到工程库的最新版本。'))))
}
