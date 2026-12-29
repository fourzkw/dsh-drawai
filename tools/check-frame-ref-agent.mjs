// A real DSH project shared with Studio over an isolated CLI/MCP connection.
// The default run is browser-free. --render additionally checks PNG and preview.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { agentFixture, client } from './check-agent-bridge.mjs'
import { connectAgent } from '../lib/studio/agent.js'
import { createFrameRef, serializeFrameRef } from '../lib/motion/frame-ref.js'

const fixture = await agentFixture()
const { id, revision, read, knob, scope, command } = fixture
const cli = fileURLToPath(new URL('../lib/studio/cli.js', import.meta.url))
const server = client(process.execPath, [cli, 'mcp', ...scope])
const agents = []
async function connect(options) {
  const agent = await connectAgent({ projectId: id, ...options })
  agents.push(agent)
  return agent
}
const call = (name, args) => server.call('tools/call', { name: 'drawai_' + name, arguments: args })
const body = response => {
  assert.ok(!response.isError, response.content[0].text)
  return JSON.parse(response.content[0].text)
}
try {
  const { timeline } = await read()
  const frameRef = createFrameRef({ clipId: 'radio-1', globalFrame: 64, elementId: knob },
    { timeline, projectId: id, currentRevision: revision })
  assert.equal(frameRef.localFrame, 24)
  const text = serializeFrameRef(frameRef)
  const keyframe = { property: 'transform.rotation', value: -60 }
  const input = { requestId: 'turn-knob', frameRef, keyframe }
  await server.call('initialize', { protocolVersion: '2025-11-25', capabilities: {},
    clientInfo: { name: 'frame-ref-test', version: '1' } })
  server.notify('notifications/initialized')
  const list = (await server.call('tools/list')).tools
  for (const name of ['inspect', 'frame', 'propose', 'edit']) {
    const schema = list.find(tool => tool.name === 'drawai_' + name).inputSchema
    assert.ok(schema.properties.frameRef)
    if (['edit', 'propose'].includes(name)) assert.ok(schema.properties.keyframe)
  }
  const current = body(await call('inspect', { frameRef: text }))
  assert.deepEqual(current.frameRef, frameRef)
  assert.deepEqual(current.clips.map(c => c.id), [frameRef.clipId])
  const before = current.clips[0].elementKeyframes[knob]
  assert.deepEqual(before.map(k => k.frame), [0, 24, 39])
  const restricted = { ...frameRef, clipId: 'radio-2', globalFrame: 104 }
  for (const ref of [restricted, { ...frameRef, projectId: 'another-project' },
    { ...frameRef, revision: 'old' }, { ...frameRef, localFrame: 23 }, { ...frameRef, revision: undefined }]) {
    assert.ok((await call('inspect', { frameRef: ref })).isError)
    assert.ok((await call('edit', { ...input, frameRef: ref, dryRun: true })).isError)
  }
  assert.ok((await call('edit', { ...input, baseRevision: 'other' })).isError)
  assert.ok((await call('frame', { frameRef, frame: 62 })).isError)
  await assert.rejects(call('edit', { ...input, operations: fixture.move.operations }), /参数/)
  await assert.rejects(call('edit', { requestId: 'bad', frameRef }), /参数/)
  console.log('PASS MCP anchored queries, project, clip, range and revision guards')

  const reader = await connect({ clipId: 'radio-1' })
  assert.deepEqual((await reader.call('inspect', { frameRef })).frameRef, frameRef)
  await assert.rejects(reader.call('inspect', { frameRef, ids: ['radio-2'] }), /frameRef/)
  await assert.rejects(reader.call('edit', input), /授权/)
  await assert.rejects(reader.call('propose', input), /授权/)
  const reviewer = await connect({ clipId: 'radio-1', propose: true })
  await assert.rejects(reviewer.call('edit', input), /授权/)
  const proposed = await reviewer.call('propose', { ...input, requestId: 'suggest' })
  assert.equal(proposed.candidate.clipId, 'radio-1')
  assert.equal((await read()).revision, revision)
  const dry = body(await call('edit', { ...input, dryRun: true }))
  assert.deepEqual(dry.frameRef, frameRef)
  assert.equal(dry.applied, 1)
  assert.equal((await read()).revision, revision)
  console.log('PASS read-only inspection, proposal-only and dry-run keep the project unchanged')

  if (process.argv.includes('--render')) {
    const picture = await call('frame', { frameRef: text })
    body(picture)
    assert.equal(picture.content[1].mimeType, 'image/png')
    const editor = await connect({ edit: true })
    const draft = await editor.call('preview', { frameRef, keyframe, compare: true })
    assert.ok(draft.image.length)
    assert.equal(draft.applied, 1)
    assert.equal((await read()).revision, revision)
    console.log('PASS real Studio frame capture and anchored preview')
  }

  const done = body(await call('edit', input))
  assert.equal(done.applied, 1)
  assert.notEqual(done.revision, revision)
  assert.deepEqual(done.frameRef, { ...frameRef, revision: done.revision })
  const replay = await command('edit', ...scope, '--json', JSON.stringify(input))
  assert.equal(replay.replayed, true)
  assert.equal(replay.transactionId, done.transactionId)
  assert.ok((await call('edit', { ...input, requestId: 'late' })).isError)
  assert.ok((await call('inspect', { frameRef })).isError)
  const updated = body(await call('inspect', { frameRef: done.frameRef }))
  const rows = updated.clips[0].elementKeyframes[knob]
  assert.deepEqual(rows, before.map(k => k.frame === 24 ? { ...k, value: -60 } : k))
  const saved = await read()
  assert.equal(saved.revision, done.revision)
  assert.deepEqual(saved.timeline.tracks.flatMap(t => t.clips)
    .find(c => c.id === frameRef.clipId).elementKeyframes[knob], rows)
  console.log('PASS a single GLB keyframe updated across DSH, MCP and CLI, retries are idempotent')

  const timing = await connect({ edit: true, allowTiming: true })
  const caption = { id: 'notice', startFrame: 60, endFrame: 70, text: '调频' }
  const next = await timing.call('edit', { requestId: 'timing', baseRevision: done.revision, operations: [
    { op: 'add_caption', subtitleId: caption.id, startFrame: caption.startFrame, endFrame: caption.endFrame, text: caption.text },
  ] })
  const linked = { frameRef: { ...done.frameRef, revision: next.revision, cueId: caption.id } }
  assert.deepEqual((await timing.call('inspect', linked)).caption, caption)
  assert.ok(!Object.hasOwn(await reader.call('inspect', linked), 'caption'))
  assert.ok(!Object.hasOwn(body(await call('inspect', linked)), 'caption'))
  console.log('PASS caption context requires the separate Studio timing grant')
} finally {
  for (const agent of agents) agent.close()
  await server.close()
  await fixture.close()
}
