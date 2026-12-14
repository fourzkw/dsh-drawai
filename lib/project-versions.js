/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// A revision is private to one managed project and one stream. Never publish
// history as another project. Save the previous bytes before modifying the head.
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync,
  renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzip, gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { checkedPath, fingerprint, inside } from './project-transfer.js'
import { parseCanvas } from './canvas-format.js'
import { sanitizeClipId } from './media.js'
import { timelineRevision } from './motion/timeline.js'
import { recipeOfSource } from './motion/timeline-ops.js'

const compress = promisify(gzip), decompress = promisify(gunzip)
const ID = /^\d{13}-[0-9a-f]{64}$/
const MAX_COUNT = 40, MAX_BYTES = 48 * 1024 * 1024, MAX_RAW = 160 * 1024 * 1024
const invalid = () => new Error('历史记录损坏或已过期，当前工程未改动')
function directory(project, kind) {
  if (!['canvas', 'timeline'].includes(kind)) throw invalid()
  return checkedPath(project.root, join(project.root, 'history', kind), true)
}

function records(project, kind) {
  const dir = directory(project, kind)
  if (!existsSync(dir)) return []
  const result = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.dv') || !ID.test(name.slice(0, -3))) continue
    const path = checkedPath(project.root, join(dir, name))
    const info = lstatSync(path)
    if (!info.isFile() || info.nlink !== 1) throw invalid()
    result.push({ key: name.slice(0, -3), path, bytes: info.size })
  }
  return result.sort((a, b) => b.key.localeCompare(a.key))
}

function readHeader(project, kind, file) {
  const buf = Buffer.alloc(1024)
  const fd = openSync(file.path, 'r')
  try { readSync(fd, buf, 0, buf.length, 0) } finally { closeSync(fd) }
  const end = buf.indexOf(10)
  if (end < 0) throw invalid()
  const header = JSON.parse(buf.subarray(0, end).toString('utf8'))
  if (header.format !== 1 || header.kind !== kind || header.project !== project.id ||
      header.generation !== project.manifest.createdAt || !Number.isSafeInteger(header.at) ||
      !file.key.startsWith(header.at + '-')) throw invalid()
  return header
}

export function projectHistory(project) {
  const rows = []
  for (const kind of ['canvas', 'timeline']) {
    for (const file of records(project, kind)) {
      try {
        const { at, summary, revision } = readHeader(project, kind, file)
        rows.push({ key: file.key, kind, at, revision, summary, bytes: file.bytes })
      } catch {
        rows.push({ key: file.key, kind, at: Number(file.key.slice(0, 13)), damaged: true })
      }
    }
  }
  return rows.sort((a, b) => b.at - a.at)
}

function mediaClips(canvas) {
  const ids = new Set()
  for (const page of canvas.pages) for (const node of page.doc.nodes) {
    for (const id of [node.data?.mediaClip, node.data?.audioClip]) {
      if (!id) continue
      if (!sanitizeClipId(id)) throw invalid()
      ids.add(id)
    }
  }
  return ids
}

// Large media stay in place. Track directly referenced paths, file identities
// and source code content. A changed dependency requires explicit repair.
export function projectInputs(project, kind, doc) {
  const paths = new Set()
  const add = (base, file) => {
    if (!file) return
    const absolute = resolve(base, file)
    if (!inside(base, absolute) || absolute === base) throw invalid()
    paths.add(absolute)
  }
  if (kind === 'canvas') {
    for (const clip of mediaClips(doc)) {
      const root = join(project.root, 'Canvas.drawai.media', clip)
      const manifest = join(root, 'manifest.json')
      const audio = join(root, 'audio.json')
      if (existsSync(checkedPath(project.root, manifest, true))) {
        add(root, 'manifest.json')
        try { add(root, JSON.parse(readFileSync(manifest, 'utf8')).source) } catch { throw invalid() }
      } else if (!existsSync(checkedPath(project.root, audio, true))) add(root, 'manifest.json')
      if (existsSync(checkedPath(project.root, audio, true))) {
        add(root, 'audio.json')
        add(root, 'audio.wav')
      }
    }
  } else {
    const assets = join(project.motion, 'assets')
    for (const shot of doc.shots) {
      const type = recipeOfSource(shot)
      if (['scene', 'video', 'image'].includes(type)) add(type === 'scene' ? project.motion : assets, shot.file)
      add(assets, shot.graphic?.modelFile)
    }
    for (const cue of doc.audio || []) add(assets, cue.file)
  }
  const missing = []
  const rows = [...paths].sort().map((path) => {
    const stat = lstatSync(checkedPath(project.root, path, true), { throwIfNoEntry: false })
    const name = path.slice(project.root.length + 1)
    if (!stat?.isFile()) { missing.push(name); return [name, null] }
    return [name, stat.size, stat.size <= 1024 * 1024 ? fingerprint(readFileSync(path)) : [stat.mtimeMs, stat.ctimeMs]]
  })
  return { digest: fingerprint(JSON.stringify(rows)), missing }
}

