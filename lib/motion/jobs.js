// 异步任务表：让"开始渲染"立刻返回，把等待交给下一次工具调用。
//
// 之前 58 分钟里有 24.8 分钟是一次次 `Start-Sleep 100` 睡出来的。
// 规矩很简单：任何超过 5 秒的动作都返回 jobId，绝不 await 到结束。

import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { withFileLease } from './file-lease.js'
import { join, resolve } from 'node:path'
import { parseProjectJson } from './json.js'

const JOB_OUTPUT_NAMES = new Set(['film.mp4', 'pilot.mp4', 'still.mp4'])

/** 每个渲染任务独占输出目录；不能用固定的 .out/film.mp4，否则下一次导出会覆盖上一版。 */
export function jobOutputPath(dir, jobId, name = 'film.mp4') {
  const file = JOB_OUTPUT_NAMES.has(name) ? name : 'film.mp4'
  return join(dir, '.out', 'jobs', String(jobId), file)
}

export function jobFilmPath(dir, jobId) {
  return jobOutputPath(dir, jobId, 'film.mp4')
}

const active = (job) => ['queued', 'running'].includes(job?.status)
const ownedId = /^job-[a-z0-9]+-[0-9a-f]{16}$/

// Playback and inspection both use the project's job record, never a path
// supplied by the browser. Refuse links that redirect a job outside its folder.
export function ownedMovieFile(dir, job) {
  if (!job || !ownedId.test(job.id) || job.status !== 'done' || job.outputOwned !== true ||
      !['film', 'pilot'].includes(job.kind) || !job.output) throw new Error('成片不存在')
  const name = job.kind === 'film' ? 'film.mp4' : 'pilot.mp4'
  const file = jobOutputPath(dir, job.id, name)
  if (resolve(job.output) !== resolve(file) || !lstatSync(file, { throwIfNoEntry: false })?.isFile() ||
      realpathSync(file) !== jobOutputPath(realpathSync(dir), job.id, name)) throw new Error('成片路径无效')
  return file
}

const marker = (dir, id) => join(dir, '.out', id + '.active')
function abandon(dir, job) {
  if (!active(job)) return job
  // Older builds did not record the process. Do not steal an export which
  // may still be running in an older client. It can be reviewed separately.
  if (!Number.isSafeInteger(job.ownerPid) || job.ownerPid <= 0 || !ownedId.test(job.id)) return job
  let alive = existsSync(marker(dir, job.id))
  if (alive) {
    try { process.kill(job.ownerPid, 0) }
    catch (error) { if (error.code === 'ESRCH') alive = false }
  }
  if (alive) return job
  return {
    ...job, status: 'interrupted', phase: 'interrupted', output: null, outputOwned: false,
    message: '', error: '上次导出进程已退出。请核对已保存的版本，再重新导出。之前完成的成片仍保留。',
  }
}

function retire(job) {
  if (!ownedId.test(job.id)) return
  try { unlinkSync(marker(job.dir, job.id)) } catch { /* a terminal status takes precedence */ }
}

export class RenderJobs {
  constructor() {
    this.jobs = new Map()
  }

  file(dir) {
    return join(dir, '.out', 'jobs.json')
  }

  load(dir, { strict = false } = {}) {
    try {
      if (!existsSync(this.file(dir))) return []
      const raw = parseProjectJson(readFileSync(this.file(dir), 'utf8'))
      if (!Array.isArray(raw) || raw.some((job) => typeof job?.id !== 'string')) throw new Error('导出记录格式无效')
      return raw.map((job) => abandon(dir, job))
    } catch (error) {
      if (strict) throw error
      return []
    }
  }

