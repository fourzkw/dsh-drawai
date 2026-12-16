// Registration belongs to the shipped application. A project may select
// an adapter, but never register a factory or grant itself capabilities.
const formats = {
  video: { editable: 'clip', alpha: 'codec', seek: 'decoded', cost: 'decoder' },
  image: { editable: 'clip', alpha: true, cost: 'bitmap' },
  'image-sequence': { editable: 'clip', alpha: true, seek: 'frame', cost: 'bitmap' },
  svg: { editable: 'element', alpha: true },
  'shared-svg': { editable: 'pair', alpha: true },
  tsx: { editable: 'source+parameters', alpha: true, cost: 'worker', dependency: 'react' },
  code: { editable: 'source+parameters', alpha: true, depthRuntime: 'three', cost: 'worker', dependency: 'OffscreenCanvas' },
  graphic: { editable: 'properties', alpha: true },
  html: { editable: 'element', alpha: true },
  sequence: { editable: 'composition', alpha: true, cost: 'children' },
  three: { editable: 'properties', alpha: true, depth: true, dependency: 'three', cost: 'webgl' },
  lottie: { editable: 'properties', alpha: true, dependency: 'lottie-web' },
  remotion: { editable: 'source', alpha: true, dependency: 'react/remotion', seek: 'frame', cost: 'composition' },
}

export function engineCapabilities(name, output) {
  return Object.freeze({ output, seek: 'time', alpha: false, depth: false, reverse: true, editable: 'clip',
    cost: 'surface', ...formats[name] })
}

export function createEngineRegistry() {
  const entries = new Map()
  return {
    register(name, { output, create, fallback, capabilities }) {
      if (!/^[a-z][a-z0-9-]*$/.test(name) || entries.has(name)) throw new Error('画面引擎名称无效或重复：' + name)
      if (!['media', 'canvas', 'dom'].includes(output) || typeof create !== 'function')
        throw new Error('画面引擎缺少有效的输出类型或工厂：' + name)
      if (fallback != null && typeof fallback !== 'function') throw new Error('画面引擎回退策略无效：' + name)
      const info = Object.freeze({ ...engineCapabilities(name, output), ...capabilities, output })
      entries.set(name, Object.freeze({ name, output, create, fallback, capabilities: info }))
    },
    list: () => Array.from(entries.values(), ({ name, capabilities }) => ({ name, ...capabilities })),
    get(name) {
      const entry = entries.get(name)
      if (!entry) throw new Error('未注册画面引擎：' + name)
      return entry
    },
  }
}

