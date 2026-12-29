/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
import { contentHash } from './mxfile.js'
import { writeCanvasText } from './wsl-canvas.js'
import {
  parseCanvas as parseMxfile, applyCanvas as applyDocToMxfile, buildCanvas as buildMxfile,
  isCanvasPath, isNativeCanvasPath, nativeCanvasPath, exportCanvasToMxfile, migrateMxfile,
} from './canvas-format.js'
import { emptyDocument, normalizeDocument } from './document-core.js'
import { readTimeline } from './motion/project.js'
import { timelineRevision } from './motion/timeline.js'
import { projectHistory, restoreProjectVersion } from './project-versions.js'
import { codexConfig, createConnection, listConnections, revokeConnection } from './studio/connections.js'
import { createProjectLibrary } from './project-library.js'
import { commitTimeline } from './motion/timeline-commit.js'

// Session policy, path resolution and document writes share the same project grants.
export function createHostCanvas({ fs, sandboxPolicy, getSession, remoteOf, directory, userData, documents, locale }) {
  const library = createProjectLibrary({
    sessionOf, policyFor, directory, userData, remoteOf,
    grantRoot: sandboxPolicy?.registerWritableRoot?.bind(sandboxPolicy),
    grantRead: sandboxPolicy?.registerReadableRoot?.bind(sandboxPolicy),
  })

  function sessionOf(sessionId) {
    try {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
      const session = getSession(sessionId)
      return session === undefined || session === null ? undefined : session
    } catch (error) {
      return undefined
    }
  }

  /**
   * 按**调用会话**解析沙箱策略。
   * 不带 request 的 resolve() 是"无会话"回退，workspaceRoot 会落到部署默认（process.cwd()），
   * 那样工作区文件不在可写根内，writeText 会被 FS_SANDBOX_DENIED 拒掉。
   * 带上 session 后，会话的不可变 cwd 成为可写边界 —— 这不是提权，部署设成 read-only 时照样会拒。
   */
  function policyFor(sessionId) {
    try {
      const session = sessionOf(sessionId)
      return session === undefined ? sandboxPolicy.resolve() : sandboxPolicy.resolve({ session: session })
    } catch (error) {
      return undefined
    }
  }

  function workspaceRootOf(sessionId) {
    try {
      const policy = policyFor(sessionId)
      if (policy !== undefined && typeof policy.workspaceRoot === 'string' && policy.workspaceRoot.length > 0) {
        return policy.workspaceRoot
      }
      const session = sessionOf(sessionId)
      if (session === undefined) return undefined
      const header = session.header
      if (header === undefined || header === null) return undefined
      return typeof header.cwd === 'string' && header.cwd.length > 0 ? header.cwd : undefined
    } catch (error) {
      return undefined
    }
  }

  function sessionIdOf(exec) {
    try {
      if (exec === null || exec === undefined) return undefined
      const agent = exec.agent
      if (agent === null || agent === undefined) return undefined
      return typeof agent.id === 'string' && agent.id.length > 0 ? agent.id : undefined
    } catch (error) {
      return undefined
    }
  }

  function absoluteHint(target, fallback) {
    try {
      return fs.processPath(target)
    } catch (error) {
      return fallback
    }
  }

  function canvasAllowed(sessionId, rootTarget, target) {
    const path = absoluteHint(target, '')
    if (library.owns(path)) return !!library.access(sessionId, path)
    return fs.contains(rootTarget, target)
  }

  function saveCanvas(sessionId, target, original, text, verify) {
    const path = absoluteHint(target, '')
    return library.writeCanvas(sessionId, path, original, text, () => {
      verify?.()
      const policy = policyFor(sessionId)
      return writeCanvasText({
        fs, target, policy, original, text, locale,
        authorize() {
          const session = sessionOf(sessionId)
          const fresh = policyFor(sessionId)
          return !!session && !remoteOf?.(session) && !library.owns(path) &&
            fresh?.mode === policy.mode && fresh.workspaceRoot === policy.workspaceRoot
        },
      })
    })
  }

  async function resolveTarget(path, sessionId) {
    const root = workspaceRootOf(sessionId)
    const target = root === undefined ? await fs.resolve(path) : await fs.resolve(path, { cwd: root })
    library.checkSelected(sessionId, absoluteHint(target, ''))
    // A retained legacy path continues to address its migrated document for tools
    // and queued tasks, including after a host restart. Never adopt an unrelated sibling.
    if (root !== undefined && typeof fs.stat === 'function' && /\.drawio$/i.test(String(path))) {
      const native = await fs.resolve(nativeCanvasPath(path), { cwd: root })
      const rootTarget = await fs.resolve(root)
      if (fs.contains(rootTarget, target) && fs.contains(rootTarget, native) && await fs.stat(native)) {
        let project
        try { project = JSON.parse(await fs.readText(native)) } catch {}
        if (project?.format === 'dsh-drawai' && project.migration?.sourcePath === absoluteHint(target, path)) {
          if (await fs.stat(target) && contentHash(await fs.readText(target)) !== project.migration.sourceHash) throw new Error('旧画布已在迁移后更改，请处理两个版本')
          return native
        }
      }
    }
    return target
  }

  /**
   * 读取 .drawai 或 .drawio，复用已通过路径校验的目标。
   *
   * revision 用文件内容指纹（`contentHash`），不落盘 —— 这样 drawio 或别的编辑器改过文件，
   * 指纹自然变，乐观锁不会因为"属性被 drawio 丢掉"而假冲突。
   */
  async function loadDoc(path, sessionId, page, resolvedTarget) {
    const target = resolvedTarget ?? await resolveTarget(path, sessionId)
    const absolute = absoluteHint(target, path)
    const info = await fs.stat(target)
    if (info === undefined) {
      return { target: target, absolute: absolute, doc: emptyDocument(), notes: [], exists: false, pageCount: 1, pageIndex: 0, pageNames: ['第 1 页'], projectId: '' }
    }
    const text = await fs.readText(target)
    const parsed = parseMxfile(text, { page: page })
    const grant = library.access(sessionId, absolute, { id: parsed.projectId })
    return {
      ...(grant ? { grant } : {}),
      target: target,
      absolute: absolute,
      doc: normalizeDocument(parsed.doc),
      notes: parsed.notes,
      exists: true,
      text: text,
      pageCount: parsed.pageCount,
      pageIndex: parsed.pageIndex,
      pageNames: parsed.pageNames,
      pageId: parsed.pageId,
      pageIds: parsed.pageIds,
      projectId: parsed.projectId || '',
    }
  }

  /**
   * 写一份画布：**在原文件上做无损写回**（只改我们拥有的单元，其余原文逐字节保留）。
   *
   * 文件不存在（或为空）时才从零生成 —— 那是"新建"，没有原稿可保护。
   *
   * @returns { text, dropped, revision }
   */
  function renderDocText(originalText, doc, options) {
    const doc2 = normalizeDocument(doc)
    if (typeof originalText === 'string' && originalText.trim()) {
      if (options?.format === 'drawio' && originalText.trimStart().startsWith('{')) originalText = exportCanvasToMxfile(originalText)
      else if (options?.format === 'drawai' && !originalText.trimStart().startsWith('{')) originalText = migrateMxfile(originalText)
    }
    if (typeof originalText !== 'string' || originalText.trim().length === 0) {
      const built = buildMxfile(doc2, options)
      return { text: built.text, dropped: built.dropped, revision: contentHash(built.text) }
    }
    const applied = applyDocToMxfile(originalText, doc2, options)
    return { text: applied.text, dropped: applied.dropped, revision: contentHash(applied.text) }
  }

  function assertCanvasPath(path) {
    if (typeof path !== 'string' || !isCanvasPath(path)) {
      throw new Error('画布路径必须以 .drawai 或 .drawio 结尾：' + String(path))
    }
  }

  async function projectAction(body, sessionId, rawPath) {
    if (!sessionOf(sessionId)) throw new Error('无法确定当前会话')
    const action = body.action.slice('project-'.length)
    if (action === 'list') {
      return library.show(sessionId)
    }
    if (action === 'choose-library') {
      return library.choose(sessionId, body.selection, body.index)
    }
    const ticket = body.ticket
    library.checkTicket(sessionId, ticket, !['open', 'inventory', 'history'].includes(action))
    let result
    if (['open', 'rename'].includes(action)) {
      result = await library.select(sessionId, ticket, body.id, action, body.title)
    } else if (action === 'example') {
      result = await library.example(sessionId, ticket, body.id)
    } else if (['backups', 'backup-plan', 'backup', 'backup-check', 'backup-restore'].includes(action)) {
      result = await library.backup(sessionId, ticket, action, body)
    } else if (action === 'create') {
      result = await library.publish(sessionId, ticket, { title: body.title })
    } else if (action === 'connections') {
      if (!rawPath || !library.owns(rawPath) || !body.id) throw new Error('请先打开全局工程')
      const project = library.access(sessionId, rawPath, { write: true, id: body.id })
      const timeline = readTimeline(project.motion)
      const names = new Map(timeline.shots.map((v) => [v.id, v.name || v.id]))
      const clips = timeline.tracks.flatMap((v) => v.clips.map((c) => ({ id: c.id, name: names.get(c.shotId) || c.shotId })))
      let created
      if (body.verb === 'create') {
        if (body.clipId && !clips.some((v) => v.id === body.clipId)) throw new Error('授权片段已变化，请重新选择')
        const grant = createConnection({ projectId: project.id, clipId: body.clipId, edit: body.edit, propose: body.propose,
          hours: body.hours, allowExport: body.allowExport, allowTiming: body.allowTiming, label: body.label })
        created = grant.id
      } else if (body.verb === 'revoke') revokeConnection(body.connection, project.id)
      else if (body.verb !== 'list') throw new Error('不支持的授权操作')
      result = { clips, created, connections: listConnections(project.id).map((grant) => ({ ...grant, config: codexConfig(grant) })) }
    } else if (['history', 'restore'].includes(action)) {
      if (!rawPath || !library.owns(rawPath)) throw new Error('请先打开全局工程')
      const project = library.access(sessionId, rawPath, { write: action === 'restore', id: body.id })
      result = await documents.run(project.canvas, async () => {
        const loaded = await loadDoc(project.canvas, sessionId)
        if (action === 'history') {
          return { items: projectHistory(project), revisions: { canvas: loaded.doc.revision,
            timeline: timelineRevision(readTimeline(project.motion)) } }
        }
        const restored = await restoreProjectVersion(project, body.kind, body.key)
        library.checkTicket(sessionId, ticket, true)
        if (body.kind === 'canvas') {
          if (loaded.doc.revision !== body.baseRevision) throw new Error('画布已变化，请重新查看版本历史')
          const target = await resolveTarget(project.canvas, sessionId)
          await saveCanvas(sessionId, target, loaded.text, restored.value, restored.verify)
          return { revision: contentHash(restored.value) }
        }
        const { lockKey } = library.location(sessionId, loaded, workspaceRootOf(sessionId), true)
        const result = await commitTimeline(project.motion, { lockKey, baseRevision: body.baseRevision,
          requireBase: true, beforeWrite: restored.verify, mutate(current) {
            // A history restore cannot undo a later user approval.
            const value = restored.value
            if (current.creative) value.creative = current.creative
            else delete value.creative
            return value
          } })
        if (result.conflict) throw new Error('时间线已变化，请重新查看版本历史')
        return { revision: result.revision }
      })
    } else if (['inventory', 'import'].includes(action)) {
      if (!isNativeCanvasPath(rawPath)) throw new Error('请打开原生 .drawai 画布')
      const target = await resolveTarget(rawPath, sessionId)
      if (!canvasAllowed(sessionId, await fs.resolve(workspaceRootOf(sessionId)), target)) throw new Error('只可选择当前工作区或已授权的工程')
      const absolute = absoluteHint(target, rawPath)
      result = await documents.run(absolute, async () => {
        const loaded = await loadDoc(rawPath, sessionId)
        if (action === 'inventory') return library.inventory(sessionId, ticket, loaded)
        return library.publish(sessionId, ticket, { title: body.title, loaded, version: body.version })
      })
    } else throw new Error('未知工程中心操作')
    return result
  }

  return {
    library, sessionOf, policyFor, workspaceRootOf, sessionIdOf, absoluteHint, canvasAllowed,
    saveCanvas, resolveTarget, loadDoc, renderDocText, assertCanvasPath, projectAction,
  }
}
