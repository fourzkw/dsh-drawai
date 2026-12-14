/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// The local catalog is private to the desktop user. Only the project-center
// route may select projects. Model tools can consume an existing grant but
// cannot list the library or grant themselves access by guessing an ID.
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { parseCanvas } from './canvas-format.js'
import { canvasProjectDir } from './motion/canvas-project.js'
import { withFileLease } from './motion/file-lease.js'
import { availableBytes, checkedPath, fingerprint, inside, inspectTransfer, pathKey, publishProject } from './project-transfer.js'

const ttl = 2 * 3600 * 1000
const KEY = /^[a-f0-9]{64}$/
const keyOf = (id) => fingerprint(String(id))
const accessDenied = () => new Error('当前会话未获工程访问权或授权已失效，请从工程中心重新打开')
const offline = () => new Error('工程离线或主文件缺失，请恢复工程目录后重新连接')

function readJson(file) { return JSON.parse(readFileSync(file, 'utf8')) }

function atomicJson(file, data) {
  const tmp = join(dirname(file), '.project-' + randomUUID() + '.tmp')
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(tmp, file)
  } catch (error) {
    try { unlinkSync(tmp) } catch {}
    throw error
  }
}

function projectTitle(value) {
  const title = String(value ?? '').trim().replace(/\.drawai$/i, '').trim()
  if (!title || title.length > 100 || /[\u0000-\u001f]/.test(title)) throw new Error('请输入 1 至 100 字的工程名')
  return title
}