// Each instance owns an abort signal. The (shorter lived) requestSignal in
// time cancels work for a seek without remounting already usable siblings.
// A replacement can change the file, never the clip, transform or time.
export function createFrameSources(registry, { fail, invalidate, errorSurface }) {
  const live = new Map()
  let closed = false
  function release(item) {
    item.controller?.abort()
    item.controller = null
    const source = item.source
    item.source = null
    source?.dispose?.()
  }
  function drop(item) {
    live.delete(item.id)
    release(item)
  }
  function start(item, row, time) {
    const controller = item.controller = new AbortController()
    const { signal } = controller
    item.source = item.adapter.create(row, {
      signal, invalidate, errorSurface,
      fail(error) {
        if (signal.aborted) return
        if (!item.warm && (!time?.preview || !invalidate)) return fail(error)
        item.error = error || new Error('画面来源失效')
        invalidate?.()
      },
    })
    if (typeof item.source?.renderFrame !== 'function' || typeof item.source.dispose !== 'function')
      throw new Error('画面来源需要 renderFrame 与 dispose：' + row.engine)
  }
  function render(item, request, time) {
    const { adapter } = item
    for (;;) {
      const row = item.replacement ? { ...request, resource: item.replacement } : request
      if (item.fault) {
        time.layers?.issue(request, item.fault)
        return { row, element: item.notice, output: 'dom', fault: true }
      }
      try {
        if (item.error) throw item.error
        if (!item.source) start(item, row, time)
        if (item.error) throw item.error
        const source = item.source
        const element = source.renderFrame(row, time)
        if (item.error) throw item.error
        item.pending = !element
        if (!element && !item.warm && time?.preview) {
          item.since ??= time.now
          if (time.now - item.since > (time.layerTimeoutMs ?? 4500))
            throw new Error('等待图层解码超时 ' + row.id)
        } else item.since = null
        if (!element) return null
        return { row, element, output: adapter.output, decoder: source.decoder, present: source.present,
          ...(source.depth && { depth: source.depth }) }
      } catch (error) {
        release(item)
        item.error = item.since = null
        item.pending = false
        // Speculation must never fail an otherwise renderable frame.
        if (item.warm) { item.skipped = true; return null }
        if (!time?.preview) { live.delete(item.id); throw error }
        const next = !item.replacement && adapter.fallback?.(row, error)
        if (next && next !== row.resource) {
          item.replacement = next
          time.layers?.count('fallbacks')
          continue
        }
        if (row.id.startsWith('cache:') && time.rejectSegment) {
          time.rejectSegment(row.resource)
          time.layers?.count('fallbacks')
          return null
        }
        if (!errorSurface) { live.delete(item.id); throw error }
        item.fault = error
        item.notice = errorSurface(request, error)
      }
    }
  }
  function prepare(rows, time) {
    if (closed) throw new Error('画面来源已关闭')
    const retain = new Map()
    for (const row of rows) {
      if (retain.has(row.id)) throw new Error('画面实例 ID 重复')
      if (!time?.layers || time.layers.admit(row, time.plan)) retain.set(row.id, row)
    }
    for (const item of live.values()) {
      const row = retain.get(item.id)
      if (!row || row.engine !== item.engine || row.resource !== item.resource ||
          (item.plan !== time?.plan && (item.fault || item.replacement || item.skipped))) drop(item)
    }
    const surfaces = []
    // A worker disposes its geometry after each frame. Request its depth
    // alongside color only when a visible consumer needs the extra plane.
    const depths = new Set()
    for (const row of retain.values()) if (row.engine === 'code' && row.prewarmFrame == null) {
      for (const input of Object.values(row.clip?.graphic?.program?.inputs || {}))
        if (input.type === 'depth') depths.add(input.clipId)
    }
    let pending = false
    for (const row of retain.values()) {
      let item = live.get(row.id)
      if (!item) {
        item = { id: row.id, engine: row.engine, resource: row.resource, adapter: registry.get(row.engine) }
        live.set(row.id, item)
      }
      item.plan = time?.plan
      item.warm = row.prewarmFrame != null
      if (item.skipped && item.warm) continue
      item.skipped = false
      const program = row.engine === 'code' && row.clip?.graphic?.program
      // Resolve reads in paint order. Never capture a partial stack while a
      // decoder is pending, or prewarm against a different point in time.
      if (program?.inputs && (item.warm || pending)) continue
      const needsDepth = program?.runtime === 'three' && depths.has(row.clip.id)
      const surface = render(item, row, program ? { ...time, lower: surfaces, needsDepth } : time)
      if (item.warm) continue
      if (!surface) { pending = true; time?.layers?.count('pending') }
      else {
        if (program && time?.plan?.codeDraft?.id === row.clip.id)
          time.layers?.reviewCode?.(time.plan.codeDraft.token, time.frame, item.fault)
        if (program?.output === 'replace' && !surface.fault) surfaces.length = 0
        surfaces.push(surface)
      }
    }
    return pending ? null : surfaces
  }
  return {
    prepare,
    pause() { for (const item of live.values()) item.source?.suspend?.() },
    cancel(layers) {
      for (const item of live.values()) {
        if (item.warm || item.pending && !item.source?.cancel) {
          layers?.count('cancellations')
          drop(item)
        } else {
          item.since = null
          item.source?.cancel?.(layers)
        }
      }
    },
    retry(layers) {
      for (const item of live.values()) {
        if (item.fault || item.replacement || item.skipped) {
          layers?.count('retries')
          drop(item)
        } else item.source?.retry?.(layers)
      }
    },
    dispose() {
      closed = true
      for (const item of live.values()) drop(item)
    },
  }
}
