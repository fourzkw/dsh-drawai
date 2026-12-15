import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { agentFixture, client } from './check-agent-bridge.mjs'
import { connectAgent } from '../lib/studio/agent.js'
import { createConnection, revokeConnection } from '../lib/studio/connections.js'
import { writePcm } from './motion-study.mjs'

const f = await agentFixture()
const { id: projectId, host, path, read, command } = f
const oldGrant = createConnection({ projectId, edit: true })
const old = await connectAgent({ connection: oldGrant.id })
let remote
try {
  const initial = await read()
  const assets = join(initial.dir, 'assets')
  mkdirSync(assets, { recursive: true })
  writePcm(assets, 'tune.wav', 4, (t) => .18 * Math.sin(2 * Math.PI * 330 * t))
  const call = async (args) => JSON.parse((await host.tool('dsh', 'motion_edit', { path, ...args })).details)
  const { revision } = await call({ action: 'apply', baseRevision: initial.revision, operations: [
    { op: 'add_audio', cueId: 'song', file: 'tune.wav', role: 'bgm', from: 0, durationInFrames: 120, gainDb: -2 },
    { op: 'add_caption', subtitleId: 'hello', startFrame: 12, endFrame: 25, text: '黄昏的电台' },
  ] })
  const operations = [
    { op: 'update_audio', cueId: 'song', patch: { gainDb: -7, from: 6, durationInFrames: 108, fadeIn: 7, fadeOut: 9 } },
    { op: 'update_caption', subtitleId: 'hello', patch: { text: '调至晚间频道', startFrame: 42, endFrame: 61 } },
    { op: 'add_caption', subtitleId: 'next', text: '今晚的第一首歌', startFrame: 94, endFrame: 103 },
  ]
  const request = { baseRevision: revision, operations, requestId: 'tuning-pass' }
  assert.equal(old.grant.timing, undefined)
  assert.ok(!(await old.call('inspect')).allowedOperations.includes('update_audio'))
  assert.ok(!(await old.call('materials')).items.some((r) => r.type === 'caption' || 'gainDb' in r))
  for (const op of operations) for (const name of ['edit', 'preview']) {
    await assert.rejects(old.call(name, { ...request, operations: [op] }), /授权/)
  }
  for (const scope of [{}, { propose: true }, { edit: true, clipId: 'radio-1' }]) {
    const params = { projectId, ...scope, allowTiming: true }
    assert.throws(() => createConnection(params), /字幕与声音/)
    await assert.rejects(connectAgent(params), /授权/)
  }
  await assert.rejects(command('inspect', '--connection', oldGrant.id, '--allow-timing'), /不能追加/)
  console.log('PASS 原整片编辑连接、只读、提案及片段授权均不扩展范围')
  const { connection } = await command('connect', '--project', projectId, '--allow-edit', '--allow-timing')
  assert.equal(connection.allowTiming, true)
  remote = client(process.execPath, [resolve('lib/studio/cli.js'), 'mcp', '--connection', connection.id])
  await remote.call('initialize', { protocolVersion: '2025-11-25' })
  remote.notify('notifications/initialized')
  const list = (await remote.call('tools/list')).tools
  assert.match(list.find((t) => t.name === 'drawai_edit').description, /update_audio/)
  assert.ok(!list.some((t) => t.name === 'drawai_export'))
  const tool = (name, args) => remote.call('tools/call', { name: 'drawai_' + name, arguments: args })
  const data = async (name, args) => {
    const result = await tool(name, args)
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  const start = await data('inspect', {})
  assert.equal(start.grant.timing, true)
  for (const op of [...operations, { op: 'delete_caption' }]) assert.ok(start.allowedOperations.includes(op.op))
  const materials = await data('materials', {})
  assert.ok(!JSON.stringify(materials).includes('tune.wav'))
  assert.equal(materials.items.find((r) => r.id === 'hello').text, '黄昏的电台')
  assert.equal(materials.items.find((r) => r.id === 'song').gainDb, -2)
  for (const op of [
    { op: 'add_audio', file: 'tune.wav', role: 'sfx', from: 0 },
    { op: 'delete_audio', cueId: 'song' },
    { op: 'update_audio', cueId: 'song', patch: { role: 'voice' } },
    { op: 'update_audio', cueId: 'song', patch: { file: 'other.wav' } },
  ]) assert.ok((await tool('edit', { ...request, requestId: 'rejected', operations: [op] })).isError)
  assert.ok((await tool('propose', request)).isError)
  assert.equal((await data('edit', { ...request, requestId: 'try', dryRun: true })).dryRun, true)
  const picture = await tool('preview', { operations, baseRevision: revision, compare: true })
  assert.ok(!picture.isError, picture.content[0].text)
  const report = JSON.parse(picture.content[0].text)
  assert.deepEqual(report.frames.filter((v) => v.kind === 'caption').map((v) => v.frame), [18, 51, 98])
  assert.ok(report.frames.filter((v) => v.kind === 'caption').every((v) => v.pixels.meanRgbDelta > .01))
  assert.equal(report.audioReview.before[0].gainDb, -2)
  assert.equal(report.audioReview.after[0].gainDb, -7)
  assert.ok(!JSON.stringify(report.audioReview).includes('tune.wav'))
  if (process.argv.includes('--capture'))
    writeFileSync(resolve('.tmp/timing-review.png'), Buffer.from(picture.content[1].data, 'base64'))
  assert.equal((await read()).revision, revision)
  console.log('PASS MCP 预览字幕原位置和新位置，声音参数前后核对，拒绝改角色、换文件、添加和删除音频')
  const saved = await data('edit', request)
  assert.equal(saved.applied, 3)
  assert.deepEqual(await data('edit', request), { ...saved, replayed: true })
  const timeline = (await read()).timeline
  assert.equal(timeline.audio[0].gainDb, -7)
  assert.equal(timeline.audio[0].from, 6)
  assert.equal(timeline.audio[0].fadeIn, 7)
  assert.equal(timeline.audio[0].fadeOut, 9)
  assert.deepEqual(timeline.subtitles.map((v) => v.text), ['调至晚间频道', '今晚的第一首歌'])
  assert.ok((await tool('edit', { ...request, requestId: 'old-timing-version' })).isError)
  await data('edit', { requestId: 'remove-one', baseRevision: saved.revision,
    operations: [{ op: 'delete_caption', subtitleId: 'next' }] })
  assert.equal((await read()).timeline.subtitles.length, 1)
  revokeConnection(connection.id, projectId)
  assert.ok((await tool('materials', {})).isError)
  console.log('PASS 整组采用、重试、旧版本拒绝、删除字幕、DSH 跨端读取和运行中撤权')
} finally {
  await remote?.close()
  old.close()
  await f.close()
}
