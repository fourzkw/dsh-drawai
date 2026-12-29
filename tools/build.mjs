/**
 * dsh-drawai 构建器 —— 零依赖。
 *
 * 职责：
 *   src/index.js        → lib/index.js          加生成标记，其余原样（宿主半边本就是可直接运行的 ESM）
 *   src/style-kernel.js → lib/style-kernel.js   原样拷贝（宿主半边 import 它）
 *   src/style-kernel.js + panels + CANVAS_MODULES + src/client.js
 *                       → lib/client.js         内核**去掉 export 后内联**进 factory，再套外壳并缩进
 *
 * 为什么内核要内联：客户端 bundle 是单文件 factory，只有一份冻结的 require 表，
 * 不能 import 相对路径的兄弟文件；而宿主半边又必须 import 同一份逻辑。
 * 于是"源只有一份、产物各取所需"，并由 check-package 断言两边确实同源。
 *
 * 不做：语法转换、模块打包、压缩、加时间戳。
 * 时间戳绝不能加 —— dsh-client-hmr 按内容变化判定 rebuilt，时间戳会让每次构建都被当成变更。
 *
 * 用法：node tools/build.mjs     （watch 时由 tools/watch.mjs 直接 import buildAll，不 spawn）
 */
import { readFileSync, writeFileSync, cpSync, mkdirSync, readdirSync } from 'node:fs'
import { tokenizer } from 'acorn'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { readStyleCatalog } from '../src/motion/style-catalog.js'
import { resolve, join } from 'node:path'
import { creatorArchive } from './creator-archive.mjs'
import { inspectBuild } from './build-info.mjs'

const GENERATED = '/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */\n'

/** body 在 factory 里的基础缩进（与抽取时去掉的层级一致）。 */
const INDENT = '    '

const CLIENT_TAIL_MARK = INDENT + 'return module.exports'

/** 样式内核的源路径：宿主 import 它，客户端由本构建器内联它。 */
const KERNEL_PATH = 'src/style-kernel.js'

/** mxfile（`.drawio`）编解码的源路径：只给宿主半边用（要 node:zlib）。 */
const MXFILE_PATH = 'src/mxfile.js'

/**
 * 其余**只给宿主半边**的模块：原样拷贝 + 生成横幅。
 *
 * 为什么要有这张表而不是逐个手写：宿主 `lib/index.js` 是**直接 import 相对路径**的
 * （`./raster.js`、`./trace-image.js`），构建器漏拷一个，宿主就会在加载时
 * 抛 MODULE_NOT_FOUND —— 而那一刻插件已经"装好了"，报错在启动期，很难联想到构建。
 * 所以新增这类模块时：源文件放 src/、在这里登记一行，构建器同时做存在性校验。
 */
export const HOST_ONLY_MODULES = ['src/ffmpeg-manager.js', 'src/shotcard-core.js', 'src/mgstyle-core.js', 'src/motion-session.js', 'src/motion-library.js', 'src/motion-source.js', 'src/motion-project.js', 'src/motion-core.js', 'src/motion-tasks.js', 'src/motion-render-worker.js', 'src/document-core.js', 'src/document-commands.js', 'src/canvas-format.js', 'src/raster.js', 'src/trace-image.js', 'src/media.js', 'src/video-trace-worker.js', 'src/video-trace-pool.js', 'src/video-export.js', 'src/video-export-worker.js', 'src/performance-log.js', 'src/performance-metrics.js', 'src/video-trace-reuse.js', 'src/task-coordinator.js', 'src/task-patches.js', 'src/drawing-tasks.js', 'src/drawing-runner.js', 'src/drawing-results.js', 'src/comfyui-workflow.mjs', 'src/comfyui-default-workflow.mjs', 'src/imagegen.mjs']
HOST_ONLY_MODULES.push('src/motion-capture.js', 'src/motion-film-review.js', 'src/motion-agent-protocol.js', 'src/motion-agent-files.js', 'src/motion-vision.js', 'src/audio-media.js', 'src/audio-service.js')
// 宿主侧导出（diagram_export）：要 node:fs 与 @resvg/resvg-js，绝不能进客户端 bundle。
HOST_ONLY_MODULES.push('src/svg-export.js', 'src/text-layout.js', 'src/layout-review.js')
HOST_ONLY_MODULES.push('src/drawai-host.js', 'src/host-skills.js', 'src/drawai-paths.js', 'src/library-location.js', 'src/project-library.js', 'src/project-transfer.js', 'src/project-backup.js', 'src/project-versions.js')

