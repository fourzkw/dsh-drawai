import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { checkedPath, fingerprint } from '../project-transfer.js'
import { jobFilmPath } from '../motion/jobs.js'
import { withFileLease } from '../motion/file-lease.js'
import { candidateActions } from '../motion/candidates.js'
import { decisionHash, inspectCreativeDelivery } from '../motion/creative-guard.js'
import { expandSceneEdits } from '../motion/web-authoring.js'
import { commitTimeline } from '../motion/timeline-commit.js'
import { clipInterval, creativePolicyOf, recommendCreative } from '../motion/creative-policy.js'
import { LIGHT_FIELDS, MATERIAL_FIELDS, CAMERA_FIELDS } from '../motion/keyframes.js'
import { animationElements } from '../motion/graphics.js'
import { normalizeFrameRef, parseFrameRef, validateFrameRef, frameRefOperation } from '../motion/frame-ref.js'
import { readTimeline } from '../motion/project.js'
import { timelineRevision } from '../motion/timeline.js'
import { renderProject } from '../motion/render.js'
import { capturePilotReview, nativeOnly } from '../motion/pilot-review.js'
import { readConnection } from './connections.js'
import { glbSummary } from '../motion/glb.js'
import { createLocalEditor } from './local.js'

const scopedOps = candidateActions
const fullOps = [...scopedOps, 'create_graphic', 'create_web_scene', 'insert_clip', 'overwrite_clip', 'move_clip', 'split_clip',
  'trim_clip', 'add_transition', 'update_transition', 'delete_transition', 'delete_clip']
// This is an additional grant. Old connections, including whole-project
// editors, keep exactly their existing capabilities.
const timingOps = [...fullOps, 'add_caption', 'update_caption', 'delete_caption', 'update_audio']
const editOps = (scope) => scope.clipId ? scopedOps : scope.edit && scope.allowTiming === true ? timingOps : fullOps
const audioFields = ['from', 'durationInFrames', 'trimStart', 'gainDb', 'fadeIn', 'fadeOut', 'loop', 'duck']
const timingView = (v) => ({ type: 'cue', ...extract(v, ['id', 'role', 'muted', ...audioFields]) })
const presets = ['title', 'lowerThird', 'counter', 'bars', 'orbit', 'particles', 'three']
const scopeError = () => new Error('操作超出本次工程或片段授权')
const conflict = () => new Error('revision conflict，工程已变化，请重新检查后再提交')
const extract = (object, keys) => Object.fromEntries(keys.filter((key) => object?.[key] !== undefined).map((key) => [key, object[key]]))

function selectedClip(timeline, id) {
  const found = timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)
  if (!found) throw scopeError()
  return found
}

export function validateAgentOperations(operations, scope) {
  const allowed = editOps(scope)
  if (!Array.isArray(operations) || !operations.length || operations.length > 200) throw Error('需要 1 至 200 个编辑操作')
  for (const op of operations) {
    if (!allowed.includes(op?.op) || (scope.clipId && op.clipId !== scope.clipId)) throw scopeError()
    if (op.op === 'update_audio' && (!op.patch || Object.keys(op.patch).some((k) => !audioFields.includes(k)))) throw scopeError()
    if (op.op === 'add_caption' && !(typeof op.subtitleId === 'string' && op.subtitleId.trim()) &&
        !(typeof op.captionId === 'string' && op.captionId.trim())) throw Error('新增字幕需要指定 subtitleId，供试制和提交共同使用')
    if (op.op === 'update_clip' && Object.keys(op.patch || {}).some((k) =>
      !['appearance', 'transform', 'opacity', 'parameters'].includes(k))) throw scopeError()
    if (op.op === 'create_graphic' && (!presets.includes(op.graphic?.preset) || op.graphic.model === 'glb' ||
      op.graphic.glb || op.graphic.scene || op.graphic.animation)) throw scopeError()
  }
}

