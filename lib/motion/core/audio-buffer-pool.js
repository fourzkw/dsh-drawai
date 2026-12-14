// Short cues must be ready before their time window opens. Large sources
// stay streamed. Keep one copy per URL even when several cues overlap.
export function createAudioBufferPool({
  fetchFile = (url, signal) => fetch(url, { signal, mode: 'same-origin' }),
  maxBytes = 16 * 1024 * 1024, maxFiles = 24, maxLoads = 4, maxInput = 2 * 1024 * 1024, budget,
  createDecoder = () => new OfflineAudioContext(2, 1, 48000),
} = {}) {
  const entries = new Map()
  let protectedUrls = new Set()
  let decoder, bytes = 0, pending = 0, disposed = false
  function remove(url, entry) {
    if (entries.get(url) !== entry) return
    entries.delete(url)
    budget?.release(entry)
    entry.controller?.abort()
    bytes -= entry.size
  }
  function trim() {
    for (const [url, entry] of entries) {
      if (bytes <= maxBytes && entries.size <= maxFiles) break
      if (!entry.controller && !protectedUrls.has(url)) remove(url, entry)
    }
  }
  async function load(url, entry) {
    pending++
    const { signal } = entry.controller
    try {
      const response = await fetchFile(url, signal)
      const length = Number(response.headers.get('Content-Length'))
      if (!response.ok || !(length > 0 && length <= maxInput)) {
        await response.body?.cancel()
        return
      }
      const data = await response.arrayBuffer()
      if (signal.aborted || data.byteLength > maxInput) return
      decoder ??= createDecoder()
      const buffer = await decoder.decodeAudioData(data)
      if (signal.aborted || disposed) return
      const size = buffer.length * buffer.numberOfChannels * 4
      if (size > maxBytes || buffer.duration > 12) return
      // Enforce the audio sublimit even while all older cues are busy.
      if (bytes + size > maxBytes) {
        for (const [key, item] of entries) {
          if (!item.controller && !protectedUrls.has(key)) remove(key, item)
          if (bytes + size <= maxBytes) break
        }
        if (bytes + size > maxBytes) return
      }
      if (budget && !budget.claim(entry, size, () => protectedUrls.has(url), () => remove(url, entry))) return
      entry.size = size
      entry.buffer = buffer
      bytes += size
    } catch {
      // A media element can still decode formats unavailable to Web Audio.
      // A speculative load must never interrupt an earlier, valid picture.
    } finally {
      pending--
      entry.controller = null
      trim()
    }
  }
  return {
    // A missing entry means all fetch slots are occupied. Retry next tick.
    request(url) {
      if (disposed) return null
      let entry = entries.get(url)
      if (entry) { entries.delete(url); budget?.touch(entry) }
      else {
        if (pending >= maxLoads) return null
        entry = { size: 0, controller: new AbortController(), buffer: null }
        load(url, entry)
      }
      entries.set(url, entry)
      trim()
      return entry
    },
    cancelUnused(keep, active = keep) {
      protectedUrls = active
      for (const [url, entry] of entries) if (entry.controller && !keep.has(url)) remove(url, entry)
      trim()
    },
    stats: () => ({ bytes, files: entries.size, pending }),
    dispose() {
      disposed = true
      protectedUrls = new Set()
      for (const [url, entry] of entries) remove(url, entry)
      decoder = null
    },
  }
}
