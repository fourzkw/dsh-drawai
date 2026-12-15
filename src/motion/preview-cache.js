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
import { inspectPreviewStorage } from './preview-storage.js'
import { cacheWindow, cacheSignature, rangeBudgetBytes } from './cache-window.js'

const running = new Set()

export async function cachePreviewRange(dir, options, render, ensureFonts) {
  options.signal?.throwIfAborted()
  if (running.has(dir)) throw new Error('该工程正在预渲染')
  // Also reserve the slot during asynchronous font setup.
  running.add(dir)
  try { return await renderRange(dir, options, render, ensureFonts) }
  finally { running.delete(dir) }
}

async function renderRange(dir, { baseRevision, bundleKey, frame, nativeOnly = false, resourceProfile, signal }, render, ensureFonts) {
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
  signal?.throwIfAborted()
  const range = cacheWindow(plan, frame)
  const folder = previewVideoDirectory(dir)
  const stamp = assetsHash(dir)
  const hash = createHash('sha256').update(JSON.stringify(['range-h264-v2', bundleKey, stamp, cacheSignature(plan, range)])).digest('hex')
  const name = 'range-' + hash + '.mp4'
  const output = join(folder, name)
  const file = PREVIEW_VIDEO_PREFIX + name
  if (existsSync(output) && statSync(output).size) return { ...range, file, reused: true }
  const budget = rangeBudgetBytes(resourceProfile)
  function checkBudget(extra) {
    if (inspectPreviewStorage(dir, timeline).ranges + extra > budget)
      throw new Error('分段缓存已达到本工程预算 ' + budget / 1048576 + ' MiB，请清理闲置预览或选择更大的预算')
  }
  checkBudget(1)
  mkdirSync(folder, { recursive: true })
  const tmp = join(folder, '.' + randomUUID() + '.mp4')
  try {
    await render(dir, { signal, timeline, composition: { ...plan, audio: [], subtitles: [], bundledFonts: !nativeOnly },
      ...(nativeOnly ? { backend: 'drawai', render: renderSettings } : {}),
      operation: 'cache', frameRange: [range.start, range.end - 1], output: tmp,
      sessionBundle: join(dir, '.out', 'workbench', 'cache', 'bundle') }).promise
    signal?.throwIfAborted()
    const current = readTimeline(dir)
    if (keyOf(current) !== bundleKey || timelineRevision(current) !== baseRevision ||
        assetsHash(dir) !== stamp) throw new Error('预渲染时工程已变动，忽略旧结果')
    const size = statSync(tmp).size
    if (!size) throw new Error('没有生成有效预览')
    checkBudget(size)
    renameSync(tmp, output)
    return { ...range, file, reused: false }
  } finally {
    rmSync(tmp, { force: true })
  }
}
