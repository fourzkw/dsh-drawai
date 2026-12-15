import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { connectAgent } from '../lib/studio/agent.js'
import { createConnection, revokeConnection, codexConfig } from '../lib/studio/connections.js'
import { projectHost } from './project-test-host.mjs'
import { glbElements, importGlb } from '../lib/motion/glb.js'
import { radioModel } from './motion-radio-model.mjs'

const executable = process.execPath
const cli = fileURLToPath(new URL('../lib/studio/cli.js', import.meta.url))
const exec = promisify(execFile)

export async function agentFixture(options = {}) {
  mkdirSync('.tmp', { recursive: true })
  const root = mkdtempSync(resolve('.tmp', 'drawai-mcp-'))
  process.env.DRAWAI_HOME = join(root, 'profile')
  process.env.CODEX_HOME = join(root, 'codex')
  delete process.env.DSH_HOME
  delete process.env.DRAWAI_PROJECT_LIBRARY
  mkdirSync(process.env.CODEX_HOME)
  const host = projectHost(root, options)
  host.connect('dsh')
  async function post(action, args) {
    const { payload } = await host.post('dsh', action, args)
    assert.ok(payload.ok, payload.error)
    return payload
  }
  const { ticket } = await post('project-list')
  const { id, path } = await post('project-create', { ticket, title: '拾音' })
  const tool = async (params) => JSON.parse((await host.tool('dsh', 'motion_edit', { path, ...params })).details)
  const initial = await tool({ action: 'get' })
  const graphic = { ...importGlb(radioModel()), turns: 0 }
  const elements = glbElements(graphic.glb)
  const knob = elements.find((v) => v.label === '调频旋钮').id
  const property = 'transform.rotation'
  const { revision } = await tool({ action: 'apply', baseRevision: initial.revision, operations: [
    { op: 'create_graphic', sourceId: 'model', name: '拾音 AIR 01', graphic, durationFrames: 60 },
    ...[0, 1, 2].map((n) => ({ op: 'insert_clip', shotId: 'model', role: 'main', startFrame: n * 40,
      durationFrames: 40, clipId: 'radio-' + n })),
    { op: 'set_element_keyframes', clipId: 'radio-1', elementId: knob,
      keyframes: [0, 24, 39].map((frame, n) => ({ frame, property, value: n ? -96 : 0, easing: 'easeInOut' })) },
  ] })
  const grant = createConnection({ projectId: id, clipId: 'radio-1', edit: true, label: 'Codex' })
  const scope = ['--connection', grant.id]
  const move = { requestId: 'tune-12', baseRevision: revision, operations: [
    { op: 'shift_keyframes', clipId: 'radio-1', elementId: knob, points: [{ property, frame: 24 }], deltaFrames: 12 },
  ] }
  const restricted = { ...move, requestId: 'blocked',
    operations: [{ op: 'update_clip', clipId: 'radio-2', patch: { opacity: .66 } }] }
  const read = () => tool({ action: 'get', includeTimeline: true })
  async function command(...args) {
    const { stdout } = await exec(executable, [cli, ...args], { windowsHide: true, timeout: 150000, maxBuffer: 10e6 })
    return JSON.parse(stdout)
  }
  async function close() {
    host.dispose()
    rmSync(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 220 })
  }
  return { id, root, scope, grant, knob, move, restricted, revision, command, read, close, path, host, post }
}

export function client(command, args, options = {}) {
  const proc = spawn(command, args, { stdio: 'pipe', windowsHide: true, ...options })
  const pending = new Map()
  let number = 0, logs = ''
  const fail = (error) => {
    for (const waiter of pending.values()) waiter.reject(error)
    pending.clear()
  }
  proc.stderr.setEncoding('utf8')
  proc.stderr.on('data', (s) => { logs = (logs + s).slice(-3200) })
  proc.on('error', fail)
  proc.once('exit', (code) => fail(new Error('Client exit ' + code + ' ' + logs.slice(-500))))
  const lines = createInterface({ input: proc.stdout })
  lines.on('line', (line) => {
    try {
      const { id, error, result, method } = JSON.parse(line)
      if (method || !pending.has(id)) return
      const ticket = pending.get(id)
      pending.delete(id)
      if (error) ticket.reject(Error(JSON.stringify(error).slice(-580)))
      else ticket.resolve(result)
    } catch { fail(Error('stdout 混入非协议数据')) }
  })
  const write = (value) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n')
  function notify(method, params) { write({ method, params }) }
  function call(method, params = {}, timeout = 60000) {
    return new Promise((resolve, reject) => {
      const id = ++number
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(Error(method + ' timeout ' + logs.slice(-400)))
      }, timeout)
      timer.unref()
      pending.set(id, {
        resolve: (r) => { clearTimeout(timer); resolve(r) }, reject: (e) => { clearTimeout(timer); reject(e) },
      })
      write({ id, method, params })
    })
  }
  async function close() {
    if (proc.exitCode !== null || proc.signalCode !== null || !proc.pid) return
    const done = once(proc, 'exit')
    proc.stdin.end()
    const timer = setTimeout(() => proc.kill(), 5000)
    await done
    clearTimeout(timer)
    lines.close()
  }
  return { call, notify, close }
}

