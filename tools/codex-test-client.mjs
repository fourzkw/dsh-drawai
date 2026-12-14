// Temporary CODEX_HOME. The test exercises MCP calls through a local Codex
// app-server without ever submitting a model turn or using real credentials.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { client } from './check-agent-bridge.mjs'

export async function testCodex({ home, config, command, env, workspace, server }, test) {
  assert.equal(home, env.CODEX_HOME)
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
  const proc = client(command, ['app-server'], { env, cwd: workspace })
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
    const listSkills = () => proc.call('skills/list', { cwds: [workspace], forceReload: true })
    return await test(tool, match, listSkills)
  } finally { await proc.close() }
}
