// A seek replaces any queued decode retry immediately. At most one tick may
// be queued, and an already dispatched callback cannot paint a newer project.
export function createPlaybackScheduler(tick, {
  request = (run) => requestAnimationFrame(run),
  cancel = (id) => cancelAnimationFrame(id),
  now = () => performance.now(),
} = {}) {
  let pending = null, version = 0, disposed = false
  function clear() {
    version++
    if (pending !== null) cancel(pending)
    pending = null
  }
  function schedule() {
    if (disposed || pending !== null) return
    const stamp = version
    pending = request(() => {
      if (disposed || stamp !== version) return
      pending = null
      tick(now())
    })
  }
  return {
    schedule,
    flush() {
      if (disposed) return
      clear()
      tick(now())
    },
    clear,
    dispose() { disposed = true; clear() },
  }
}
