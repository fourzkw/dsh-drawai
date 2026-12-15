/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// Portable backups live next to the library. They have no project.json,
// are never indexed as editable projects and contain no connection grants.
// File names for copying come from inspectTransfer, never from a manifest.
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { availableBytes, checkedPath, cleanDocument, copyProjectFiles, fingerprint, hashFile, inspectTransfer } from './project-transfer.js'

const pattern = /^\d{8}-\d{6}-[a-f0-9]{32}\.drawai-backup$/
const bad = () => new Error('备份校验未通过，请检查文件是否完整、目录是否改名')
const stamp = (time, json) => time.slice(0, 19).replaceAll('-', '').replaceAll(':', '').replace('T', '-') +
  '-' + fingerprint(json).slice(0, 32) + '.drawai-backup'
const summaryHash = (canvas, files) => fingerprint(JSON.stringify([canvas, Object.keys(files).sort().map((k) => [k, files[k]])]))
function descriptor(root, id) {
  return { id, root, canvas: join(root, 'Canvas.drawai'), motion: join(root, 'motion'), managed: true, portable: true }
}

function header(directory, name) {
  if (typeof name !== 'string' || !pattern.test(name)) throw bad()
  const root = join(directory, name)
  const file = checkedPath(directory, join(root, 'backup.json'))
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 65536) throw bad()
  const json = readFileSync(file, 'utf8')
  const row = JSON.parse(json)
  if (row?.format !== 'drawai-backup' || row.version !== 1 ||
      typeof row.id !== 'string' || !row.id || typeof row.title !== 'string' || !row.title || row.title.length > 100 ||
      typeof row.createdAt !== 'string' || new Date(row.createdAt).toISOString() !== row.createdAt ||
      ![row.pages, row.shots, row.bytes, row.files].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      !/^[a-f0-9]{64}$/.test(row.digest) || name !== stamp(row.createdAt, json)) throw bad()
  const { id, title, createdAt, pages, shots, bytes, files, digest, timelineRevision } = row
  return { name, id, title, createdAt, pages, shots, bytes, files, digest, timelineRevision }
}

export function listBackups(directory) {
  if (!existsSync(directory)) return []
  checkedPath(directory, directory)
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => pattern.test(entry.name))
    .map(({ name }) => {
      try { return header(directory, name) } catch { return { name, damaged: true } }
    }).sort((a, b) => b.name.localeCompare(a.name))
}

function snapshot(project) {
  const source = { ...project, portable: true }
  const scan = inspectTransfer(source)
  const version = fingerprint(JSON.stringify([scan.summary.version, project.title, project.manifest.createdAt]))
  return { source, scan, version }
}

export function backupPlan(project, directory) {
  const { scan, version } = snapshot(project)
  return { ...scan.summary, version, title: project.title, available: availableBytes(directory), directory }
}

export async function saveBackup({ directory, project, version, verify, signal }) {
  const { source, scan, version: current } = snapshot(project)
  if (version !== current) throw Error('工程在盘点后已变化，请重新查看备份范围')
  if (scan.summary.missing.length) throw Error('请先找回缺失的素材，' + scan.summary.missing.slice(0, 4).join('、'))
  const text = cleanDocument(scan.text)
  const bytes = scan.summary.bytes - Buffer.byteLength(scan.text) + Buffer.byteLength(text)
  if (bytes > availableBytes(directory)) throw Error('备份位置的磁盘空间不足')
  signal?.throwIfAborted()
  verify?.()
  checkedPath(directory, directory, true)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const stage = join(directory, '.writing-' + randomUUID())
  mkdirSync(stage, { mode: 0o700 })
  try {
    const sums = await copyProjectFiles({ stage, scan, source, signal, verify })
    writeFileSync(join(stage, 'Canvas.drawai'), text, { flag: 'wx', mode: 0o600, flush: true })
    const { title, id } = project
    const { pages, shots, files, timelineRevision } = scan.summary
    const createdAt = new Date().toISOString()
    const row = { format: 'drawai-backup', version: 1, id, title, createdAt, nonce: randomUUID(),
      pages, shots, bytes, files, timelineRevision, digest: summaryHash(fingerprint(text), sums) }
    const json = JSON.stringify(row, null, 2) + '\n'
    if (Buffer.byteLength(json) > 65536) throw bad()
    const name = stamp(createdAt, json)
    const destination = join(directory, name)
    writeFileSync(join(stage, 'backup.json'), json, { flag: 'wx', mode: 0o600, flush: true })
    const copy = inspectTransfer(descriptor(stage, id))
    if (copy.text !== text || copy.summary.timelineRevision !== timelineRevision || copy.summary.missing.length ||
        copy.summary.files !== files || copy.summary.bytes !== bytes) throw bad()
    if (inspectTransfer(source).summary.version !== scan.summary.version) throw Error('备份期间工程内容变化，请重试')
    signal?.throwIfAborted()
    verify?.(true)
    if (existsSync(destination)) throw Error('目标备份已存在')
    renameSync(stage, destination)
    return { name, directory, path: destination, title, id, files, bytes, createdAt, digest: row.digest }
  } catch (error) {
    await rm(stage, { recursive: true, force: true, maxRetries: 4 }).catch(() => {})
    throw error
  }
}

export function readBackup(directory, name) {
  const entry = header(directory, name)
  const source = descriptor(join(directory, name), entry.id)
  const { summary, files, text } = inspectTransfer(source)
  if (summary.missing.length || entry.files !== summary.files || entry.shots !== summary.shots ||
      entry.bytes !== summary.bytes || entry.timelineRevision !== summary.timelineRevision ||
      entry.pages !== summary.pages || cleanDocument(text) !== text) throw bad()
  const confirm = ({ canvas, files }) => {
    if (header(directory, name).digest !== entry.digest || summaryHash(canvas, files) !== entry.digest) throw bad()
  }
  // Verification can run without restoring. On restore the copy operation
  // computes these hashes itself; compare those exact bytes before publish.
  async function check({ signal, verify } = {}) {
    const sums = {}
    for (const file of files) {
      verify?.()
      signal?.throwIfAborted()
      checkedPath(source.root, file.from)
      sums[file.to.replace(/^media\//, 'Canvas.drawai.media/')] = await hashFile(file.from, signal)
    }
    verify?.()
    if (inspectTransfer(source).summary.version !== summary.version) throw bad()
    confirm({ canvas: fingerprint(text), files: sums })
    return { ...entry, verified: true }
  }
  return { source, entry, version: summary.version, confirm, check }
}
