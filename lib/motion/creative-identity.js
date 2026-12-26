// File identities are byte-based. References never grant access to the source as an asset.
import { createHash } from 'node:crypto'
import { closeSync, lstatSync, openSync, readSync, readdirSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { audibleInterval, clipInterval, overlaps } from './creative-policy.js'
import { graphicImages } from './graphics.js'
import { sceneDependencies } from './scene-compiler.js'
import { stableStringify } from './timeline.js'

export const decisionHash = (value) => createHash('sha256').update(stableStringify(value)).digest('hex')
const digests = new Map()

export function fileHash(base, name) {
  if (!name || typeof name !== 'string' || isAbsolute(name) || /(^|[\\/])\.\.([\\/]|$)|[:\0]/.test(name)) throw new Error('素材路径无效')
  const path = resolve(base, name)
  const local = relative(base, path)
  if (!local || local.startsWith('..' + sep) || isAbsolute(local)) throw new Error('素材不在工程中')
  let cursor = base, stat
  for (const part of ['', ...local.split(sep)]) {
    cursor = join(cursor, part)
    stat = lstatSync(cursor, { throwIfNoEntry: false })
    if (!stat || stat.isSymbolicLink()) throw new Error('缺少素材或路径不受支持 ' + name)
  }
  if (!stat.isFile() || stat.nlink > 1) throw new Error('素材必须是文件 ' + name)
  const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
  if (stat.size > 1024 * 1024 && digests.get(path)?.stamp === stamp) return digests.get(path).hash
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(Math.min(stat.size || 1, 1024 * 1024))
  const fd = openSync(path, 'r')
  try {
    let n
    while ((n = readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, n))
  } finally { closeSync(fd) }
  const digest = hash.digest('hex')
  if (stat.size > 1024 * 1024) {
    if (digests.size >= 512) digests.delete(digests.keys().next().value)
    digests.set(path, { stamp, hash: digest })
  }
  return digest
}

// Scene imports can refer to shared components. Include the editable source
// tree conservatively, without touching output folders, history or packages.
function componentTree(dir, folder = '', depth = 0) {
  if (depth > 16) throw new Error('组件层级过深')
  const out = []
  for (const row of readdirSync(join(dir, folder), { withFileTypes: true })) {
    const name = join(folder, row.name)
    if (row.name.startsWith('.') || row.name === 'node_modules') continue
    if (row.isSymbolicLink()) throw new Error('场景引用了不支持的链接')
    if (row.isDirectory() && (folder || row.name === 'components')) out.push(...componentTree(dir, name, depth + 1))
    if (row.isFile() && /\.(?:tsx?|jsx?|css|mjs|glsl|wgsl)$/i.test(row.name) && (folder || !row.name.startsWith('scene-')) &&
        !/\.gen\./.test(row.name)) out.push([name, fileHash(dir, name)])
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]))
}

export function sourceIdentity(dir, source) {
  if (!source) throw new Error('找不到所需素材')
  if (source.recipeId === 'scene') return { file: fileHash(dir, source.file), components: componentTree(dir) }
  if (['image', 'video'].includes(source.recipeId)) return { file: fileHash(dir, join('assets', source.file)) }
  if (source.graphic?.model === 'glb') return { glb: decisionHash(source.graphic.glb) }
  if (source.recipeId === 'graphic') return { graphic: decisionHash(source.graphic) }
  throw new Error('请指定可直接渲染的素材 ' + source.id)
}

export function audioState(dir, cue) {
  return [cue, fileHash(dir, join('assets', cue.file))]
}

export function rangeState(dir, timeline, range, scope) {
  const { width, height, fps, tracks, shots, transitions = [], audio = [], subtitles = [], scenes = [] } = timeline
  const ids = new Set(), used = new Set(), sceneIds = new Set()
  const sourceMap = new Map(shots.map((s) => [s.id, s]))
  function includeClip(clip) {
    include(clip.shotId)
    const images = graphicImages(sourceMap.get(clip.shotId)?.graphic)
    if (images) for (const [alias, id] of Object.entries(images))
      include(clip.parameters?.assets?.[alias] ?? id)
  }
  function include(sourceId) {
    if (used.has(sourceId)) return
    used.add(sourceId)
    const source = sourceMap.get(sourceId)
    if (!source) throw new Error('缺少镜头源 ' + sourceId)
    for (const row of source.sequence?.tracks || []) for (const clip of row.clips) includeClip(clip)
    for (const id of source.referenceIds || []) include(id)
  }
  const rows = tracks.flatMap((track) => {
    const clips = track.clips.filter((clip) => overlaps(clipInterval(clip), range))
    for (const clip of clips) {
      ids.add(clip.id)
      includeClip(clip)
      if (clip.sceneId) sceneIds.add(clip.sceneId)
    }
    return clips.length ? [{ id: track.id, role: track.role, clips }] : []
  })
  const cuts = transitions.filter((t) => ids.has(t.fromClipId) || ids.has(t.toClipId))
  const neighbors = new Set(cuts.flatMap((t) => [t.fromClipId, t.toClipId]))
  const adjacent = tracks.flatMap((row) => row.clips.filter((v) => !ids.has(v.id) && neighbors.has(v.id)))
  for (const clip of adjacent) includeClip(clip)
  const sources = [...used].sort().map((id) => {
    const source = sourceMap.get(id)
    if (scope === 'imports' && source.recipeId === 'scene') {
      return [source, { file: fileHash(dir, source.file), components: sceneDependencies(dir, source.file) }]
    }
    return source.recipeId === 'sequence' ? [source] : [source, sourceIdentity(dir, source)]
  })
  return { range, width, height, fps, style: timeline.style, theme: timeline.theme, rows, sources, adjacent, cuts,
    scenes: scenes.filter((s) => sceneIds.has(s.id)), subtitles: subtitles.filter((v) => overlaps(v, range)),
    audio: audio.filter((v) => overlaps(audibleInterval(v, timeline.durationInFrames), range)).map((v) => audioState(dir, v)) }
}
