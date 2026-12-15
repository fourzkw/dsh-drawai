// 工作台编辑器和场景预览独立打包。时间轴、音轨、字幕和素材 URL 由播放器在运行时接收。
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { motionRuntimeFiles, motionWebpackOverride, prepareMotionRuntimeSources } from '../motion-project.js'
import { validateMotionSources } from '../motion-source.js'
import { BUNDLE_KEY_FILE, bundleCacheIsReusable } from './bundle-cache.js'
import { recipeOfSource, uniqueSources } from './timeline-ops.js'
import { readTimeline, TIMELINE_FILE } from './timeline-store.js'
import { timelineRevision } from './timeline.js'
import { readTheme } from './theme.js'
import { videoRuntimeDirectory, videoRuntimeRequire } from './video-runtime.js'
import { compileScenePack } from './scene-compiler.js'
import { animationModules } from './animation-bundles.js'

const sourcePath = (name) => fileURLToPath(new URL('./' + name, import.meta.url))
const PREVIEW_ENTRY = 'workbench-entry.gen.jsx'
const PREVIEW_RUNTIME = 'workbench-preview.gen.jsx'
const PREVIEW_FILES = new Set([PREVIEW_ENTRY, PREVIEW_RUNTIME, ...motionRuntimeFiles.map(([name]) => name)])
const PREVIEW_PAGE = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>视频预览</title><style>html,body,#root{height:100%;margin:0}</style><body><div id="root"></div></body></html>'
const GENERATED = '// 由 dsh-drawai 生成，请勿手改；插件更新后会按源文件重新生成。\n'
const WORKBENCH_BUNDLE_VERSION = 6
const workbenchDir = (dir) => join(dir, '.out', 'workbench')

export function workbenchBundleDir(dir, kind, version) {
  if (!['editor', 'preview'].includes(kind) || !/^[a-f0-9]{24}$/.test(version)) throw new Error('工作台打包版本无效')
  return join(workbenchDir(dir), kind, version)
}

function readPreviewCache(dir) {
  try { return JSON.parse(readFileSync(join(workbenchDir(dir), 'preview.json'), 'utf8')) }
  catch { return null }
}

function removePreviewVersion(dir, version) {
  const folder = workbenchBundleDir(dir, 'preview', version)
  const within = relative(realpathSync(dir), realpathSync(folder)).replaceAll('\\', '/')
  if (within === '.out/workbench/preview/' + version) rmSync(folder, { recursive: true, force: true })
}

export function pruneWorkbenchPreviews(dir, liveVersions) {
  const folder = join(workbenchDir(dir), 'preview')
  if (!existsSync(folder)) return
  const versions = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[a-f0-9]{24}$/.test(entry.name))
    .flatMap(({ name }) => {
      const marker = join(folder, name, BUNDLE_KEY_FILE)
      return existsSync(marker) ? [{ name, publishedAt: statSync(marker).mtimeMs }] : []
    })
    .sort((a, b) => b.publishedAt - a.publishedAt)
  const latest = readPreviewCache(dir)?.version
  for (const { name } of versions.slice(2)) {
    if (name === latest || liveVersions.has(name)) continue
    try { removePreviewVersion(dir, name) } catch { /* 正在读文件时等下一次发布再清理。 */ }
  }
}

function workbenchScenes(timeline) {
  return uniqueSources(timeline).filter((source) => recipeOfSource(source) === 'scene')
    .map((source) => ({ id: source.id, recipeId: 'scene', file: source.file }))
    .sort((a, b) => a.id.localeCompare(b.id))
}

function projectInput(dir, file) {
  const rel = relative(dir, resolve(dir, file)).replaceAll('\\', '/')
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('../')) return null
  if (['.out', '.git', 'node_modules'].includes(rel.split('/')[0]) || PREVIEW_FILES.has(rel)) return null
  return rel
}

const CODEC_BUNDLE = fileURLToPath(new URL('../../lib/workbench/codecs.js', import.meta.url))
const PREVIEW_SOURCES = [CODEC_BUNDLE, sourcePath('workbench-preview.jsx'), ...motionRuntimeFiles.map(([, source]) => source)]

// 只在状态轮询中用文件元数据做快路径。纳秒时间、文件身份和大小同时比较，
// 涵盖编辑器的原子替换、同长度改写和恢复 mtime；真正打包始终复算内容指纹。
function fileStamp(path, info = statSync(path, { bigint: true, throwIfNoEntry: false })) {
  return info ? [path, info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs, info.birthtimeNs].join(':') : null
}

