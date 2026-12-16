// DSH checks an immutable candidate outside the project lock. The real
// commit still compares the base revision and the reviewed candidate.
import { capturePilotReview } from './pilot-review.js'
import { sequenceInstances } from './sequence-instances.js'
import { codeFiles } from './code-scene.js'

function targets(timeline, ids) {
  const shots = new Map(timeline.shots.map((s) => [s.id, s]))
  const rows = []
  function add(tracks, origin, start, end) {
    for (const track of tracks) for (const clip of track.clips) {
      if (!ids.has(clip.shotId) || shots.get(clip.shotId)?.graphic?.preset !== 'code') continue
      const a = Math.max(start, origin + clip.startFrame)
      const b = Math.min(end, origin + clip.startFrame + clip.durationFrames)
      if (b > a) rows.push({ sourceId: clip.shotId, clipId: clip.id, start: a, end: b })
    }
  }
  add(timeline.tracks, 0, 0, timeline.durationInFrames)
  for (const item of sequenceInstances(timeline)) if (item.visible)
    add(shots.get(item.sourceId).sequence.tracks, item.origin, item.startFrame, item.endFrame)
  return rows
}

// Prefer a visible sample of every changed clip, then probe boundaries.
function samples(rows) {
  const frames = new Set()
  const covered = (row) => [...frames].some((v) => v >= row.start && v < row.end)
  for (const row of rows) {
    if (frames.size === 9) break
    if (!covered(row)) frames.add(Math.floor((row.start + row.end - 1) / 2))
  }
  for (const row of rows) for (const frame of [row.start, row.end - 1])
    if (frames.size < 9) frames.add(frame)
  return { frames: [...frames].sort((a, b) => a - b), unsampled: rows.filter((v) => !covered(v)).length }
}

function diagnostic(error, timeline, rows) {
  const message = String(error?.message || error).slice(0, 1200)
  const match = /代码场景 (\S+) · 帧 ([\d.]+) · ([^\n]*)/.exec(message)
  if (!match) return { message, hint: '检查预览环境、素材及工程诊断，再用同一版本重试。' }
  const [, clipId, frame, reason] = match
  const ids = new Set(rows.filter((v) => v.clipId === clipId).map((v) => v.sourceId))
  const sourceId = ids.size === 1 ? [...ids][0] : undefined
  const program = timeline.shots.find((s) => s.id === sourceId)?.graphic?.program
  const module = /模块 (\w+) · 第/.exec(reason)?.[1]
  const pass = /GLSL 通道 (\w+) ·/.exec(reason)?.[1]
  const file = module ? 'module.' + module : pass ? 'pass.' + pass : 'source'
  const line = Number(/第 (\d+) 行/.exec(reason)?.[1] || /ERROR:\s*\d+:(\d+)/.exec(reason)?.[1]) || undefined
  const buffer = program && codeFiles(program).find((v) => v.file === file)?.source
  const excerpt = line && buffer?.split('\n')[line - 1]?.slice(0, 180)
  const hint = /输入 /.test(reason) ? '检查 clipId、图层顺序、可见时段及纹理化支持。' :
    /超时/.test(reason) ? '限制循环次数与绘制规模，使用工程时间，不要等待外部任务。' :
    /GLSL/.test(reason) ? '检查 GLSL ES 3.00 语法和采样器名称，pass_ 只能引用更早的通道。' :
    '定位失败行，检查同步绘制逻辑、模块及已声明的库。'
  return { message: match[0], sourceId, clipId, localFrame: Number(frame), file, line, excerpt, hint }
}

// Only strip unambiguous transport wrappers, never rewrite the animation.
function unwrap(code, shader) {
  let result = /^ *~~~(?:js|javascript|glsl)?\s*\n([\s\S]*?)\n~~~\s*$/i.exec(code)?.[1] ?? code
  result = /^\s*\x60{3}(?:js|javascript|glsl)?[ \t]*\r?\n([\s\S]*?)\r?\n\s*\x60{3}\s*$/i.exec(result)?.[1] ?? result
  if (shader) result = result.replace(/^\s*#version[ \t]+300[ \t]+es[ \t]*\r?\n/, '')
  return result
}

export async function checkCodeBatch(dir, operations, options) {
  const ids = new Set()
  for (const op of operations) {
    if (op.op === 'update_code_scene' || (op.op === 'create_graphic' && op.graphic?.preset === 'code')) ids.add(op.sourceId)
    if (op.op === 'insert_clip' && options.timeline.shots.some((s) => s.id === op.shotId && s.graphic?.preset === 'code'))
      ids.add(op.shotId)
  }
  const repairs = options.repairs || []
  if (repairs.length > 2 || repairs.some((v) => !v || !ids.has(v.sourceId) || typeof v.source !== 'string' ||
      v.source.length > 131072 || Object.keys(v).some((k) => !['sourceId', 'file', 'source'].includes(k))))
    throw Error('codeRepairs 最多提供两个本批代码的修正版，只允许 sourceId、file、source')
  if (!ids.size) return
  const queue = repairs.slice()
  const attempts = []
  for (;;) {
    options.verify()
    const draft = await options.draft()
    if (draft.conflict) throw Error('revision conflict，工程版本已变化')
    const rows = targets(draft.timeline, ids)
    if (!rows.length) return { report: { status: 'unmounted', frames: [], hint: '代码没有可见实例，上轨后自动试绘。' } }
    const { frames, unsampled } = samples(rows)
    try {
      const { image, ...report } = await capturePilotReview(dir, draft.timeline, {
        frames, verify: options.verify, signal: options.signal, isolatedScenes: options.isolatedScenes,
      })
      return { image, revision: draft.revision, report: { status: 'passed', attempts, unsampled, ...report } }
    } catch (error) {
      options.verify()
      const issue = diagnostic(error, draft.timeline, rows)
      const { sourceId, file } = issue
      const program = draft.timeline.shots.find((s) => s.id === sourceId)?.graphic?.program
      const current = program && codeFiles(program).find((v) => v.file === file)?.source
      let replacement, kind
      if (current && attempts.length < 2 && operations.length < 200) {
        const clean = unwrap(current, program.runtime === 'shader')
        if (clean.trim() && clean !== current) {
          replacement = clean
          kind = 'unwrap'
        } else {
          const index = queue.findIndex((v) => v.sourceId === sourceId && (v.file ?? 'source') === file && v.source !== current)
          if (index >= 0) {
            replacement = queue.splice(index, 1)[0].source
            kind = 'supplied'
          }
        }
      }
      if (!replacement) return { report: { status: 'failed', attempts, issue, frames: [], requestedFrames: frames } }
      operations.push({ op: 'update_code_scene', sourceId, file, source: replacement })
      attempts.push({ ...issue, kind })
    }
  }
}
