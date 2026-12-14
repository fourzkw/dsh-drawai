/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// A library has a stable identity and a single per-user location. Merely
// opening the project center must never create a directory or adopt a disk.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { dataHome, legacyHomes } from './drawai-paths.js'
import { checkedPath, inside, pathKey } from './project-transfer.js'
import { withFileLease } from './motion/file-lease.js'

const marker = '.drawai-library.json'
const record = 'library.json'
const invalid = () => new Error('工程库位置记录损坏、离线或已切换，请检查原目录后重新打开')
const same = (a, b) => pathKey(a) === pathKey(b)

function validatePath(path, home) {
  if (!path || !isAbsolute(path) || same(path, dirname(path)) || same(path, homedir()) || inside(path, home)) {
    throw new Error('请选择独立的工程库子目录并使用绝对路径')
  }
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw invalid()
  return resolve(path)
}

function read(root, file) {
  const path = checkedPath(root, join(root, file), true)
  if (!existsSync(path)) return null
  try {
    const meta = lstatSync(path)
    if (!meta.isFile() || meta.size > 16384) throw invalid()
    const data = JSON.parse(readFileSync(path, 'utf8'))
    if (data.version !== 1 || !/^[a-f0-9-]{36}$/.test(data.id)) throw invalid()
    return data
  } catch { throw invalid() }
}

function publish(parent, file, data) {
  const temporary = join(parent, '.' + randomUUID() + '.tmp')
  try {
    writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
    renameSync(temporary, join(parent, file))
  } finally { try { unlinkSync(temporary) } catch {} }
}

function inventory(directory, ids = new Set()) {
  for (const name of ['catalog', 'projects']) {
    const dir = checkedPath(directory, join(directory, name), true)
    if (!existsSync(dir)) continue
    for (const file of readdirSync(dir)) {
      const key = name === 'catalog' ? file.replace(/\.json$/, '') : file
      if (/^[a-f0-9]{64}$/.test(key)) ids.add(key)
    }
  }
  return ids.size
}

export function inspectLibraries({ directory, userData, legacy = legacyHomes(userData) } = {}) {
  const home = dataHome(userData)
  const pointer = read(home, record)
  const explicit = directory || process.env.DRAWAI_PROJECT_LIBRARY
  const fresh = join(home, 'library')
  const sources = []
  const add = (path, source) => {
    if (!path) return
    const directory = validatePath(path, home)
    const existing = sources.find((s) => same(s.directory, directory))
    if (existing) { existing.origins.push(source); return }
    const count = inventory(directory)
    const signature = read(directory, marker)
    sources.push({ directory, origins: [source], count, id: signature?.id, exists: existsSync(directory) })
  }
  if (pointer && !pointer.directory) throw invalid()
  add(pointer?.directory, '当前位置')
  add(explicit, '指定路径')
  add(fresh, 'DrawAI')
  for (const path of legacy) add(join(path, 'drawai-projects'), '旧库')
  const occupied = sources.filter((v) => v.count > 0 || v.id)
  const selected = pointer?.directory || explicit || occupied[0]?.directory || fresh
  const choice = sources.find((s) => same(s.directory, selected))
  let reason = ''
  if (pointer && choice.id !== pointer.id) reason = invalid().message
  else if ((explicit && !same(explicit, selected)) ||
    (!pointer && occupied.some((s) => !same(s.directory, selected)))) {
    reason = '发现不同的工程库位置，请核对后选择主目录。' +
      sources.filter((s) => s.count || s.id || s.origins.includes('指定路径'))
        .map((s) => s.origins.join('/') + ' ' + s.directory + '（' + s.count + ' 项）').join('，')
  }
  return { home, directory: choice.directory, id: choice.id, pinned: !!pointer, sources, reason }
}

