// Local Codex client integration. Never read/write a user's Codex config,
// launch a model turn, or pass account credentials to the temporary client.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { agentFixture, client } from './check-agent-bridge.mjs'
import { codexConfig, revokeConnection } from '../lib/studio/connections.js'

const test = await agentFixture()
const { grant, root, move, revision, restricted, id } = test
const home = process.env.CODEX_HOME
const workspace = join(root, 'scratch')
mkdirSync(workspace)
// CODEX_HOME isolates every Codex setting. Keep Windows' actual OS profile
// directories consistent for Chrome, which owns its own temporary profile.
const env = { ...process.env, ...(process.platform === 'win32' ? {} : { HOME: home }) }
for (const key of Object.keys(env)) if (/TOKEN|KEY|PASSW|SECRET|CREDENTIAL|^CODEX_(?!HOME)|^OPENAI_|^AZURE_|^ANTHROPIC_/.test(key)) delete env[key]
const server = 'drawai_' + grant.id.slice(0, 8)
// An installed DSH desktop host emits its own executable, not the Node
// running this harness. Ask that runtime to produce exactly the same TOML
// the user would copy. A duplicate key fails before server discovery.
let config = codexConfig(grant)
const electron = process.argv.indexOf('--electron')
if (electron !== -1) {
  const command = process.argv[electron + 1]
  if (!command) throw new Error('请提供 DSH 桌面程序完整路径')
  const entry = new URL('../lib/studio/connections.js', import.meta.url)
  config = execFileSync(command, ['--input-type=module', '--eval',
    'import { codexConfig } from ' + JSON.stringify(entry.href) + '; console.log(codexConfig({id:' + JSON.stringify(grant.id) + '}))'],
  { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, cwd: workspace, encoding: 'utf8', timeout: 15000, windowsHide: true })
  assert.equal(config.match(/^ELECTRON_RUN_AS_NODE/gm)?.length, 1)
  assert.ok(config.includes(JSON.stringify(command)))
  console.log('PASS Electron 宿主生成本机连接配置')
}
writeFileSync(join(home, 'config.toml'), [
  'cli_auth_credentials_store = "file"',
  'model_provider = "fixture"',
  'model = "drawai-test"',
  'check_for_update_on_startup = false',
  '[model_providers.fixture]',
  'name = "No model requests"',
  'base_url = "http://127.0.0.1:1/v1"',
  'wire_api = "responses"',
  '[analytics]',
  'enabled = false',
  config, '',
].join('\n'))
const proc = client(process.env.DRAWAI_CODEX_PATH || 'codex', ['app-server'], { env, cwd: workspace })
try {
  const init = await proc.call('initialize', {
    clientInfo: { name: 'drawai_integration', title: 'DrawAI', version: '0.1.0' },
    capabilities: { experimentalApi: true },
  })
  proc.notify('initialized')
  console.log('PASS Codex app-server initialize', init.userAgent?.split(' ')[0])
  const result = await proc.call('thread/start', {
    cwd: workspace, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', modelProvider: 'fixture',
  })
  const threadId = result.thread.id
  const status = await proc.call('mcpServerStatus/list', { threadId, serverName: server })
  const match = status.data?.find((v) => v.name === server)
  assert.ok(match, 'MCP 服务未注册 ' + JSON.stringify(status).slice(-250))
  assert.ok(!match.toolsError, match.toolsError)
  console.log('PASS Codex 服务发现', Object.keys(match.tools || {}).join(' '))
  const tool = (tool, args) => proc.call('mcpServer/tool/call', { threadId, server, tool: 'drawai_' + tool, arguments: args })
  const inspect = await tool('inspect', {})
  assert.ok(!inspect.isError, inspect.content?.[0]?.text)
  assert.equal(JSON.parse(inspect.content[0].text).revision, revision)
  const preview = await tool('frame', { baseRevision: revision, frame: 60 })
  assert.equal(preview.content[1]?.type, 'image', preview.content?.[0]?.text)
  assert.equal(Buffer.from(preview.content[1].data, 'base64').toString('ascii', 1, 4), 'PNG')
  assert.equal((await tool('edit', restricted)).isError, true)
  const proposal = await tool('propose', { ...move, requestId: 'try-knob', description: '试制旋钮延后 12 帧' })
  assert.ok(!proposal.isError, proposal.content?.[0]?.text)
  const candidateId = JSON.parse(proposal.content[0].text).candidate.id
  assert.equal((await test.read()).revision, revision)
  const alternate = await tool('frame', { frame: 60, candidateId })
  assert.equal(alternate.content[1]?.type, 'image', alternate.content?.[0]?.text)
  assert.notEqual(alternate.content[1].data, preview.content[1].data)
  console.log('PASS Codex 候选与原版合成结果不同，提案未改动工程')
  const changed = await tool('edit', move)
  assert.ok(!changed.isError, changed.content?.[0]?.text)
  const latest = await test.read()
  assert.notEqual(latest.revision, revision)
  assert.equal(latest.revision, JSON.parse(changed.content[0].text).revision)
  const clip = latest.timeline.tracks.flatMap((r) => r.clips).find((v) => v.id === 'radio-1')
  assert.deepEqual(clip.elementKeyframes[test.knob].map((key) => key.frame), [0, 36, 39])
  revokeConnection(grant.id, id)
  assert.equal((await tool('inspect', {})).isError, true)
  console.log('PASS 本机 Codex 客户端取 PNG、拒绝越界、移动旋钮 12 帧、DSH 适配器核验与运行中撤权')
} finally {
  await proc.close()
  await test.close()
}
