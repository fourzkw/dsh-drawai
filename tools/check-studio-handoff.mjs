// Exercise the same packed files that will be used after removing Studio.
// The second clip is proposal-only. A separate editor changes the final shot.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { isolatedEnv, temporaryWindows, windowsKit } from './check-studio-windows.mjs'
import { join, resolve } from 'node:path'
import { testCodex } from './codex-test-client.mjs'
import { dialBrief, submitDial } from './codex-dial-task.mjs'
import { radioId } from '../lib/studio/study.js'

export async function handoff(kit, clean, desktop, command) {
  const home = join(clean.TEMP, 'test-codex')
  const workspace = join(clean.TEMP, 'test-agent')
  mkdirSync(home)
  mkdirSync(workspace)
  const scope = ['--project', radioId]
  const { config, connection } = await desktop.cli('connect', ...scope, '--clip', 'radio-1',
    '--allow-propose', '--hours', '1', '--label', 'Codex')
  assert.equal(connection.edit, false)
  assert.ok(config.includes(JSON.stringify(join(kit, 'app', 'runtime', 'node.exe'))))
  assert.ok(config.includes(JSON.stringify(join(kit, 'app', 'lib', 'studio', 'cli.js'))))
  const env = { ...clean, CODEX_HOME: home }
  const server = 'drawai_' + connection.id.slice(0, 8)
  let other, knob
  await desktop.openSample({ assign: dialBrief })
  await testCodex({ home, config, command, env, workspace, server }, async (tool, match) => {
    assert.ok(match.tools.drawai_propose && !match.tools.drawai_edit && !match.tools.drawai_export)
    const result = await tool('inspect', {})
    assert.ok(!result.isError, result.content[0].text)
    const { clips, revision } = JSON.parse(result.content[0].text)
    assert.equal(clips.length, 1)
    assert.equal(clips[0].id, 'radio-1')
    knob = clips[0].elements.find((el) => el.label === '调频旋钮').id
    const original = await tool('frame', { baseRevision: revision, frame: 131 })
    assert.equal(original.content[1]?.type, 'image', original.content?.[0]?.text)
    assert.equal((await tool('frame', { baseRevision: revision, frame: 242 })).isError, true)
    const proposal = { baseRevision: revision, requestId: 'dial-test', description: '调频旋钮晚 12 帧停下',
      operations: [{ op: 'shift_keyframes', clipId: 'radio-1', elementId: knob, deltaFrames: 12,
        points: [{ frame: 57, property: 'transform.rotation' }] }] }
    const candidateId = await submitDial(tool, match, proposal, [96, 124, 131, 140], 'studio-handoff-pair')
    const alternate = await tool('frame', { baseRevision: revision, frame: 131, candidateId })
    assert.equal(alternate.content[1]?.type, 'image', alternate.content[0].text)
    assert.notEqual(original.content[1].data, alternate.content[1].data)
    assert.equal((await desktop.cli('inspect', ...scope)).revision, revision)
    other = await desktop.cli('edit', ...scope, '--clip', 'radio-3', '--allow-edit', '--json', JSON.stringify({
      baseRevision: revision, requestId: 'closing-shot',
      operations: [{ op: 'update_clip', clipId: 'radio-3', patch: { opacity: .94 } }],
    }))
    assert.notEqual(other.revision, revision)
    await desktop.cli('revoke', ...scope, '--connection', connection.id)
    assert.equal((await tool('inspect', {})).isError, true)
    console.log('PASS 成品包连接本机 Codex，第二镜仅提案、帧 131 有变化、越界与撤权受限，片尾独立保存')
  })
  await desktop.openSample({ review: true })
  const shot = await desktop.cli('inspect', ...scope, '--clip', 'radio-1')
  assert.notEqual(shot.revision, other.revision)
  assert.ok(shot.clips[0].elementKeyframes[knob].some((v) => v.frame === 69))
  assert.ok(!shot.clips[0].elementKeyframes[knob].some((v) => v.frame === 57))
  const end = await desktop.cli('inspect', ...scope, '--clip', 'radio-3')
  assert.equal(end.revision, shot.revision)
  assert.equal(end.clips[0].opacity, .94)
  console.log('PASS Studio 双画面对比、采用、撤销与重做，再开原件旋钮 57 → 69，片尾透明度 94% 保留')
  return end.revision
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: {
    desktop: { type: 'string' }, codex: { type: 'string' }, capture: { type: 'boolean' },
  } })
  assert.ok(values.desktop && values.codex, '需要 --desktop 打包结果目录 --codex 客户端路径')
  const { stage } = JSON.parse(readFileSync(resolve(values.desktop, 'result.json')))
  mkdirSync('.tmp', { recursive: true })
  const root = temporaryWindows()
  try {
    const env = isolatedEnv(root)
    const kit = join(root, 'DrawAI')
    cpSync(stage, kit, { recursive: true, force: false, errorOnExist: true, filter: () => true })
    const desktop = windowsKit(kit, env)
    await desktop.cli('example')
    await handoff(kit, env, desktop, resolve(values.codex))
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
  }
}
