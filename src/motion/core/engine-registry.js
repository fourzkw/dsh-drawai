// The editor registers factories. A project may name a known engine but
// cannot load a module, change the registry or supply an executable.
export function createEngineRegistry() {
  const entries = new Map()
  return {
    register(name, { output, create }) {
      if (!/^[a-z][a-z0-9-]*$/.test(name) || entries.has(name)) throw new Error('画面引擎名称无效或重复：' + name)
      if (!['media', 'canvas', 'dom'].includes(output) || typeof create !== 'function')
        throw new Error('画面引擎缺少有效的输出类型或工厂：' + name)
      entries.set(name, Object.freeze({ name, output, create }))
    },
    get(name) {
      const entry = entries.get(name)
      if (!entry) throw new Error('未注册画面引擎：' + name)
      return entry
    },
  }
}

// One source per *clip instance*, not per URL. A reused shot may be visible
// twice at different times. A prewarmed instance is promoted without remount.
// Preparation can be asynchronous: a pending source returns null and the
// scheduler retries without publishing a partially decoded composite.
export function createFrameSources(registry, { fail }) {
  const live = new Map()
  let closed = false

  function drop(item) {
    live.delete(item.id)
    item.controller.abort()
    item.source.dispose()
  }
  function open(row) {
    const { id, engine, resource } = row
    const adapter = registry.get(engine)
    const controller = new AbortController()
    const { signal } = controller
    const source = adapter.create(row, { signal, fail(error) { if (!signal.aborted) fail(error) } })
    if (typeof source?.renderFrame !== 'function' || typeof source.dispose !== 'function') {
      controller.abort()
      source?.dispose?.()
      throw new Error('画面来源需要 renderFrame 与 dispose：' + engine)
    }
    const item = { id, engine, resource, adapter, source, controller }
    live.set(id, item)
    return item
  }
  function prepare(rows, time) {
    if (closed) throw new Error('画面来源已关闭')
    const retain = new Map(rows.map((row) => [row.id, row]))
    if (retain.size !== rows.length) throw new Error('画面实例 ID 重复')
    for (const item of live.values()) {
      const row = retain.get(item.id)
      if (!row || row.engine !== item.engine || row.resource !== item.resource) drop(item)
    }
    const surfaces = []
    let pending = false
    for (const row of rows) {
      const { source, adapter } = live.get(row.id) || open(row)
      const element = source.renderFrame(row, time)
      if (row.prewarmFrame != null) continue
      if (!element) pending = true
      else surfaces.push({ row, element, output: adapter.output, decoder: source.decoder, present: source.present })
    }
    return pending ? null : surfaces
  }
  return {
    prepare,
    pause() { for (const item of live.values()) item.source.suspend?.() },
    dispose() {
      closed = true
      for (const item of live.values()) drop(item)
    },
  }
}