async function check() {
  const fixture = await agentFixture()
  const { id, scope, grant, move, restricted, command, revision, read, root, knob } = fixture
  const server = client(executable, [cli, 'mcp', ...scope])
  try {
    const projects = await command('projects')
    assert.equal(projects.projects[0].id, id)
    const data = await command('inspect', ...scope)
    assert.equal(data.revision, revision)
    assert.equal(data.clips.length, 1)
    assert.equal(data.clips[0].elements.find((v) => v.id === knob).label, '调频旋钮')
    assert.ok(!JSON.stringify(data).includes('radio-2'))
    assert.match(codexConfig(grant), /mcp_servers\.drawai_/)
    const init = await server.call('initialize', { protocolVersion: '2025-11-25', capabilities: {},
      clientInfo: { name: 'drawai-check', version: '1.0' } })
    assert.equal(init.protocolVersion, '2025-11-25')
    await assert.rejects(server.call('tools/list'), /initialized/)
    server.notify('notifications/initialized')
    const list = (await server.call('tools/list')).tools.map((v) => v.name)
    assert.ok(list.includes('drawai_inspect') && list.includes('drawai_edit') && !list.includes('drawai_export'))
    const tool = (name, args) => server.call('tools/call', { name: 'drawai_' + name, arguments: args })
    await assert.rejects(tool('export_status', { requestId: 'hidden' }), /授权/)
    await assert.rejects(tool('export', { requestId: 'export', baseRevision: revision }), /授权/)
    await assert.rejects(tool('edit', { ...move, dryRun: 'true' }), /参数/)
    assert.ok((await tool('frame', { frame: 80 })).isError)
    assert.ok((await tool('edit', restricted)).isError)
    const preview = await tool('frame', { frame: 64, baseRevision: revision })
    assert.ok(!preview.isError, preview.content[0].text)
    const png = Buffer.from(preview.content[1].data, 'base64')
    assert.equal(png.toString('ascii', 1, 4), 'PNG')
    console.log('PASS MCP 独立启动、限定工程和帧范围、三维节点和 PNG、禁止越界')
    const dry = await tool('edit', { ...move, dryRun: true })
    assert.ok(!dry.isError, dry.content[0].text)
    assert.equal((await read()).revision, revision)
    const [first, retry] = await Promise.all([tool('edit', move), command('edit', ...scope, '--json', JSON.stringify(move))])
    assert.ok(!first.isError, first.content[0].text)
    const receipt = JSON.parse(first.content[0].text)
    assert.equal(receipt.revision, retry.revision)
    assert.equal(!!receipt.replayed, !retry.replayed)
    assert.ok((await tool('edit', { ...move, requestId: 'late' })).isError)
    assert.ok((await tool('edit', { ...move, baseRevision: receipt.revision })).isError)
    const next = await read()
    assert.equal(next.revision, receipt.revision)
    const a = next.timeline.tracks.flatMap((v) => v.clips).find((v) => v.id === 'radio-1')
    assert.deepEqual(a.elementKeyframes[knob].map((v) => v.frame), [0, 36, 39])
    revokeConnection(grant.id, id)
    assert.ok((await tool('inspect', {})).isError)
    await assert.rejects(command('inspect', ...scope), /撤回/)
    const ro = await connectAgent({ projectId: id })
    try {
      await assert.rejects(ro.call('edit', move), /授权/)
      assert.equal((await ro.call('inspect')).totalClips, 3)
    } finally { ro.close() }
    console.log('PASS CLI 与 MCP 同时提交只移动一次、旧版本拒写、运行中撤权和插件重开')
    if (process.argv.includes('--render')) {
      const input = join(root, 'render.json')
      writeFileSync(input, JSON.stringify({ requestId: 'render', baseRevision: next.revision }))
      const render = () => command('export', '--project', id, '--allow-export', '--input', input)
      const film = await render()
      assert.equal(film.backend, 'drawai')
      assert.equal(readFileSync(film.output).toString('ascii', 4, 8), 'ftyp')
      assert.equal((await render()).jobId, film.jobId)
      const recorded = await command('export_status', '--project', id, '--allow-export', '--json', '{"requestId":"render"}')
      assert.equal(recorded.status, 'done')
      assert.equal(recorded.output, film.output)
      const background = createConnection({ projectId: id, allowExport: true })
      const remote = client(executable, [cli, 'mcp', '--connection', background.id])
      try {
        await remote.call('initialize', { protocolVersion: '2025-11-25' })
        remote.notify('notifications/initialized')
        const query = (name, args) => remote.call('tools/call', { name: 'drawai_' + name, arguments: args })
        assert.ok((await query('export_status', { requestId: 'render' })).isError, '不同授权不能查看原导出')
        const start = { requestId: 'cancel-case', baseRevision: next.revision, wait: false }
        const begin = await query('export', start)
        assert.ok(!begin.isError, begin.content[0].text)
        const current = JSON.parse(begin.content[0].text)
        assert.ok(current.canCancel && !current.output)
        const status = JSON.parse((await query('export_status', { requestId: start.requestId })).content[0].text)
        assert.equal(status.jobId, current.jobId)
        const cancelled = await query('export_cancel', { requestId: start.requestId })
        assert.equal(JSON.parse(cancelled.content[0].text).status, 'canceled')
        assert.equal(JSON.parse((await query('export', start)).content[0].text).status, 'canceled')
      } finally { await remote.close(); revokeConnection(background.id, id) }
      console.log('PASS 命令行导出和重开、MCP 异步进度、授权隔离、取消和成片去重')
    }
  } finally { await server.close(); await fixture.close() }
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await check()
