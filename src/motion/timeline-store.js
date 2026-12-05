// 时间线唯一底层存储：读取、结构校验、原子写盘和 revision 计算。
// 业务写入口必须经过 timeline-commit.js；这里只提供没有锁语义的读写原语。
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readTrack } from './audio.js'
import { validateProjectTimeline } from './commands.js'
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
  return normalizeTimeline(resolveSync(raw))
}

/** 原子写盘：先写同目录临时文件，再 rename 覆盖。写失败不会留下半份 timeline.json。 */
export function writeTimeline(dir, timeline, options = {}) {
  let resolved
  try {
    // 写入与读取走同一套规范：音轨先按 readTrack 补默认值、夹边界，再做同步解析。
    // 否则刚提交返回的 revision 会在下一次 readTimeline 时变化，AI 连续编辑随即撞版本冲突。
    resolved = normalizeTimeline(timeline)
    resolved.audio = readTrack(resolved)
    resolved = normalizeTimeline(resolveSync(resolved))
  } catch (cause) {
    const error = new Error('工程校验失败：' + (cause?.message || String(cause)))
    error.code = 'invalid_timeline'
    error.errors = [{ code: 'invalid_timeline', message: cause?.message || String(cause) }]
    error.cause = cause
    throw error
  }
  if (options.validate !== false) {
    const report = validateProjectTimeline(resolved)
    if (report.errors.length) {
      const error = new Error('工程校验失败：' + report.errors.map((item) => item.message).join('；'))
      error.code = 'invalid_timeline'
      error.errors = report.errors
      error.warnings = report.warnings
      throw error
    }
  }
  const indicator = timelineRevision(resolved)
  resolved.revision = indicator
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
