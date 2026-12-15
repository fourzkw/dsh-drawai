// Host-only. Compile inert markup into the same editable graphic and clip
// operations as the workbench importer. Never pass raw page code to a stage.
import { parseFragment } from 'parse5'
import { compileWebScene, MAX_HTML_BYTES } from './web-scene.js'

const fields = new Set(['op', 'sourceId', 'clipId', 'name', 'role', 'startFrame', 'html'])
const codeFields = new Set(['op', 'sourceId', 'clipId', 'name', 'role', 'startFrame', 'durationFrames',
  'runtime', 'source', 'controls', 'seed', 'assets'])
const validId = (id) => typeof id === 'string' && /^[\p{L}\p{N}_-]{1,90}$/u.test(id) &&
  !['__proto__', 'constructor', 'prototype'].includes(id)

export function expandSceneEdits(operations, fps) {
  if (!Array.isArray(operations)) throw Error('需要编辑操作列表')
  if (operations.length > 200) throw Error('一次最多执行 200 个时间线操作')
  if (!operations.some((op) => ['create_web_scene', 'create_code_scene'].includes(op?.op))) return operations
  const edits = []
  let total = 0
  for (const item of operations) {
    const code = item?.op === 'create_code_scene'
    if (!code && item?.op !== 'create_web_scene') { edits.push(item); continue }
    const keys = code ? codeFields : fields
    if (Object.keys(item).some((key) => !keys.has(key))) throw Error(item.op + ' 含有未支持的字段')
    const { sourceId, clipId, html, name = sourceId, role = 'overlay', startFrame = 0 } = item
    if (!validId(clipId) || !validId(sourceId)) throw Error('请为自定义场景提供有效且唯一的 sourceId 和 clipId')
    if (!['main', 'overlay'].includes(role) || !Number.isSafeInteger(startFrame) || startFrame < 0 ||
        typeof name !== 'string' || name.length > 120) throw Error('场景名称、轨道或起始帧无效')
    if (code) {
      const { durationFrames = Math.round(fps * 3), runtime, source, controls, seed, assets } = item
      if (!Number.isSafeInteger(durationFrames) || durationFrames < 2 || durationFrames > 1e7)
        throw Error('代码场景需要有效的 durationFrames')
      total += Buffer.byteLength(JSON.stringify(item))
      if (total > 1024 * 1024) throw Error('一次操作的自定义场景合计不能超过 1 MiB')
      const graphic = { preset: 'code', program: { runtime, source, controls, seed, assets } }
      edits.push({ op: 'create_graphic', sourceId, name, durationFrames, graphic })
      edits.push({ op: 'insert_clip', clipId, shotId: sourceId, role, startFrame, durationFrames, newTrackId: clipId + '-layer' })
      continue
    }
    if (typeof html !== 'string' || !html.trim() || Buffer.byteLength(html) > MAX_HTML_BYTES)
      throw Error('每段 html 需要非空且不超过 192 KiB 的自包含场景')
    total += Buffer.byteLength(html)
    if (total > 1024 * 1024) throw Error('一次操作的 HTML 场景合计不能超过 1 MiB')
    const graphic = compileWebScene(parseFragment(html))
    const durationFrames = Math.max(2, Math.ceil(graphic.scene.duration * fps))
    edits.push({ op: 'create_graphic', sourceId, name, durationFrames, graphic })
    edits.push({ op: 'insert_clip', clipId, shotId: sourceId, role, startFrame, durationFrames, newTrackId: clipId + '-layer' })
  }
  if (edits.length > 200) throw Error('展开后最多 200 个操作，每个自定义场景占两项')
  return edits
}
