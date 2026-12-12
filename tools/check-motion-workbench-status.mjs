// 使用真实宿主路由与临时工程，检查预览轮询的缓存命中与失效；不下载视频运行时。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { apply } from '../src/index.js'
import { buildCanvas } from '../src/canvas-format.js'
import { workbenchBundleKey } from '../src/motion/workbench.js'
import { readTimeline } from '../src/motion/timeline-store.js'
import { timelineRevision } from '../src/motion/timeline.js'

const root = fs.mkdtempSync(join(tmpdir(), 'drawai-status-'))
const routes = new Map()
let runtimeChecks = 0, ready = true
const runtime = { videoRuntimeState() { runtimeChecks++; return { ready } } }
const session = { header: { cwd: root }, requestHeader: () => ({ config: {} }) }

async function post(url, body) {
  const events = {}
  const req = {
    method: 'POST', url, headers: { host: '127.0.0.1:3000', 'x-drawai-save': '1' },
    on(event, fn) { events[event] = fn; return this },
  }
  let code, result
  const res = { writeHead(status) { code = status }, end(data) { result = JSON.parse(String(data)) } }
  queueMicrotask(() => { events.data?.(Buffer.from(JSON.stringify(body))); events.end?.() })
  await routes.get(url).handler(req, res)
  assert.equal(code, 200, result?.error)
  return result
}

