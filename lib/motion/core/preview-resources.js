import { createAudioBufferPool } from './audio-buffer-pool.js'
import { createProxyPool } from './proxy-pool.js'

const MiB = 1024 * 1024
const profiles = {
  compact: { bytes: 24 * MiB, audioBytes: 8 * MiB, maxFrames: 16, maxReaders: 2, maxOwners: 4, gpuBytes: 64 * MiB, groups: 2 },
  balanced: { bytes: 48 * MiB, audioBytes: 16 * MiB, maxFrames: 32, maxReaders: 4, maxOwners: 8, gpuBytes: 128 * MiB, groups: 4 },
  extended: { bytes: 96 * MiB, audioBytes: 32 * MiB, maxFrames: 64, maxReaders: 6, maxOwners: 12, gpuBytes: 256 * MiB, groups: 4 },
}

export const resourceProfile = (value) => Object.hasOwn(profiles, value) ? value : 'balanced'

// All nested timelines share this allocation order. An ImageBitmap already
// returned to the compositor and a buffer scheduled for playback must stay
// valid. Check whether an allocation can fit before evicting anything.
export function createCacheBudget(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('缓存容量必须为正整数字节')
  const entries = new Map()
  let bytes = 0, peak = 0, evictions = 0, refused = 0
  function release(token) {
    const item = entries.get(token)
    if (!item) return
    entries.delete(token)
    bytes -= item.size
  }
  function discard(token) {
    const item = entries.get(token)
    if (!item) return
    release(token)
    evictions++
    item.remove()
  }
  function claim(token, size, pinned, remove) {
    if (entries.has(token)) throw new Error('重复登记预览缓存')
    if (!Number.isSafeInteger(size) || size <= 0 || size > limit) { refused++; return false }
    let needed = bytes + size - limit
    if (needed > 0) {
      const victims = []
      for (const [key, item] of entries) {
        if (item.pinned()) continue
        victims.push(key)
        needed -= item.size
        if (needed <= 0) break
      }
      if (needed > 0) { refused++; return false }
      for (const key of victims) discard(key)
    }
    entries.set(token, { size, pinned, remove })
    bytes += size
    peak = Math.max(peak, bytes)
    return true
  }
  function touch(token) {
    const item = entries.get(token)
    if (!item) return
    entries.delete(token)
    entries.set(token, item)
  }
  function clearIdle() {
    const before = bytes
    for (const [token, item] of entries) if (!item.pinned()) discard(token)
    return before - bytes
  }
  function stats() {
    let protectedBytes = 0
    for (const item of entries.values()) if (item.pinned()) protectedBytes += item.size
    return { limit, bytes, peak, protectedBytes, evictions, refused }
  }
  return { claim, touch, release, clearIdle, stats }
}

export function createPreviewResources(name) {
  const profile = resourceProfile(name)
  const limits = profiles[profile]
  const budget = createCacheBudget(limits.bytes)
  const audio = createAudioBufferPool({ budget, maxBytes: limits.audioBytes })
  let proxy = null, mode = 'video', disposed = false
  function selectProxy(next) {
    if (disposed || mode === next) return
    proxy?.dispose()
    mode = next
    proxy = mode === 'video' ? null : createProxyPool({
      budget, maxBytes: limits.bytes, maxFrames: limits.maxFrames,
      maxReaders: limits.maxReaders, maxOwners: limits.maxOwners,
    })
  }
  return {
    profile, limits, audio, selectProxy,
    get proxy() { return proxy },
    clearIdle() { proxy?.closeIdleReaders(); return budget.clearIdle() },
    stats: () => ({ profile, memory: budget.stats(), audio: audio.stats(), proxy: proxy?.stats() ?? null }),
    dispose() {
      if (disposed) return
      disposed = true
      proxy?.dispose()
      audio.dispose()
    },
  }
}
