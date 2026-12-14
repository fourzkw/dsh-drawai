// Local Codex client integration. Never read/write a user's Codex config,
// launch a model turn, or pass account credentials to the temporary client.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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
  codexConfig(grant), '',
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
