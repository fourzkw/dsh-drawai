// 画布选区 → 剪辑工程素材。
//
// 普通图片/视频优先保存原始字节；图表、文字、形状等静态选区使用画布侧导出的
// SVG 快照（透明背景、按选区裁切、不含选中框）。每次导入都登记一个新来源，
// 旧片段继续引用旧来源；工作台可以主动把片段换成新版本。

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, unlinkSync, lstatSync, readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { clipDirFor, findSourceFile, readManifest } from '../media.js'
import { resolveMgStyle } from '../mgstyle-core.js'
import { resolveShotStyle } from '../shotcard-core.js'
import { motionCardContract, mgStyleCatalog, shotCardCatalog } from '../motion-library.js'
import { AUDIO_EXT, VIDEO_EXT, captureAsset, captureAssetBytes, makeImageThumbnail, makeVideoThumbnail,
  readAssets, writeAssets, assetsDirectory } from './assets.js'
import { ensureVideoPreview } from './preview-media.js'
import { addCue } from './audio.js'
import { imageSize } from './bitmap-info.js'
import { readTimeline } from './project.js'
import { withCanvasProjectLock } from './canvas-project.js'
import { commitTimeline } from './timeline-commit.js'
import { timelineRevision } from './timeline.js'

const DATA_MIME_EXT = new Map([
  ['image/png', '.png'], ['image/jpeg', '.jpg'], ['image/webp', '.webp'],
  ['image/gif', '.gif'], ['image/avif', '.avif'], ['image/svg+xml', '.svg'],
])
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg'])

