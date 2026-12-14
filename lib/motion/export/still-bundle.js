import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { allPlanClips } from '../sequences.js'
import { bundledFontNames } from '../fonts.js'

// Some Chromium builds truncate streamed localhost responses on Windows.
// A still with only generated graphics can be replayed from a fixed snapshot.
// Never replay user scene code, renders with side effects, or ranges of media.
export function canReplayStill(request) {
  if (request.operation !== 'still' || request.composition.audio?.length || Object.keys(request.assets || {}).length) return false
  for (const clip of allPlanClips(request.composition)) {
    if (!['sequence', 'graphic'].includes(clip.recipeId) || clip.sceneFile || clip.sceneSource) return false
  }
  return true
}

export async function serveStillSnapshot(directory) {
  const root = realpathSync(directory)
  const prefix = '/' + randomUUID() + '/'
  const files = new Map()
  let remaining = 80 * 1024 * 1024
  function add(name, type) {
    const path = realpathSync(join(root, name))
    if (relative(root, path).split(sep).join('/') !== name) throw new Error('截帧资源路径无效')
    const stat = statSync(path)
    if (!stat.isFile() || stat.size > remaining || files.size >= 256) throw new Error('截帧资源超出缓冲上限')
    let data = readFileSync(path)
    if (name === 'index.html') {
      // Remotion emits absolute paths for scripts, its public base and fonts.
      const html = data.toString('utf8').replace(/"\/(?=public(?:\/|")|bundle\.js"|favicon\.ico"|")/g, '"' + prefix)
      data = Buffer.from(html)
    }
    remaining -= data.length
    if (remaining < 0) throw new Error('截帧资源超出缓冲上限')
    files.set(prefix + name, { type, data })
  }
  add('index.html', 'text/html; charset=utf-8')
  add('bundle.js', 'text/javascript')
  for (const name of readdirSync(root)) {
    if (/^\d+\.bundle\.js$/.test(name)) add(name, 'text/javascript')
    if (name === 'favicon.ico') add(name, 'image/x-icon')
  }
  for (const file of new Set(bundledFontNames())) {
    if (!/^[\w.-]+\.(ttf|otf|woff2?)$/i.test(file)) continue
    try { add('public/fonts/' + file, 'font/' + file.split('.').pop().toLowerCase()) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }

  // No directory listing, path resolution, source maps or project files.
  const server = createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
    const entry = files.get(req.url)
    if (!entry || req.headers.host !== host) return res.writeHead(404).end()
    res.writeHead(200, {
      'Content-Type': entry.type, 'Content-Length': entry.data.length,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "frame-ancestors 'none'",
    })
    res.end(req.method === 'HEAD' ? undefined : entry.data)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const host = '127.0.0.1:' + server.address().port
  return {
    url: 'http://' + host + prefix + 'index.html',
    close() { server.close(); server.closeAllConnections?.(); files.clear() },
  }
}
