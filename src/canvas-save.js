import { drawaiT } from './i18n.js'

// While one snapshot is being written, the user can keep editing. Only read the
// next snapshot and revision once the preceding request has settled.
export async function flushCanvasSave(refs, scope, actions) {
  const { saveInFlightRef, dirtyRef, docRef } = refs
  while (saveInFlightRef.current !== null) {
    const failure = await saveInFlightRef.current
    if (failure) return failure
  }
  if (!dirtyRef.current || !docRef.current) return
  const pending = writeCanvasSnapshot(refs, scope, actions, docRef.current)
  saveInFlightRef.current = pending
  try { return await pending }
  finally { saveInFlightRef.current = null }
}

async function writeCanvasSnapshot({ dirtyRef, revisionRef }, { sessionId, path, page }, actions, snapshot) {
  const { write, onSaved, onError, setSaveNote } = actions
  const fail = (note, message, conflict = false) => {
    dirtyRef.current = true
    onError(message, conflict)
    setSaveNote(note)
    return note
  }
  dirtyRef.current = false
  setSaveNote(drawaiT('保存中…'))
  let response
  try {
    response = await write({ sessionId, path, page, revision: revisionRef.current, doc: snapshot })
  } catch (error) {
    const message = error && error.message ? error.message : String(error)
    return fail(drawaiT('保存失败：') + message, drawaiT('自动保存失败：') + message)
  }
  if (!response || response.ok !== true) {
    const message = String(response?.error || 'unknown')
    if (message === 'revision conflict') {
      return fail(drawaiT('保存冲突：本地编辑已保留，请先核对其他窗口的修改'), drawaiT('自动保存遇到版本冲突，本地编辑已保留'), true)
    }
    return fail(drawaiT('保存被拒：') + message, drawaiT('自动保存失败：') + message)
  }
  revisionRef.current = response.revision
  onSaved(response, snapshot)
  // 有边被略过就如实说（两端都没有落点的边写不进文件），别让用户以为"全保存了"。
  const dropped = Array.isArray(response.dropped) ? response.dropped : []
  setSaveNote(drawaiT('已保存（revision {revision}）', { revision: response.revision }) + (dropped.length > 0 ? ' ｜ ' + dropped.length + drawaiT(' 条边没有落点，未写入：') + dropped.join(', ') : ''))
}