export function createProjectLibrary({ ctx, sessionOf, policyFor, directory, now = Date.now }) {
  const configured = directory || process.env.DRAWAI_PROJECT_LIBRARY
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const library = resolve(configured || join(home, 'drawai-projects'))
  const projects = join(library, 'projects'), index = join(library, 'catalog')
  const grants = new Map(), tickets = new Map()
  const registration = typeof ctx.sandboxPolicy?.registerWritableRoot === 'function'
  const rootValid = (!configured || isAbsolute(configured)) && library !== dirname(library) && pathKey(library) !== pathKey(homedir())
  const supported = rootValid && (registration || !!configured)
  const workspaceId = (root) => keyOf(pathKey(root))
  const projectPath = (id) => join(projects, keyOf(id))
  const recordPath = (id) => join(index, keyOf(id) + '.json')
  function localScope(sessionId, write = false) {
    const session = sessionOf(sessionId)
    if (!session) throw accessDenied()
    const policy = policyFor(sessionId)
    const root = policy?.workspaceRoot
    if (!supported || !root || !isAbsolute(root) || !['workspace-write', 'danger-full-access', 'read-only'].includes(policy.mode)) {
      throw new Error('当前宿主未提供本地工程库授权，仍可使用工作区画布')
    }
    if (ctx.get?.('workingDirectory')?.host?.(session)) throw new Error('当前远程会话只能使用工作区画布')
    if (write && policy.mode === 'read-only') throw new Error('当前会话为只读')
    if (!registration && policy.mode !== 'danger-full-access' &&
      !policy.additionalWritableRoots?.some((dir) => isAbsolute(dir) && inside(dir, library))) {
      throw new Error('请在宿主中授权工程库目录，或使用工作区画布')
    }
    if (inside(library, root)) throw new Error('请在工程库以外的工作区使用工程中心')
    return { session, sessionId, root, workspace: workspaceId(root), readOnly: policy.mode === 'read-only' }
  }

  function ensureDirectories() {
    for (const dir of [library, index, projects]) {
      checkedPath(library, dir, true)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
    }
  }

  // Records are hints for recent projects, workspace links and offline entries.
  // They never supply arbitrary filesystem paths or authorize another session.
  function record(id) {
    const file = checkedPath(library, recordPath(id), true)
    if (!existsSync(file)) return { id, links: {} }
    const data = readJson(file)
    if (data.id !== id || !data.links || Array.isArray(data.links) || typeof data.links !== 'object') throw new Error('工程索引异常')
    return data
  }

  function locate(id, { verifyCanvas = false } = {}) {
    if (typeof id !== 'string' || !id) throw new Error('工程 ID 无效')
    const root = projectPath(id)
    const canvas = join(root, 'Canvas.drawai'), motion = join(root, 'motion')
    for (const part of ['project.json', 'Canvas.drawai', 'motion/timeline.json', 'motion/canvas-project.json']) {
      const file = checkedPath(library, join(root, part), true)
      if (!existsSync(file) || !lstatSync(file).isFile()) throw offline()
    }
    const manifest = readJson(join(root, 'project.json'))
    if (manifest.format !== 'drawai-project' || manifest.version !== 1 || manifest.id !== id ||
        manifest.canvas !== 'Canvas.drawai' || readJson(join(motion, 'canvas-project.json')).projectId !== id) {
      throw new Error('工程清单身份不符，请检查备份')
    }
    for (const part of ['Canvas.drawai.media', 'motion/assets', 'motion/components', 'motion/.out', 'creative', 'history', 'exports']) {
      checkedPath(root, join(root, part), true)
    }
    if (verifyCanvas && parseCanvas(readFileSync(canvas, 'utf8')).projectId !== id) throw new Error('画布与工程身份不符')
    return { id, title: projectTitle(manifest.title), root, canvas, motion, manifest, managed: true }
  }

  function entries(scope) {
    const result = []
    const ids = new Set()
    for (const folder of [index, projects]) {
      if (!existsSync(checkedPath(library, folder, true))) continue
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const key = folder === index && entry.isFile() ? entry.name.replace(/\.json$/, '') : entry.name
        if (!KEY.test(key) || entry.isSymbolicLink()) continue
        try {
          const item = readJson(checkedPath(folder, folder === index ? join(folder, key + '.json') : join(folder, key, 'project.json')))
          if (typeof item.id === 'string' && keyOf(item.id) === key) ids.add(item.id)
        } catch {} // Unfinished/unrelated files cannot become catalog entries.
      }
    }
    for (const id of ids) {
      let data = {}, info
      try { data = record(id); info = locate(id) } catch {}
      result.push({ id, title: info?.title || data.title || '离线工程', offline: !info,
        linked: !!data.links?.[scope.workspace], lastOpened: data.lastOpened || info?.manifest.createdAt || '',
        kind: info?.manifest.source?.kind || data.kind || 'original' })
    }
    return result.sort((a, b) => b.lastOpened.localeCompare(a.lastOpened))
  }

  function close(grant) {
    grants.delete(grant.key)
    grant.dispose?.()
  }
  function sweep() {
    for (const grant of grants.values()) {
      if (grant.expires <= now() || sessionOf(grant.sessionId) !== grant.session ||
          pathKey(policyFor(grant.sessionId)?.workspaceRoot || '.') !== pathKey(grant.workspaceRoot)) close(grant)
    }
    for (const [key, ticket] of tickets) if (ticket.expires <= now() || sessionOf(key) !== ticket.session) tickets.delete(key)
  }
  const timer = setInterval(sweep, 60000)
  timer.unref?.()
  function dispose() {
    clearInterval(timer)
    for (const grant of grants.values()) close(grant)
    tickets.clear()
  }
  function show(sessionId) {
    sweep()
    let scope
    try { scope = localScope(sessionId) }
    catch (error) { return { enabled: false, reason: error.message, projects: [] } }
    const ticket = { session: scope.session, workspace: scope.workspace, value: randomUUID(), expires: now() + 15 * 60 * 1000 }
    // Multiple windows sharing a session can use the same short-lived UI ticket.
    const previous = tickets.get(sessionId)
    if (previous?.session === scope.session && previous.workspace === scope.workspace) ticket.value = previous.value
    tickets.set(sessionId, ticket)
    return { enabled: true, ticket: ticket.value, readOnly: scope.readOnly, projects: entries(scope) }
  }
  function checkTicket(sessionId, token, write = false) {
    const scope = localScope(sessionId, write)
    const issued = tickets.get(sessionId)
    if (!issued || issued.session !== scope.session || issued.workspace !== scope.workspace ||
        issued.value !== token || issued.expires <= now()) throw accessDenied()
    return scope
  }
  function validate(grant, write, expectedId) {
    if (!grant) throw accessDenied()
    try {
      const scope = localScope(grant.sessionId)
      if (grants.get(grant.key) !== grant || scope.session !== grant.session || grant.workspace !== scope.workspace ||
          grant.expires <= now() || record(grant.id).links[scope.workspace] !== grant.link ||
          (grant.write && scope.readOnly)) throw accessDenied()
      if (grant.write && registration) {
        const policy = policyFor(grant.sessionId)
        if (policy.mode === 'workspace-write' && !policy.additionalWritableRoots?.some((dir) => pathKey(dir) === pathKey(grant.root))) throw accessDenied()
      }
    } catch (error) {
      if (grants.get(grant.key) === grant) close(grant)
      throw error
    }
    if (write && !grant.write) throw new Error('当前工程为只读，请重新打开')
    if (expectedId && expectedId !== grant.id) throw new Error('工程身份已变化，请重新打开')
    const latest = locate(grant.id)
    grant.title = latest.title
    grant.manifest = latest.manifest
    grant.expires = now() + ttl
    return grant
  }
  const grantKey = (sessionId, canvas) => JSON.stringify([sessionId, pathKey(canvas)])
  const owns = (path) => !!path && rootValid && inside(library, path)
  function access(sessionId, canvas, { write = false, id } = {}) {
    if (!owns(canvas)) return null
    return validate(grants.get(grantKey(sessionId, canvas)), write, id)
  }
  function checkSelected(sessionId, path) {
    if (!owns(path)) return
    access(sessionId, path)
  }
  function assertIndependent(id) {
    if (supported && id && (existsSync(recordPath(id)) || existsSync(projectPath(id)))) {
      throw new Error('此 ID 已登记为全局工程。请在工程中心打开原件，或将这份画布创建为独立副本')
    }
  }
  function location(sessionId, loaded, workspaceRoot, write = false) {
    if (!loaded?.projectId) throw new Error('画布缺少持久文档 ID，请先保存为 .drawai 再打开剪辑工作台')
    const id = loaded.projectId
    const managed = access(sessionId, loaded.absolute, { id, write })
    if (managed) return { dir: managed.motion, projectId: id, root: workspaceRoot, managed: true,
      lockKey: { key: pathKey(managed.motion), lease: managed.root, verify: () => validate(managed, true, id) } }
    assertIndependent(id)
    if (!workspaceRoot) throw new Error('无法确定当前工作区')
    const dir = canvasProjectDir(workspaceRoot, id)
    checkedPath(workspaceRoot, join(dir, 'timeline.json'), true)
    return { dir, projectId: id, root: workspaceRoot, lockKey: dir, managed: false }
  }

  async function select(sessionId, ticket, id, action = 'open', title) {
    const scope = checkTicket(sessionId, ticket, action !== 'open')
    // Unlink works while the volume is offline. The receipt is separate from
    // the project, so loss of a volume cannot grant access to a different one.
    if (action !== 'unlink') locate(id, { verifyCanvas: true })
    if (!scope.readOnly) ensureDirectories()
    const run = async () => {
      checkTicket(sessionId, ticket, action !== 'open')
      const data = record(id)
      if (action === 'unlink') {
        if (!data.links[scope.workspace]) throw new Error('当前工作区尚未关联这个工程')
        delete data.links[scope.workspace]
        atomicJson(recordPath(id), data)
        for (const grant of grants.values()) if (grant.id === id && grant.workspace === scope.workspace) close(grant)
        return { id, unlinked: true }
      }
      const project = locate(id, { verifyCanvas: true })
      if (action === 'rename') {
        project.manifest.title = projectTitle(title)
        atomicJson(join(project.root, 'project.json'), project.manifest)
        atomicJson(recordPath(id), { ...data, title: project.manifest.title })
        return { id, title: project.manifest.title }
      }
      const key = grantKey(sessionId, project.canvas)
      const existing = grants.get(key)
      if (existing && (existing.session !== scope.session || existing.workspace !== scope.workspace ||
          existing.write === scope.readOnly || existing.link !== data.links[scope.workspace])) close(existing)
      if (!scope.readOnly) {
        data.links[scope.workspace] ||= randomUUID()
        atomicJson(recordPath(id), { ...data, title: project.title, kind: project.manifest.source?.kind, lastOpened: new Date(now()).toISOString() })
      }
      if (!grants.has(key)) {
        const release = !scope.readOnly && registration ? ctx.sandboxPolicy.registerWritableRoot(scope.session, project.root) : null
        grants.set(key, { ...project, key, sessionId, session: scope.session, workspace: scope.workspace,
          workspaceRoot: scope.root, link: data.links[scope.workspace], write: !scope.readOnly, dispose: release, expires: now() + ttl })
      }
      validate(grants.get(key), false, id)
      return { id, title: project.title, path: project.canvas, fork: project.manifest.source?.kind === 'fork', readOnly: scope.readOnly }
    }
    if (scope.readOnly) return run()
    // Keep link mutation serialized even if one workspace goes offline.
    const change = () => withFileLease(index, run)
    return existsSync(projectPath(id)) ? withFileLease(checkedPath(library, projectPath(id)), change) : change()
  }

  function sourceFor(sessionId, ticket, loaded) {
    const scope = checkTicket(sessionId, ticket)
    const id = loaded?.projectId
    if (!id || !loaded.exists) throw new Error('请先保存原生 .drawai 画布')
    const managed = access(sessionId, loaded.absolute, { id })
    if (managed) return managed
    const canvas = checkedPath(scope.root, loaded.absolute)
    if (!inside(realpathSync(scope.root), realpathSync(canvas))) throw new Error('画布不在当前工作区内')
    return { id, canvas, root: scope.root, motion: canvasProjectDir(scope.root, id) }
  }
  function inventory(sessionId, ticket, loaded) {
    const source = sourceFor(sessionId, ticket, loaded)
    const { summary } = inspectTransfer(source)
    return { ...summary, managed: !!source.managed, registered: existsSync(projectPath(source.id)) || existsSync(recordPath(source.id)),
      available: availableBytes(library) }
  }
  async function publish(sessionId, ticket, { title, loaded, fork = false, version, signal }) {
    const scope = checkTicket(sessionId, ticket, true)
    const source = loaded ? sourceFor(sessionId, ticket, loaded) : null
    if (source && !fork) assertIndependent(source.id)
    ensureDirectories()
    const verify = () => {
      checkTicket(sessionId, ticket, true)
      if (source?.managed) validate(source, false)
      if (source && !fork) assertIndependent(source.id)
    }
    const task = () => publishProject({ parent: projects, destination: projectPath, title: projectTitle(title),
      source, fork, signal, expectedVersion: version, verify, beforePublish: (entry) => assertIndependent(entry.id) })
    const manifest = source?.managed ? await withFileLease(source.root, task, { signal }) : await task()
    return select(scope.sessionId, ticket, manifest.id)
  }

  async function writeCanvas(sessionId, path, original, text, action) {
    const grant = access(sessionId, path, { write: true })
    if (!grant) {
      if (supported && original?.trimStart().startsWith('{')) assertIndependent(JSON.parse(original).id)
      return action()
    }
    return withFileLease(grant.root, async () => {
      validate(grant, true, parseCanvas(text).projectId)
      if (!original || readFileSync(grant.canvas, 'utf8') !== original) throw new Error('revision conflict，工程已由另一个窗口修改')
      return action()
    })
  }

  return { show, checkTicket, select, inventory, publish, access, owns, checkSelected, assertIndependent,
    location, writeCanvas, dispose, sweep, validate }
}
