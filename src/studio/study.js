// Only these shipped project IDs are selectable. A path from the browser
// or an Agent is never used to locate an example on the user's machine.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkedPath } from '../project-transfer.js'

export const radioId = 'aa2ca56c-9240-4706-8973-61fe65fcffaf'
export const studyRoot = fileURLToPath(new URL('../../examples/radio/', import.meta.url))
export const studies = Object.freeze([
  { key: 'radio', id: radioId, title: '拾音 · 便携收音机', name: '拾音', seconds: 12,
    detail: '调整主光方位，让旋钮与调频声同时停下。' },
  { key: 'bloom', id: '6770120b-6456-46bb-9487-304eae2fef59', title: '花时 · 机械花钟', name: '花时', seconds: 6,
    detail: '切换模型内置动作，控制花瓣开合。' },
  { key: 'ridge', id: '60f959ab-2ac2-4f9c-8adc-8bd6ba4fc9af', title: '暮山 · 层叠山景', name: '暮山', seconds: 6,
    detail: '调整山景层次、路径动画和画面文字。' },
  { key: 'citrus', id: '19d8e473-86fb-4056-8533-c9c1b5c07728', title: '一口柚 · 气泡水', name: '一口柚', seconds: 5,
    detail: '编辑贴图产品的转动角度、镜头和灯光。' },
  { key: 'echo', id: '3b21bb12-34b2-4dc2-896b-7b275224bc76', title: '回声 · 声音的形状', name: '回声', seconds: 6,
    detail: '拖动声纹上的锚点，预览轮廓形变。' },
].map((v) => Object.freeze(v)))

function studyInfo(spec, root) {
  if (!root || !spec || !existsSync(join(root, 'Motion.drawai')) || !existsSync(join(root, 'poster.png'))) return null
  checkedPath(root, join(root, 'Motion.drawai'))
  return { ...spec, root, poster: checkedPath(root, join(root, 'poster.png')) }
}
export const radioStudy = (root = studyRoot) => studyInfo(studies[0], root)

export function bundledStudies(radioRoot = studyRoot) {
  const result = []
  for (const spec of studies) {
    if (radioRoot !== studyRoot && spec.key !== 'radio') continue
    const root = spec.key === 'radio' ? radioRoot : join(dirname(studyRoot), spec.key)
    try {
      const info = studyInfo(spec, root)
      if (info) result.push(info)
    } catch { /* One unavailable example must not block the user's projects. */ }
  }
  return result
}
export const presentStudy = ({ id, key, title, name, seconds, detail }) => ({ id, key, title, name, seconds, detail })

export async function openStudy({ key = 'radio', root, projectLibrary, readOnly } = {}) {
  if (readOnly) throw Error('只读会话不能导入示例')
  const study = bundledStudies(root).find((v) => v.key === key)
  if (!study) throw Error('当前版本未附带所选示例工程')
  const { id } = study
  const { createLocalEditor } = await import('./local.js')
  const host = createLocalEditor({ projectLibrary, workspace: study.root, native: true })
  try {
    const { ticket, enabled, reason, projects } = await host.post('project-list')
    if (!enabled) throw Error(reason)
    const existing = projects.find((v) => v.id === id)
    if (existing?.offline) throw Error('已添加的示例工程离线，请先找回工程目录')
    if (existing) return { id, created: false }
    try {
      // The packaged desktop and DSH entries both use the same import
      // transaction and project lock. A custom radio fixture has its own root.
      if (root && root !== studyRoot) {
        const path = join(study.root, 'Motion.drawai')
        const inventory = await host.post('project-inventory', { path, ticket })
        if (inventory.id !== id || !inventory.timelineRevision) throw Error('示例工程不完整')
        await host.post('project-import', { ticket, title: study.title, path, version: inventory.version })
      } else await host.post('project-example', { ticket, id })
    } catch (error) {
      if ((await host.post('project-list')).projects?.some((v) => v.id === id && !v.offline))
        return { id, created: false }
      throw error
    }
    return { id, created: true }
  } finally { host.close() }
}

export const openRadio = (options) => openStudy({ ...options, key: 'radio' })
