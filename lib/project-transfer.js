/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// Local, one-way publication. Work in a private sibling and publish by rename
// only after validating the source generation and re-reading the staged copy.
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync,
  renameSync, statfsSync, writeFileSync } from 'node:fs'
import { copyFile, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { buildCanvas, parseCanvas } from './canvas-format.js'
import { mediaRootFor, sanitizeClipId } from './media.js'
import { blankTimeline } from './motion/canvas-project.js'
import { validateProjectTimeline } from './motion/commands.js'
import { readTimeline, timelineExists } from './motion/timeline-store.js'
import { commitTimeline } from './motion/timeline-commit.js'
import { emptyDocument } from './document-core.js'
import { timelineRevision } from './motion/timeline.js'
import { recipeOfSource } from './motion/timeline-ops.js'

export const fingerprint = (value) => createHash('sha256').update(value).digest('hex')
export const pathKey = (file) => process.platform === 'win32' ? resolve(file).toLowerCase() : resolve(file)
export function inside(parent, target) {
  const part = relative(parent, target)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}

// The catalog and the workspace may both be user-writable. Never follow a
// junction from a document, an asset tree, or a catalog entry to another root.
export function checkedPath(base, file, allowMissing = false) {
  if (!inside(base, file)) throw new Error('路径不在工程目录中')
  let cursor = base
  for (const part of ['', ...relative(base, file).split(sep).filter(Boolean)]) {
    cursor = join(cursor, part)
    const info = lstatSync(cursor, { throwIfNoEntry: false })
    if (!info && allowMissing) return file
    if (!info) throw new Error('工程目录离线或文件缺失，请重新连接')
    if (info.isSymbolicLink()) throw new Error('工程目录不能包含符号链接或目录联接')
  }
  return file
}

function checkName(name) {
  if (!name || name === '..' || name === '.' || /[\\/:*?"<>|\u0000-\u001f]|[. ]$/.test(name)) {
    throw new Error('工程中存在不可移植的文件名')
  }
}
function tree(root, prefix, files, depth = 0, portable = false) {
  if (depth > 48) throw new Error('工程目录层级过深')
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    // Rebuildable output, locks, private state and credentials aren't portable.
    const name = entry.name
    if (name.startsWith('.') || name === 'node_modules' || /^(?:job|session|credentials|secrets|canvas-project)\.json$|\.(?:tmp|lock|key|pem|pfx)$/i.test(name)) continue
    // Per-connection proposals do not belong to the saved cut.
    if (portable && prefix === 'motion' && name.toLowerCase() === 'candidates.json') continue
    checkName(name)
    const from = join(root, name), to = prefix + '/' + name
    const stat = lstatSync(from)
    if (stat.isSymbolicLink()) throw new Error('工程复制不支持符号链接或目录联接')
    if (stat.isDirectory()) tree(from, to, files, depth + 1, portable)
    else if (stat.isFile()) files.push({ from, to, size: stat.size, mtime: stat.mtimeMs, ctime: stat.ctimeMs })
    else throw new Error('工程中存在非常规文件')
  }
}

// Scan only the document's sidecars, never the whole workspace. A missing legacy
// timeline is different from a broken one and may be initialized only on publish.
export function inspectTransfer(source) {
  const { canvas, motion, root } = source
  checkedPath(root, canvas)
  const text = readFileSync(canvas, 'utf8')
  const parsed = parseCanvas(text)
  if (!parsed.projectId || parsed.projectId !== source.id) throw new Error('工程身份已变化，请重新打开画布')
  const files = []
  const media = mediaRootFor(canvas)
  for (const [dir, prefix] of [[media, 'media'], [motion, 'motion'], ...(source.managed ? [[join(root, 'creative'), 'creative']] : [])]) {
    checkedPath(root, dir, true)
    if (existsSync(dir)) tree(dir, prefix, files, 0, source.portable)
  }
  files.sort((a, b) => a.to.localeCompare(b.to, 'en'))
  const names = new Set(files.map((entry) => entry.to.toLowerCase()))
  if (names.size !== files.length) throw new Error('工程中存在大小写冲突的文件名')
  const missing = new Set()
  const requireFile = (path) => {
    if (!names.has(path.replaceAll('\\', '/').toLowerCase())) missing.add(path)
  }
  for (const page of JSON.parse(text).pages) {
    for (const node of page.doc.nodes) {
      for (const [clip, audio] of [[node.data?.mediaClip, false], [node.data?.audioClip, true]]) {
        if (!clip) continue
        if (!sanitizeClipId(clip)) throw new Error('画布中的媒体 ID 无效')
        const key = 'media/' + clip + '/'
        if (audio && names.has((key + 'audio.json').toLowerCase())) requireFile(key + 'audio.wav')
        else {
          requireFile(key + 'manifest.json')
          const file = join(media, clip, 'manifest.json')
          if (existsSync(file)) {
            const manifest = JSON.parse(readFileSync(checkedPath(root, file), 'utf8'))
            if (typeof manifest.source === 'string' && manifest.source) requireFile(key + manifest.source)
          }
        }
      }
    }
  }
  const hasTimeline = timelineExists(motion)
  if (source.managed && !hasTimeline) throw new Error('工程时间线缺失，请重新连接或从备份恢复')
  const timeline = hasTimeline ? readTimeline(motion) : null
  if (timeline) {
    const report = validateProjectTimeline(timeline)
    if (report.errors.length) throw new Error('时间线校验失败，' + report.errors[0].message)
    for (const shot of timeline.shots) {
      const type = recipeOfSource(shot)
      if (shot.file && ['scene', 'video', 'image'].includes(type)) requireFile('motion/' + (type === 'scene' ? '' : 'assets/') + shot.file)
      if (shot.graphic?.modelFile) requireFile('motion/assets/' + shot.graphic.modelFile)
    }
    for (const cue of timeline.audio || []) if (cue.file) requireFile('motion/assets/' + cue.file)
  }
  const bytes = files.reduce((sum, f) => sum + f.size, Buffer.byteLength(text))
  const version = fingerprint(JSON.stringify([fingerprint(text), files.map(({ to, size, mtime, ctime }) => [to, size, mtime, ctime])]))
  return { files, text, summary: { id: source.id, version, pages: parsed.pageCount, bytes, files: files.length + 1,
    timelineRevision: timeline ? timelineRevision(timeline) : null, shots: timeline?.shots.length || 0, missing: [...missing] } }
}

export async function hashFile(file, signal) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk)
  return hash.digest('hex')
}

