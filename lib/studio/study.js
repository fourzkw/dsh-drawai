// Only the bundled example may be read. The local editing session never
// receives access to program files and the example never stores user edits.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkedPath } from '../project-transfer.js'

export const radioId = 'aa2ca56c-9240-4706-8973-61fe65fcffaf'
export const studyRoot = fileURLToPath(new URL('../../examples/radio/', import.meta.url))

export function radioStudy(root = studyRoot) {
  if (!root || !existsSync(join(root, 'Motion.drawai')) || !existsSync(join(root, 'poster.png'))) return null
  return { id: radioId, title: '拾音 · 便携收音机', poster: checkedPath(root, join(root, 'poster.png')) }
}

export async function openRadio({ root = studyRoot, projectLibrary, readOnly } = {}) {
  if (readOnly) throw Error('只读会话不能导入示例')
  const study = radioStudy(root)
  if (!study) throw Error('当前版本未附带《拾音》工程')
  const { createLocalEditor } = await import('./local.js')
  const host = createLocalEditor({ projectLibrary, workspace: root, native: true })
  try {
    const { ticket, enabled, reason, projects } = await host.post('project-list')
    if (!enabled) throw Error(reason)
    if (projects.some((v) => v.id === radioId)) return { id: radioId, created: false }
    const path = join(root, 'Motion.drawai')
    const inventory = await host.post('project-inventory', { path, ticket })
    if (inventory.id !== radioId || !inventory.timelineRevision) throw Error('示例工程不完整')
    try {
      await host.post('project-import', { ticket, title: study.title, path, version: inventory.version })
    } catch (error) {
      // Two windows can race on the first click. Whichever published the
      // project first owns the original. Reopening must never reset it.
      if ((await host.post('project-list')).projects?.some((v) => v.id === radioId && !v.offline)) {
        return { id: radioId, created: false }
      }
      throw error
    }
    return { id: radioId, created: true }
  } finally { host.close() }
}
