// Reports are project-local. Only replace the last result after the caller
// has checked cancellation, the project version and the current permissions.
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { recordDirectory, readRecord, writeRecord } from './creative-files.js'
import { parseProjectJson } from './json.js'

const folder = (dir, group, create) => recordDirectory(dir, group ? ['qa', group] : ['qa'], create)

export function readReport(dir, group, name = 'report.json') {
  const bytes = readRecord(folder(dir, group, false), name)
  return bytes && parseProjectJson(bytes.toString('utf8'))
}

export function writeReport(dir, group, value, name = 'report.json') {
  const data = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n'
  writeRecord(folder(dir, group, true), name, data)
}

export function mirrorReport(dir, key, value) {
  try {
    const record = readReport(dir) || {}
    record[key] = value
    writeReport(dir, '', record)
  } catch { /* The independent report remains available. */ }
}

export async function runInspection(dir, group, { signal, verify, persist = true }, inspect) {
  signal?.throwIfAborted()
  const work = mkdtempSync(join(folder(dir, group, true), '.inspect-'))
  try {
    const report = await inspect(work)
    signal?.throwIfAborted()
    verify?.()
    if (persist) writeReport(dir, group, report)
    return report
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 3 })
  }
}
