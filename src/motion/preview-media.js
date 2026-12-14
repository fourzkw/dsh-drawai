// 工作台预览专用的派生媒体：视频代理与高分辨率图片缩略图。
// 这些文件只落在 .out 下，正式渲染仍引用 assets 里的原片和原图。
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { assetsDirectory } from './assets.js'
import { runFfmpeg } from './ffmpeg.js'
import { recipeOfSource } from './timeline-ops.js'

export const PREVIEW_VIDEO_PREFIX = '__preview/videos/'

const PREVIEW_MEDIA_VERSION = 1
const PREVIEW_IMAGE_BYTES = 128 * 1024
const MAX_PREVIEW_IMAGES = 320
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.avif'])
const previewRoot = (projectDir) => join(projectDir, '.out', 'workbench', 'preview-media')
export const previewVideoDirectory = (projectDir) => join(previewRoot(projectDir), 'videos')
const previewImageDirectory = (projectDir) => join(previewRoot(projectDir), 'images')

const work = new Map()
function queued(key, task) {
  const pending = work.get(key)
  if (pending) return pending
  const next = task().finally(() => work.delete(key))
  work.set(key, next)
  return next
}

function within(root, target) {
  const value = relative(root, target)
  return value !== '' && !isAbsolute(value) && value !== '..' && !value.startsWith('..' + sep)
}

function slug(value) {
  return String(value || 'media')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42) || 'media'
}

function sourceFileFor(projectDir, file) {
  const root = assetsDirectory(projectDir)
  const target = resolve(root, String(file || ''))
  if (!within(root, target) || !existsSync(target)) return null
  const info = statSync(target)
  return info.isFile() ? { path: target, info } : null
}

export function videoNeedsPreview(source) {
  if (!source || recipeOfSource(source) !== 'video' || !source.file) return false
  // An H.264 proxy would flatten a transparent overlay onto black.
  if (source.generator?.transparent) return false
  const width = Number(source.width) || 0
  const height = Number(source.height) || 0
  if (!width || !height) return true
  return width > 1280 || height > 720 || Number(source.bytes) > 32 * 1024 * 1024
}

export function videoPreviewName(source, info) {
  const identity = /^[a-f0-9]{32,}$/i.test(String(source?.sha256 || ''))
    ? String(source.sha256)
    : createHash('sha1').update([
      String(source?.file || ''),
      Number(info?.size) || 0,
      Math.trunc(Number(info?.mtimeMs) || 0),
    ].join('|')).digest('hex')
  return 'v-' + slug(source?.name || source?.label || source?.file) + '-' + identity.slice(0, 14) + '-709-g15.mp4'
}

function previewVideoPath(projectDir, source, info) {
  return join(previewVideoDirectory(projectDir), videoPreviewName(source, info))
}

export function existingVideoPreview(projectDir, source) {
  if (!videoNeedsPreview(source)) return ''
  const found = sourceFileFor(projectDir, source.file)
  if (!found) return ''
  const target = previewVideoPath(projectDir, source, found.info)
  return existsSync(target) && statSync(target).size > 0
    ? PREVIEW_VIDEO_PREFIX + basename(target)
    : ''
}

export function attachVideoPreviews(projectDir, timeline) {
  for (const source of timeline?.shots || []) {
    const preview = existingVideoPreview(projectDir, source)
    if (preview) source.previewVideo = preview
    else delete source.previewVideo
  }
  return timeline
}

/** previewVideo 只是工作台回执里的派生字段，不能写进工程。 */
export function detachVideoPreviews(timeline) {
  for (const source of timeline?.shots || []) delete source.previewVideo
  return timeline
}

export async function ensureVideoPreview(projectDir, source) {
  if (!videoNeedsPreview(source)) return ''
  const found = sourceFileFor(projectDir, source.file)
  if (!found) return ''
  const dir = previewVideoDirectory(projectDir)
  const target = previewVideoPath(projectDir, source, found.info)
  return queued(target, async () => {
    if (existsSync(target) && statSync(target).size > 0) return PREVIEW_VIDEO_PREFIX + basename(target)
    mkdirSync(dir, { recursive: true })
    const temporary = join(dir, '.' + basename(target) + '.' + randomUUID() + '.mp4')
    try {
      await runFfmpeg([
        '-loglevel', 'error', '-threads', '2', '-filter_threads', '1', '-i', found.path,
        '-map', '0:v:0', '-map', '0:a:0?',
        // Untagged proxies can be decoded as different YUV matrices by
        // HTML video and VideoDecoder. Convert the pixels and label them.
        '-vf', 'scale=960:540:force_original_aspect_ratio=decrease:force_divisible_by=2:out_color_matrix=bt709:out_range=tv,setsar=1,' +
          'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '28', '-g', '15', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k', '-fps_mode', 'passthrough',
        '-movflags', '+faststart', temporary,
      ], {
        cwd: dir,
        log: '.video-' + basename(target) + '.log',
        timeoutMs: 10 * 60 * 1000,
      })
      if (!existsSync(temporary) || statSync(temporary).size < 1) throw new Error('视频预览代理为空')
      rmSync(target, { force: true })
      renameSync(temporary, target)
      return PREVIEW_VIDEO_PREFIX + basename(target)
    } finally {
      rmSync(temporary, { force: true })
      rmSync(join(dir, '.video-' + basename(target) + '.log'), { force: true })
    }
  })
}