export function cleanDocument(text) {
  const doc = JSON.parse(text)
  delete doc.migration
  for (const page of doc.pages) {
    for (const node of page.doc.nodes) {
      if (node.data?.motion && typeof node.data.motion === 'object') {
        delete node.data.motion.session
        delete node.data.motion.requestId
      }
      if (node.data) delete node.data.drawaiTaskId
    }
  }
  return JSON.stringify(doc, null, 2) + '\n'
}

export function availableBytes(directory) {
  let parent = directory
  while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent)
  const info = statfsSync(parent)
  return info.bavail * info.bsize
}

export async function copyProjectFiles({ stage, scan, source, signal, verify }) {
  const sums = {}
  for (const entry of scan?.files || []) {
    signal?.throwIfAborted()
    verify?.()
    checkedPath(source.root, entry.from)
    const name = entry.to.replace(/^media\//, 'Canvas.drawai.media/')
    const file = join(stage, name)
    if (!inside(stage, file)) throw new Error('复制目标超出工程范围')
    mkdirSync(dirname(file), { recursive: true })
    await copyFile(entry.from, file, constants.COPYFILE_EXCL)
    const [original, copied] = await Promise.all([hashFile(entry.from, signal), hashFile(file, signal)])
    if (original !== copied) throw new Error('工程文件复制校验失败，' + basename(entry.from))
    sums[name] = original
  }
  return sums
}

export async function publishProject({ parent, destination, title, source, expectedVersion, signal, verify, beforePublish }) {
  const scan = source ? inspectTransfer(source) : null
  if (scan) {
    if (expectedVersion !== scan.summary.version) throw new Error('工程在盘点后已变化，请重新盘点')
    if (scan.summary.missing.length) throw new Error('请先重新连接缺失的素材，' + scan.summary.missing.slice(0, 4).join('、'))
    if (scan.summary.bytes > availableBytes(parent)) throw new Error('可用空间不足，原工程未改动')
  }
  const text = scan ? cleanDocument(scan.text) : buildCanvas(emptyDocument(), { format: 'drawai' }).text
  const id = parseCanvas(text).projectId
  const target = destination(id)
  if (dirname(target) !== parent || existsSync(target)) throw new Error('工程已存在，请从全局工程库打开')
  const stage = join(parent, '.stage-' + randomUUID())
  mkdirSync(stage, { mode: 0o700 })
  const motion = join(stage, 'motion')
  const manifest = { format: 'drawai-project', version: 1, id, title, canvas: 'Canvas.drawai', compositionId: 'main',
    createdAt: new Date().toISOString(), ...(source && { source: { id: source.id, version: scan.summary.version, kind: 'import' } }) }
  try {
    for (const part of ['motion/assets', 'motion/components', 'creative', 'history', 'exports']) mkdirSync(join(stage, part), { recursive: true })
    const sums = await copyProjectFiles({ stage, scan, source, signal, verify })
    writeFileSync(join(stage, 'Canvas.drawai'), text, { flag: 'wx' })
    if (!timelineExists(motion)) await commitTimeline(motion, { createIfMissing: true, timeline: blankTimeline() })
    writeFileSync(join(motion, 'canvas-project.json'), JSON.stringify({ format: 'drawai-motion-canvas-project', version: 2, projectId: id, at: manifest.createdAt }), { flag: 'wx' })
    const timeline = readTimeline(motion)
    if (scan?.summary.timelineRevision && timelineRevision(timeline) !== scan.summary.timelineRevision) throw new Error('迁移后时间线不一致')
    if (parseCanvas(readFileSync(join(stage, manifest.canvas), 'utf8')).projectId !== id) throw new Error('新工程无法重新打开')
    writeFileSync(join(stage, 'history', 'initial.json'), JSON.stringify({ canvas: fingerprint(text), timeline: timelineRevision(timeline), files: sums }), { flag: 'wx' })
    writeFileSync(join(stage, 'project.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
    if (source && inspectTransfer(source).summary.version !== expectedVersion) throw new Error('复制过程中原工程已变化，请重试')
    signal?.throwIfAborted()
    verify?.()
    beforePublish?.(manifest, { canvas: fingerprint(text), files: sums })
    if (existsSync(target)) throw new Error('目标工程已存在')
    renameSync(stage, target)
    return manifest
  } catch (error) {
    // Only a private, randomly named staging tree created by this call.
    await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    throw error
  }
}
