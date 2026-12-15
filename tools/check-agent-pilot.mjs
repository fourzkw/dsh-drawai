import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { agentFixture, client } from './check-agent-bridge.mjs'
import { connectAgent } from '../lib/studio/agent.js'
import { decodePng } from '../lib/raster.js'
import { capturePilotReview, pilotSamples, reviewPixels } from '../lib/motion/pilot-review.js'

const hash = (data) => createHash('sha256').update(data).digest('hex')
const capture = process.argv.includes('--capture')
const dark = Uint8Array.from([0, 0, 0, 255, 0, 0, 0, 255])
const light = Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 255])
assert.deepEqual(reviewPixels(dark), { luma: 0, deviation: 0, contrastSpan: 0 })
assert.deepEqual(reviewPixels(light, dark), {
  luma: 127.5, deviation: 127.5, contrastSpan: 255, meanRgbDelta: 127.5, changedPercent: 50,
})
const images = new Map()
const fixture = await agentFixture({ attachments: {
  saveImage({ data, mediaType }) {
    assert.equal(mediaType, 'image/png')
    const id = hash(data)
    images.set(id, data)
    return { attachmentId: id }
  },
} })
const { id, path, host, revision, read, command, grant, root } = fixture
const preview = (params) => host.tool('dsh', 'motion_preview', { ...params, path })
const attached = await connectAgent({ connection: grant.id })
const remote = client(process.execPath, [resolve('lib/studio/cli.js'), 'mcp', '--project', id, '--allow-edit'])
const operations = [{ op: 'update_clip', clipId: 'radio-1', patch: { parameters: { yaw: -28, roll: 12, surface: 'metal' } } }]
const request = { operations, baseRevision: revision, frames: [16, 46, 64, 95], compare: true }
try {
  const { dir, timeline } = await read()
  const qa = join(dir, '.out', 'qa')
  mkdirSync(qa, { recursive: true })
  const marker = join(qa, 'agent-frame-46.png')
  writeFileSync(marker, 'unchanged')
  const samples = pilotSamples(timeline)
  assert.ok(samples.length >= 5 && samples.length <= 9)
  assert.deepEqual([samples[0].frame, samples.at(-1).frame], [0, timeline.durationInFrames - 1])
  assert.deepEqual(pilotSamples(timeline, { range: { startFrame: 40, endFrame: 41 }, scoped: true }), [{ frame: 40, kind: 'first' }])
  const shift = pilotSamples(timeline, { operations: fixture.move.operations, compare: true, previous: timeline })
  assert.deepEqual(shift.filter((s) => s.kind === 'keyframe').map((s) => s.frame), [64, 76])
  assert.ok(shift.every((s) => s.frame >= 40 && s.frame < 80))
  const late = structuredClone(timeline)
  late.durationInFrames = 108000
  late.tracks[0].clips[1].startFrame = 85000
  assert.ok(pilotSamples(late, { compare: true, operations }).some((s) => s.frame === 85020))
  for (const frames of [[46, 46], [46, 55.2], [], [0, -1], [0, timeline.durationInFrames], [0, 1, 2, 3, 4]]) {
    assert.throws(() => pilotSamples(timeline, { frames, compare: true }))
  }
  for (const params of [{ frames: [41, 80] }, { frames: [60], frame: 66 }, { frame: 39 }, { compare: true }])
    await assert.rejects(attached.call('frame', params))
  await assert.rejects(preview({ ...request, baseRevision: 'stale' }), /revision/)
  await assert.rejects(preview({ operations, frames: request.frames }), /baseRevision/)
  await assert.rejects(preview({ ...request, crop: { w: 200, h: 160 } }), /拼图/)
  await assert.rejects(preview({ ...request, operations: [{ ...operations[0], clipId: 'missing' }] }))
  assert.equal(images.size, 0)
  const cancelled = new AbortController()
  cancelled.abort(new Error('提前取消'))
  await assert.rejects(capturePilotReview(dir, timeline, { signal: cancelled.signal }), /取消/)
  console.log('PASS 自动选帧、单帧区间、越权、重复帧、版本冲突、取消和无效操作')
  const result = await preview(request)
  const dsh = JSON.parse(result.details)
  assert.equal(result.image.attachmentId, dsh.sha256)
  const image = images.get(dsh.sha256)
  const png = decodePng(image)
  assert.deepEqual([png.width, png.height], [dsh.sheet.width, dsh.sheet.height])
  assert.deepEqual(dsh.frames.map((v) => v.frame), request.frames)
  assert.ok(dsh.frames.every((v) => v.sha256 && v.beforeSha256))
  assert.equal(dsh.sheet.rows, 4)
  assert.equal(dsh.sheet.columns, 2)
  const deltas = dsh.frames.map((v) => v.pixels.meanRgbDelta)
  assert.ok(deltas[0] < 1 && deltas[1] > 3 && deltas[2] > 3 && deltas[3] < 1, JSON.stringify(deltas))
  console.log('PASS DSH 返回带帧号的左右对照图，改动只出现在目标片段', deltas)
  if (capture) writeFileSync(resolve('.tmp/pilot-compare.png'), image)
  const output = join(root, 'times.png')
  const saved = await command('frame', '--connection', grant.id, '--frames', '79,60,40', '--out', output)
  assert.deepEqual(saved.frames.map((v) => v.frame), [79, 60, 40])
  assert.equal(hash(readFileSync(output)), saved.sha256)
  assert.equal(saved.frames[0].pixels.meanRgbDelta, undefined)
  assert.equal(typeof saved.frames[1].pixels.meanRgbDelta, 'number')
  await remote.call('initialize', { protocolVersion: '2025-11-25' })
  remote.notify('notifications/initialized')
  const tool = (name, args) => remote.call('tools/call', { name: 'drawai_' + name, arguments: args })
  const picture = await tool('preview', request)
  assert.ok(!picture.isError, picture.content[0].text)
  const mcp = JSON.parse(picture.content[0].text)
  assert.equal(mcp.draftRevision, dsh.draftRevision)
  assert.equal(mcp.revision, revision)
  assert.equal(picture.content[1].mimeType, 'image/png')
  assert.equal(hash(Buffer.from(picture.content[1].data, 'base64')), mcp.sha256)
  assert.deepEqual(mcp.frames.map((v) => v.frame), request.frames)
  assert.ok(mcp.frames.every((row, i) => Math.abs(row.pixels.meanRgbDelta - deltas[i]) < .25))
  console.log('PASS CLI 倒序拼图，MCP 与 DSH 的试制版本、选帧及观测一致')
  const draft = await attached.call('propose', { baseRevision: revision, operations, requestId: 'pilot-1' })
  const candidateId = draft.candidate.id
  await assert.rejects(attached.call('frame', { candidateId, frames: [64, 80], compare: true }), /授权/)
  const scoped = await attached.call('frame', { candidateId, compare: true })
  assert.ok(scoped.frames.every((v) => v.frame >= 40 && v.frame <= 79))
  assert.equal(scoped.frames.length, 4)
  if (capture) writeFileSync(resolve('.tmp/pilot-candidate.png'), scoped.image)
  let reads = 0
  await assert.rejects(capturePilotReview(dir, timeline, { frames: [64], verify: () => {
    if (++reads === 2) throw Error('版本已变化')
  } }), /版本已变化/)
  assert.equal(reads, 2)
  assert.equal((await read()).revision, revision)
  assert.equal(readFileSync(marker, 'utf8'), 'unchanged')
  assert.ok(!existsSync(join(qa, 'agent-frame-95.png')))
  console.log('PASS 片段及候选自动取帧严格限定范围，渲染后版本变化不返回画面，时间线和质检图未改动')
} finally {
  await remote.close()
  attached.close()
  await fixture.close()
}
