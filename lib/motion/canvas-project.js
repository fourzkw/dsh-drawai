// 一个 .drawai 文档对应一个剪辑工程。工程身份只取文档的持久 project.id：
// 页面、文件名和它在工作区里的位置都只是展示信息，不能参与定位。

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { readTimeline, writeTimeline } from './project.js'
import { normalizeTimeline } from './timeline.js'

const locks = new Map()

export function canvasProjectToken(projectId) {
  const value = String(projectId || '').trim()
  if (!value) throw new Error('画布缺少持久文档 ID')
  if (/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(value)) return value
  return createHash('sha256').update(value).digest('hex').slice(0, 32)
}

export function canvasProjectDir(workspaceRoot, projectId) {
  if (!workspaceRoot) throw new Error('无法确定工作区')
  return join(workspaceRoot, '.drawai-motion', 'v2', 'canvas-' + canvasProjectToken(projectId))
}

export function blankTimeline(options = {}) {
  const width = Math.max(2, Math.round(Number(options.width) || 1920))
  const height = Math.max(2, Math.round(Number(options.height) || 1080))
  const fps = Math.max(1, Math.round(Number(options.fps) || 30))
  const durationInFrames = Math.max(1, Math.round(Number(options.durationInFrames) || fps * 5))
  return normalizeTimeline({
    version: 2, width, height, fps, durationInFrames,
    shots: [],
    tracks: [
      { id: 'main', name: '主镜头', kind: 'video', role: 'main', clips: [] },
      { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', clips: [] },
    ],
    audio: [],
  })
}

export function ensureCanvasProject(dir, options = {}) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const timelineFile = join(dir, 'timeline.json')
  if (!existsSync(timelineFile)) {
    mkdirSync(join(dir, 'assets'), { recursive: true })
    mkdirSync(join(dir, 'components'), { recursive: true })
    writeTimeline(dir, blankTimeline(options))
  }
  const manifestFile = join(dir, 'canvas-project.json')
  if (!existsSync(manifestFile) && options.projectId) {
    writeFileSync(manifestFile, JSON.stringify({
      format: 'drawai-motion-canvas-project',
      version: 2,
      projectId: String(options.projectId),
      at: new Date().toISOString(),
    }, null, 2) + '\n', 'utf8')
  }
  try {
    readTimeline(dir)
  } catch (error) {
    throw new Error('剪辑工程初始化失败：' + (error?.message || error))
  }
  return dir
}

export function appendTimelineSources(dir, sources) {
  const timeline = readTimeline(dir)
  const seen = new Set(timeline.shots.map((source) => source.id))
  for (const source of sources) {
    if (!source?.id || seen.has(source.id)) continue
    timeline.shots.push(source)
    seen.add(source.id)
  }
  return writeTimeline(dir, timeline)
}

/** 同一文档的入口/导入请求串行化，两个页面同时点也只建一个工程。 */
export async function withCanvasProjectLock(key, task) {
  const previous = locks.get(key) || Promise.resolve()
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const tail = previous.then(() => gate)
  locks.set(key, tail)
  await previous
  try {
    return await task()
  } finally {
    release()
    if (locks.get(key) === tail) locks.delete(key)
  }
}