HOST_ONLY_MODULES.push(
  'src/host-locale.js', 'src/i18n.js',
  'src/diagram-layout.js', 'src/diagram-operations.js',
  'src/host-http.js', 'src/host-canvas.js', 'src/wsl-canvas.js', 'src/host-media.js',
  'src/host-workbench.js', 'src/host-motion-tools.js',
)

/**
 * 随宿主半边一起分发的非 JS 资源。
 *
 * screen-capture-recorder.py 是 drawai-screen-capture 技能里那份录制器的源文件。
 * 技能正文在运行时读它并嵌进上下文，因此它必须和 lib/index.js 一起装进包；
 * 复制时不能加 JS 生成横幅，否则 Python shebang / 编码声明会被挤到第二行。
 */
const HOST_RESOURCES = ['src/screen-capture-recorder.py']


/**
 * 客户端 bundle body 的起点：**内核的第一行**（哨兵）。
 * 内联之后 body 不再是"从 React 那行开始"，校验必须按同一个起点取回。
 */
export const CLIENT_BODY_START = '/* drawai-style-kernel'

/**
 * src/client.js 里 body 的起点。它上面的说明注释是给人看的文档，
 * 不进 bundle（bundle 自带 GENERATED 横幅），所以比对时必须从这一行起算。
 */
export const CLIENT_SOURCE_START = "const React = require('react')"


/**
 * 客户端 body 一律按 LF 归一。
 *
 * 为什么：本仓库的 `lib/client.js` 是在 LF 工作区里生成的，而 Windows 上
 * `core.autocrlf=true` 会让检出/编辑出来的源文件变成 CRLF。内联时按 `'\n'` 切分，
 * CRLF 的每行都会拖一个 `\r`：非空行缩进后是 `    code\r`，提交时被 git 归一化，
 * 看不出差异；但**空行**会变成 `    \r`，归一化后剩下一行尾随空格，于是
 * `check-package` 会报"客户端 bundle 的 body 与 src 不一致"，而人肉 diff 只看到
 * 一堆"空行多了 4 个空格"。归一化放在这里（而不是要求每个人改工作区换行符），
 * 构建产物就与操作系统无关。
 */
function normalizeNewlines(text) {
  return text.replace(/\r\n/g, '\n')
}

// 只调整 JS 源码的缩进。跨行字符串和模板文本里的空格是数据，打包和回读均保持原样。
function formatBody(body, indent) {
  const literal = new Set()
  for (const { type, loc } of tokenizer(body, { ecmaVersion: 'latest', locations: true })) {
    if (type.label !== 'template' && type.label !== 'invalidTemplate' && type.label !== 'string') continue
    for (let i = loc.start.line; i < loc.end.line; i++) literal.add(i)
  }
  return body.split('\n').map((line, index) => {
    if (!line || literal.has(index)) return line
    if (indent) return INDENT + line
    return line.startsWith(INDENT) ? line.slice(INDENT.length) : line
  }).join('\n')
}

export const indentBody = (body) => formatBody(body, true)
export const dedentBody = (body) => formatBody(body, false)

/**
 * 样式内核的正文：去掉末尾的 `export { ... }`（可能跨多行）。
 *
 * 内联进 factory 之后 export 是语法错误，而宿主半边那份要保留 export 才能被 import ——
 * 所以只在这里剥离，源文件本身仍是合法的 ESM。
 */
export function kernelBody() {
  const text = readFileSync(KERNEL_PATH, 'utf8').replace(/\s+$/, '')
  const kept = []
  let skipping = false
  for (const line of text.split('\n')) {
    if (!skipping && line.startsWith('export')) {
      skipping = !line.trimEnd().endsWith('}')
      continue
    }
    if (skipping) {
      if (line.trimEnd().endsWith('}')) skipping = false
      continue
    }
    kept.push(line)
  }
  return kept.join('\n').replace(/\s+$/, '')
}

/** 构建和校验使用同一份内核、面板、画布模块和入口代码。 */
export function composeClientBody() {
  return normalizeNewlines(composeClientBodyRaw())
}

// Canvas modules share the client factory scope, like the existing panels.
// No extra runtime requests. Keep code that reads editor state inside functions.
const CANVAS_MODULES = [
  'canvas-save',
  'canvas-history',
  'canvas-toolbar',
  'canvas-geometry',
  'canvas-routing',
  'canvas-render',
  'canvas-export',
  'canvas-clipboard',
]

export function uiSource(path) {
  // Standalone ESM modules share the same translation functions in the client factory.
  return readFileSync(path, 'utf8').replace(/^import \{ drawaiT \} from '\.\/i18n\.js'\r?\n/m, '')
}