export async function rememberProjectVersion(project, kind, source) {
  const dir = directory(project, kind)
  const files = records(project, kind)
  const at = Math.max(Date.now(), Number(files[0]?.key.slice(0, 13) || 0) + 1)
  const isCanvas = kind === 'canvas'
  const text = isCanvas ? source : JSON.stringify(source)
  if (Buffer.byteLength(text) > MAX_RAW) throw new Error('文档过大，无法安全保存历史')
  const doc = isCanvas ? JSON.parse(text) : source
  const revision = isCanvas ? parseCanvas(text).doc.revision : timelineRevision(doc)
  const summary = isCanvas ? doc.pages.length + ' 页 · ' + doc.pages.reduce((n, p) => n + p.doc.nodes.length, 0) + ' 个节点'
    : doc.shots.length + ' 个镜头源 · ' + doc.durationInFrames + ' 帧'
  const inputs = projectInputs(project, kind, doc)
  const header = { format: 1, kind, at, project: project.id, generation: project.manifest.createdAt,
    revision, summary, inputs: inputs.digest, incomplete: !!inputs.missing.length }
  const prefix = Buffer.from(JSON.stringify(header) + '\n')
  if (prefix.length > 1024) throw invalid()
  const bytes = Buffer.concat([prefix, await compress(text, { level: 2 })])
  const key = at + '-' + fingerprint(bytes)
  checkedPath(project.root, dir, true)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const staging = join(dir, '.' + randomUUID() + '.tmp')
  try {
    writeFileSync(staging, bytes, { flag: 'wx', mode: 0o600, flush: true })
    renameSync(staging, join(dir, key + '.dv'))
  } catch (error) {
    try { unlinkSync(staging) } catch {}
    throw error
  }
  // Keep the immediate predecessor even when a single large revision exceeds
  // the normal quota. Only our validated history files are eligible.
  let total = bytes.length
  for (const [i, file] of files.entries()) {
    total += file.bytes
    if (i + 1 >= MAX_COUNT || total > MAX_BYTES) {
      try { unlinkSync(checkedPath(project.root, file.path)) } catch {}
    }
  }
  return key
}

async function decode(project, kind, key) {
  if (typeof key !== 'string' || !ID.test(key)) throw invalid()
  const file = records(project, kind).find((item) => item.key === key)
  if (!file || file.bytes > MAX_RAW + 1024 * 1024) throw invalid()
  let header, text
  try {
    header = readHeader(project, kind, file)
    const bytes = readFileSync(file.path)
    if (fingerprint(bytes) !== key.slice(14)) throw invalid()
    text = (await decompress(bytes.subarray(bytes.indexOf(10) + 1), { maxOutputLength: MAX_RAW })).toString('utf8')
  } catch { throw invalid() }
  const doc = JSON.parse(text)
  if (kind === 'canvas' && parseCanvas(text).projectId !== project.id) throw invalid()
  return { doc, text, header }
}

export async function restoreProjectVersion(project, kind, key) {
  const { doc, text, header } = await decode(project, kind, key)
  const verify = () => {
    const inputs = projectInputs(project, kind, doc)
    if (inputs.missing.length || inputs.digest !== header.inputs) {
      throw new Error('此版本所用的素材或源码已缺失或变化，当前工程保留。请先核对素材。')
    }
  }
  verify()
  return { value: kind === 'canvas' ? text : doc, verify }
}

export async function protectVersionClips(project, leases) {
  for (const { key } of records(project, 'canvas')) {
    const { doc } = await decode(project, 'canvas', key)
    for (const id of mediaClips(doc)) leases.add(id)
  }
}