function overview(timeline, scope, args) {
  if (scope.clipId && args.clipId && args.clipId !== scope.clipId) throw scopeError()
  const id = scope.clipId || args.clipId
  const rows = timeline.tracks.flatMap((t) => t.clips.map((clip) => ({ track: t, clip })))
    .filter(({ clip }) => !id || clip.id === id)
  if (id && !rows.length) throw scopeError()
  const offset = args.offset ?? 0
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error('offset 必须为非负整数')
  const clips = rows.slice(offset, offset + 80).map(({ track, clip }) => {
    const source = timeline.shots.find((s) => s.id === clip.shotId)
    const detail = id ? {
      ...extract(clip, ['keyframes', 'elementKeyframes', 'appearance', 'parameters', 'transform']),
      graphic: extract(source?.graphic, ['preset', 'title', 'subtitle', 'model', 'color', 'accent', 'background',
        'glbTake', 'rate', 'loop', 'reverse',
        'surface', 'turns', 'yaw', 'roll', 'tilt', 'typography', 'texts', ...Object.keys(CAMERA_FIELDS), ...Object.keys(LIGHT_FIELDS), ...Object.keys(MATERIAL_FIELDS)]),
      ...(source?.graphic?.model === 'glb' && { geometry: glbSummary(source.graphic.glb) }),
      elements: animationElements(source).slice(0, 500).map((v) => extract(v, ['id', 'label'])),
    } : {}
    return { ...extract(clip, ['id', 'shotId', 'startFrame', 'durationFrames', 'opacity']),
      track: track.id, locked: !!track.locked, name: source?.name, type: source?.recipeId, ...detail }
  })
  const creative = creativePolicyOf(timeline)
  const preference = recommendCreative(timeline, args.capabilities, id)
  return { ...extract(timeline, ['width', 'height', 'fps', 'durationInFrames']), totalClips: rows.length,
    clips, ...(rows.length > offset + clips.length ? { nextOffset: offset + clips.length } : {}),
    creative: { ...extract(creative, ['mode', 'avoid', 'reference', 'direction']), preference, locks: (creative.locks || [])
      .filter((l) => !scope.clipId || l.id === scope.clipId).map((l) => extract(l, ['kind', 'id', 'reason'])) },
    allowedOperations: scope.edit ? editOps(scope) : scope.propose ? scopedOps : [] }
}

function checkFrame(timeline, clipId, frame) {
  if (!Number.isSafeInteger(frame) || frame < 0 || frame >= timeline.durationInFrames) throw Error('帧号超出时间线')
  if (clipId) {
    const { startFrame, endFrame } = clipInterval(selectedClip(timeline, clipId))
    if (frame < startFrame || frame >= endFrame) throw scopeError()
  }
}

// A reference identifies a location inside the current grant. It never
// selects a different project or expands the connection's permissions.
function agentFrameRef(action, args, scope) {
  if (args.frameRef === undefined) {
    if (args.keyframe !== undefined) throw Error('keyframe 需要 frameRef / keyframe requires frameRef')
    return null
  }
  const writing = ['edit', 'preview', 'propose'].includes(action)
  if (!writing && !['inspect', 'frame'].includes(action)) throw scopeError()
  const conflicts = ['operations', 'clipId', 'offset', 'frame', 'frames', 'ids', 'range', 'query', 'select', 'codeRepairs']
  if (conflicts.some(k => args[k] !== undefined) || writing !== (args.keyframe !== undefined))
    throw Error('帧锚点编辑只传 frameRef 和 keyframe / Use frameRef alone for inspection or with keyframe for edits. Omit other targets and operations.')
  const ref = typeof args.frameRef === 'string' ? parseFrameRef(args.frameRef) : normalizeFrameRef(args.frameRef)
  if (ref.projectId !== scope.projectId || (scope.clipId && ref.clipId !== scope.clipId)) throw scopeError()
  if (args.baseRevision !== undefined && args.baseRevision !== ref.revision) throw conflict()
  return ref
}

