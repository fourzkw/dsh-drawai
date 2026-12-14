import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { agentFixture, client } from './check-agent-bridge.mjs'
import { compareScenePixels } from './scene-pixels.mjs'
import { tideEdit } from './demo-motion-field.mjs'
import { connectAgent } from '../lib/studio/agent.js'
import { agentTools } from '../lib/studio/mcp.js'
import { expandSceneEdits } from '../lib/motion/web-authoring.js'
import { inspectCreativeDelivery } from '../lib/motion/creative-guard.js'

const test = await agentFixture()
const { id, revision, read, host, path } = test
const cli = resolve('lib/studio/cli.js')
const remote = client(process.execPath, [cli, 'mcp', '--project', id, '--allow-edit'])
const scene = { ...tideEdit(), role: 'overlay' }
const request = { operations: [scene], baseRevision: revision }
const edit = async (args) => JSON.parse((await host.tool('dsh', 'motion_edit', { ...args, path })).details)
try {
  const single = await connectAgent({ connection: test.grant.id })
  try {
    assert.ok(!agentTools(single.grant).some((tool) => ['drawai_preview', 'drawai_materials'].includes(tool.name)))
    await assert.rejects(single.call('preview', { ...request, frame: 66 }), /授权/)
    await assert.rejects(single.call('edit', { ...request, dryRun: true }), /授权/)
    await assert.rejects(single.call('materials'), /授权/)
  } finally { single.close() }
  await remote.call('initialize', { protocolVersion: '2025-11-25' })
  remote.notify('notifications/initialized')
  const tool = (name, args) => remote.call('tools/call', { name: 'drawai_' + name, arguments: args })
  async function invoke(name, args) {
    const result = await tool(name, args)
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  const free = await invoke('inspect', { capabilities: { code: true, vision: true } })
  const safer = await invoke('inspect', { capabilities: { failedPilots: 2 } })
  assert.equal(free.creative.preference.mode, 'free')
  assert.equal(safer.creative.preference.mode, 'stable')
  const materials = await invoke('materials', {})
  assert.ok(materials.items.some((row) => row.id === 'model' && row.type === 'graphic'))
  assert.equal(materials.items.some((v) => v.file || v.path || v.glb), false)
  const assisted = await invoke('assist', { startFrame: 120, sections: [{ assetId: 'model', durationFrames: 30,
    title: '辅助编排保留自选画面和原声，按段落交付可编辑试排' }] })
  assert.equal(assisted.ranges[0].startFrame, 120)
  assert.ok(assisted.notes.length)
  const trial = await invoke('edit', { operations: assisted.operations, dryRun: true, requestId: 'assist', baseRevision: revision })
  assert.ok(trial.dryRun && trial.applied >= 3)
  assert.ok((await tool('assist', { sections: [{ title: '片名', cueId: 'missing' }] })).isError)
  console.log('PASS 建议随试制情况变化，自选已有素材的辅助编排、阅读提示和无写入预检')
  for (const html of [
    scene.html.replace('<section ', '<section onclick="bad()" '),
    scene.html.replace('TIDAL', '<img src="./external.png">'),
    scene.html.replace('.field{', '.field{background:url(bad);'),
    scene.html.replace('const t =', 'sideEffect(); const t ='),
    'x'.repeat(193 * 1024),
  ]) assert.throws(() => expandSceneEdits([{ ...scene, html }], 30))
  assert.throws(() => expandSceneEdits([{ ...scene, file: 'system' }], 30))
  const unsafe = await tool('edit', { ...request, operations: [{ ...scene, html: '<iframe></iframe>' }], requestId: 'bad' })
  assert.ok(unsafe.isError)
  assert.equal((await read()).revision, revision)
  console.log('PASS 片段授权限制、资源大小、远程样式、主动脚本与未知字段')
  const dsh = await edit({ ...request, action: 'apply', dryRun: true })
  const picture = await tool('preview', { ...request, frame: 46 })
  assert.ok(!picture.isError, picture.content[0].text)
  assert.equal(picture.content[1].type, 'image')
  const summary = JSON.parse(picture.content[0].text)
  assert.equal(summary.revision, revision)
  assert.equal(summary.draftRevision, dsh.revision)
  assert.equal((await read()).revision, revision)
  const receipt = await invoke('edit', { ...request, requestId: 'create-field' })
  assert.equal(receipt.revision, summary.draftRevision)
  const saved = await tool('frame', { baseRevision: receipt.revision, frame: 46 })
  assert.ok(!saved.isError, saved.content[0].text)
  const diff = compareScenePixels(Buffer.from(picture.content[1].data, 'base64'), Buffer.from(saved.content[1].data, 'base64'))
  assert.equal(diff.before, summary.sha256)
  assert.equal(diff.after, JSON.parse(saved.content[0].text).sha256)
  console.log('Pixels', JSON.stringify(diff))
  const info = await invoke('inspect', { clipId: 'tide' })
  assert.ok(info.clips[0].elements.some((v) => v.id === 'loops'))
  assert.ok((await tool('preview', { ...request, frame: 20 })).isError, '不允许预览过期版本')
  const updated = await invoke('edit', { baseRevision: receipt.revision, requestId: 'rename', operations: [
    { op: 'update_clip', clipId: 'tide', patch: { parameters: { title: '脉动', texts: { deck: 'PULSE' } } } },
  ] })
  const latest = await read()
  assert.equal(latest.revision, updated.revision)
  const timeline = latest.timeline
  timeline.creative = { version: 1, mode: 'free', reference: 'guide', locks: [], clips: [],
    requirements: { texts: ['脉动', 'PULSE', '缺失的文字'] } }
  assert.deepEqual(inspectCreativeDelivery(test.root, timeline).filter((x) => x.code === 'required_text')
    .map((x) => x.message.includes('缺失的文字')), [true])
  console.log('PASS DSH 与 MCP 试制版本一致，保存前后逐像素核对通过，编辑后可核对标题和独立文字字段')
} finally {
  await remote.close()
  await test.close()
}