function previewInput(root, file, metadataOnly) {
  const path = resolve(root, file)
  if (!existsSync(path)) return null
  const real = realpathSync.native(path)
  if (projectInput(root, real) === null) throw new Error('预览依赖不在工程目录内：' + file)
  const info = statSync(real, { bigint: true })
  if (!info.isFile()) return 'directory'
  if (metadataOnly) return fileStamp(real, info)
  return createHash('sha256').update(readFileSync(real)).digest('hex')
}

function previewInputs(dir, entries, dependencies, metadataOnly = false) {
  const root = realpathSync.native(dir)
  const files = new Set([...entries.map(({ file }) => file), ...(dependencies.files || [])])
  // webpack 的动态 import 上下文还可能匹配构建后新增的模块。
  const walk = (folder) => {
    if (projectInput(root, folder) === null) return
    const path = resolve(root, folder)
    if (!existsSync(path) || !statSync(path).isDirectory() || projectInput(root, realpathSync.native(path)) === null) return
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = projectInput(root, join(folder, entry.name))
      if (file === null) continue
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile() && !['timeline.json', 'theme.json'].includes(file)) files.add(file)
    }
  }
  for (const folder of dependencies.contexts || []) walk(folder)
  return [...files].sort().map((file) => [file, projectInput(root, file) === null ? null : previewInput(root, file, metadataOnly)])
}

export function workbenchBundleKey(dir, timeline, dependencies = readPreviewCache(dir)?.dependencies || {}, runtimeDirectory = videoRuntimeDirectory()) {
  return keyForScenes(dir, workbenchScenes(timeline), dependencies, runtimeDirectory)
}

function keyForScenes(dir, entries, dependencies, runtimeDirectory) {
  const hash = createHash('sha256')
  hash.update(JSON.stringify([WORKBENCH_BUNDLE_VERSION, runtimeDirectory, entries, previewInputs(dir, entries, dependencies)]))
  for (const source of PREVIEW_SOURCES) hash.update(readFileSync(source))
  return hash.digest('hex').slice(0, 24)
}

// 会话销毁即释放；只保留版本号和场景入口，不让轮询缓存持有整份时间线。
const previewPolls = new WeakMap()

function pollFile(previous, path, read) {
  const stamp = fileStamp(path)
  return previous?.stamp === stamp ? previous : { stamp, value: read() }
}

export function workbenchPreviewStatus(session, bundleKey = session.bundleKey, sceneRevision) {
  const { dir } = session
  let cache = previewPolls.get(session)
  if (cache?.dir !== dir) {
    cache = { dir }
    previewPolls.set(session, cache)
  }
  cache.timeline = pollFile(cache.timeline, join(dir, TIMELINE_FILE), () => {
    const timeline = readTimeline(dir)
    return { revision: timelineRevision(timeline), entries: workbenchScenes(timeline) }
  })
  cache.theme = pollFile(cache.theme, join(dir, 'theme.json'), () => readTheme(dir))
  const { revision, entries } = cache.timeline.value
  const status = { revision, projectTheme: cache.theme.value, bundleStale: true }
  if (!bundleKey) return status
  if (bundleKey === session.nativePreviewKey) {
    if (entries.length || sceneRevision) {
      const pack = compileScenePack(dir, entries)
      if (pack.revision !== sceneRevision) status.scenePack = pack
    }
    return { ...status, bundleStale: false }
  }

  try {
    cache.manifest = pollFile(cache.manifest, join(workbenchDir(dir), 'preview.json'),
      () => readPreviewCache(dir)?.dependencies || {})
    const dependencies = cache.manifest.value
    const runtime = videoRuntimeDirectory()
    // 每次重新检查动态 import 上下文、缺失依赖和真实路径，不能只看目录时间或旧文件清单。
    const stamp = JSON.stringify([runtime, entries, previewInputs(dir, entries, dependencies, true),
      PREVIEW_SOURCES.map((file) => fileStamp(file))])
    if (cache.bundle?.stamp !== stamp) {
      cache.bundle = { stamp, key: keyForScenes(dir, entries, dependencies, runtime) }
    }
    status.bundleStale = cache.bundle.key !== bundleKey
  } catch {
    // 依赖可能正被替换，或某条路径越过工程边界。不能把上次成功的结果当成最新版本。
    cache.bundle = null
  }
  return status
}

