// User-created grants are local preferences, never part of a project archive.
// Re-read on every call so a running MCP child observes revocation or expiry.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkedPath } from '../project-transfer.js'
import { dataHome } from '../drawai-paths.js'
import { inspectLibraries } from '../library-location.js'

const expired = () => new Error('连接授权不存在、已撤回或已过期，请从 DrawAI 工程重新授权')
const root = () => checkedPath(dataHome(), join(dataHome(), 'connections'), true)
function file(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw expired()
  return checkedPath(root(), join(root(), id + '.json'), true)
}

export function readConnection(id, now = Date.now()) {
  try {
    const scope = JSON.parse(readFileSync(file(id), 'utf8'))
    if (scope.version !== 1 || scope.id !== id || !scope.projectId || !Number.isSafeInteger(scope.expires) ||
      scope.expires <= now || !scope.libraryId || scope.libraryId !== inspectLibraries().id) throw expired()
    return scope
  } catch { throw expired() }
}

export function revokeConnection(id, projectId) {
  const scope = readConnection(id)
  if (scope.projectId !== projectId) throw expired()
  unlinkSync(file(id))
}

export function listConnections(projectId) {
  const result = []
  if (existsSync(root())) for (const entry of readdirSync(root())) {
    try {
      const grant = readConnection(entry.replace(/\.json$/, ''))
      if (grant.projectId === projectId) result.push(grant)
    } catch { /* Never grant a malformed, unrelated or expired connection. */ }
  }
  return result.sort((a, b) => b.created - a.created)
}

export function createConnection({ projectId, clipId = '', edit = false, propose = false, allowExport = false, allowTiming = false, hours = 8, label = '' }) {
  if (typeof projectId !== 'string' || !projectId || typeof clipId !== 'string' || typeof edit !== 'boolean' ||
    typeof propose !== 'boolean' || typeof allowExport !== 'boolean' || (clipId && allowExport)) throw new Error('请检查工程、片段和导出授权')
  if (typeof allowTiming !== 'boolean' || (allowTiming && (!edit || clipId))) throw new Error('字幕与声音授权需要整条时间线的直接编辑权限')
  if (![1, 8, 24, 168, 720].includes(hours)) throw new Error('无效的授权有效期')
  const library = inspectLibraries()
  if (!library.id || !library.pinned || library.reason) throw expired()
  const created = Date.now()
  const grant = { version: 1, id: randomUUID(), libraryId: library.id, projectId, clipId, edit, propose, allowExport,
    ...(allowTiming && { allowTiming: true }),
    label: String(label || 'Agent').trim().slice(0, 40), created, expires: created + hours * 3600000 }
  mkdirSync(root(), { recursive: true, mode: 0o700 })
  writeFileSync(file(grant.id), JSON.stringify(grant), { flag: 'wx', mode: 0o600, flush: true })
  return grant
}

export function codexConfig(grant) {
  const quote = JSON.stringify
  const args = [fileURLToPath(new URL('./cli.js', import.meta.url)), 'mcp', '--connection', grant.id]
  const section = 'mcp_servers.drawai_' + grant.id.slice(0, 8)
  return ['[' + section + ']', 'command = ' + quote(process.execPath), 'args = ' + quote(args),
    'startup_timeout_sec = 30', 'tool_timeout_sec = 600', '', '[' + section + '.env]',
    ...(process.versions.electron ? ['ELECTRON_RUN_AS_NODE = "1"'] : []),
    'DRAWAI_HOME = ' + quote(dataHome())].join('\n')
}