// A UI selection can bind only one of the pre-existing, conflicting
// libraries. Recheck the candidates under both write leases, including the
// set of IDs (a replaced disk or same-count catalog change must be noticed).
export function libraryChoices(options = {}) {
  if (options.directory || process.env.DRAWAI_PROJECT_LIBRARY) return []
  const info = inspectLibraries(options)
  if (info.pinned || !info.reason) return []
  const candidates = info.sources.filter((source) => source.exists && (source.id || source.count))
  if (candidates.length < 2) return []
  return candidates.map(({ directory, origins, id }) => {
    const ids = new Set()
    const count = inventory(directory, ids)
    const meta = lstatSync(directory, { bigint: true })
    if (!meta.isDirectory()) throw invalid()
    const snapshot = createHash('sha256').update(JSON.stringify([directory, id,
      String(meta.dev), String(meta.ino), String(meta.birthtimeNs), [...ids].sort()])).digest('hex')
    return { directory, origins, count, snapshot }
  })
}

export async function confirmLibraryChoice(options, choices, index, authorize) {
  const chosen = Number.isInteger(index) && choices[index]
  if (!chosen) throw invalid()
  const verify = () => {
    authorize()
    const current = libraryChoices(options)
    if (current.length !== choices.length || current.some((item, i) => item.snapshot !== choices[i].snapshot)) {
      throw new Error('工程库位置或内容已变化，请刷新后重新选择')
    }
  }
  verify()
  await pin(dataHome(options.userData), chosen.directory, verify, true)
}

async function pin(home, directory, authorize, existingOnly = false) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  return withFileLease(home, async () => {
    authorize()
    if (!existingOnly) mkdirSync(directory, { recursive: true, mode: 0o700 })
    return withFileLease(directory, async () => {
      authorize()
      let identity = read(directory, marker)
      if (!identity) {
        identity = { version: 1, id: randomUUID() }
        publish(directory, marker, identity)
      }
      publish(home, record, { ...identity, directory })
      return identity.id
    })
  })
}

// Only a deliberate local library selection may change the pointer. An active
// process must then reject existing grants before touching the old location.
export async function chooseLibrary(directory, { userData, previousId } = {}) {
  const home = dataHome(userData)
  const target = validatePath(directory, home)
  const expected = read(target, marker)
  if (!expected && !inventory(target) && existsSync(target) && readdirSync(target).length) {
    throw new Error('请选择已有工程库或空目录')
  }
  const id = await pin(home, target, () => {
    const current = read(home, record)
    if ((current?.id || null) !== (previousId || null) || read(target, marker)?.id !== expected?.id) throw invalid()
  })
  return { id, directory: target }
}

export function libraryLocation(options = {}) {
  let initial
  try { initial = inspectLibraries(options) } catch (error) {
    // Failure to open a catalog must not take down the plugin or workspace files.
    let fallback
    try { fallback = dataHome(options.userData) } catch { fallback = join(homedir(), '.drawai') }
    initial = { directory: join(fallback, 'library'), sources: [], reason: error.message }
  }
  const { home, directory, sources } = initial
  let id = initial.id
  let pinned = initial.pinned
  function verify() {
    if (initial.reason) throw new Error(initial.reason)
    const current = read(home, record)
    if (pinned && !current) throw invalid()
    if (current && (!current.directory || !same(current.directory, directory) || (id && id !== current.id))) throw invalid()
    if (current || id) {
      if (read(directory, marker)?.id !== (current?.id || id)) throw invalid()
      if (current) { id = current.id; pinned = true }
    }
  }
  async function bind() {
    verify()
    if (pinned) return
    id = await pin(home, directory, () => {
      verify()
      if (!pinned) {
        const latest = inspectLibraries(options)
        if (latest.reason || !same(latest.directory, directory)) throw invalid()
      }
    })
    pinned = true
    verify()
  }
  const pending = !initial.pinned && !!initial.reason && !options.directory && !process.env.DRAWAI_PROJECT_LIBRARY &&
    sources.filter((s) => s.exists && (s.count || s.id)).length > 1
  return { directory, verify, bind, sources, pending, get pinned() { return !!pinned } }
}