// The renderer can choose a compatibility fallback for user-operated projects.
// Unattended clients are restricted to the native compositor and cannot start
// a project script, even if the optional compatibility engine is installed.
export { nativeOnly }

export async function captureAgentFrame(dir, timeline, frame, signal) {
  nativeOnly(timeline, 'still')
  let image
  const handle = renderProject(dir, { timeline, operation: 'still', backend: 'drawai', frames: [frame], signal,
    onStill: (_, bytes) => { image = Buffer.from(bytes) } })
  const result = await handle.promise
  if (!image?.length || image.length > 16 * 1024 * 1024) throw Error('参考帧过大或未完成')
  return { image, frame, sha256: result.frames[0].sha256, compositor: result.frames[0].compositor, backend: handle.backend }
}

function getReceipt(root, principal, requestId) {
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(requestId)) throw scopeError()
  try {
    const file = checkedPath(root, join(root, 'requests', fingerprint(principal + '/' + requestId) + '.json'))
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    if (saved.method !== 'export' || !saved.result?.jobId) throw scopeError()
    return saved.result
  } catch { throw Error('该授权下没有对应的导出请求') }
}

// Receipts are separate from project content. The same request cannot race
// through two processes, re-run a move, or start a second export.
async function once(root, principal, method, args, action, signal) {
  const { requestId } = args
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(requestId)) throw Error('需提供唯一 requestId，最多 96 个字母、数字、短横线或下划线')
  const folder = checkedPath(root, join(root, 'requests'), true)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const hash = decisionHash({ principal, method, args })
  const file = checkedPath(root, join(folder, fingerprint(principal + '/' + requestId) + '.json'), true)
  return withFileLease(folder, async () => {
    if (existsSync(file)) {
      const saved = JSON.parse(readFileSync(checkedPath(root, file), 'utf8'))
      if (saved.hash !== hash) throw Error('requestId 已用于另一操作')
      return { ...saved.result, replayed: true }
    }
    signal?.throwIfAborted()
    const result = await action()
    const tmp = join(folder, randomUUID() + '.tmp')
    try {
      writeFileSync(tmp, JSON.stringify({ hash, method, result }), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(tmp, file)
    } finally { try { unlinkSync(tmp) } catch {} }
    return result
  }, { signal })
}