function imageVariantPath(projectDir, file, info) {
  const normalized = String(file || '').replaceAll('\\', '/')
  const ext = extname(normalized).toLowerCase()
  if (!IMAGE_EXT.has(ext)) return ''
  const key = createHash('sha1').update([
    PREVIEW_MEDIA_VERSION,
    normalized,
    Number(info?.size) || 0,
    Math.trunc(Number(info?.mtimeMs) || 0),
  ].join('|')).digest('hex').slice(0, 20)
  return join(previewImageDirectory(projectDir), 'i-' + key + (['.jpg', '.jpeg'].includes(ext) ? '.jpg' : '.png'))
}

export function previewImageVariant(projectDir, file) {
  const found = sourceFileFor(projectDir, file)
  if (!found || found.info.size < PREVIEW_IMAGE_BYTES) return ''
  const target = imageVariantPath(projectDir, file, found.info)
  return target && existsSync(target) && statSync(target).size > 0 ? target : ''
}

async function ensureImagePreview(projectDir, file) {
  const found = sourceFileFor(projectDir, file)
  if (!found || found.info.size < PREVIEW_IMAGE_BYTES) return ''
  const target = imageVariantPath(projectDir, file, found.info)
  if (!target) return ''
  return queued(target, async () => {
    if (existsSync(target) && statSync(target).size > 0) return target
    const dir = previewImageDirectory(projectDir)
    mkdirSync(dir, { recursive: true })
    const temporary = join(dir, '.' + basename(target) + '.' + randomUUID() + extname(target))
    try {
      await runFfmpeg([
        '-loglevel', 'error', '-i', found.path,
        '-frames:v', '1', '-vf', 'scale=960:-2:flags=lanczos',
        ...(extname(target).toLowerCase() === '.jpg'
          ? ['-q:v', '4']
          : ['-compression_level', '6']),
        temporary,
      ], {
        cwd: dir,
        log: '.image-' + basename(target) + '.log',
        timeoutMs: 2 * 60 * 1000,
      })
      if (!existsSync(temporary) || statSync(temporary).size < 1) throw new Error('图片预览为空')
      rmSync(target, { force: true })
      renameSync(temporary, target)
      return target
    } finally {
      rmSync(temporary, { force: true })
      rmSync(join(dir, '.image-' + basename(target) + '.log'), { force: true })
    }
  })
}

function imageCandidates(projectDir, limit = MAX_PREVIEW_IMAGES) {
  const root = assetsDirectory(projectDir)
  if (!existsSync(root)) return []
  const rows = []
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const file = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (['fonts', 'sfx', 'media-library'].includes(entry.name)) continue
        walk(file)
        continue
      }
      if (!entry.isFile() || entry.name.startsWith('thumb-') ||
        !IMAGE_EXT.has(extname(entry.name).toLowerCase())) continue
      const info = statSync(file)
      if (info.size < PREVIEW_IMAGE_BYTES) continue
      rows.push({ file: relative(root, file).replaceAll('\\', '/'), size: info.size, mtimeMs: info.mtimeMs })
    }
  }
  walk(root)
  return limit === Infinity ? rows : rows.sort((a, b) => b.size - a.size).slice(0, limit)
}

// Include unplaced shots and images used only by scene source files. The
// background preparation batch limit does not apply to cache protection.
export function currentPreviewNames(projectDir, timeline) {
  const names = new Set()
  for (const source of timeline?.shots || []) {
    if (!source.file) continue
    const found = sourceFileFor(projectDir, source.file)
    if (!found) continue
    if (videoNeedsPreview(source)) names.add(videoPreviewName(source, found.info))
    const image = imageVariantPath(projectDir, source.file, found.info)
    if (image) names.add(basename(image))
  }
  for (const row of imageCandidates(projectDir, Infinity)) names.add(basename(imageVariantPath(projectDir, row.file, row)))
  return names
}

async function mapLimit(rows, limit, worker) {
  let index = 0
  const runners = Array.from({ length: Math.min(limit, rows.length) }, async () => {
    while (index < rows.length) {
      const row = rows[index++]
      await worker(row)
    }
  })
  await Promise.all(runners)
}

export function orderedWorkbenchVideoSources(timeline) {
  const firstUse = new Map()
  for (const track of timeline?.tracks || []) {
    for (const clip of track.clips || []) {
      const frame = Number(clip.startFrame)
      if (Number.isFinite(frame)) firstUse.set(clip.shotId, Math.min(frame, firstUse.get(clip.shotId) ?? Infinity))
    }
  }
  return (timeline?.shots || []).filter(videoNeedsPreview).sort((a, b) =>
    (firstUse.get(a.id) ?? Infinity) - (firstUse.get(b.id) ?? Infinity))
}

export async function prepareWorkbenchPreviewMedia(projectDir, timeline, options = {}) {
  const warnings = []
  const videos = orderedWorkbenchVideoSources(timeline)
    .filter((source) => !existingVideoPreview(projectDir, source))
    .slice(0, options.maxVideos ?? Infinity)
  const images = options.includeImages === false ? [] : imageCandidates(projectDir)
  const tasks = [
    ...videos.map((source) => async () => {
      try {
        const previewVideo = await ensureVideoPreview(projectDir, source)
        if (previewVideo) options.onVideoReady?.(source, previewVideo)
      } catch (error) {
        warnings.push('视频预览代理生成失败：' + (source.name || source.label || source.file) +
          '（' + (error?.message || String(error)) + '）')
      }
    }),
    ...images.map((image) => async () => {
      try {
        await ensureImagePreview(projectDir, image.file)
      } catch (error) {
        warnings.push('图片预览生成失败：' + image.file + '（' + (error?.message || String(error)) + '）')
      }
    }),
  ]
  await mapLimit(tasks, options.concurrency ?? 1, (task) => task())
  return { warnings }
}
