// 时间线唯一底层存储：读取、结构校验、原子写盘和 revision 计算。
// 业务写入口必须经过 timeline-commit.js；这里只提供没有锁语义的读写原语。
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readTrack } from './audio.js'
import { applyTimelineCommands, validateNormalizedProject } from './commands.js'
import { detachVideoPreviews } from './preview-media.js'
import { resolveSync } from './sync.js'
import { normalizeTimeline, timelineRevision } from './timeline.js'
import { parseProjectJson } from './json.js'

export const TIMELINE_FILE = 'timeline.json'

export function timelineExists(dir) {
  return existsSync(join(dir, TIMELINE_FILE))
}

export function readTimeline(dir) {
  const file = join(dir, TIMELINE_FILE)
  if (!existsSync(file)) throw new Error('工程缺少 timeline.json，请先运行 motion_project create')
  const raw = parseProjectJson(readFileSync(file, 'utf8'))
  if (!Array.isArray(raw.shots)) throw new Error('timeline.json 缺少 shots')
  raw.audio = readTrack(raw)
  return resolveSync(raw)
}

function validationError(report) {
  const error = new Error('工程校验失败：' + report.errors.map((item) => item.message).join('；'))
  error.code = 'invalid_timeline'
  error.errors = report.errors
  error.warnings = report.warnings
  return error
}

function checkedWarnings(timeline) {
  const report = validateNormalizedProject(timeline)
  if (report.errors.length) throw validationError(report)
  return report.warnings
}

function mergeWarnings(...groups) {
  const seen = new Set()
  const merged = []
  for (const group of groups) {
    for (const warning of Array.isArray(group) ? group : []) {
      const key = String(warning?.code || '') + '\n' + String(warning?.message || warning)
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(warning)
    }
  }
  return merged
}

// 预演与落盘使用同一份最终数据。命令层已校验整批，只复核音轨或同步实际改变的结果。
export function prepareTimeline(input, { operations, validate = true } = {}) {
  const batch = operations ? applyTimelineCommands(input, operations) : null
  let timeline
  let warnings = batch?.warnings || []
  try {
    timeline = batch ? batch.timeline : normalizeTimeline(input)
    detachVideoPreviews(timeline)
    if (validate && !batch) warnings = checkedWarnings(timeline)
    const audio = readTrack(timeline)
    if (validate && audio.length !== timeline.audio.length) throw new Error('音频素材路径无效')
    const changed = timeline.sync || JSON.stringify(audio) !== JSON.stringify(timeline.audio)
    timeline.audio = audio
    if (timeline.sync) timeline = resolveSync(timeline)
    if (validate && changed) warnings = mergeWarnings(warnings, checkedWarnings(timeline))
  } catch (cause) {
    if (cause.code === 'invalid_timeline') throw cause
    const error = validationError({ errors: [{ code: 'invalid_timeline', message: cause?.message || String(cause) }], warnings })
    error.cause = cause
    throw error
  }
  return { timeline, warnings, applied: batch?.applied || [] }
}

export function writeTimeline(dir, input, options) {
  const { timeline } = prepareTimeline(input, options)
  return writePreparedTimeline(dir, timeline, timelineRevision(timeline))
}

/** 仅由提交器在校验、锁定检查和版本比对后调用。 */
export function writePreparedTimeline(dir, resolved, revision) {
  resolved.revision = revision
  const file = join(dir, TIMELINE_FILE)
  const temp = join(dir, '.timeline-' + randomUUID() + '.tmp')
  try {
    writeFileSync(temp, JSON.stringify(resolved, null, 2) + '\n', 'utf8')
    renameSync(temp, file)
  } catch (error) {
    if (existsSync(temp)) rmSync(temp, { force: true })
    throw error
  }
  return resolved
}
