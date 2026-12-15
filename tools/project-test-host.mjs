import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { apply } from '../lib/index.js'
import { inside } from '../lib/project-transfer.js'

export function projectHost(base, { legacy = false, hooks = {}, entry = apply, attachments } = {}) {
  const library = join(base, 'library')
  const sessions = new Map()
  const tools = new Map(), routes = new Map(), disposers = []
  function connect(id, workspace = id, mode = 'workspace-write') {
    const cwd = join(base, workspace)
    mkdirSync(cwd, { recursive: true })
    sessions.set(id, { id, header: { cwd }, mode, roots: new Set(), requestHeader: () => ({ config: {} }) })
    return sessions.get(id)
  }
  entry({
    sessions: { get(id) { return sessions.get(id) } },
    sandboxPolicy: {
      resolve({ session } = {}) {
        return session && { mode: session.mode, workspaceRoot: session.header.cwd, additionalWritableRoots: [...session.roots] }
      },
      ...(!legacy && { registerWritableRoot(session, root) {
        session.roots.add(root)
        return () => session.roots.delete(root)
      } }),
    },
    fs: {
      resolve: async (p, opts) => ({ path: resolve(opts?.cwd || base, p) }),
      processPath: (target) => target.path,
      contains: (a, b) => inside(a.path, b.path),
      stat: async ({ path }) => existsSync(path) ? statSync(path) : undefined,
      readText: async ({ path }) => readFileSync(path, 'utf8'),
      writeText: async ({ path }, text, _expected, _signal, policy) => {
        if (!policy || policy.mode === 'read-only' || ![policy.workspaceRoot, ...policy.additionalWritableRoots].some((dir) => inside(dir, path))) throw new Error('test host policy拒绝写入')
        writeFileSync(path, text)
      },
    },
    tools: { register(tool) { tools.set(tool.name, tool); return () => {} } },
    webServer: { register(route) { routes.set(route.path, route); return () => {} } },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
    get(name) {
      if (name === 'drawai.motion-workbench') return hooks
      if (name === 'attachments') return attachments
    },
  }, legacy ? {} : { projectLibrary: library, dataDirectory: join(base, 'profile') })
  async function call(path, body, headers = {}) {
    const listeners = {}
    const req = { method: 'POST', url: path, headers: { host: 'localhost', 'x-drawai-save': '1', ...headers },
      on(event, fn) { listeners[event] = fn; return this } }
    const result = { status: 0 }
    const res = { writeHead(code) { result.status = code }, end(text) { result.payload = JSON.parse(text) } }
    queueMicrotask(() => { listeners.data?.(Buffer.from(JSON.stringify(body))); listeners.end?.() })
    await routes.get(path).handler(req, res)
    return result
  }
  const post = (sessionId, action, fields = {}, headers) => call('/drawai/api/save', { action, sessionId, ...fields }, headers)
  const workbench = (token, action, fields = {}) => call('/drawai/workbench/api', { action, token, ...fields })
  const tool = (id, name, args) => tools.get(name).execute(args, { agent: { id } })
  return { sessions, connect, library, routes, tools, post, workbench, tool, dispose() { for (const dispose of disposers.reverse()) dispose() } }
}