try {
  process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(root, 'runtime')
  apply({
    tools: { register() { return () => {} } },
    webServer: { register(route) { routes.set(route.path, route); return () => {} } },
    fs: {
      resolve: async (value, options) => typeof value === 'object' ? value : { path: resolve(options?.cwd || root, value) },
      processPath: (target) => typeof target === 'string' ? target : target.path,
      contains(a, b) {
        const rel = relative(a.path, b.path)
        return !isAbsolute(rel) && rel !== '..' && !/^\.\.[\\/]/.test(rel)
      },
      stat: async ({ path }) => fs.statSync(path, { throwIfNoEntry: false }),
      readText: async ({ path }) => fs.readFileSync(path, 'utf8'),
      writeText: async ({ path }, text) => fs.writeFileSync(path, text),
    },
    sessions: { get: (id) => id === 's' ? session : undefined },
    sandboxPolicy: { resolve: () => ({ mode: 'workspace-write', workspaceRoot: root }) },
    effect(fn) { return fn() },
    get: (name) => name === 'drawai.motion-workbench' ? runtime : undefined,
  })
  const path = 'canvas.drawai'
  fs.writeFileSync(join(root, path), buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] },
    { format: 'drawai', name: '状态测试' }).text)
  const { dir, url } = await post('/drawai/api/save', { action: 'workbench-session', sessionId: 's', path })
  const token = new URL(url, 'http://localhost').searchParams.get('token')
  const file = (...names) => join(dir, ...names)
  const write = (name, text) => fs.writeFileSync(file(name), text)
  const timeline = { width: 1280, height: 720, fps: 30, durationInFrames: 600,
    shots: [{ id: 'a', file: 'a.tsx', recipeId: 'scene', durationFrames: 600 }] }
  write('timeline.json', JSON.stringify(timeline))
  write('a.tsx', 'export default function A(){return null}')
  write('common.ts', 'export const value = 1')
  fs.mkdirSync(file('dynamic', 'nested'), { recursive: true })
  fs.mkdirSync(file('.out', 'workbench'), { recursive: true })
  const dependencies = { files: ['common.ts', 'optional.ts'], contexts: ['dynamic'] }
  const manifest = () => write('.out/workbench/preview.json', JSON.stringify({ dependencies }))
  manifest()
  const currentKey = () => workbenchBundleKey(dir, readTimeline(dir))
  const original = currentKey()
  const poll = (bundleKey = original) => post('/drawai/workbench/api', { action: 'preview-status', token, bundleKey })
  const initial = await poll()
  assert.equal(initial.bundleStale, false)
  assert.equal(initial.revision, timelineRevision(readTimeline(dir)))
  assert.match(initial.jobsRevision, /^[a-f0-9]{16}$/)

  // 不用易漂移的毫秒阈值，直接计数宿主热路径的文件内容读取。
  const reads = []
  const read = fs.readFileSync
  try {
    fs.readFileSync = (...args) => { reads.push(args[0]); return read(...args) }
    syncBuiltinESMExports()
    for (let i = 0; i < 3; i++) assert.deepEqual(await poll(), initial)
  } finally {
    fs.readFileSync = read
    syncBuiltinESMExports()
  }
  assert.deepEqual(reads, [], '无变更轮询不应重读时间线、工程依赖或插件运行时')
  assert.equal(runtimeChecks, 0, '正常播放不应重验所有运行时依赖包')

  timeline.width = 1440
  write('timeline.new', JSON.stringify(timeline))
  fs.renameSync(file('timeline.new'), file('timeline.json'))
  const changed = await poll()
  assert.notEqual(changed.revision, initial.revision)
  assert.equal(changed.revision, timelineRevision(readTimeline(dir)), '外部 AI 修订应立即可见')
  assert.equal(changed.bundleStale, false, '纯数据改动不重打包')
  write('theme.json', '{"name":"light"}')
  assert.equal((await poll()).projectTheme.name, 'light')
  fs.unlinkSync(file('theme.json'))
  assert.equal((await poll()).projectTheme, null)

  const oldTime = fs.statSync(file('common.ts')).mtime
  write('common.ts', 'export const value = 2')
  fs.utimesSync(file('common.ts'), oldTime, oldTime)
  assert.equal((await poll()).bundleStale, true, '同长度改写并恢复 mtime')
  assert.equal((await poll(currentKey())).bundleStale, false, '新版播放器')
  assert.equal((await poll()).bundleStale, true, '同一会话的旧版播放器')
  ready = false
  assert.equal((await poll()).bundleStale, false, '运行时未就绪不应请求重打包')
  ready = true
  write('common.ts', 'export const value = 1')
  assert.equal((await poll()).bundleStale, false, '按内容比较而非时间戳判断是否需要重打包')
  for (const name of ['optional.ts', 'dynamic/nested/added.ts']) {
    write(name, 'export const added = 1')
    assert.equal((await poll()).bundleStale, true, name)
    fs.unlinkSync(file(name))
    assert.equal((await poll()).bundleStale, false, name)
  }
  write('new.ts', 'export default 1')
  assert.equal((await poll()).bundleStale, false, '非依赖改动')
  dependencies.files.push('new.ts')
  manifest()
  assert.equal((await poll()).bundleStale, true, '构建后的新依赖清单')
  dependencies.files.pop()
  manifest()
  assert.equal((await poll()).bundleStale, false)
  fs.unlinkSync(file('a.tsx'))
  assert.equal((await poll()).bundleStale, true, '删除场景')
  write('a.tsx', 'export default function A(){return null}')
  assert.equal((await poll()).bundleStale, false)
  write('a.tsx', 'export default function B(){return null}')
  assert.equal((await poll()).bundleStale, true, '编辑场景')

  // 已缓存的普通依赖被换成指向工程外的目录链接时，必须重新检查真实路径。
  fs.mkdirSync(file('linked'))
  write('linked/helper.ts', 'export default 1')
  dependencies.files.push('linked/helper.ts')
  manifest()
  const beforeLink = currentKey()
  assert.equal((await poll(beforeLink)).bundleStale, false)
  fs.renameSync(file('linked'), join(root, 'external'))
  fs.symlinkSync(join(root, 'external'), file('linked'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal((await poll(beforeLink)).bundleStale, true)
  assert.throws(currentKey, /预览依赖不在工程目录内/)
  console.log('ok: preview-status 热轮询零内容读取，修订/场景/依赖/动态目录/真实路径校验通过')
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}
