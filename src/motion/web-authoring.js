// Host-only. Both shorthand and explicit create_graphic operations go
// through the same passive parser. Raw markup is never sent to the stage.
import { parseFragment } from 'parse5'
import { compileWebScene, MAX_HTML_BYTES } from './web-scene.js'
import { CODE_FIELDS } from './code-scene.js'

const common = ['op', 'sourceId', 'clipId', 'name', 'role', 'startFrame', 'durationFrames', 'newTrackId']
const fields = new Set([...common, 'html'])
const codeFields = new Set([...common, ...CODE_FIELDS])
const validId = (id) => typeof id === 'string' && /^[\p{L}\p{N}_-]{1,90}$/u.test(id) &&
  !['__proto__', 'constructor', 'prototype'].includes(id)
const explicitHtml = (edit) => edit?.op === 'create_graphic' && edit.graphic?.preset === 'html' && Object.hasOwn(edit.graphic, 'html')

export function expandSceneEdits(operations, fps) {
  if (!Array.isArray(operations)) throw Error('需要编辑操作列表')
  if (operations.length > 200) throw Error('一次最多执行 200 个时间线操作')
  if (!operations.some((op) => explicitHtml(op) || ['create_web_scene', 'create_code_scene'].includes(op?.op))) return operations
  const edits = []
  let total = 0
  function compile(html) {
    if (typeof html !== 'string' || !html.trim() || Buffer.byteLength(html) > MAX_HTML_BYTES)
      throw Error('每段 html 需要非空且不超过 192 KiB 的自包含场景')
    total += Buffer.byteLength(html)
    if (total > 1024 * 1024) throw Error('一次操作的自定义场景合计不能超过 1 MiB')
    return compileWebScene(parseFragment(html))
  }
  for (const item of operations) {
    if (explicitHtml(item)) {
      const { html, ...options } = item.graphic
      if (Object.hasOwn(options, 'scene')) throw Error('HTML 场景不能同时提供 html 与 scene')
      const graphic = { ...compile(html), ...options }
      edits.push({ ...item, durationFrames: item.durationFrames ?? Math.max(2, Math.ceil(graphic.scene.duration * fps)), graphic })
      continue
    }
    const code = item?.op === 'create_code_scene'
    if (!code && item?.op !== 'create_web_scene') { edits.push(item); continue }
    const keys = code ? codeFields : fields
    const unknown = Object.keys(item).filter((key) => !keys.has(key))
    if (unknown.length) throw Error(item.op + ' 含有未支持的字段 ' + unknown.join('、').slice(0, 100) + '。可用字段 ' + [...keys].join('、'))
    const { sourceId, clipId, name = sourceId, role = 'overlay', startFrame = 0, newTrackId = clipId + '-layer' } = item
    if (!validId(clipId) || !validId(sourceId)) throw Error('请为自定义场景提供有效且唯一的 sourceId 和 clipId')
    if (item.newTrackId !== undefined && !validId(newTrackId)) throw Error('newTrackId 需要有效的轨道 ID')
    if (!['main', 'overlay'].includes(role) || !Number.isSafeInteger(startFrame) || startFrame < 0 ||
        typeof name !== 'string' || name.length > 120) throw Error('场景名称、轨道或起始帧无效')
    if (item.durationFrames !== undefined &&
        (!Number.isSafeInteger(item.durationFrames) || item.durationFrames < 2 || item.durationFrames > 1e7))
      throw Error((code ? '代码场景' : 'HTML 场景') + '需要有效的 durationFrames')
    let graphic
    if (code) {
      total += Buffer.byteLength(JSON.stringify(item))
      if (total > 1024 * 1024) throw Error('一次操作的自定义场景合计不能超过 1 MiB')
      graphic = { preset: 'code', program: Object.fromEntries(CODE_FIELDS.filter((key) => Object.hasOwn(item, key)).map((key) => [key, item[key]])) }
    } else graphic = compile(item.html)
    const durationFrames = code ? item.durationFrames ?? Math.round(fps * 3) : Math.max(2, Math.ceil(graphic.scene.duration * fps))
    edits.push({ op: 'create_graphic', sourceId, name, durationFrames, graphic })
    edits.push({ op: 'insert_clip', clipId, shotId: sourceId, role, startFrame, durationFrames: item.durationFrames ?? durationFrames, newTrackId })
  }
  if (edits.length > 200) throw Error('展开后最多 200 个操作，每个自定义场景占两项')
  return edits
}
