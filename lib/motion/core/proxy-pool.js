// A player and its nested compositions share readers and decoded pictures.
// Individual clip instances own their request, so jumping on one track
// cannot publish another track's previous frame.
let modulePromise

function loadReader() {
  if (window.__DRAWAI_OPEN_PROXY__) return Promise.resolve(window.__DRAWAI_OPEN_PROXY__)
  if (!modulePromise) {
    modulePromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = new URL('codecs.js', document.baseURI).href
      script.onload = () => window.__DRAWAI_OPEN_PROXY__ ? resolve(window.__DRAWAI_OPEN_PROXY__) : reject(Error('未知代理模块'))
      script.onerror = () => reject(Error('无法加载代理模块'))
      document.head.appendChild(script)
    })
  }
  return modulePromise
}

export function canCacheProxy() {
  return typeof OffscreenCanvas === 'function' &&
    typeof OffscreenCanvas.prototype.transferToImageBitmap === 'function'
}

export function createProxyPool({
  load = loadReader, now = () => performance.now(), maxReaders = 4, maxOwners = 8,
  maxFrames = 32, maxBytes = 48 * 1024 * 1024, timeout = 1500, budget,
} = {}) {
  const readers = new Map(), owners = new Map(), cache = new Map(), failed = new Set()
  const last = new Map()
  let bytes = 0, disposed = false, surface = null
  const stats = { opened: 0, decoded: 0, captured: 0, hits: 0, evicted: 0, stale: 0, fallbacks: 0 }
  const touch = (map, name, value) => { map.delete(name); map.set(name, value) }
  const pinned = (key) => budget && [...last.values()].includes(key)
  function evict(key) {
    const entry = cache.get(key)
    if (!entry) return
    const { frame, size } = entry
    budget?.release(entry)
    frame.close()
    cache.delete(key)
    bytes -= size
    stats.evicted++
  }
  function store(key, frame) {
    const size = frame.width * frame.height * 4
    if (!size || size > maxBytes || maxFrames < 1) {
      frame.close()
      throw Error('代理帧超出缓存预算')
    }
    if (cache.has(key)) { frame.close(); return cache.get(key).frame }
    while (cache.size >= maxFrames || bytes + size > maxBytes) {
      const victim = [...cache.keys()].find((candidate) => !pinned(candidate))
      if (victim == null) { frame.close(); throw Error('代理帧缓存正在使用') }
      evict(victim)
    }
    const entry = { frame, size }
    if (budget && !budget.claim(entry, size, () => pinned(key), () => evict(key))) {
      frame.close()
      throw Error('预览缓存正在使用')
    }
    cache.set(key, entry)
    bytes += size
    return frame
  }
  function drop(slot) {
    if (slot.closed) return
    slot.closed = true
    readers.delete(slot.url)
    slot.reader?.dispose()
  }
  function fail(slot) {
    if (slot.closed) return
    stats.fallbacks++
    failed.add(slot.url)
    if (failed.size > 32) failed.delete(failed.values().next().value)
    drop(slot)
    for (const [owner, job] of owners) if (job.url === slot.url) owners.delete(owner)
  }
  function wanted(slot) {
    return [...owners.values()].find((job) => job.url === slot.url && !cache.has(job.key))
  }
  async function pump(slot) {
    if (slot.busy || slot.closed) return
    slot.busy = true
    try {
      if (!slot.reader) {
        const open = await load()
        if (slot.closed) return
        slot.reader = open(slot.url)
        stats.opened++
      }
      let job
      // At most one decode per file. Re-read the newest target after every
      // await instead of accumulating all intermediate pointer positions.
      while (!slot.closed && (job = wanted(slot))) {
        const frame = await slot.reader.read(job.seconds)
        stats.decoded++
        if (slot.closed || ![...owners.values()].some((item) => item.key === job.key)) {
          frame.close()
          stats.stale++
        } else store(job.key, frame)
      }
    } catch { fail(slot) }
    finally { slot.busy = false }
  }
  function acquire(url) {
    let slot = readers.get(url)
    if (!slot) {
      if (readers.size >= maxReaders) {
        const unused = [...readers.values()].find((candidate) => !wanted(candidate))
        if (!unused) return null
        drop(unused)
      }
      slot = { url, busy: false, closed: false }
    }
    touch(readers, url, slot)
    return slot
  }
  function release(owner) {
    owners.delete(owner)
    last.delete(owner)
  }
  function suspend() {
    owners.clear()
    last.clear()
    surface = null
    for (const slot of readers.values()) drop(slot)
  }
  return {
    // null = decoding, false = use HTML video, otherwise a borrowed frame.
    request(owner, url, seconds, decode = true) {
      if (disposed || failed.has(url)) return false
      if (!last.has(owner) && last.size >= maxOwners) return false
      const key = url + '\n' + Math.round(seconds * 1e6)
      const repeated = last.get(owner) === key
      last.set(owner, key)
      let previous = owners.get(owner)
      const found = cache.get(key)
      if (found) {
        // A ready layer may be polled while another is still loading.
        if (!repeated) stats.hits++
        touch(cache, key, found)
        budget?.touch(found)
        owners.delete(owner)
        return found.frame
      }
      if (!decode || (!previous && owners.size >= maxOwners)) return false
      const slot = acquire(url)
      if (!slot) return false
      if (previous?.key !== key) {
        previous = { url, key, seconds, start: now() }
        owners.set(owner, previous)
      }
      if (now() - previous.start > timeout) { fail(slot); return false }
      pump(slot)
      return null
    },
    capture(owner, url, video) {
      // Default path: use the already available HTML decoder for a miss.
      // Snapshot only exact paused frames from our bounded SDR proxies.
      const key = last.get(owner)
      if (disposed || !key || failed.has(url)) return video
      const { videoWidth: width, videoHeight: height } = video
      if (!width || !height || width > 960 || height > 540) return video
      try {
        if (surface?.width !== width || surface?.height !== height) surface = new OffscreenCanvas(width, height)
        surface.getContext('2d', { alpha: false }).drawImage(video, 0, 0)
        const frame = surface.transferToImageBitmap()
        const stored = store(key, frame)
        stats.captured++
        return stored
      } catch {
        stats.fallbacks++
        failed.add(url)
        if (failed.size > 32) failed.delete(failed.values().next().value)
        return video
      }
    },
    release, suspend,
    closeIdleReaders() {
      for (const slot of readers.values()) if (!slot.busy && !wanted(slot)) drop(slot)
      surface = null
    },
    stats: () => ({ ...stats, bytes, frames: cache.size, readers: readers.size, pending: owners.size }),
    dispose() {
      disposed = true
      suspend()
      for (const key of cache.keys()) evict(key)
      failed.clear()
    },
  }
}
