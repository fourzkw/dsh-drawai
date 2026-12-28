import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { buildCanvas } from '../src/canvas-format.js'
import { apply } from '../lib/index.js'

const root = mkdtempSync(join(tmpdir(), 'drawai-motion-ui-'))
const fakeAssets = join(root, 'drawai-assets')
mkdirSync(join(fakeAssets, 'fonts'), { recursive: true })
mkdirSync(join(fakeAssets, 'media-library'), { recursive: true })
writeFileSync(join(fakeAssets, 'fonts', 'font-faces.json'), '[]\n')
writeFileSync(join(fakeAssets, 'manifest.json'), JSON.stringify({ counts: { files: 0, bytes: 0 } }) + '\n')
process.env.DRAWAI_ASSETS_DIR = fakeAssets
process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(root, 'runtime-not-installed')
try {
  const canvas = buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] },
    { format: 'drawai', name: 'AI 联动测试' }).text
  writeFileSync(join(root, 'canvas.drawai'), canvas)
  const freshCanvas = buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] },
    { format: 'drawai', name: '首次创建自动打开测试' }).text
  writeFileSync(join(root, 'fresh.drawai'), freshCanvas)

  const routes = []
  const tools = []
  const session = { header: { cwd: root }, requestHeader: () => ({ config: {} }) }
  apply({
    tools: { register(tool) { tools.push(tool); return () => {} } },
    webServer: { register(route) { routes.push(route); return () => {} } },
    fs: {
      resolve: async (value, options) => typeof value === 'object' ? value : { path: resolve(options?.cwd || root, value) },
      processPath: (target) => typeof target === 'string' ? target : target.path,
      contains: (left, right) => {
        const rel = relative(left.path, right.path)
        return !isAbsolute(rel) && rel !== '..' && !/^[.][.][\\/]/.test(rel)
      },
      stat: async (target) => existsSync(target.path) ? { size: readFileSync(target.path).length } : undefined,
      readText: async (target) => readFileSync(target.path, 'utf8'),
      writeText: async (target, text) => writeFileSync(target.path, text),
    },
    sessions: { get: (id) => id === 's' ? session : undefined },
    sandboxPolicy: { resolve: () => ({ mode: 'workspace-write', workspaceRoot: root }) },
    effect(fn) { return fn() },
    get() { return undefined },
  })

  const save = routes[routes.length - 1]
  const workbenchApi = routes.find((route) => route.kind === 'prefix' && route.path === '/drawai/workbench/api')
  assert.equal(save.path, '/drawai/api/save', '画布写回路由必须最后注册')
  assert.ok(workbenchApi, '工作台 API 路由必须注册')

  async function call(body, route = save) {
    const listeners = {}
    const req = {
      method: 'POST', url: route.path, headers: { host: '127.0.0.1:3000', 'x-drawai-save': '1' },
      on(event, fn) { listeners[event] = fn; return this },
    }
    const chunks = []
    let status
    const res = {
      writeHead(code) { status = code },
      on() { return this }, once() { return this }, emit() { return false }, removeListener() { return this },
      destroy() {},
      write(chunk) { if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); return true },
      end(chunk) { if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))) },
    }
    queueMicrotask(() => {
      listeners.data?.(Buffer.from(JSON.stringify(body)))
      listeners.end?.()
    })
    await route.handler(req, res)
    const text = Buffer.concat(chunks).toString('utf8')
    let payload = null
    try { payload = JSON.parse(text) } catch {}
    return { status, payload, text }
  }

  const project = tools.find((tool) => tool.name === 'motion_project')
  assert.ok(project, 'motion_project 必须注册')
  assert.ok(project.parameters.properties.reveal, 'motion_project 必须暴露 reveal 开关')
  assert.ok(project.parameters.properties.action.enum.includes('show'), 'motion_project 必须支持 show')

  const fresh = await project.execute({
    action: 'create', path: 'fresh.drawai', reveal: false, spec: { width: 1920, height: 1080, fps: 30, duration: 230 },
  }, { agent: { id: 's' } })
  assert.equal(JSON.parse(fresh.details).uiCommand, null, '首次创建也尊重 reveal:false')
  const freshOpen = await call({ action: 'motion-ui-pending', sessionId: 's', phase: 'open' })
  assert.equal(freshOpen.payload.command, null)

  const updated = await project.execute({
    action: 'create', path: 'fresh.drawai', reveal: false, spec: { width: 1280, height: 720 },
  }, { agent: { id: 's' } })
  const resized = JSON.parse(updated.details).timeline
  assert.deepEqual([resized.width, resized.height, resized.fps, resized.durationInFrames], [1280, 720, 30, 6900],
    '长工程留白时只改分辨率也必须保留原帧数')
  assert.equal(JSON.parse(updated.details).uiCommand, null, '工程已存在时 reveal:false 仍可关闭自动打开')
  const noUpdatedOpen = await call({ action: 'motion-ui-pending', sessionId: 's', phase: 'open' })
  assert.equal(noUpdatedOpen.payload.command, null)

  const shown = await project.execute({ action: 'show', path: 'canvas.drawai' }, { agent: { id: 's' } })
  assert.match(shown.summary, /已请求打开画布与剪辑工作台/)
  const shownDetails = JSON.parse(shown.details)
  assert.equal(shownDetails.uiCommand.path, 'canvas.drawai')
  assert.equal(shownDetails.uiCommand.page, 0)
  assert.equal(shownDetails.uiCommand.openWorkbench, true)

  const opened = await call({ action: 'workbench-session', sessionId: 's', path: 'canvas.drawai', page: 0 })
  assert.equal(opened.status, 200, opened.payload?.error)
  const token = new URL('http://x' + opened.payload.url).searchParams.get('token')
  const status = await call({ action: 'preview-status', token }, workbenchApi)
  assert.equal(status.status, 200, status.payload?.error)
  assert.match(status.payload.revision, /^[a-f0-9]{16}$/)
  assert.match(status.payload.jobsRevision, /^[a-f0-9]{16}$/)
  assert.equal(typeof status.payload.bundleStale, 'boolean')

  const open = await call({ action: 'motion-ui-pending', sessionId: 's', phase: 'open' })
  assert.equal(open.status, 200, open.payload?.error)
  assert.equal(open.payload.command.id, shownDetails.uiCommand.id)
  const noSecondOpen = await call({ action: 'motion-ui-pending', sessionId: 's', phase: 'open' })
  assert.equal(noSecondOpen.payload.command, null, '同一画布只触发一次宿主标签打开')

  const claimed = await call({
    action: 'motion-ui-pending', sessionId: 's', phase: 'workbench', clientId: 'ui-a',
  })
  assert.equal(claimed.payload.command.id, shownDetails.uiCommand.id)
  const leased = await call({
    action: 'motion-ui-pending', sessionId: 's', phase: 'workbench', clientId: 'ui-b',
  })
  assert.equal(leased.payload.command, null, '同一指令不能被两个画布客户端同时领取')
  await call({
    action: 'motion-ui-ack', sessionId: 's', id: shownDetails.uiCommand.id, clientId: 'ui-a', abandoned: true,
  })
  const retried = await call({
    action: 'motion-ui-pending', sessionId: 's', phase: 'workbench', clientId: 'ui-b',
  })
  assert.equal(retried.payload.command.id, shownDetails.uiCommand.id, '租约过期/放弃后必须可重试')
  await call({
    action: 'motion-ui-ack', sessionId: 's', id: shownDetails.uiCommand.id, clientId: 'ui-b', ok: true,
  })
  const consumed = await call({
    action: 'motion-ui-pending', sessionId: 's', phase: 'workbench', clientId: 'ui-c',
  })
  assert.equal(consumed.payload.command, null, '确认消费后不能再次弹出')

  const themed = await project.execute({
    action: 'theme', path: 'canvas.drawai', theme: 'modern-light', reveal: false,
  }, { agent: { id: 's' } })
  assert.doesNotMatch(themed.summary, /已请求打开画布/)
  assert.equal(JSON.parse(themed.details).uiCommand, null)
  const silent = await call({ action: 'motion-ui-pending', sessionId: 's', phase: 'workbench', clientId: 'ui-d' })
  assert.equal(silent.payload.command, null, 'reveal:false 不能排队打开 UI')

  const client = readFileSync('src/client.js', 'utf8')
  const runtime = readFileSync('src/motion/workbench-runtime.jsx', 'utf8')
  const host = ['src/drawai-host.js', 'src/host-workbench.js'].map(file => readFileSync(file, 'utf8')).join('\n')
  assert.match(
    client,
    /sidebar\.openResource\(sessionFileAddress\(sessionId, command\.path\), \{ kind: KIND, revealIfOpened: true \}\)/,
    '打开 AI 目标画布时必须显式指定 DrawAI 标签类型，不能交给 editor 类型抢注',
  )
  assert.match(client, /phase: 'workbench'/, 'CanvasTabs 必须消费工作台指令')
  assert.match(client, /motionCommand: t\.motionCommand/, '指令必须随目标标签传入 CanvasView')
  assert.match(client, /Promise\.resolve\(openMotionWorkbench\(\)\)/, 'CanvasView 收到指令后必须自动进入工作台')
  assert.match(client, /command\.page >= 0 && pageIndex !== command\.page/,
    '多页指令必须等目标页加载完成后再进入工作台')
  assert.match(client, /loadedDocumentRef\.current !== canvasSessions\.task\(sessionId, target, pageIndex\)/,
    '多页指令必须确认当前文档确实属于目标页')
  assert.match(runtime, /result\.jobsRevision !== jobsRevisionRef\.current/, '成片任务变化必须自动刷新')
  assert.match(runtime, /result\.revision !== revisionRef\.current/, '时间轴 revision 变化必须触发自动同步')
  assert.match(runtime, /setInterval\(check, 3000\)/, '工作台必须实时轮询工程版本')
  assert.match(runtime, /'AI 或另一个窗口修改了时间轴结构，本地草稿仍保留'/, '本地草稿遇到结构冲突必须显式提示')
  assert.match(runtime, /setConflict\(\{ revision: result\.revision, error: conflictError \}\)/, '冲突结果必须写入工作台横幅')
  assert.match(runtime, /!mergePlan\.importsOnly \|\| !mergePlan\.canAdvanceBase/,
    '本地音轨与磁盘音轨同时变化时必须作为冲突处理')
  assert.match(runtime, /if \(dirtyRef\.current\) await remoteSyncRef\.current\.sources/,
    '有本地草稿时不能先走整工程 reload')
  assert.match(host, /Number\(job\.progress\)/, '成片任务进度变化必须进入轮询指纹')

  writeFileSync(join(root, 'default.drawai'), buildCanvas({ meta: {}, nodes: [], edges: [], layers: [{ id: '1' }] },
    { format: 'drawai', name: '默认打开' }).text)
  const defaultOpen = await project.execute({ action: 'create', path: 'default.drawai' }, { agent: { id: 's' } })
  assert.equal(JSON.parse(defaultOpen.details).uiCommand.path, 'default.drawai', '默认首次创建仍打开工作台')

  console.log('Motion UI bridge: queued canvas/workbench reveal, lease/ack retry, reveal opt-out and live revision checks passed.')
} finally {
  rmSync(root, { recursive: true, force: true })
}