const text = (value, limit = 180) => String(value ?? '').trim().slice(0, limit)
const cleanId = (value) => text(value, 100).replace(/[^\w\u4e00-\u9fa5.-]+/g, '-').replace(/^-+|-+$/g, '') || 'source'
const newSourceId = (label) => 'source-' + cleanId(label).slice(0, 36) + '-' + randomUUID().replace(/-/g, '').slice(0, 10)
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const finiteNumber = (value) => value !== null && value !== '' && Number.isFinite(Number(value))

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
  if (!IMAGE_EXT.has(ext) && !AUDIO_EXT.has(ext) && !VIDEO_EXT.has(ext)) {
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
 * @param {number} [options.atFrame] 音频默认落点（工作台全片帧坐标）
 * @param {string} [options.lockKey] 与同一文档其他提交共享的锁键
 * @param {string} [options.baseRevision] 调用方读取到的工程 revision
 */
export function importCanvasSources(options) {
  return importSources(options)
}

/** DSH checks the workspace path first. Copy the checked bytes exactly once. */
export function importLocalImage({ projectDir, file, name, lockKey, baseRevision }) {
  const ext = extname(file).toLowerCase()
  const stat = lstatSync(file)
  if (!['.png', '.jpg', '.jpeg'].includes(ext) || !stat.isFile() || stat.nlink > 1 || stat.size > 16 * 1024 * 1024)
    throw new Error('图片需要不超过 16 MiB 的本地 PNG 或 JPEG 文件')
  const bytes = readFileSync(file)
  const [width, height] = imageSize(bytes, ext === '.png' ? 'image/png' : 'image/jpeg', (message) => { throw new Error(message) })
  if (!width || !height || width > 16384 || height > 16384 || width * height > 32 * 1024 * 1024) throw new Error('图片尺寸超出上限')
  const label = text(name) || basename(file)
  return importSources({ projectDir, lockKey, baseRevision, items: [
    { type: 'image', label, width, height, originKey: 'local-image:' + label },
  ] }, undefined, { bytes, ext })
}

/** 录屏或其他本地视频直接入库，不需要画布节点或 clip pack。 */
export function importLocalVideo({ projectDir, file, name, lockKey, baseRevision }) {
  if (!VIDEO_EXT.has(extname(file).toLowerCase())) throw new Error('视频素材须为 MP4、WebM、MOV 或 MKV')
  const label = text(name) || basename(file)
  return importSources({ projectDir, lockKey, baseRevision,
    items: [{ type: 'video', label, originKey: 'local-video:' + label }] }, file)
}

async function importSources({ projectDir, drawioAbs, items, atFrame: requestAtFrame,
  lockKey = projectDir, baseRevision }, localVideo, localImage) {
  if (!Array.isArray(items) || !items.length) throw new Error('没有可加入剪辑素材的选区')
  if (items.length > 32) throw new Error('一次最多加入 32 个素材')
  return withCanvasProjectLock(lockKey, async () => {
    let timeline = readTimeline(projectDir)
    const previousRevision = timelineRevision(timeline)
    if (typeof baseRevision === 'string' && baseRevision && baseRevision !== previousRevision) {
      throw new Error('revision conflict：工程已被修改，请重新载入素材区后再加入')
    }
  const assetDir = assetsDirectory(projectDir)
  const manifestFile = join(assetDir, 'manifest.json')
  const manifestExistedBefore = existsSync(manifestFile)
  const filesBefore = existsSync(assetDir) ? new Set(readdirSync(assetDir)) : new Set()
  const manifestBefore = structuredClone(readAssets(projectDir).items)
  const sources = []
  const added = []
  const duplicates = []
  const cues = []
  let changed = false
  const restoreAssets = (files, manifestItems, removeManifest) => {
    try {
      if (removeManifest) {
        try { unlinkSync(manifestFile) } catch { /* 原本就不存在 */ }
      } else {
        writeAssets(projectDir, { version: 1, items: manifestItems })
      }
      if (existsSync(assetDir)) {
        for (const name of readdirSync(assetDir)) {
          if (name === 'manifest.json' || files.has(name)) continue
          try { unlinkSync(join(assetDir, name)) } catch { /* 已不存在或仍被占用 */ }
        }
      }
    } catch { /* 不覆盖原始导入错误 */ }
  }
  const cleanup = () => restoreAssets(filesBefore, manifestBefore, !manifestExistedBefore)
  let currentItemIndex = 0
  try {
    for (const [index, item] of items.entries()) {
      currentItemIndex = index
      const itemFilesBefore = existsSync(assetDir) ? new Set(readdirSync(assetDir)) : new Set()
      const itemManifestBefore = structuredClone(readAssets(projectDir).items)
      const itemManifestExistedBefore = existsSync(manifestFile)
      const discardThisItem = () => restoreAssets(itemFilesBefore, itemManifestBefore, !itemManifestExistedBefore)
      const label = text(item.label) || '画布素材'
      let source
      if (!['audio', 'shotcard', 'mgstyle', 'video', 'image', 'static'].includes(item.type)) {
        throw new Error('不支持的画布素材类型：' + text(item.type, 40))
      }
      if (item.type === 'audio') {
        const found = sourceFileForClip(drawioAbs, item.mediaClip)
        if (!found || !AUDIO_EXT.has(extname(found.abs).toLowerCase())) throw new Error('音频节点没有可读取的源文件')
        const entry = await captureMedia(projectDir, found.abs, { ...item, label, source: 'canvas-audio:' + (item.nodeIds || []).join(',') })
        if (!(Number(entry.seconds) > 0)) throw new Error('读不出音频时长：' + label)
        const settings = item.settings && typeof item.settings === 'object' ? item.settings : {}
        const fps = Number(timeline.fps) || 30
        const total = Math.max(1, Number(timeline.durationInFrames) || 1)
        const trimStart = Math.max(0, Number(settings.trimStart) || 0)
        const trimEnd = Math.max(0, Number(settings.trimEnd) || 0)
        const end = Math.min(Number(entry.seconds), trimEnd > 0 ? trimEnd : Number(entry.seconds))
        if (trimStart >= end) throw new Error('音频裁切起点必须早于结束：' + label)
        const requestedFrame = finiteNumber(item.atFrame)
          ? Number(item.atFrame)
          : finiteNumber(requestAtFrame)
            ? Number(requestAtFrame)
            : Math.round((Number(settings.at) || 0) * fps)
        const from = Math.max(0, Math.min(total - 1, Math.round(requestedFrame)))
        const loop = settings.loop === true || settings.loop === '1'
        const available = Math.max(1, Math.round((end - trimStart) * fps))
        const durationInFrames = loop ? Math.max(1, total - from) : Math.max(1, Math.min(available, total - from))
        const role = ['bgm', 'voice', 'sfx'].includes(settings.role) ? settings.role : 'sfx'
        const cueInput = {
          file: entry.file,
          role,
          from,
          durationInFrames,
          gainDb: Number.isFinite(Number(settings.gainDb)) ? Number(settings.gainDb) : role === 'bgm' ? -14 : 0,
          fadeIn: Math.max(0, Math.round((Number(settings.fadeIn) || 0) * fps)),
          fadeOut: Math.max(0, Math.round((Number(settings.fadeOut) || 0) * fps)),
          trimStart,
          loop,
          duck: role === 'bgm',
        }
        timeline = addCue(timeline, cueInput)
        const cue = (timeline.audio || []).find((entryCue) =>
          entryCue.file === cueInput.file && entryCue.role === cueInput.role && entryCue.from === cueInput.from)
        if (cue) cues.push(cue)
        changed = true
        continue
      }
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
        const file = localVideo || sourceFileForClip(drawioAbs, item.mediaClip)?.abs
        if (!file) throw new Error('画布视频没有可读取的源文件')
        const entry = await captureMedia(projectDir, file, { ...item, label,
          source: localVideo ? item.originKey : 'canvas:' + (item.nodeIds || []).join(',') })
        if (localVideo && (!(entry.seconds > 0) || !entry.width || !entry.height)) throw new Error('无法探测有效的视频流')
        const [thumbnail, previewVideo] = await Promise.all([
          makeVideoThumbnail(projectDir, file, label),
          ensureVideoPreview(projectDir, {
            recipeId: 'video', file: entry.file, name: label, sha256: entry.sha256,
            width: entry.width, height: entry.height, bytes: entry.bytes,
          }).catch(() => ''),
        ])
        source = {
          id: newSourceId(label), recipeId: 'video', kind: 'video', label, name: label,
          file: entry.file, assetId: entry.id, sha256: entry.sha256, bytes: entry.bytes,
          width: entry.width || null, height: entry.height || null, seconds: entry.seconds || 0,
          ...(entry.fps > 0 ? { fps: entry.fps } : {}),
          sourceNodeId: item.nodeIds?.[0] || '', previewFile: thumbnail || entry.file,
          ...(previewVideo ? { previewVideo } : {}),
          previewKind: thumbnail ? 'image' : 'video', mediaClip: item.mediaClip || '',
          ...versionFields(item, entry.sha256),
        }
      } else if (item.type === 'image' && item.mediaClip) {
        const found = sourceFileForClip(drawioAbs, item.mediaClip)
        if (!found || !IMAGE_EXT.has(extname(found.abs).toLowerCase())) throw new Error('画布图片没有可读取的源文件')
        const entry = await captureMedia(projectDir, found.abs, { ...item, label })
        const thumbnail = entry.kind === 'vector' || extname(entry.file).toLowerCase() === '.gif'
          ? ''
          : await makeImageThumbnail(projectDir, join(assetsDirectory(projectDir), entry.file), label)
        source = {
          id: newSourceId(label), recipeId: 'image', kind: 'image', label, name: label,
          file: entry.file, assetId: entry.id, sha256: entry.sha256, bytes: entry.bytes,
          width: entry.width || null, height: entry.height || null,
          sourceNodeId: item.nodeIds?.[0] || '', previewFile: thumbnail || entry.file,
          previewKind: thumbnail ? 'image' : entry.kind === 'vector' ? 'vector' : 'image',
          ...(Array.isArray(item.elements) && item.elements.length ? { elements: item.elements.slice(0, 200) } : {}),
          ...versionFields(item, entry.sha256),
        }
      } else if (item.type === 'image' && (localImage || item.dataUri)) {
        const decoded = localImage || dataUriBytes(item.dataUri)
        const entry = await captureAssetBytes(projectDir, decoded.bytes, {
          ext: decoded.ext, kind: 'image', name: label,
          source: localImage ? item.originKey : 'canvas:' + (item.nodeIds || []).join(','), caption: label,
        })
        const thumbnail = entry.kind === 'vector' || extname(entry.file).toLowerCase() === '.gif'
          ? ''
          : await makeImageThumbnail(projectDir, join(assetsDirectory(projectDir), entry.file), label)
        source = {
          id: newSourceId(label), recipeId: 'image', kind: 'image', label, name: label,
          file: entry.file, assetId: entry.id, sha256: entry.sha256, bytes: entry.bytes,
          width: entry.width || item.width || null, height: entry.height || item.height || null,
          sourceNodeId: item.nodeIds?.[0] || '', previewFile: thumbnail || entry.file,
          previewKind: thumbnail ? 'image' : entry.kind === 'vector' ? 'vector' : 'image',
          ...(Array.isArray(item.elements) && item.elements.length ? { elements: item.elements.slice(0, 200) } : {}),
          ...versionFields(item, entry.sha256),
        }
      } else {
        const entry = await captureSnapshot(projectDir, { ...item, label })
        source = {
          id: newSourceId(label), recipeId: 'image', kind: 'static', label, name: label,
          file: entry.file, assetId: entry.id, sha256: entry.sha256, bytes: entry.bytes,
          width: item.width || null, height: item.height || null,
          sourceNodeId: item.nodeIds?.[0] || '', sourceNodeIds: Array.isArray(item.nodeIds) ? item.nodeIds.slice(0, 200) : [],
          previewFile: entry.file, previewKind: 'vector',
          ...(Array.isArray(item.elements) && item.elements.length ? { elements: item.elements.slice(0, 200) } : {}),
          ...versionFields(item, entry.sha256),
        }
      }
      const duplicate = dedupeVersion(timeline, source)
      if (duplicate) {
        duplicates.push(duplicate)
        sources.push(duplicate)
        discardThisItem()
        continue
      }
      timeline.shots.push(source)
      added.push(source)
      sources.push(source)
      changed = true
    }
    if (changed) {
      const committed = await commitTimeline(projectDir, {
        assumeLock: true, lockKey,
        timeline,
        baseRevision: baseRevision || previousRevision,
      })
      if (committed.conflict) throw new Error('revision conflict：工程已被修改，本次素材没有加入')
      timeline = committed.timeline
    }
    return { sources, added, duplicates, cues, timeline }
  } catch (error) {
    cleanup()
    throw new Error('导入第 ' + (currentItemIndex + 1) +
      ' 项失败：' + (error?.message || String(error)))
  }
  })
}

