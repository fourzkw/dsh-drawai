// Project-local records and reports only. Do not follow links or delete
// unexpected entries, including unrelated files in the same output directory.
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export function creativeDirectory(dir, bucket, create = false) {
  return recordDirectory(dir, ['creative', bucket], create)
}

export function recordDirectory(dir, parts, create = false) {
  let cursor = dir
  if (parts.some((name) => !/^[a-z-]{1,36}$/.test(name))) throw new Error('记录位置无效')
  for (const name of ['', '.out', ...parts]) {
    cursor = join(cursor, name)
    let stat = lstatSync(cursor, { throwIfNoEntry: false })
    if (!stat && !create) return null
    if (!stat && name) {
      try { mkdirSync(cursor) } catch (error) { if (error.code !== 'EEXIST') throw error }
      stat = lstatSync(cursor)
    }
    if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new Error('记录位置不支持链接')
  }
  return cursor
}

function fileInfo(folder, name) {
  if (!/^[a-z0-9-]{1,80}\.(json|png|md)$/.test(name)) throw new Error('记录名称无效')
  const file = join(folder, name)
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.isSymbolicLink())) throw new Error('记录类型无效')
  return { file, stat }
}

export function readRecord(folder, name, limit = Infinity) {
  if (!folder) return null
  const { file, stat } = fileInfo(folder, name)
  if (!stat || stat.size > limit) return null
  return readFileSync(file)
}

export function writeRecord(folder, name, bytes) {
  const { file } = fileInfo(folder, name)
  const tmp = join(folder, '.' + randomUUID() + '.tmp')
  try {
    writeFileSync(tmp, bytes, { flag: 'wx' })
    renameSync(tmp, file)
  } finally { rmSync(tmp, { force: true }) }
}

export { readRecord as readCreativeFile, writeRecord as writeCreativeFile }

export function pruneCreativeFiles(folder, filter, limit, maxBytes, keep = new Set()) {
  const files = readdirSync(folder).filter((name) => filter.test(name)).map((name) => {
    try { return { name, ...fileInfo(folder, name) } } catch { return null }
  }).filter((v) => v?.stat).sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
  let bytes = 0
  for (const [i, row] of files.entries()) {
    bytes += row.stat.size
    if ((i >= limit || bytes > maxBytes) && !keep.has(row.name)) rmSync(row.file, { force: true })
  }
}
