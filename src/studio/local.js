// The editor and stdio tools each own a session. Both use the same project
// library and command handlers as the plugin. No host daemon is needed.
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { dataHome } from '../drawai-paths.js'
import { createDrawAiHost, SAVE_PATH } from '../drawai-host.js'
import { checkedPath, inside } from '../project-transfer.js'

export function createLocalEditor({ workspace, projectLibrary, readOnly = false, sessionId = randomUUID(),
  workbench, logger, native = false, agentAccess } = {}) {
  const cwd = resolve(workspace || join(dataHome(), 'workspace'))
  if (!isAbsolute(cwd) || cwd === dirname(cwd)) throw new Error('请使用专门的工作目录')
  if (!readOnly) mkdirSync(cwd, { recursive: true, mode: 0o700 })
  checkedPath(cwd, cwd, true)
  const session = { id: sessionId, header: { cwd }, requestHeader: () => ({ config: {} }) }
  const tools = new Map(), routes = new Map(), write = new Set(), read = new Set(), effects = []
  let active = true
  function check() {
    if (!active) throw new Error('当前编辑会话已结束')
  }
  function policy() {
    check()
    return { workspaceRoot: cwd, mode: readOnly ? 'read-only' : 'workspace-write',
      additionalWritableRoots: [...write] }
  }
  function access(file, writing = false) {
    check()
    if (writing && readOnly) throw new Error('当前会话为只读')
    const target = resolve(file)
    const root = [cwd, ...write, ...(!writing ? read : [])].find((dir) => inside(dir, target))
    if (!root) throw new Error('文件不在当前工作目录或已打开工程内')
    return checkedPath(root, target, true)
  }
  function grant(set) {
    return (caller, root) => {
      check()
      if (caller !== session || !isAbsolute(root) || root === dirname(root)) throw new Error('无效的工程授权')
      checkedPath(root, root)
      set.add(root)
      return () => set.delete(root)
    }
  }
  function register(map, key, value) {
    if (map.has(key)) throw new Error('重复注册 ' + key)
    map.set(key, value)
    return () => map.delete(key)
  }
  function atomic(file, text) {
    const path = access(file, true)
    const temporary = join(dirname(path), '.drawai-' + randomUUID() + '.tmp')
    try {
      writeFileSync(temporary, text, { flag: 'wx', mode: 0o600, flush: true })
      access(path, true)
      renameSync(temporary, path)
    } finally { try { unlinkSync(temporary) } catch {} }
  }
  function fileBytes(file, max = 128 * 1024 * 1024) {
    const path = access(file)
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size > max) throw new Error('文件类型不支持或大小超限')
    return readFileSync(path)
  }
  function close() {
    if (!active) return
    active = false
    for (const dispose of effects.reverse()) {
      try { dispose() } catch (error) { logger?.(String(error.message)) }
    }
    write.clear()
    read.clear()
    routes.clear()
    tools.clear()
  }
  try {
    createDrawAiHost({
      sessions: { get: (id) => active && id === sessionId ? session : undefined },
      sandboxPolicy: {
        resolve: ({ session: caller } = {}) => caller === session ? policy() : undefined,
        registerWritableRoot: readOnly ? () => { throw new Error('当前会话为只读') } : grant(write),
        registerReadableRoot: grant(read),
      },
      fs: {
        resolve: async (file, opts = {}) => ({ path: access(resolve(opts.cwd || cwd, file)) }),
        processPath: (target) => access(target.path),
        contains: (dir, file) => inside(dir.path, file.path),
        stat: async ({ path }) => lstatSync(access(path), { throwIfNoEntry: false }),
        readText: async ({ path }) => fileBytes(path).toString('utf8'),
        readBytes: async ({ path }, signal, max) => { signal?.throwIfAborted(); return fileBytes(path, max) },
        writeText: async ({ path }, text, _expected, signal, scope) => {
          signal?.throwIfAborted()
          if (!scope || scope.mode !== 'workspace-write' || scope.workspaceRoot !== cwd) throw new Error('写入缺少当前会话权限')
          atomic(path, text)
        },
      },
      tools: { register: (definition) => register(tools, definition.name, definition) },
      webServer: { register: (route) => register(routes, route.path, route) },
      effect(fn) {
        const release = fn()
        if (typeof release === 'function') effects.push(release)
        return release
      },
      get(key) {
        if (key === 'drawai.motion-workbench') return native
          ? { ...workbench, videoRuntimeState: () => ({ ready: false }) } : workbench
      },
    }, { projectLibrary }, { agentAccess })
  } catch (error) { close(); throw error }

  const routeFor = (path) => routes.get(path) || [...routes.values()].find((r) =>
    r.kind === 'prefix' && path.startsWith(r.path + '/'))
  async function post(action, fields = {}, endpoint = SAVE_PATH) {
    check()
    const route = routeFor(endpoint)
    if (!route) throw new Error('未知编辑操作')
    const req = Readable.from([Buffer.from(JSON.stringify({ ...fields, action, sessionId }))])
    Object.assign(req, { url: endpoint, method: 'POST', headers: { host: 'localhost', 'x-drawai-save': '1' } })
    let status = 0, payload
    await route.handler(req, {
      writeHead(code) { status = code },
      end(body) { payload = JSON.parse(body) },
    })
    if (!payload?.ok) {
      const error = new Error(payload?.error || '编辑操作未完成')
      throw Object.assign(error, { status, conflict: !!payload?.conflict, code: payload?.code })
    }
    return payload
  }
  async function open(projectId) {
    const { ticket, enabled, reason } = await post('project-list')
    if (!enabled) throw new Error(reason)
    return post('project-open', { id: projectId, ticket })
  }
  async function tool(name, args, signal) {
    check()
    const fn = tools.get(name)
    if (!fn) throw new Error('未知编辑工具')
    return fn.execute(args, { agent: { id: sessionId }, signal })
  }
  return { sessionId, cwd, readOnly, close, routeFor, post, open, tool }
}
