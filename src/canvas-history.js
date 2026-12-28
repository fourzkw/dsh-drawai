// Each mounted editor owns one history. Store only document snapshots, never React state.
export function createCanvasHistory(cloneDoc, applyTaskPatches) {
  const past = []
  const future = []
  const limit = 60
  let group = null

  function record(current, key = null) {
    if (key !== null && key === group) return
    past.push(cloneDoc(current))
    if (past.length > limit) past.shift()
    future.length = 0
    group = key
  }

  function move(current, from, to) {
    if (!from.length || current === null) return null
    to.push(cloneDoc(current))
    group = null
    return cloneDoc(from.pop())
  }

  // Background results must survive undo/redo without becoming a user edit.
  function mergeBackground(current, patch) {
    for (const snapshot of past) applyTaskPatches(snapshot, patch)
    for (const snapshot of future) applyTaskPatches(snapshot, patch)
    group = null
    return current && applyTaskPatches(cloneDoc(current), patch)
  }

  return {
    record,
    mergeBackground,
    get canUndo() { return past.length > 0 },
    get canRedo() { return future.length > 0 },
    undo: current => move(current, past, future),
    redo: current => move(current, future, past),
    endGroup() { group = null },
    reset() {
      past.length = 0
      future.length = 0
      group = null
    },
  }
}