  save(job) {
    const { dir } = job
    const list = this.load(dir, { strict: true }).filter((item) => item.id !== job.id)
    const file = this.file(dir)
    const tmp = file + '.' + randomUUID() + '.tmp'
    list.push({ ...job, _cancel: undefined })
    try {
      writeFileSync(tmp, JSON.stringify(list.slice(-40), null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
      renameSync(tmp, file)
    } finally {
      try { unlinkSync(tmp) } catch { /* already published */ }
    }
  }

  // Only reservation is serialized. The lease is released before rendering,
  // so ongoing editors and read-only progress queries never wait for a film.
  async create(init) {
    const dir = init.dir
    const out = join(dir, '.out')
    mkdirSync(out, { recursive: true })
    if (lstatSync(out).isSymbolicLink()) throw Error('导出目录不能是链接')
    return withFileLease(out, () => {
      const file = this.file(dir)
      if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw Error('任务记录不能是链接')
      let records, preserved
      try { records = this.load(dir, { strict: true }) }
      catch (error) {
        if (error.code) throw error
        preserved = 'jobs.invalid-' + randomUUID() + '.json'
        renameSync(file, join(out, preserved))
        records = []
      }
      const running = records.find(active)
      if (running) throw Object.assign(Error('这个工程已有渲染任务在跑：' + running.id), { code: 'render_busy' })
      const job = {
        id: 'job-' + Date.now().toString(36) + '-' + randomUUID().replaceAll('-', '').slice(0, 16),
        kind: init.kind || 'render', dir, nodeId: init.nodeId, ownerPid: process.pid,
        status: 'queued', phase: 'queued', progress: 0, createdAt: new Date().toISOString(),
        endedAt: null, output: null, error: null,
        ...(preserved && { historyWarning: '旧任务记录损坏，原文件已保留为 ' + preserved }),
      }
      writeFileSync(marker(dir, job.id), '', { flag: 'wx', mode: 0o600 })
      try { this.save(job) } catch (error) { retire(job); throw error }
      for (const previous of records) {
        if (previous.status === 'interrupted') retire({ ...previous, dir })
      }
      this.jobs.set(job.id, job)
      return job
    })
  }

  update(job, patch) {
    if (!active(job)) return job
    Object.assign(job, patch)
    try { this.save(job) }
    catch (error) {
      if (active(job)) throw error
      // A full volume cannot leave a permanent busy flag. The prior JSON
      // remains intact. A different host sees the missing marker on re-open.
      job.historyWarning = '本次导出记录写入失败，请检查剩余空间。' + error.message
    } finally {
      if (!active(job)) {
        retire(job)
        delete job._cancel
      }
    }
    return job
  }

  progress(job, phase, value, message) {
    if (!active(job)) return job
    const changed = phase && phase !== job.phase
    if (phase) job.phase = phase
    if (message) job.message = message
    else if (changed) job.message = ''
    if (Number.isFinite(value)) job.progress = value
    if (changed) {
      try { this.save(job) } catch { /* retry on next phase, retain last complete record */ }
    }
    return job
  }

  attach(job, handle) {
    job._cancel = handle.cancel
    const finish = (patch) => {
      if (active(job)) this.update(job, { ...patch, endedAt: new Date().toISOString() })
    }
    handle.promise.then(
      (result) => finish({ status: 'done', phase: 'done', progress: 1, output: handle.output, frames: result.frames || null,
        mix: result.mix || null, mixError: result.mixError || null, browser: result.browser || null,
        ...(result.evidence && { evidence: result.evidence }),
        ...(result.frameReuse && { frameReuse: result.frameReuse }),
        ...(result.export ? { export: result.export } : {}) }),
      (error) => finish({ status: 'failed', phase: 'failed', error: error?.message || String(error) }),
    )
    try {
      this.update(job, { status: 'running', phase: handle.backend === 'drawai' ? 'browser' : 'bundling',
        ...(handle.backend && { backend: handle.backend }) })
    } catch (error) {
      this.cancel(job.id)
      throw error
    }
    return job
  }

  get(id) {
    return this.jobs.get(id) || null
  }

  list(dir) {
    const rows = new Map(this.load(dir).map((item) => [item.id, item]))
    for (const job of this.jobs.values()) if (job.dir === dir) rows.set(job.id, { ...job, _cancel: undefined })
    return [...rows.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  }

  // A late completion from another cut must not replace a matching film.
  // Missing or moved exports stay in history but cannot be used for a review.
  filmFor(dir, revision, file) {
    let previous
    for (const job of this.list(dir)) {
      if (job.kind !== 'film' || job.status !== 'done' || !job.outputOwned) continue
      if (previous && job.timelineRevision !== revision) continue
      let path
      try { path = ownedMovieFile(dir, job) } catch { continue }
      if (file && resolve(file) !== resolve(path)) continue
      if (revision && job.timelineRevision === revision) return { film: job, stale: false }
      previous ??= job
    }
    return { previous, stale: !!previous }
  }

  cancel(id) {
    const job = this.jobs.get(id)
    if (!active(job)) return false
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