function composeClientBodyRaw() {
  const language = readFileSync('src/i18n.js', 'utf8').replace(/^export /gm, '') + '\n' +
    ['creator', 'canvas', 'styles'].map((area) => {
      const messages = JSON.parse(readFileSync('src/i18n/' + area + '.json', 'utf8'))
      return 'drawaiRegisterMessages(' + JSON.stringify(messages).replaceAll(String.fromCharCode(96), '\\u0060') + ')\n'
    }).join('')
  const source = readFileSync('src/client.js', 'utf8').replace(/\s+$/, '')
  const cut = source.indexOf(CLIENT_SOURCE_START)
  const body = cut < 0 ? source : source.slice(cut)
  const canvas = CANVAS_MODULES.map(name => uiSource('src/' + name + '.js').replace(/^export /gm, '')).join('\n')
  const creatorCss = ['creator-center', 'creator-learning', 'creator-welcome', 'project-center', 'mgstyle-panel'].map((name) => readFileSync('src/' + name + '.css', 'utf8')).join('\n')
  const center = 'const creatorCss = ' + JSON.stringify(normalizeNewlines(creatorCss)) + '\n' +
    'const creatorPluginVersion = ' + JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version) + '\n' +
    'const creatorArchive = ' + JSON.stringify(creatorArchive()).replaceAll(String.fromCharCode(96), '\\u0060') + '\n' +
    ['creator-course-data', 'creator-film-data', 'creator-examples', 'creator-learning', 'creator-lessons', 'creator-bridge', 'creator-detail', 'creator-welcome', 'creator-center', 'project-center']
      .map((file) => readFileSync('src/' + file + '.js', 'utf8')).join('\n') +
    '\n' + readFileSync('src/project-reconcile.js', 'utf8').replace(/^export /gm, '')
  const player = uiSource('src/video-player.js').replace(/^export \{[^\n]+\}\s*$/m, '')
  const sessions = readFileSync('src/canvas-sessions.js', 'utf8').replace(/^export \{[^\n]+\}\s*$/m, '')
  const timing = readFileSync('src/performance-metrics.js', 'utf8').replace(/^export /gm, '')
  const queue = readFileSync('src/drawing-queue.js', 'utf8').replace(/^export /gm, '')
  const patches = readFileSync('src/task-patches.js', 'utf8').split('export function applyTaskPatches')[1]
  const textLayout = ['src/text-layout.js', 'src/layout-review.js'].map(path => readFileSync(path, 'utf8').replace(/^export /gm, '')).join('\n')
  const documentCore = readFileSync('src/document-core.js', 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const commands = readFileSync('src/document-commands.js', 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const shotCatalog = JSON.parse(readFileSync('src/motion/shotcraft/catalog.json', 'utf8'))
  const catalog = shotCatalog.cards.map(({ id, category, summary }) => ({ id, category, summary }))
  const shotCore = readFileSync('src/shotcard-core.js', 'utf8').replace(/^export /gm, '')
  const mgCore = readFileSync('src/mgstyle-core.js', 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const mgCatalogJson = JSON.stringify(readStyleCatalog(), null, 2)
  const motion = 'const catalog = ' + JSON.stringify(catalog).replaceAll('`', '\\u0060') + ';\n' + 'const shotCatalog = ' + JSON.stringify(shotCatalog).replaceAll(String.fromCharCode(96), '\\u0060') + ';\n' + shotCore + '\n'
    + 'const mgCatalog = ' + mgCatalogJson.replaceAll('`', '\\u0060') + ';\n' + mgCore + '\n' + readFileSync('src/motion-core.js', 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return kernelInline() + routingInline() + '\n' + textLayout + '\nconst motionCore = (() => {\n' + motion + '\nreturn { catalog, shotCatalog, mgCatalog, resolveShotStyle, searchShotCards, isShotCardNode, shotCardData, shotCardSelections, resolveMgStyle, searchMgStyles, isMgStyleNode, mgStyleData, mgStyleSelection, MOTION_ROLES, isAudioNode, audioNodeData, audioNodeSettings, validateAudioTimeline, motionSettings, isMotionNode, motionNodeData, canvasMotionItem, motionSelectionRoots, expandSelectionIds, bindMotionReference, motionReferenceEdges, motionReferenceRole, motionInput, motionInputKey, assertMotionEditable, validateMotionPlan, applyMotionResult }\n})()\n' + '\nconst documentCore = (() => {\nconst normalizeDrawioDoc = styleKernel.normalizeDrawioDoc\n' + documentCore + '\nreturn { cloneDocument, emptyDocument, normalizeDocument, documentTransaction }\n})()\n' + commands.replaceAll('documentTransaction(current,', 'documentCore.documentTransaction(current,') + '\nconst documentCommands = createDocumentCommands({ mutate: (draft, command) => command.mutate(draft) })\n' + '\n\nfunction applyTaskPatches' + patches + '\n\n' + language + timing + '\n\n' + queue + '\nconst drawingQueue = createDrawingQueue()\n\nconst canvasSessions = (() => {\n' + sessions +
    '\nreturn createCanvasSessionStore({ onClose: (sessionId, path) => drawingQueue.closeScope(sessionId, path), onDispose: () => drawingQueue.dispose(), onApplied: (id) => drawingQueue.applied(id), onSaved: (id) => drawingQueue.saved(id), onRestore: (id) => drawingQueue.restore(id) })\n})()\n\nconst videoPlayer = (() => {\n' + player +
    '\nreturn { createVideoController, VideoSurface, VideoControls, VideoPreview, desktopRasterUrl }\n})()\n\n' + readFileSync('src/background-task-panel.js', 'utf8') + '\n' + readFileSync('src/audio-panel.js', 'utf8') + '\n' + readFileSync('src/motion-panel.js', 'utf8') + '\n' + readFileSync('src/shotcard-panel.js', 'utf8') + '\n' + readFileSync('src/mgstyle-panel.js', 'utf8') + '\n' + readFileSync('src/table-node.js', 'utf8') + '\n\n' + center + '\n' + canvas + '\n' + body
}

/** 从内核尾部的 `export { ... }` 列表里取出符号名（单源：符号表不用手抄第二遍）。 */
function routingInline() {
  const vendor = ['libavoid.min.js', 'libavoid-routing.js'].map((file) => readFileSync('src/routing/vendor/' + file, 'utf8')).join('\n')
  const adapter = readFileSync('src/routing/router.js', 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return '\nconst routingCore = (() => {\nconst routingKernel = styleKernel\nconst {routingModeOf, styleGet, stylePatch, jettyFromStyle} = routingKernel\n' + adapter +
    '\nreturn {createOrthogonalRouter, routingBoxes, storedRoute, validRoute, affectedRoutes}\n})()\n' +
    'let privateRoutingRuntime\nfunction getRoutingRuntime() {\nif (!privateRoutingRuntime) {\nconst globalThis = {}\n// drawai-routing-vendor-start\n' + vendor +
    '\n// drawai-routing-vendor-end\nprivateRoutingRuntime = globalThis\n}\nreturn privateRoutingRuntime\n}\n' +
    'const routingEngine = routingCore.createOrthogonalRouter(getRoutingRuntime)\n'
}

function kernelExports() {
  // 必须锚定行首：内核的说明注释里也出现过字面量 `export { ... }`，
  // 不加锚点会匹配到那句注释，生成出 `return { ... }` 这种语法错误。
  const matches = readFileSync(KERNEL_PATH, 'utf8').match(/^export\s*\{([\s\S]*?)\}/gm)
  if (matches === null) throw new Error('src/style-kernel.js 末尾缺少 export { ... } 列表')
  const match = /^export\s*\{([\s\S]*?)\}/m.exec(matches[matches.length - 1])
  return match[1]
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
}

/**
 * 内核的内联形态。
 *
 * 为什么包一层 IIFE 命名空间：客户端与内核有同名符号（例如两边都有 `SIDES`），
 * 平铺进同一个作用域会直接 SyntaxError（重复 const 声明）。
 * 包起来之后客户端按需解构，只取自己用得到的名字，冲突面归零。
 */
export function kernelInline() {
  const body = kernelBody()
    .split('\n')
    .map((line) => (line.length > 0 ? '  ' + line : line))
    .join('\n')
  return [
    CLIENT_BODY_START + ' — 构建时从 src/style-kernel.js 内联；包成命名空间以免与本地同名冲突。 */',
    'const styleKernel = (function () {',
    body,
    '  return { ' + kernelExports().join(', ') + ' }',
    '})()',
  ].join('\n')
}

/** 从一份 lib/client.js 里取回 factory 的 body（未去缩进）。 */
export function extractBody(bundle) {
  const start = bundle.indexOf(INDENT + CLIENT_BODY_START)
  const end = bundle.lastIndexOf(CLIENT_TAIL_MARK)
  if (start < 0 || end <= start) throw new Error('lib/client.js 里找不到 body 边界，无法校验')
  return bundle.slice(start, end).replace(/\s+$/, '')
}

// 用同一个 Node 解析全部模块。只为失败项启动 --check 取得文件名、行号和原始错误。
// 运行环境不支持 VM 模块时，沿用逐文件检查。
export async function assertParses(files) {
  let candidates = files
  if (process.allowedNodeEnvironmentFlags.has('--experimental-vm-modules')) {
    const worker = new Worker(new URL('./parse-build.mjs', import.meta.url), {
      workerData: files, execArgv: ['--experimental-vm-modules', '--no-warnings'],
    })
    const [failed] = await once(worker, 'message')
    candidates = failed
  }
  const bad = []
  for (const file of candidates) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', windowsHide: true })
    if (result.error) throw result.error
    if (result.status === 0) continue
    const message = result.stderr.split('\n').filter((line) => line && !line.startsWith('    at ')).slice(0, 4).join('\n')
    bad.push(file + '\n' + message)
  }
  if (bad.length) throw new Error('产物的语法检查失败\n\n' + bad.join('\n\n'))
}

/** 按实际文件检查，跳过名称以 .js 结尾的目录。 */
function scriptOutputs(dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...scriptOutputs(path))
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) files.push(path)
  }
  return files
}

