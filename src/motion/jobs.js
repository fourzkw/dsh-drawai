// 异步任务表：让"开始渲染"立刻返回，把等待交给下一次工具调用。
//
// 之前 58 分钟里有 24.8 分钟是一次次 `Start-Sleep 100` 睡出来的。
// 规矩很简单：任何超过 5 秒的动作都返回 jobId，绝不 await 到结束。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseProjectJson } from './json.js'

let sequence = 0

const JOB_OUTPUT_NAMES = new Set(['film.mp4', 'pilot.mp4', 'still.mp4'])

/** 每个渲染任务独占输出目录；不能用固定的 .out/film.mp4，否则下一次导出会覆盖上一版。 */
export function jobOutputPath(dir, jobId, name = 'film.mp4') {
  const file = JOB_OUTPUT_NAMES.has(name) ? name : 'film.mp4'
  return join(dir, '.out', 'jobs', String(jobId), file)
}

export function jobFilmPath(dir, jobId) {
  return jobOutputPath(dir, jobId, 'film.mp4')
}

export class RenderJobs {
  constructor() {
    this.jobs = new Map()
  }

  file(dir) {
    return join(dir, '.out', 'jobs.json')
  }

  load(dir) {
    try {
      if (!existsSync(this.file(dir))) return []
      const raw = parseProjectJson(readFileSync(this.file(dir), 'utf8'))
      return Array.isArray(raw) ? raw : []
    } catch { return [] }
  }

  save(job) {
    const dir = job.dir
    if (!dir) return
    mkdirSync(join(dir, '.out'), { recursive: true })
    const list = this.load(dir).filter((item) => item.id !== job.id)
    list.push(job)
    writeFileSync(this.file(dir), JSON.stringify(list.slice(-40), null, 2) + '\n', 'utf8')
  }

  create(init) {
    sequence += 1
    const job = {
      id: 'job-' + Date.now().toString(36) + '-' + sequence,
      kind: init.kind || 'render',
      dir: init.dir,
      nodeId: init.nodeId,
      status: 'queued',
      phase: 'queued',
      progress: 0,
      createdAt: new Date().toISOString(),
      endedAt: null,
      output: null,
      error: null,
    }
    this.jobs.set(job.id, job)
    this.save(job)
    return job
  }

  update(job, patch) {
    Object.assign(job, patch)
    this.save(job)
    return job
  }

  // 进度只在内存里刷：每 1% 写一次盘既慢又没意义。
  progress(job, phase, value, message) {
    const changed = phase && phase !== job.phase
    if (phase) job.phase = phase
    if (message) job.message = message
    else if (changed) job.message = ''
    if (Number.isFinite(value)) job.progress = value
    if (changed) this.save(job)
    return job
  }

  // 把一次 renderProject 的句柄挂到 job 上，状态变化全部写回表。
  attach(job, handle) {
    job._cancel = handle.cancel
    this.update(job, { status: 'running', phase: handle.backend === 'drawai' ? 'browser' : 'bundling', ...(handle.backend ? { backend: handle.backend } : {}) })
    handle.promise.then(
      (result) => {
        if (job.status === 'canceled') return
        this.update(job, { status: 'done', phase: 'done', progress: 1, endedAt: new Date().toISOString(), output: handle.output, frames: result.frames || null,
          mix: result.mix || null, mixError: result.mixError || null, browser: result.browser || null,
          ...(result.export ? { export: result.export } : {}) })
      },
      (error) => {
        if (job.status === 'canceled') return
        this.update(job, { status: 'failed', phase: 'failed', endedAt: new Date().toISOString(), error: error.message || String(error) })
      },
    )
    return job
  }

  get(id) {
    return this.jobs.get(id) || null
  }

  list(dir) {
    const fromDisk = this.load(dir)
    const height = new Map(fromDisk.map((item) => [item.id, item]))
    for (const job of this.jobs.values()) if (job.dir === dir) height.set(job.id, { ...job, _cancel: undefined })
    return [...height.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  }

  cancel(id) {
    const job = this.jobs.get(id)
    if (!job) return false
    job._cancel?.()
    this.update(job, { status: 'canceled', phase: 'canceled', endedAt: new Date().toISOString() })
    return true
  }
}

/**
 * 回填时该取哪一种任务。主视频节点（建过工程的）等的是整片 film；
 * 另建的「样片」节点等的是 pilot。调用方显式给了 source 就以它为准。
 *
 * 以前没有这个区分：apply 只找"最新一版 film"，而样片 range 渲染写的也是 film.mp4，
 * 于是 4 秒样片会被当成整片写进主节点。
 */
export function applyJobKind({ source, targetHasProject }) {
  if (source === 'pilot' || source === 'film') return source
  return targetHasProject ? 'film' : 'pilot'
}