function writeGenerated(file, source) {
  const desired = GENERATED + source
  if (existsSync(file) && readFileSync(file, 'utf8') === desired) return
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, desired, 'utf8')
}

/** 场景按文件去重 import，素材库中尚未上轨的程序化场景也可以立即预览。 */
export function prepareWorkbenchEntry(dir, composition) {
  const imports = [], entries = new Map(), byFile = new Map()
  for (const shot of composition.shots) {
    if (shot.recipeId !== 'scene') continue
    const file = String(shot.sceneFile || shot.file || '').replaceAll('\\', '/')
    if (!file) throw new Error('工作台场景缺少文件：' + shot.id)
    let local = byFile.get(file)
    if (!local) {
      local = 'Scene' + byFile.size
      byFile.set(file, local)
      imports.push(`import ${local} from ${JSON.stringify('./' + file)};`)
    }
    entries.set(shot.sourceId || shot.id, local)
  }
  const entryPoint = join(dir, PREVIEW_ENTRY)
  writeGenerated(entryPoint, `import {registerWorkbenchPreview} from './${PREVIEW_RUNTIME}';\n${imports.join('\n')}\nregisterWorkbenchPreview({${[...entries].map(([id, local]) => JSON.stringify(id) + ':' + local).join(',')}});\n`)
  return entryPoint
}

export function prepareWorkbenchSources(dir, composition, { runtimeDirectory } = {}) {
  validateMotionSources(composition)
  prepareMotionRuntimeSources(dir)
  writeGenerated(join(dir, PREVIEW_RUNTIME), readFileSync(sourcePath('workbench-preview.jsx'), 'utf8'))
  return { entryPoint: prepareWorkbenchEntry(dir, composition), webpackOverride: motionWebpackOverride(dir, runtimeDirectory) }
}

const pendingBuilds = new Map()
let buildQueue = Promise.resolve()

function queueBuild(id, build) {
  if (pendingBuilds.has(id)) return pendingBuilds.get(id)
  // Remotion 的 Node 打包器会临时切换 cwd，同一进程里的工作台打包需要串行。
  const work = buildQueue.then(build)
  buildQueue = work.catch(() => {})
  pendingBuilds.set(id, work)
  work.finally(() => pendingBuilds.delete(id)).catch(() => {})
  return work
}

async function buildBundle({ dir, bundleDir, entryPoint, webpackOverride, runtimeDirectory, onProgress }) {
  const { bundle } = videoRuntimeRequire(runtimeDirectory)('@remotion/bundler')
  await bundle({
    // A new generated entry is common. The project already caches complete,
    // versioned bundles. Avoid retaining a second webpack copy per revision.
    enableCaching: false,
    entryPoint,
    rootDir: dir,
    outDir: bundleDir,
    webpackOverride,
    ignoreRegisterRootWarning: true,
    onProgress: (progress) => onProgress?.({ phase: 'bundling', progress: Math.max(0, Math.min(1, Number(progress) / 100 || 0)) }),
  })
  if (!existsSync(join(bundleDir, 'bundle.js'))) throw new Error('工作台打包没有产出 bundle.js')
}

// The editor never imports project code. Its package and the standalone
// media player are compiled at plugin build time, not when opening a film.
const builtAssets = new Map()
function staticAsset(kind) {
  const file = kind === 'editor' ? 'editor.js' : 'media.js'
  const paths = [['bundle.js', fileURLToPath(new URL('../../lib/workbench/' + file, import.meta.url))],
    ...animationModules.map((entry) => [entry.file, entry.path])]
  if (kind === 'preview') paths.push(['codecs.js', CODEC_BUNDLE])
  const stamp = JSON.stringify(paths.map(([, path]) => fileStamp(path)))
  const previous = builtAssets.get(kind)
  if (previous?.stamp === stamp) return previous
  const files = paths.map(([name, path]) => [name, readFileSync(path)])
  files.push(['player.html', Buffer.from(PREVIEW_PAGE)])
  const digest = createHash('sha256')
  for (const [name, bytes] of files) digest.update(name).update(bytes)
  const next = { files, stamp, key: digest.digest('hex').slice(0, 24) }
  builtAssets.set(kind, next)
  return next
}

export const nativePreviewKey = () => staticAsset('preview').key

