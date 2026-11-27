// 画布选区 → 剪辑工程素材。
//
// 普通图片/视频优先保存原始字节；图表、文字、形状等静态选区使用画布侧导出的
// SVG 快照（透明背景、按选区裁切、不含选中框）。每次导入都登记一个新来源，
// 旧片段继续引用旧来源；工作台可以主动把片段换成新版本。

import { createHash, randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import { clipDirFor, findSourceFile, readManifest } from '../media.js'
import { resolveMgStyle } from '../mgstyle-core.js'
import { resolveShotStyle } from '../shotcard-core.js'
import { motionCardContract, mgStyleCatalog, shotCardCatalog } from '../motion-library.js'
import { captureAsset, captureAssetBytes, makeVideoThumbnail } from './assets.js'
import { readTimeline, writeTimeline } from './project.js'

const DATA_MIME_EXT = new Map([
  ['image/png', '.png'], ['image/jpeg', '.jpg'], ['image/webp', '.webp'],
  ['image/gif', '.gif'], ['image/avif', '.avif'], ['image/svg+xml', '.svg'],
])
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg'])

const text = (value, limit = 180) => String(value ?? '').trim().slice(0, limit)
const cleanId = (value) => text(value, 100).replace(/[^\w\u4e00-\u9fa5.-]+/g, '-').replace(/^-+|-+$/g, '') || 'source'
const newSourceId = (label) => 'source-' + cleanId(label).slice(0, 36) + '-' + randomUUID().replace(/-/g, '').slice(0, 10)
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function dataUriBytes(value) {
  const match = /^data:([^;,]+)?((?:;[^,]*)*?),(.*)$/is.exec(String(value || ''))
  if (!match) throw new Error('图片数据不是有效的 data URI')
  const mime = String(match[1] || 'application/octet-stream').toLowerCase()
  const params = String(match[2] || '')
  const extension = DATA_MIME_EXT.get(mime) || ''
  if (!extension) throw new Error('不支持的图片格式：' + mime)
  const payload = match[3]
  const bytes = /;base64(?:;|$)/i.test(params) ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8')
  if (!bytes.length) throw new Error('图片内容为空')
  return { bytes, ext: extension, mime }
}

function sourceFileForClip(drawioAbs, clip) {
  if (typeof clip !== 'string' || !clip) return null
  const dir = clipDirFor(drawioAbs, clip)
  const manifest = readManifest(dir)
  return findSourceFile(dir, manifest)
}

function cardSource(item) {
  const resolved = resolveShotStyle(shotCardCatalog, item.cardId, item.styleKey)
  const contract = motionCardContract(resolved)
  const card = shotCardCatalog.cards.find((entry) => entry.id === resolved.cardId)
  return {
    cardId: resolved.cardId,
    styleKey: resolved.styleKey,
    demo: resolved.demo,
    commit: resolved.commit,
    cardLabel: resolved.label,
    summary: card?.summary || '',
    use: card?.use || '',
    duration: card?.duration ?? null,
    energy: card?.energy ?? null,
    previewUrl: resolved.previewUrl || '',
    recipe: String(contract.recipe || '').slice(0, 240000),
    demoSource: String(contract.source || '').slice(0, 240000),
    preservation: contract.preservation,
    parametersSha256: contract.parametersSha256,
  }
}

function mgStyleSource(item) {
  const style = resolveMgStyle(mgStyleCatalog, item.slug)
  return { styleSlug: style.slug, styleName: style.name, style }
}

async function captureSnapshot(projectDir, item) {
  const markup = String(item.snapshot || '')
    .replace(/^\uFEFF/, '')
    .replace(/^<\?xml[^>]*\?>\s*/i, '')
    .trim()
  if (!markup) throw new Error('静态选区缺少导出快照')
  if (!/^<svg[\s>]/i.test(markup)) throw new Error('静态选区快照不是 SVG')
  return captureAssetBytes(projectDir, Buffer.from(markup, 'utf8'), {
    ext: '.svg', kind: 'vector', name: item.label || 'canvas-selection',
    source: 'canvas:' + (Array.isArray(item.nodeIds) ? item.nodeIds.join(',') : ''),
    caption: item.label || '画布选区',
  })
}

/** 把一条普通媒体源复制进工程。sourceFile 必须是宿主已验证过的真实文件。 */
async function captureMedia(projectDir, sourceFile, item) {
  const ext = extname(sourceFile).toLowerCase()
  if (!IMAGE_EXT.has(ext) && !['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) {
    throw new Error('不支持的剪辑素材：' + basename(sourceFile))
  }
  const entry = await captureAsset(projectDir, sourceFile, {
    name: item.label || basename(sourceFile), source: item.source || sourceFile,
    caption: item.label || basename(sourceFile),
  })
  return entry
}

function versionFields(item, bytesHash, at = new Date().toISOString()) {
  const originKey = text(item.originKey || (Array.isArray(item.nodeIds) ? item.nodeIds.map((id) => 'node:' + id).sort().join('|') : '')) ||
    text(item.label, 120) || 'canvas-selection'
  return { originKey, versionHash: bytesHash, versionAt: at }
}

function dedupeVersion(timeline, candidate) {
  return timeline.shots.find((source) =>
    source.originKey === candidate.originKey &&
    source.versionHash === candidate.versionHash &&
    source.recipeId === candidate.recipeId)
}

/**
 * 导入一批画布选区结果。
 *
 * @param {object} options
 * @param {string} options.projectDir 剪辑工程目录
 * @param {string} options.drawioAbs 源画布绝对路径（只用于找媒体 clip pack）
 * @param {Array<object>} options.items 客户端已分类的选区
 */
export async function importCanvasSources({ projectDir, drawioAbs, items }) {
  if (!Array.isArray(items) || !items.length) throw new Error('没有可加入剪辑素材的选区')
  if (items.length > 32) throw new Error('一次最多加入 32 个素材')
  let timeline = readTimeline(projectDir)
  const added = []
  for (const item of items) {
    const label = text(item.label) || '画布素材'
    let source
    if (item.type === 'shotcard') {
      const card = cardSource(item)
      const preview = await captureSnapshot(projectDir, { ...item, label })
      source = {
        id: newSourceId(label), recipeId: 'shotcard', kind: 'shotcard', label,
        name: label, previewFile: preview.file, previewKind: 'vector',
        ...card,
        ...versionFields({ ...item, originKey: 'shotcard:' + card.cardId + ':' + card.styleKey },
          card.commit + ':' + card.cardId + ':' + card.styleKey + ':' + preview.sha256),
      }
    } else if (item.type === 'mgstyle') {
      const style = mgStyleSource(item)
      const preview = await captureSnapshot(projectDir, { ...item, label })
      source = {
        id: newSourceId(label), recipeId: 'mgstyle', kind: 'mgstyle', label,
        name: label, previewFile: preview.file, previewKind: 'vector',
        ...style,
        ...versionFields({ ...item, originKey: 'mgstyle:' + style.styleSlug }, style.styleSlug + ':' + preview.sha256),
      }
    } else if (item.type === 'video') {
      const found = sourceFileForClip(drawioAbs, item.mediaClip)
      if (!found) throw new Error('画布视频没有可读取的源文件')
      const entry = await captureMedia(projectDir, found.abs, { ...item, label, source: 'canvas:' + (item.nodeIds || []).join(',') })
      const thumbnail = await makeVideoThumbnail(projectDir, found.abs, label)
      source = {
        id: newSourceId(label), recipeId: 'video', kind: 'video', label, name: label,
        file: entry.file, assetId: entry.id, sha256: entry.sha256, bytes: entry.bytes,
        width: entry.width || null, height: entry.height || null, seconds: entry.seconds || 0,
        sourceNodeId: item.nodeIds?.[0] || '', previewFile: thumbnail || entry.file,
        previewKind: thumbnail ? 'image' : 'video', mediaClip: item.mediaClip || '',
        ...versionFields(item, entry.sha256),
      }
    } else if (item.type === 'image' && item.mediaClip) {
      const found = sourceFileForClip(drawioAbs, item.mediaClip)
      if (!found || !IMAGE_EXT.has(extname(found.abs).toLowerCase())) throw new Error('画布图片没有可读取的源文件')
      const entry = await captureMedia(projectDir, found.abs, { ...item, label })
      source = {
        id: newSourceId(label), recipeId: 'image', kind: 'image', label, name: label,
        file: entry.file, assetId: entry.id, sha256: entry.sha256, bytes: entry.bytes,
        width: entry.width || null, height: entry.height || null,
        sourceNodeId: item.nodeIds?.[0] || '', previewFile: entry.file,
        previewKind: entry.kind === 'vector' ? 'vector' : 'image',
        ...versionFields(item, entry.sha256),
      }
    } else if (item.type === 'image' && item.dataUri) {
      const decoded = dataUriBytes(item.dataUri)
      const entry = await captureAssetBytes(projectDir, decoded.bytes, {
        ext: decoded.ext, kind: 'image', name: label,
        source: 'canvas:' + (item.nodeIds || []).join(','), caption: label,
      })
      source = {
        id: newSourceId(label), recipeId: 'image', kind: 'image', label, name: label,
        file: entry.file, assetId: entry.id, sha256: entry.sha256, bytes: entry.bytes,
        width: entry.width || item.width || null, height: entry.height || item.height || null,
        sourceNodeId: item.nodeIds?.[0] || '', previewFile: entry.file,
        previewKind: entry.kind === 'vector' ? 'vector' : 'image',
        ...versionFields(item, entry.sha256),
      }
    } else {
      const entry = await captureSnapshot(projectDir, { ...item, label })
      source = {
        id: newSourceId(label), recipeId: 'image', kind: 'static', label, name: label,
        file: entry.file, assetId: entry.id, sha256: entry.sha256, bytes: entry.bytes,
        width: item.width || null, height: item.height || null,
        sourceNodeId: '', sourceNodeIds: Array.isArray(item.nodeIds) ? item.nodeIds.slice(0, 200) : [],
        previewFile: entry.file, previewKind: 'vector',
        ...versionFields(item, entry.sha256),
      }
    }
    const duplicate = dedupeVersion(timeline, source)
    if (duplicate) {
      added.push(duplicate)
      continue
    }
    timeline.shots.push(source)
    timeline = writeTimeline(projectDir, timeline)
    added.push(source)
  }
  return { sources: added, timeline }
}

