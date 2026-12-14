// Only generated workbench previews are eligible. Never accept paths, names,
// ages or byte counts from the browser. No background deletion on open/save.
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, realpathSync, unlinkSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { currentPreviewNames, PREVIEW_VIDEO_PREFIX } from './preview-media.js'

const day = 86400000
const targets = [0, 256, 1024, 4096]

function kindOf(folder, name) {
  if (folder === 'images') return /^i-[\da-f]{20}\.(?:jpg|png)$/.test(name) ? 'images' : ''
  if (/^range-[\da-f]{64}\.mp4$/.test(name)) return 'ranges'
  if (/^v-[\w\u4e00-\u9fa5-]{1,42}-[\da-fA-F]{14}-709-g15\.mp4$/.test(name)) return 'videos'
  return ''
}

function directoryOf(dir, folder) {
  const root = resolve(dir)
  if (lstatSync(root).isSymbolicLink()) throw new Error('工程目录含链接，已跳过检查')
  const canonical = realpathSync.native(root)
  const parts = ['.out', 'workbench', 'preview-media', folder]
  let path = root
  for (const part of parts) {
    path = join(path, part)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) return ''
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('缓存目录含链接或类型异常，已跳过检查')
  }
  if (relative(join(canonical, ...parts), realpathSync.native(path))) throw new Error('缓存目录位置异常')
  return path
}

function fingerprint(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return null
  const { dev, ino, size, mtimeMs, ctimeMs } = stat
  return { size, mtimeMs, id: [dev, ino, size, mtimeMs, ctimeMs].join('|') }
}

function inspect(dir, timeline, { live = [], targetMiB = 0 } = {}) {
  if (!targets.includes(targetMiB)) throw new Error('无效的预览缓存目标')
  const folders = ['videos', 'images'].map((name) => [name, directoryOf(dir, name)])
  const totals = { bytes: 0, count: 0, images: 0, videos: 0, ranges: 0, protectedBytes: 0,
    targetMiB, selectedBytes: 0, selectedCount: 0, approval: '' }
  const candidates = []
  const protectedNames = currentPreviewNames(dir, timeline)
  for (const file of live) {
    if (typeof file !== 'string') continue
    protectedNames.add(file.startsWith(PREVIEW_VIDEO_PREFIX) ? file.slice(PREVIEW_VIDEO_PREFIX.length) : file)
  }
  const cutoff = Date.now() - day
  for (const [folder, base] of folders) {
    if (!base) continue
    for (const name of readdirSync(base)) {
      const kind = kindOf(folder, name)
      if (!kind) continue
      const info = fingerprint(join(base, name))
      if (!info) continue
      totals.bytes += info.size
      totals[kind] += info.size
      totals.count++
      if (protectedNames.has(name) || info.mtimeMs > cutoff) totals.protectedBytes += info.size
      else candidates.push({ folder, name, ...info })
    }
  }
  candidates.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name))
  const selected = []
  const goal = targetMiB * 1048576
  for (const item of candidates) {
    if (goal && totals.bytes - totals.selectedBytes <= goal) break
    selected.push(item)
    totals.selectedBytes += item.size
  }
  totals.selectedCount = selected.length
  if (selected.length) totals.approval = createHash('sha256')
    .update(JSON.stringify([resolve(dir), targetMiB, selected])).digest('hex')
  return { totals, selected }
}

export function inspectPreviewStorage(dir, timeline, options) {
  return inspect(dir, timeline, options).totals
}

// The caller supplies a fresh timeline and the union of all live preview
// sessions for this project. Keep the second scan and unlink pass synchronous.
export function cleanPreviewStorage(dir, timeline, options) {
  const { totals, selected } = inspect(dir, timeline, options)
  if (!totals.approval || totals.approval !== options?.approval)
    throw new Error('缓存清单已改变或尚未确认，请重新检查')
  let bytes = 0, count = 0, skipped = 0
  for (const item of selected) {
    try {
      const base = directoryOf(dir, item.folder)
      if (!base) { skipped++; continue }
      const path = join(base, item.name)
      if (fingerprint(path)?.id !== item.id) { skipped++; continue }
      unlinkSync(path)
      bytes += item.size
      count++
    } catch { skipped++ }
  }
  return { bytes, count, skipped }
}