export async function connectAgent(options) {
  const { connection } = options
  const scope = connection ? readConnection(connection) : { ...options }
  const { projectId, clipId, edit, propose, allowExport, allowTiming = false } = scope
  if (!projectId || (clipId && allowExport) || typeof allowTiming !== 'boolean' ||
      (allowTiming && (!edit || clipId))) throw scopeError()
  const principal = connection || decisionHash({ projectId, clipId: clipId || '', edit: !!edit, propose: !!propose,
    allowExport: !!allowExport, ...(allowTiming && { allowTiming }) })
  const canWrite = propose || edit || allowExport
  const owner = connection && decisionHash(scope)
  let active = true
  const verify = () => {
    if (!active || (connection && decisionHash(readConnection(connection)) !== owner)) throw scopeError()
  }
  const local = createLocalEditor({ readOnly: !canWrite, native: true,
    agentAccess: { principal, verify, clipId, author: scope.label || 'DrawAI CLI' } })
  const close = () => { active = false; local.close() }
  let project, session
  try {
    project = await local.open(projectId)
    session = await local.post('workbench-session', { path: project.path })
    if (clipId) selectedClip(readTimeline(session.dir), clipId)
  } catch (error) { close(); throw error }
  const { dir } = session
  const root = dirname(project.path)
  const token = new URL(session.url, 'http://localhost').searchParams.get('token')
  const workbench = (action, args) => local.post(action, { ...args, token }, '/drawai/workbench/api')
  const motion = async (args, signal) => {
    const result = await local.tool('motion_edit', { ...args, path: project.path }, signal)
    return JSON.parse(result.details)
  }
  async function load() {
    verify()
    const current = await local.post('read', { path: project.path })
    if (current.projectId !== projectId) throw scopeError()
    checkedPath(root, join(dir, 'timeline.json'))
    const timeline = readTimeline(dir)
    if (clipId) selectedClip(timeline, clipId)
    return { timeline, revision: timelineRevision(timeline), title: current.globalProject?.title || project.title }
  }
  const grant = { projectId, ...(clipId && { clipId }), edit: !!edit, propose: !!(propose || edit), export: !!allowExport,
    ...(allowTiming && { timing: true }) }
  const monitors = new Map()
  const running = (job) => ['queued', 'running'].includes(job.status)
  async function report(receipt) {
    const job = (await workbench('job', { jobId: receipt.jobId })).job
    if (job.timelineRevision !== receipt.revision || receipt.projectId !== projectId) throw scopeError()
    if (job.status === 'done' && (!job.outputOwned || job.output !== jobFilmPath(dir, job.id) ||
        !existsSync(checkedPath(root, job.output)))) throw Error('交付文件丢失或版本不符，请核对任务记录')
    verify()
    return { ...receipt, ...extract(job, ['status', 'backend', 'phase', 'progress', 'error', 'historyWarning']),
      ...(running(job) ? { canCancel: !!job.cancelHere } : {}),
      ...(job.status === 'done' && extract(job, ['frames', 'output', 'mixError'])) }
  }

  async function monitor(receipt, signal) {
    for (;;) {
      try {
        verify()
        signal?.throwIfAborted()
        const job = await report(receipt)
        if (!running(job)) return job
      } catch (error) {
        await workbench('cancel', { jobId: receipt.jobId }).catch(() => {})
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, 400))
    }
  }

  async function stopBackground() {
    const tasks = [...monitors.values()]
    for (const task of tasks) task.controller.abort(new Error('Agent 已断开'))
    await Promise.allSettled(tasks.map((task) => task.work))
  }

  async function call(action, args = {}, signal, persistent = false) {
    if (!args || Array.isArray(args) || typeof args !== 'object') throw Error('参数必须是 JSON 对象')
    signal?.throwIfAborted()
    const { timeline, revision, title } = await load()
    const state = { projectId, revision }
    const ref = agentFrameRef(action, args, scope)
    const target = () => validateFrameRef(ref, { timeline, projectId, currentRevision: revision })
    // Resolve writes inside once(): a successful retry must return its saved
    // receipt, even though that first write has advanced the timeline.
    function edits() {
      const operations = ref ? [frameRefOperation(target(), args.keyframe)] : args.operations
      validateAgentOperations(operations, action === 'propose' ? { ...scope, allowTiming: false } : scope)
      return operations
    }
    const requireBase = () => {
      const base = ref?.revision ?? args.baseRevision
      if (!base) throw Error('请先 inspect，提交需要 baseRevision')
      if (base !== revision) throw conflict()
    }
    if (action === 'inspect') {
      const hit = ref && target()
      return { ...state, title, grant, ...overview(timeline, scope, ref ? { ...args, clipId: ref.clipId } : args),
        ...(ref && { frameRef: ref }),
        ...(allowTiming && hit?.cue && { caption: extract(hit.cue, ['id', 'text', 'startFrame', 'endFrame']) }) }
    }
    if (action === 'materials' && !clipId) {
      const offset = args.offset ?? 0
      if (!Number.isSafeInteger(offset) || offset < 0) throw Error('offset 必须为非负整数')
      const assets = timeline.shots.filter((s) => ['video', 'image', 'scene', 'graphic', 'sequence'].includes(s.recipeId))
        .map((s) => ({ ...extract(s, ['id', 'name', 'sourceDurationFrames']), type: s.recipeId, preset: s.graphic?.preset }))
      const audio = (timeline.audio || []).map((v) => allowTiming ? timingView(v) :
        { type: 'cue', ...extract(v, ['id', 'from', 'durationInFrames', 'role', 'muted']) })
      const captions = allowTiming ? (timeline.subtitles || []).map((v) => ({ type: 'caption',
        ...extract(v, ['id', 'text', 'startFrame', 'endFrame', 'audioCueId', 'style', 'wordTimingSource']) })) : []
      const rows = [...assets, ...audio, ...captions]
      const { requirements } = creativePolicyOf(timeline)
      return { ...state, total: rows.length, items: rows.slice(offset, offset + 80),
        ...(rows.length > offset + 80 && { nextOffset: offset + 80 }),
        requirements: { ...extract(requirements, ['texts', 'threeD', 'durationFrames', 'minLayers', 'audioRoles']),
          assets: (requirements.assets || []).map((item) => item.id) },
        issues: inspectCreativeDelivery(dir, timeline) }
    }
    async function scopedCandidates() {
      const { candidates } = await motion({ action: 'proposals' }, signal)
      return candidates.filter((c) => !clipId || c.clipId === clipId)
    }
    if ((action === 'assignments' || action === 'assignment') && grant.propose) {
      const result = await motion({ action, ...extract(args, ['taskAction', 'assignmentId', 'claimId', 'requestId']) }, signal)
      verify()
      return result
    }
    if (action === 'proposals' && grant.propose) return { ...state, candidates: await scopedCandidates() }
    if (action === 'propose' && grant.propose) {
      return once(root, principal, action, args, async () => {
        requireBase()
        verify()
        const result = await motion({ action, requestId: args.requestId, baseRevision: revision,
          ...extract(args, ['assignmentId', 'claimId']),
          operations: edits(), description: String(args.description || '').slice(0, 400) }, signal)
        return { ...state, candidate: result.candidate }
      }, signal)
    }
    const capture = async (video, range, allowCompare, operations) => {
      const frame = ref?.globalFrame ?? args.frame
      if (frame !== undefined && args.frames !== undefined) throw Error('请只指定 frame 或 frames')
      if (args.compare !== undefined && typeof args.compare !== 'boolean') throw Error('compare 必须是布尔值')
      if (args.compare && !allowCompare) throw Error('对照需要一个候选或试制草稿')
      const validate = async () => { if ((await load()).revision !== revision) throw conflict() }
      if (frame !== undefined) {
        checkFrame(video, clipId, frame)
        if (range && (frame < range.startFrame || frame >= range.endFrame)) throw scopeError()
        if (!args.compare) {
          const result = await captureAgentFrame(dir, video, frame, signal)
          await validate()
          return result
        }
      }
      return capturePilotReview(dir, video, { signal, range, scoped: !!range, verify: validate,
        operations, frames: frame !== undefined ? [frame] : args.frames, compare: args.compare, previous: timeline })
    }
    if (action === 'frame') {
      if (ref) target()
      if (args.baseRevision) requireBase()
      let video = timeline
      let range = clipId ? clipInterval(selectedClip(timeline, clipId)) : undefined
      if (args.candidateId !== undefined) {
        if (!grant.propose || !(await scopedCandidates()).some((c) =>
          c.id === args.candidateId && (!ref || c.clipId === ref.clipId))) throw scopeError()
        const preview = await workbench('review-candidate', { id: args.candidateId })
        if (preview.revision !== revision) throw conflict()
        const { startFrame, endFrame } = preview.candidate.range
        range = range ? { startFrame: Math.max(range.startFrame, startFrame), endFrame: Math.min(range.endFrame, endFrame) }
          : { startFrame, endFrame }
        video = preview.timeline
      }
      const output = await capture(video, range, args.candidateId !== undefined)
      return { ...state, ...output }
    }
    // Run the same command validation, creative locks and availability checks
    // as a commit. Render this in-memory timeline only. Recheck revision
    // after capture so callers never compare the wrong pair of versions.
    if (action === 'preview') {
      if (!edit || clipId) throw scopeError()
      requireBase()
      const operations = edits()
      const draft = await commitTimeline(dir, { dryRun: true, baseRevision: revision,
        operations: expandSceneEdits(operations, timeline.fps) })
      if (draft.conflict) throw conflict()
      verify()
      const output = await capture(draft.timeline, undefined, true, operations)
      const ids = new Set(operations.filter((v) => v.op === 'update_audio').map((v) => v.cueId))
      return { ...state, ...output, draftRevision: draft.revision, applied: draft.applied.length,
        ...(allowTiming && ids.size > 0 && { audioReview: {
          before: timeline.audio.filter((v) => ids.has(v.id)).map(timingView),
          after: draft.timeline.audio.filter((v) => ids.has(v.id)).map(timingView),
          note: '仅对照参数。拼图不含声音，请在工作台试听或导出后核对混音。' } }),
        warnings: draft.warnings, issues: inspectCreativeDelivery(dir, draft.timeline) }
    }
    if (action === 'assist') {
      if (clipId) throw scopeError()
      const result = await motion({ action: 'assist', assist: extract(args, ['sections', 'startFrame', 'totalFrames', 'autoPlace']) }, signal)
      if (result.revision !== revision) throw conflict()
      return { ...state, ...extract(result, ['revision', 'operations', 'ranges', 'schedule', 'placementReview', 'warnings', 'notes', 'issues']) }
    }
    if (action === 'edit') {
      if (!edit) throw scopeError()
      if (args.dryRun !== undefined && typeof args.dryRun !== 'boolean') throw Error('dryRun 必须是布尔值')
      const apply = async () => {
        requireBase()
        verify()
        signal?.throwIfAborted()
        const result = await motion({ action: 'apply', baseRevision: revision, operations: edits(),
          dryRun: args.dryRun === true, description: String(args.description || 'DrawAI Agent').slice(0, 400) }, signal)
        return { projectId, ...extract(result, ['revision', 'previousRevision', 'dryRun', 'transactionId', 'warnings']),
          ...(ref && { frameRef: args.dryRun ? ref : { ...ref, revision: result.revision } }),
          applied: result.applied?.length || 0 }
      }
      return args.dryRun === true ? apply() : once(root, principal, action, args, apply, signal)
    }
    if (allowExport && !clipId && (action === 'export_status' || action === 'export_cancel')) {
      const receipt = getReceipt(root, principal, args.requestId)
      const job = await report(receipt)
      if (action === 'export_cancel' && running(job)) {
        if (!job.canCancel) throw Error('请在发起导出的连接取消任务')
        verify()
        await workbench('cancel', { jobId: receipt.jobId })
        return report(receipt)
      }
      return job
    }
    if (action === 'export' && allowExport && !clipId) {
      if (args.wait !== undefined && typeof args.wait !== 'boolean') throw Error('wait 需要布尔值')
      if (!persistent && args.wait === false) throw Error('后台导出需要持续运行的 MCP 连接')
      // Waiting policy does not change the identity of the rendered film.
      const { wait, ...input } = args
      const receipt = await once(root, principal, action, input, async () => {
        requireBase()
        verify()
        nativeOnly(timeline, 'full')
        const { job } = await workbench('render', { baseRevision: revision, backend: 'drawai', format: 'film' })
        return { ...state, jobId: job.id }
      }, signal)
      if (wait === false) {
        const job = await report(receipt)
        if (job.canCancel && !monitors.has(job.jobId)) {
          const controller = new AbortController()
          const work = monitor(receipt, controller.signal).catch(() => {}).finally(() => monitors.delete(job.jobId))
          monitors.set(job.jobId, { controller, work })
        }
        return job
      }
      const job = await monitor(receipt, signal)
      if (job.status !== 'done') throw Error(job.error || ('导出未完成 ' + job.status))
      return job
    }
    throw scopeError()
  }
  return { call, close, grant, stopBackground }
}
