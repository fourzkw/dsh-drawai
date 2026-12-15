/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// The local catalog is private to the desktop user. Only the project-center
// route may select projects. Model tools can consume an existing grant but
// cannot list the library or grant themselves access by guessing an ID.
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { confirmLibraryChoice, libraryChoices, libraryLocation } from './library-location.js'
import { dirname, isAbsolute, join } from 'node:path'
import { parseCanvas } from './canvas-format.js'
import { canvasProjectDir } from './motion/canvas-project.js'
import { bundledStudies, presentStudy } from './studio/study.js'
import { dataHome } from './drawai-paths.js'
import { backupPlan, listBackups, readBackup, saveBackup } from './project-backup.js'
import { rememberProjectVersion } from './project-versions.js'
import { withFileLease } from './motion/file-lease.js'
import { availableBytes, checkedPath, fingerprint, inside, inspectTransfer, pathKey, publishProject } from './project-transfer.js'

const ttl = 2 * 3600 * 1000
const KEY = /^[a-f0-9]{64}$/
const keyOf = (id) => fingerprint(String(id))
const workspaceOnly = (message) => Object.assign(new Error(message), { workspaceOnly: true })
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

export function createProjectLibrary({ sessionOf, policyFor, directory, userData, grantRoot, grantRead, remoteOf, now = Date.now }) {
  const configured = directory || process.env.DRAWAI_PROJECT_LIBRARY
  const options = { directory: configured, userData }
  let binding, library, projects, index
  function bindLocation(next) {
    binding = next
    library = binding.directory
    projects = join(library, 'projects')
    index = join(library, 'catalog')
  }
  bindLocation(libraryLocation(options))
  const selections = new Map()
  const grants = new Map(), tickets = new Map()
  const registration = typeof grantRoot === 'function'
  const supported = registration || !!configured
  const projectPath = (id) => join(projects, keyOf(id))
  const recordPath = (id) => join(index, keyOf(id) + '.json')
  function hostScope(sessionId, write = false) {
    const session = sessionOf(sessionId)
    if (!session) throw accessDenied()
    const policy = policyFor(sessionId)
    const root = policy?.workspaceRoot
    if (!supported || !root || !isAbsolute(root) || !['workspace-write', 'danger-full-access', 'read-only'].includes(policy.mode)) {
      throw workspaceOnly('当前宿主未提供本地工程库授权，仍可使用工作区画布')
    }
    if (remoteOf?.(session)) throw workspaceOnly('当前远程会话只能使用工作区画布')
    if (write && policy.mode === 'read-only') throw new Error('当前会话为只读')
    if (!registration && policy.mode !== 'danger-full-access' &&
      !policy.additionalWritableRoots?.some((dir) => isAbsolute(dir) && inside(dir, library))) {
      throw workspaceOnly('请在宿主中授权工程库目录，或使用工作区画布')
    }
    return { session, sessionId, root, readOnly: policy.mode === 'read-only' }
  }
  function localScope(sessionId, write = false) {
    const scope = hostScope(sessionId, write)
    binding.verify()
    if (inside(library, scope.root)) throw new Error('请在工程库以外的工作区使用工程中心')
    return scope
  }

  function ensureDirectories() {
    for (const dir of [library, index, projects]) {
      checkedPath(library, dir, true)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
    }
  }

  // Records are hints for recent projects and offline entries.
  // They never supply arbitrary filesystem paths or authorize another session.
  function record(id) {
    const file = checkedPath(library, recordPath(id), true)
    if (!existsSync(file)) return { id }
    const data = readJson(file)
    if (data.id !== id) throw new Error('工程索引异常')
    return { id, title: data.title, lastOpened: data.lastOpened }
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

  function entries() {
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
        lastOpened: data.lastOpened || info?.manifest.createdAt || '' })
    }
    return result.sort((a, b) => b.lastOpened.localeCompare(a.lastOpened))
  }

  function close(grant) {
    grants.delete(grant.key)
    grant.dispose?.()
  }
  function sweep() {
    for (const grant of grants.values()) {
      if (grant.expires <= now() || sessionOf(grant.sessionId) !== grant.session) close(grant)
    }
    for (const issued of [tickets, selections]) {
      for (const [key, ticket] of issued) if (ticket.expires <= now() || sessionOf(key) !== ticket.session) issued.delete(key)
    }
  }
  const timer = setInterval(sweep, 60000)
  timer.unref?.()
  function dispose() {
    clearInterval(timer)
    for (const grant of grants.values()) close(grant)
    tickets.clear()
    selections.clear()
  }

  // Only a local, writable project-center session can resolve the initial
  // ambiguity. No client path is accepted. A working library can never be
  // switched by this API, even after a disk goes offline.
  function pendingChoice(sessionId) {
    const scope = hostScope(sessionId)
    const latest = libraryLocation(options)
    if (!latest.pending) {
      if (!latest.pinned) throw new Error('候选工程库已离线或位置改变，请检查原目录后重新打开')
      latest.verify()
      bindingChange(latest)
      return
    }
    if (scope.readOnly) return
    const choices = libraryChoices(options)
    if (!choices.length) return
    const previous = selections.get(sessionId)
    const unchanged = previous?.session === scope.session && previous.choices.length === choices.length &&
      choices.every((item, i) => item.snapshot === previous.choices[i].snapshot)
    const value = unchanged ? previous.value : randomUUID()
    selections.set(sessionId, { session: scope.session, choices, value, expires: now() + 10 * 60 * 1000 })
    return { enabled: false, reason: '检测到多个工程库，请先选择主目录。', projects: [], selection: value,
      choices: choices.map(({ directory, origins, count }) => ({ directory, origins, count, blocked: inside(directory, scope.root) })) }
  }
  function bindingChange(next) {
    if (!binding.pending || grants.size || tickets.size) throw accessDenied()
    bindLocation(next)
    selections.clear()
  }
  async function choose(sessionId, token, index) {
    const ticket = selections.get(sessionId)
    function authorize() {
      const scope = hostScope(sessionId, true)
      if (!binding.pending || !ticket || selections.get(sessionId) !== ticket || ticket.session !== scope.session ||
        ticket.expires <= now() || ticket.value !== token || !Number.isInteger(index) || !ticket.choices[index] ||
        inside(ticket.choices[index].directory, scope.root) || grants.size || tickets.size) throw accessDenied()
    }
    authorize()
    await confirmLibraryChoice(options, ticket.choices, index, authorize)
    // A concurrent list may already have adopted the newly pinned location.
    if (binding.pending) bindingChange(libraryLocation(options))
    return show(sessionId)
  }
  function show(sessionId) {
    sweep()
    let scope
    try {
      if (binding.pending) {
        const pending = pendingChoice(sessionId)
        if (pending) return pending
      }
      scope = localScope(sessionId)
    } catch (error) { return { enabled: false, reason: error.message, workspaceOnly: error.workspaceOnly === true, projects: [] } }
    const ticket = { session: scope.session, value: randomUUID(), expires: now() + 15 * 60 * 1000 }
    // Multiple windows sharing a session can use the same short-lived UI ticket.
    const previous = tickets.get(sessionId)
    if (previous?.session === scope.session) ticket.value = previous.value
    tickets.set(sessionId, ticket)
    const projects = entries()
    const samples = scope.readOnly ? [] : bundledStudies()
      .filter((v) => !projects.some((p) => p.id === v.id)).map(presentStudy)
    const sampleId = samples.find((v) => v.key === 'radio')?.id
    return { enabled: true, ticket: ticket.value, readOnly: scope.readOnly, projects,
      ...(samples.length && { samples }), ...(sampleId && { sampleId }) }
  }
  function checkTicket(sessionId, token, write = false) {
    const scope = localScope(sessionId, write)
    const issued = tickets.get(sessionId)
    if (!issued || issued.session !== scope.session ||
        issued.value !== token || issued.expires <= now()) throw accessDenied()
    return scope
  }
  function validate(grant, write, expectedId) {
    if (!grant) throw accessDenied()
    try {
      const scope = localScope(grant.sessionId)
      if (grants.get(grant.key) !== grant || scope.session !== grant.session || grant.expires <= now() ||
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
    if (grant.manifest.createdAt !== latest.manifest.createdAt) {
      close(grant)
      throw new Error('工程已从其他版本恢复，请重新打开')
    }
    grant.title = latest.title
    grant.manifest = latest.manifest
    grant.expires = now() + ttl
    return grant
  }
  const grantKey = (sessionId, canvas) => JSON.stringify([sessionId, pathKey(canvas)])
  const owns = (path) => !!path && (inside(library, path) || binding.sources.some((v) => inside(v.directory, path)))
  function access(sessionId, canvas, { write = false, id } = {}) {
    if (!owns(canvas)) return null
    return validate(grants.get(grantKey(sessionId, canvas)), write, id)
  }
  function checkSelected(sessionId, path) {
    if (!owns(path)) return
    access(sessionId, path)
  }
  function registered(id) {
    return Boolean(supported && id && (existsSync(recordPath(id)) || existsSync(projectPath(id))))
  }
  function assertIndependent(id) {
    if (registered(id)) throw new Error('此画布已在全局工程库中，请打开工程继续编辑')
  }
  function location(sessionId, loaded, workspaceRoot, write = false) {
    if (!loaded?.projectId) throw new Error('画布缺少持久文档 ID，请先保存为 .drawai 再打开剪辑工作台')
    const id = loaded.projectId
    const managed = access(sessionId, loaded.absolute, { id, write })
    if (managed) return { dir: managed.motion, projectId: id, root: workspaceRoot, managed: true,
      lockKey: { key: pathKey(managed.motion), lease: managed.root, verify: () => validate(managed, true, id),
        checkpoint: (current) => rememberProjectVersion(managed, 'timeline', current) } }
    assertIndependent(id)
    if (!workspaceRoot) throw new Error('无法确定当前工作区')
    const dir = canvasProjectDir(workspaceRoot, id)
    checkedPath(workspaceRoot, join(dir, 'timeline.json'), true)
    return { dir, projectId: id, root: workspaceRoot, lockKey: dir, managed: false }
  }

  async function select(sessionId, ticket, id, action = 'open', title) {
    const scope = checkTicket(sessionId, ticket, action !== 'open')
    const existingProject = locate(id, { verifyCanvas: true })
    if (!scope.readOnly) {
      await binding.bind()
      checkTicket(sessionId, ticket, true)
    }
    if (action === 'rename') {
      return withFileLease(existingProject.root, async () => {
        checkTicket(sessionId, ticket, true)
        const project = locate(id, { verifyCanvas: true })
        project.manifest.title = projectTitle(title)
        atomicJson(join(project.root, 'project.json'), project.manifest)
        ensureDirectories()
        atomicJson(recordPath(id), { ...record(id), title: project.manifest.title })
        return { id, title: project.manifest.title }
      })
    }
    if (action !== 'open') throw new Error('未知工程操作')
    // The project belongs to the user. A workspace never owns it and is never
    // written to the catalog. Opening issues a runtime grant to this session.
    const project = existingProject
    const key = grantKey(sessionId, project.canvas)
    const existing = grants.get(key)
    if (existing && (existing.session !== scope.session || existing.write === scope.readOnly ||
        existing.expires <= now() || existing.manifest.createdAt !== project.manifest.createdAt)) close(existing)
    if (!grants.has(key)) {
      const grant = scope.readOnly ? grantRead : grantRoot
      const release = grant?.(scope.session, project.root)
      grants.set(key, { ...project, key, sessionId, session: scope.session, write: !scope.readOnly, dispose: release, expires: now() + ttl })
    }
    validate(grants.get(key), false, id)
    if (!scope.readOnly) {
      ensureDirectories()
      atomicJson(recordPath(id), { id, title: project.title, lastOpened: new Date(now()).toISOString() })
    }
    return { id, title: project.title, path: project.canvas, readOnly: scope.readOnly }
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
    return { ...summary, managed: !!source.managed, registered: registered(source.id),
      available: availableBytes(library) }
  }
  async function publish(sessionId, ticket, { title, loaded, version, signal }) {
    const source = loaded ? sourceFor(sessionId, ticket, loaded) : null
    return publishSource(sessionId, ticket, { title, source, version, signal })
  }
  // Never grant a workspace access to program files. Only the bundled
  // sample is accepted, and its stable ID reopens existing work as-is.
  async function example(sessionId, ticket, id) {
    checkTicket(sessionId, ticket, true)
    const study = bundledStudies().find((v) => v.id === id)
    if (!study) throw new Error('示例不可用，请刷新工程列表')
    if (registered(id)) return select(sessionId, ticket, id)
    const source = { id, root: study.root, canvas: join(study.root, 'Motion.drawai'), motion: canvasProjectDir(study.root, id) }
    const { summary } = inspectTransfer(source)
    if (!summary.timelineRevision) throw new Error('示例工程不完整')
    try {
      return await publishSource(sessionId, ticket, { title: study.title, source, version: summary.version })
    } catch (error) {
      if (registered(id)) return select(sessionId, ticket, id)
      throw error
    }
  }
  // Human-only, local catalog requests. Neither a workspace path nor an
  // arbitrary destination is accepted. The same folder survives uninstall.
  async function backup(sessionId, ticket, action, { id, name, version } = {}) {
    const verify = () => checkTicket(sessionId, ticket, true)
    verify()
    const home = dataHome(userData)
    const directory = checkedPath(home, join(home, 'backups'), true)
    if (inside(directory, library) || inside(projects, directory)) throw Error('备份目录与工程库重叠，请检查工程库设置')
    if (action === 'backups') {
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      return { directory, backups: listBackups(directory).map((item) =>
        item.damaged ? item : { ...item, registered: registered(item.id) }) }
    }
    if (action === 'backup-plan' || action === 'backup') {
      const project = locate(id, { verifyCanvas: true })
      if (action === 'backup-plan') return backupPlan(project, directory)
      return saveBackup({ directory, project, version, verify: (final) => {
        verify()
        if (final) {
          const latest = locate(id)
          if (latest.title !== project.title || latest.manifest.createdAt !== project.manifest.createdAt)
            throw Error('工程在备份期间已变化，请重试')
        }
      } })
    }
    const archive = readBackup(directory, name)
    if (action === 'backup-check') return archive.check({ verify })
    if (action !== 'backup-restore') throw Error('未知的备份操作')
    const { entry, source, confirm } = archive
    assertIndependent(entry.id)
    return publishSource(sessionId, ticket, { title: entry.title, source, version: archive.version, confirm })
  }

  async function publishSource(sessionId, ticket, { title, source, version, signal, confirm }) {
    const scope = checkTicket(sessionId, ticket, true)
    if (source) assertIndependent(source.id)
    await binding.bind()
    checkTicket(sessionId, ticket, true)
    ensureDirectories()
    const verify = () => {
      checkTicket(sessionId, ticket, true)
      if (source) assertIndependent(source.id)
    }
    const manifest = await publishProject({ parent: projects, destination: projectPath, title: projectTitle(title),
      source, signal, expectedVersion: version, verify, beforePublish: (entry, hashes) => {
        assertIndependent(entry.id)
        confirm?.(hashes)
      } })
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
      const verify = () => {
        validate(grant, true)
        const current = readFileSync(grant.canvas, 'utf8')
        if (!original || current !== original) {
          throw Object.assign(new Error('revision conflict，工程已由另一个窗口修改'), { code: 'DRAWAI_STALE_CANVAS', current })
        }
      }
      verify()
      if (text !== original) {
        await rememberProjectVersion(grant, 'canvas', original)
        verify()
      }
      return action()
    })
  }

  return { show, choose, example, backup, checkTicket, select, inventory, publish, access, owns, checkSelected, registered, assertIndependent,
    location, writeCanvas, dispose, sweep, validate }
}
