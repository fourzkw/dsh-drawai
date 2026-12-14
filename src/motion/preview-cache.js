import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { buildComposition, readTimeline } from './project.js'
import { timelineRevision } from './timeline.js'
import { nativePreviewKey, workbenchBundleKey } from './workbench.js'
import { drawaiExportIssue } from './export/drawai.js'
import { RENDER_DEFAULTS } from './render-settings.js'
import { prepareMotionRuntimeSources } from '../motion-project.js'
import { writeBundledFonts } from './fonts.js'
import { pictureNeedsFonts } from './sequences.js'
import { timelineStyleFontFamilies } from './style-resolver.js'
import { assetsHash } from './assets.js'
import { previewVideoDirectory, PREVIEW_VIDEO_PREFIX } from './preview-media.js'
import { cacheWindow, cacheSignature } from './cache-window.js'

const running = new Set()

export async function cachePreviewRange(dir, { baseRevision, bundleKey, frame, nativeOnly = false }, render, ensureFonts) {
  if (running.has(dir)) throw new Error('该工程正在预渲染')
  const timeline = readTimeline(dir)
  const keyOf = (value) => nativeOnly ? nativePreviewKey() : workbenchBundleKey(dir, value)
  if (timelineRevision(timeline) !== baseRevision || keyOf(timeline) !== bundleKey)
    throw new Error('工程或场景有变动，更新预览后再试')
  // Font discovery scans generated JSX too. Materialize it before hashing a fresh project.
  if (!nativeOnly) {
    prepareMotionRuntimeSources(dir)
    writeBundledFonts(dir, timelineStyleFontFamilies(timeline))
  }
  const plan = buildComposition(dir, timeline)
  const renderSettings = { ...RENDER_DEFAULTS, preset: 'veryfast', crf: 18 }
  if (nativeOnly) {
    const issue = drawaiExportIssue(plan, renderSettings, 'cache')
    if (issue) throw new Error('独立预渲染不可用，' + issue)
    // The cache excludes captions. Install drawing fonts before fingerprinting
    // so a first render cannot invalidate its own asset stamp.
    if (pictureNeedsFonts({ shots: plan.shots })) {
      await ensureFonts?.()
      writeBundledFonts(dir)
    }
  }
  const range = cacheWindow(plan, frame)
  const folder = previewVideoDirectory(dir)
  const stamp = assetsHash(dir)
  const hash = createHash('sha256').update(JSON.stringify(['range-h264-v2', bundleKey, stamp, cacheSignature(plan, range)])).digest('hex')
  const name = 'range-' + hash + '.mp4'
  const output = join(folder, name)
  const file = PREVIEW_VIDEO_PREFIX + name
  if (existsSync(output) && statSync(output).size) return { ...range, file, reused: true }
  mkdirSync(folder, { recursive: true })
  const tmp = join(folder, '.' + randomUUID() + '.mp4')
  running.add(dir)
  try {
    await render(dir, { timeline, composition: { ...plan, audio: [], subtitles: [], bundledFonts: !nativeOnly },
      ...(nativeOnly ? { backend: 'drawai', render: renderSettings } : {}),
      operation: 'cache', frameRange: [range.start, range.end - 1], output: tmp,
      sessionBundle: join(dir, '.out', 'workbench', 'cache', 'bundle') }).promise
    const current = readTimeline(dir)
    if (keyOf(current) !== bundleKey || timelineRevision(current) !== baseRevision ||
        assetsHash(dir) !== stamp) throw new Error('预渲染时工程已变动，忽略旧结果')
    if (!statSync(tmp).size) throw new Error('没有生成有效预览')
    renameSync(tmp, output)
    return { ...range, file, reused: false }
  } finally {
    running.delete(dir)
    rmSync(tmp, { force: true })
  }
}
