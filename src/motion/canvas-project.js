// 一个 .drawai 文档对应一个剪辑工程。工程身份只取文档的持久 project.id：
// 页面、文件名和它在工作区里的位置都只是展示信息，不能参与定位。

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { commitTimeline } from './timeline-commit.js'
import { newCreativePolicy } from './creative-policy.js'
import { normalizeTimeline } from './timeline.js'
import { withCanvasProjectLock } from './project-lock.js'

export { withCanvasProjectLock } from './project-lock.js'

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
    version: 2, width, height, fps, durationInFrames, creative: newCreativePolicy(),
    shots: [],
    tracks: [
      { id: 'main', name: '主镜头', kind: 'video', role: 'main', clips: [] },
      { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', clips: [] },
    ],
    audio: [],
  })
}

export async function ensureCanvasProject(dir, options = {}) {
  return withCanvasProjectLock(options.lockKey || dir, async () => {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    mkdirSync(join(dir, 'assets'), { recursive: true })
    mkdirSync(join(dir, 'components'), { recursive: true })
    const committed = await commitTimeline(dir, {
      assumeLock: true,
      createIfMissing: true,
      timeline: blankTimeline(options),
    })
    const manifestFile = join(dir, 'canvas-project.json')
    if (!existsSync(manifestFile) && options.projectId) {
      writeFileSync(manifestFile, JSON.stringify({
        format: 'drawai-motion-canvas-project',
        version: 2,
        projectId: String(options.projectId),
        at: new Date().toISOString(),
      }, null, 2) + '\n', 'utf8')
    }
    return { dir, created: committed.created === true }
  })
}
