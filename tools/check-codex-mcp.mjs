// Local Codex client integration. Never read/write a user's Codex config,
// launch a model turn, or pass account credentials to the temporary client.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { dialBrief, submitDial } from './codex-dial-task.mjs'
import { agentFixture } from './check-agent-bridge.mjs'
import { testCodex } from './codex-test-client.mjs'
import { codexConfig, revokeConnection } from '../lib/studio/connections.js'

const test = await agentFixture()
const { grant, root, move, revision, restricted, id } = test
const home = process.env.CODEX_HOME
const workspace = join(root, 'scratch')
mkdirSync(workspace)
const skill = 'drawai-studio'
cpSync(fileURLToPath(new URL('../skills/' + skill, import.meta.url)), join(home, 'skills', skill), { recursive: true })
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
try {
  const { url } = await test.post('workbench-session', { path: test.path })
  const token = new URL(url, 'http://localhost').searchParams.get('token')
  const manage = async (fields) => {
    const { payload } = await test.host.workbench(token, 'agent-assignments', fields)
    assert.ok(payload.ok, payload.error)
    return payload
  }
  const route = (await manage()).routes.find((v) => v.label === 'Codex').id
  await manage({ verb: 'create', requestId: 'assign-dial', baseRevision: revision, items: [
    { clipId: 'radio-1', route, brief: dialBrief },
    { clipId: 'radio-2', route: 'dsh', brief: '片尾单独处理' },
  ] })
  await testCodex({ home, config, env, workspace, server, command: process.env.DRAWAI_CODEX_PATH || 'codex' }, async (tool, match, listSkills) => {
    const { data } = await listSkills()
    const found = data.flatMap((row) => row.skills).find((item) => item.name === skill)
    assert.ok(found?.enabled && found.description && found.interface?.displayName, 'Codex 未找到临时用户技能')
    assert.equal(realpathSync(found.path), realpathSync(join(home, 'skills', skill, 'SKILL.md')))
    assert.ok(match.tools.drawai_inspect && match.tools.drawai_propose)
    console.log('PASS Codex 临时配置发现 DrawAI Studio 技能与工程工具')
    const inspect = await tool('inspect', {})
    assert.ok(!inspect.isError, inspect.content?.[0]?.text)
    assert.equal(JSON.parse(inspect.content[0].text).revision, revision)
    const preview = await tool('frame', { baseRevision: revision, frame: 60 })
    assert.equal(preview.content[1]?.type, 'image', preview.content?.[0]?.text)
    assert.equal(Buffer.from(preview.content[1].data, 'base64').toString('ascii', 1, 4), 'PNG')
    assert.equal((await tool('edit', restricted)).isError, true)
    const proposal = { ...move, requestId: 'try-knob', description: '试制旋钮延后 12 帧' }
    const candidateId = await submitDial(tool, match, proposal, [40, 55, 60, 72], 'codex-comparison')
    const ledger = (await manage()).tasks
    assert.equal(ledger.find((v) => v.clipId === 'radio-1').candidateId, candidateId)
    assert.equal(ledger.find((v) => v.clipId === 'radio-2').status, 'open')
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
  })
} finally {
  await test.close()
}
