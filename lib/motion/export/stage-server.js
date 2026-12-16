import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { allPlanClips, pictureNeedsFonts } from '../sequences.js'
import { animationModules } from '../animation-bundles.js'

// The page can only see this fixed, shipped module graph and files referenced
// by the current render. Neither filesystem paths nor user scripts are routes.
const modules = [
  'export/browser-stage.js', 'core/transport-clock.js', 'core/engine-registry.js', 'adapters/browser-media.js',
  'render-graph.js', 'core/interval-index.js', 'timeline-time.js', 'keyframes.js', 'source-adapters.js', 'compositor/captions.js',
  'compositor/composition-planner.js', 'compositor/hybrid-compositor.js', 'compositor/gpu-compositor.js',
  'compositor/layer-style.js', 'adapters/sequence.js', 'adapters/graphic.js', 'adapters/particles.js',
  'adapters/tsx-scene.js', 'code-scene.js', 'adapters/code-scene.js', 'adapters/code-worker.js',
  'adapters/shader-worker.js', 'compositor/scene-inputs.js',
  'adapters/web-scene.js', 'web-scene.js', 'web-tweens.js', 'web-vector.js', 'vector-attributes.js', 'timeline-notation.js', 'type-layout.js',
  'adapters/image-sequence.js',
  'adapters/structured-svg.js', 'compositor/svg-model.js', 'transitions.js',
]
export const stageFiles = modules.map((name) => [name, fileURLToPath(new URL('../' + name, import.meta.url))])
  .concat(animationModules.map(({ file, path }) => ['adapters/' + file, path]))
const html = '<!doctype html><meta charset="UTF-8"><style>*{box-sizing:border-box}body{margin:0;background:#000;overflow:hidden}</style>' +
  '<body><script type="module" src="./export/browser-stage.js"></script></body>'
const mime = {
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4v': 'video/mp4',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff2': 'font/woff2', '.woff': 'font/woff',
}

function contained(root, file) {
  const resolved = realpathSync(join(root, file))
  const rel = relative(root, resolved)
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep))
    throw new Error('导出素材必须位于工程 assets 目录内')
  return resolved
}

// Keep the set used by the stage and the lossless frame keys identical.
export function pictureFiles(shot) {
  const files = Object.values(shot.sceneImages || {})
  if (!['sequence', 'graphic', 'scene'].includes(shot.recipeId)) files.push(shot.file)
  if (['code','html'].includes(shot.graphic?.preset)) files.push(...Object.values(shot.codeAssets || {}))
  return files
}

export function pictureFonts(dir, plan) {
  if (!pictureNeedsFonts(plan)) return []
  return (plan.fontFaces || []).filter((face) => ['Noto Sans SC', 'Noto Serif SC'].includes(face.family)).map((face) => ({
    family: face.family, weight: face.weight, style: face.style,
    path: contained(contained(realpathSync(dir), 'assets'), join('fonts', face.file)),
  }))
}

export function exportAssets(dir, plan) {
  const root = contained(realpathSync(dir), 'assets')
  const files = new Map()
  const add = (file) => {
    if (files.has(file)) return
    const path = contained(root, file)
    const stat = statSync(path)
    if (!stat.isFile() || !stat.size) throw new Error('导出素材无效 ' + file)
    files.set(file, path)
  }
  for (const shot of allPlanClips(plan)) for (const file of pictureFiles(shot)) add(file)
  for (const cue of plan.audio || []) add(cue.file)
  return files
}

function sendFile(req, res, { path, type }) {
  const { size } = statSync(path)
  let start = 0, end = size - 1
  const range = req.headers.range
  res.setHeader('Content-Type', type)
  res.setHeader('Accept-Ranges', 'bytes')
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (match?.[1]) {
      start = Number(match[1])
      if (match[2]) end = Math.min(end, Number(match[2]))
    } else if (match?.[2]) start = Math.max(0, size - Number(match[2]))
    else start = size
    if (start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size })
      return res.end()
    }
    res.statusCode = 206
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
  }
  res.setHeader('Content-Length', end - start + 1)
  if (req.method === 'HEAD') return res.end()
  // Older Chromium on Windows sometimes truncates a streamed font. Only
  // buffer the fixed, bundled typeface. Keep ranges and media streaming.
  if (!range && type.startsWith('font/') && size <= 32 * 1024 * 1024) return res.end(readFileSync(path))
  const stream = createReadStream(path, { start, end })
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}

export function picturePlan(plan) {
  return {
    width: plan.width, height: plan.height, fps: plan.fps, durationFrames: plan.durationFrames,
    render: plan.render, transitions: plan.transitions, subtitles: plan.subtitles,
    shots: plan.shots.map((shot) => ({
      ...shot, preview: false, ...(shot.childPlan ? { childPlan: picturePlan(shot.childPlan) } : {}),
    })),
  }
}

export async function serveStage(dir, plan, assets, fontFiles = pictureFonts(dir, plan)) {
  const nonce = randomUUID().replaceAll('-', '')
  const page = html.replace('<script type="module"', '<script nonce="' + nonce + '" type="module"')
  const prefix = '/' + randomUUID() + '/'
  const files = new Map(stageFiles.map(([name, path]) => [prefix + name, { path, type: 'text/javascript' }]))
  function publish(path) {
    const type = mime[extname(path).toLowerCase()]
    if (!type) throw new Error('不能在独立合成器中加载该素材类型 ' + extname(path))
    const url = 'resource/' + files.size
    files.set(prefix + url, { path, type })
    return './' + url
  }
  const media = new Set()
  for (const clip of allPlanClips(plan)) for (const file of pictureFiles(clip)) media.add(file)
  const resources = [...media].map((file) => [file, publish(assets.get(file))])
  const fonts = fontFiles.map(({ path, ...face }) => ({ ...face, url: publish(path) }))
  const payload = JSON.stringify({ plan: picturePlan(plan), resources, fonts })
  const server = createServer((req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'nonce-" + nonce + "'; frame-src 'self'; worker-src blob:; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self'; font-src 'self'; frame-ancestors 'none'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
    if (req.url === prefix) return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page)
    if (req.url === prefix + 'plan.json') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(payload)
    const entry = files.get(req.url)
    if (!entry) return res.writeHead(404).end()
    try { sendFile(req, res, entry) } catch { res.writeHead(404).end() }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    url: 'http://127.0.0.1:' + server.address().port + prefix,
    close() { server.close(); server.closeAllConnections?.() },
  }
}