function publishStatic(dir, kind) {
  const { files, key } = staticAsset(kind)
  const folder = workbenchBundleDir(dir, kind, key)
  mkdirSync(folder, { recursive: true })
  if (relative(realpathSync(dir), realpathSync(folder)).replaceAll('\\', '/') !== '.out/workbench/' + kind + '/' + key)
    throw new Error('工作台资源目录越过工程边界')
  let reused = true
  for (const [name, bytes] of [...files, [BUNDLE_KEY_FILE, Buffer.from(key)]]) {
    const path = join(folder, name)
    if (existsSync(path) && readFileSync(path).equals(bytes)) continue
    const temp = join(folder, randomUUID() + '.tmp')
    try {
      writeFileSync(temp, bytes, { flag: 'wx' })
      renameSync(temp, path)
      reused = false
    } finally { rmSync(temp, { force: true }) }
  }
  return { dir: folder, version: key, key, reused }
}

export async function ensureWorkbenchEditor({ dir }) {
  return publishStatic(dir, 'editor')
}

export function ensureWorkbenchBundle(args) {
  if (args.nativeOnly) return Promise.resolve(publishStatic(args.dir, 'preview'))
  return queueBuild(join(workbenchDir(args.dir), 'preview'), () => buildWorkbenchBundle(args))
}

async function buildWorkbenchBundle({ dir, timeline, runtimeDirectory = videoRuntimeDirectory(), force = false, onProgress }) {
  const cache = readPreviewCache(dir)
  const previousDependencies = cache?.dependencies || {}
  const key = workbenchBundleKey(dir, timeline, previousDependencies, runtimeDirectory)
  if (!force && key === cache?.key) {
    const bundleDir = workbenchBundleDir(dir, 'preview', cache.version)
    if (existsSync(join(bundleDir, 'player.html')) && existsSync(join(bundleDir, 'codecs.js')) &&
        bundleCacheIsReusable({ bundleDir, key, reuse: true }))
      return { dir: bundleDir, ...cache, reused: true }
  }
  const shots = workbenchScenes(timeline).map((shot) => {
    if (projectInput(dir, shot.file) === null) throw new Error('场景文件不在工程目录内：' + shot.file)
    return { ...shot, sceneSource: readFileSync(resolve(dir, shot.file), 'utf8') }
  })
  const { entryPoint, webpackOverride } = prepareWorkbenchSources(dir, { shots }, { runtimeDirectory })
  const version = randomUUID().replaceAll('-', '').slice(0, 24)
  const bundleDir = workbenchBundleDir(dir, 'preview', version)
  const cacheFile = join(workbenchDir(dir), 'preview.json')
  const pendingCache = join(workbenchDir(dir), 'preview-' + version + '.json')
  let dependencies = {}
  try {
    await buildBundle({ dir, bundleDir, entryPoint, runtimeDirectory, onProgress, webpackOverride(config) {
      const base = webpackOverride(config)
      return { ...base, plugins: [...base.plugins, { apply(compiler) {
        compiler.hooks.done.tap('DrawAiPreviewInputs', ({ compilation }) => {
          const inputs = (paths) => [...new Set([...paths].map((path) => projectInput(dir, path)).filter((path) => path !== null))].sort()
          dependencies = {
            files: inputs([...compilation.fileDependencies, ...compilation.missingDependencies]),
            contexts: inputs(compilation.contextDependencies),
          }
        })
      } }] }
    } })
    if (workbenchBundleKey(dir, timeline, previousDependencies, runtimeDirectory) !== key)
      throw new Error('场景源码在打包过程中更新')
    const result = { version, key: workbenchBundleKey(dir, timeline, dependencies, runtimeDirectory), dependencies }
    writeFileSync(join(bundleDir, 'player.html'), PREVIEW_PAGE, 'utf8')
    writeFileSync(join(bundleDir, 'codecs.js'), readFileSync(CODEC_BUNDLE))
    writeFileSync(join(bundleDir, BUNDLE_KEY_FILE), result.key, 'utf8')
    writeFileSync(pendingCache, JSON.stringify(result), 'utf8')
    renameSync(pendingCache, cacheFile)
    return { dir: bundleDir, ...result, reused: false }
  } catch (error) {
    // 只清理本次未发布的版本，已打开的页面可能还在加载旧版本的分块。
    try {
      if (existsSync(bundleDir)) removePreviewVersion(dir, version)
      rmSync(pendingCache, { force: true })
    } catch { /* 保留原始打包错误 */ }
    throw error
  }
}