export async function buildAll() {
  // 使用预先压制的短片，构建时不依赖 FFmpeg，也不打包展示站的高清原片。
  mkdirSync('lib/creator-previews', { recursive: true })
  for (const file of readdirSync('src/creator-previews').filter((name) => name.endsWith('.mp4'))) {
    const cover = file.replace(/\.mp4$/, '.jpg')
    cpSync('src/creator-previews/' + file, 'lib/creator-previews/' + file)
    cpSync('showcase/media/' + cover, 'lib/creator-previews/' + cover)
  }
  mkdirSync('lib/routing', { recursive: true })
  cpSync('src/routing', 'lib/routing', { recursive: true })
  mkdirSync('lib/motion', { recursive: true })
  cpSync('src/motion', 'lib/motion', { recursive: true })
  const { studioAssets } = await import('./build-studio.mjs')
  const studio = await studioAssets()
  mkdirSync('lib/studio', { recursive: true })
  for (const [file, source] of Object.entries(studio)) writeFileSync(file, source, 'utf8')
  const { workbenchAssets } = await import('./build-workbench.mjs')
  const workbench = await workbenchAssets()
  mkdirSync('lib/workbench', { recursive: true })
  for (const [file, source] of Object.entries(workbench)) writeFileSync(file, source, 'utf8')
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))

  const host = readFileSync('src/index.js', 'utf8')
  writeFileSync('lib/index.js', GENERATED + host, 'utf8')

  // 宿主半边 import 的样式内核：原样拷（保留 export），加生成横幅。
  writeFileSync('lib/style-kernel.js', GENERATED + readFileSync(KERNEL_PATH, 'utf8'), 'utf8')

  // 宿主半边的 mxfile 编解码（读/写 .drawio）：同样原样拷。
  // 只有宿主半边用它（浏览器没有 zlib，解不开 drawio 压过的 diagram），所以不进客户端 bundle。
  writeFileSync('lib/mxfile.js', GENERATED + readFileSync(MXFILE_PATH, 'utf8'), 'utf8')

  // 其余宿主专用模块（逐像素矢量化那套）：原样拷贝。
  for (const source of HOST_ONLY_MODULES) {
    const text = readFileSync(source, 'utf8')
    const out = source.replace(/^src\//, 'lib/')
    writeFileSync(out, GENERATED + text, 'utf8')
  }

  for (const source of HOST_RESOURCES) {
    cpSync(source, source.replace(/^src\//, 'lib/'))
  }

  const body = composeClientBody()
  const indented = indentBody(body)

  const head = [
    'window.__ModuleLoader__.load({',
    '  id: ' + JSON.stringify(pkg.name) + ',',
    '  factory: (require) => {',
    '    var module = { exports: {} }',
    '    var exports = module.exports',
    "    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })",
    '',
  ].join('\n')
  const tail = ['', '    return module.exports', '  },', '})', ''].join('\n')

  writeFileSync('lib/client.js', GENERATED + head + indented + tail, 'utf8')

  await assertParses(scriptOutputs('lib'))

  const { build } = inspectBuild()
  writeFileSync('lib/build.json', JSON.stringify(build) + '\n')
  console.log('构建完成  DrawAI ' + build.version + ' · ' + build.id)
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (invokedDirectly) await buildAll()
